/*
 * voicememos-copy: the one binary granted Full Disk Access for the Voice Memos sync.
 *
 * The Voice Memos container is TCC-protected and macOS has no per-folder grant
 * for it. Instead of giving bun (which runs anything) Full Disk Access, this
 * tiny helper does exactly two fixed things and nothing else:
 *
 *   voicememos-copy            Snapshot CloudRecordings.db (+ -wal, -shm) into
 *                              ~/.cache/sync-transcripts/voicememos/_db/ and print
 *                              the audio filenames present, one per line.
 *   voicememos-copy NAME...    Copy those audio files into
 *                              ~/.cache/sync-transcripts/voicememos/_mirror/.
 *                              NAME must be a bare *.m4a / *.qta filename.
 *
 * Source and destination are fixed; HOME comes from the user database, not env.
 * It is plain C on purpose: a `bun build --compile` binary can still run any
 * script (BUN_BE_BUN=1), which would make the grant as broad as bun's.
 *
 * TCC checks the *responsible* process, and a child normally inherits its
 * parent's: run from the launchd sync job that is bun, so this binary's own
 * grant would never be consulted. main() therefore re-launches itself once with
 * responsibility disclaimed, making the copy its own responsible process.
 *
 * Build:  clang -O2 -Wall -o ~/.local/bin/voicememos-copy voicememos-copy.c
 * Rebuilding changes the binary's hash: re-enable it in Full Disk Access after.
 */
#include <copyfile.h>
#include <mach-o/dyld.h>
#include <spawn.h>
#include <sys/wait.h>
#include <dirent.h>
#include <errno.h>
#include <limits.h>
#include <pwd.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

extern char **environ;
/* Exported by libSystem but not in the public headers. */
extern int responsibility_spawnattrs_setdisclaim(posix_spawnattr_t *attrs, int disclaim);

#define DISCLAIMED_ENV "VOICEMEMOS_COPY_DISCLAIMED"

/* Re-run this binary as its own responsible process; return its exit code. */
static int respawn_disclaimed(char **argv) {
  char self[PATH_MAX];
  uint32_t size = sizeof self;
  if (_NSGetExecutablePath(self, &size) != 0) { fprintf(stderr, "executable path too long\n"); return 1; }
  setenv(DISCLAIMED_ENV, "1", 1);
  posix_spawnattr_t attr;
  posix_spawnattr_init(&attr);
  responsibility_spawnattrs_setdisclaim(&attr, 1);
  pid_t pid;
  int err = posix_spawn(&pid, self, NULL, &attr, argv, environ);
  posix_spawnattr_destroy(&attr);
  if (err) { fprintf(stderr, "spawn: %s\n", strerror(err)); return 1; }
  int status;
  while (waitpid(pid, &status, 0) < 0)
    if (errno != EINTR) { fprintf(stderr, "waitpid: %s\n", strerror(errno)); return 1; }
  return WIFEXITED(status) ? WEXITSTATUS(status) : 1;
}

static char src_dir[PATH_MAX], db_dir[PATH_MAX], mirror_dir[PATH_MAX];

static int mkdirs(const char *path) {
  char buf[PATH_MAX];
  snprintf(buf, sizeof buf, "%s", path);
  for (char *p = buf + 1; *p; p++) {
    if (*p != '/') continue;
    *p = 0;
    if (mkdir(buf, 0700) && errno != EEXIST) return -1;
    *p = '/';
  }
  return (mkdir(buf, 0700) && errno != EEXIST) ? -1 : 0;
}

static int has_audio_ext(const char *name) {
  size_t n = strlen(name);
  return n > 4 && (!strcmp(name + n - 4, ".m4a") || !strcmp(name + n - 4, ".qta"));
}

/* Copy via a temp file + rename so a reader never sees a half-written file. */
static int copy_file(const char *from, const char *to) {
  char tmp[PATH_MAX];
  snprintf(tmp, sizeof tmp, "%s.part", to);
  if (copyfile(from, tmp, NULL, COPYFILE_DATA) != 0) {
    fprintf(stderr, "copy %s: %s\n", from, strerror(errno));
    unlink(tmp);
    return -1;
  }
  if (rename(tmp, to) != 0) {
    fprintf(stderr, "rename %s: %s\n", to, strerror(errno));
    unlink(tmp);
    return -1;
  }
  return 0;
}

static int snapshot_db(void) {
  if (mkdirs(db_dir)) { fprintf(stderr, "mkdir %s: %s\n", db_dir, strerror(errno)); return 1; }
  const char *parts[] = {"", "-wal", "-shm"};
  for (int i = 0; i < 3; i++) {
    char from[PATH_MAX], to[PATH_MAX];
    snprintf(from, sizeof from, "%s/CloudRecordings.db%s", src_dir, parts[i]);
    snprintf(to, sizeof to, "%s/CloudRecordings.db%s", db_dir, parts[i]);
    if (access(from, F_OK) != 0) {
      if (i == 0) { fprintf(stderr, "cannot read %s: %s\n", from, strerror(errno)); return 1; }
      unlink(to); /* a stale -wal from an earlier run must not be replayed */
      continue;
    }
    if (copy_file(from, to)) return 1;
  }

  DIR *d = opendir(src_dir);
  if (!d) { fprintf(stderr, "opendir %s: %s\n", src_dir, strerror(errno)); return 1; }
  struct dirent *e;
  while ((e = readdir(d)))
    if (e->d_name[0] != '.' && has_audio_ext(e->d_name)) puts(e->d_name);
  closedir(d);
  return 0;
}

static int copy_audio(int n, char **names) {
  if (mkdirs(mirror_dir)) { fprintf(stderr, "mkdir %s: %s\n", mirror_dir, strerror(errno)); return 1; }
  int failed = 0;
  for (int i = 0; i < n; i++) {
    const char *name = names[i];
    if (!*name || name[0] == '.' || strchr(name, '/') || !has_audio_ext(name)) {
      fprintf(stderr, "refused: %s\n", name);
      failed = 1;
      continue;
    }
    char from[PATH_MAX], to[PATH_MAX];
    snprintf(from, sizeof from, "%s/%s", src_dir, name);
    snprintf(to, sizeof to, "%s/%s", mirror_dir, name);
    struct stat s, t;
    if (stat(from, &s) != 0) { fprintf(stderr, "missing: %s\n", name); failed = 1; continue; }
    if (stat(to, &t) == 0 && t.st_size == s.st_size) continue;
    if (copy_file(from, to)) failed = 1;
  }
  return failed;
}

int main(int argc, char **argv) {
  if (!getenv(DISCLAIMED_ENV)) return respawn_disclaimed(argv);
  struct passwd *pw = getpwuid(getuid());
  if (!pw || !pw->pw_dir) { fprintf(stderr, "no home directory\n"); return 1; }
  snprintf(src_dir, sizeof src_dir,
           "%s/Library/Group Containers/group.com.apple.VoiceMemos.shared/Recordings", pw->pw_dir);
  snprintf(db_dir, sizeof db_dir, "%s/.cache/sync-transcripts/voicememos/_db", pw->pw_dir);
  snprintf(mirror_dir, sizeof mirror_dir, "%s/.cache/sync-transcripts/voicememos/_mirror", pw->pw_dir);
  return argc == 1 ? snapshot_db() : copy_audio(argc - 1, argv + 1);
}
