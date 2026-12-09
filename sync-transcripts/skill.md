---
name: sync-transcripts
description: Sync call recordings to the knowledge base. Imports Hyprnote sessions from ~/Library/Application Support/hyprnote/sessions/ as markdown, transcribes Zoom local recordings from ~/Documents/Zoom/, imports OpenOats sessions from ~/Library/Application Support/OpenOats/sessions/, and transcribes Apple Voice Memos synced from iPhone via iCloud. New files land in log/calls/ (Hyprnote), log/calls/zoom/ (Zoom), log/calls/openoats/ (OpenOats) and log/calls/voicememos/ (Voice Memos). Use when user wants to sync, import, or review call transcripts.
metadata:
  author: dandaka
  version: "2.2"
allowed-tools: Bash(bun*), Bash(ls*), Bash(mkdir*), Read, Write, Edit, Glob
---

# Sync Transcripts Skill

Syncs call recordings to the knowledge base as markdown files in `calls/`.

All scripts live in this skill folder (`~/.claude/skills/sync-transcripts/`):
- **sync.ts** — Hyprnote discovery + index + conversion orchestration
- **zoom.ts** — Zoom discovery + index + transcription + conversion orchestration
- **openoats.ts** — OpenOats discovery + index + conversion (self-contained; no transcription step)
- **voicememos.ts** — Voice Memos discovery (via the iCloud SQLite store) + staging + transcription + conversion
- **convert.ts** — converts a session folder (with `_meta.json` + `transcript.json`) to markdown
- **transcribe-deepgram.ts** — transcribes audio (mp3/m4a/wav/mp4) via Deepgram to `transcript.json`
- **summarize.ts** — fills `<!-- TODO: Add summary -->`, participants and (for untitled OpenOats calls) the title via the Claude Agent SDK under the local Claude Code login; the model gets no tools and returns JSON, the script does the edits
- **run-all.ts** — unattended pipeline: convert all four sources → summarize → `git commit -- log/calls` (the post-commit hook pushes) → macOS notification

## Automatic mode (launchd)

`~/Library/LaunchAgents/com.dandaka.sync-transcripts.plist` runs `run-all.ts` when the
OpenOats `Meetings/` or `~/Documents/Zoom` folder changes, plus hourly (Voice Memos).
`run-all.ts` waits until OpenOats has been quiet for 60s, holds a lock so runs never
overlap, and commits only `log/calls/`. Log: `~/Library/Logs/sync-transcripts.log`.

```bash
launchctl kickstart gui/$(id -u)/com.dandaka.sync-transcripts
```

```bash
tail -50 ~/Library/Logs/sync-transcripts.log
```

- `summarize.ts` only touches files dated within the last 14 days (`--days N`, `--all` for the old backlog, `--dry-run` to preview), so the ~68 old TODO files are left alone unless asked.
- Auth: launchd needs `USER` set (it is, in the plist) for Claude Code to find its Keychain login. That interactive login expires within weeks; for durable unattended runs create a token with `claude setup-token` and store it in the Keychain as `sync-transcripts-claude-token` — `run-all.ts` passes it as `CLAUDE_CODE_OAUTH_TOKEN`. A failed summarize triggers a notification.
- Voice Memos needs Full Disk Access for `/Users/dandaka/.bun/bin/bun` itself, since launchd does not inherit the terminal's grant.
- Model defaults to `sonnet` (`SUMMARIZE_MODEL` env to change).

When run manually as `/sync-transcripts`, you can simply run `bun ~/.claude/skills/sync-transcripts/run-all.ts`
and then review the summaries it wrote; the manual steps below remain for finer control.

Indexes: `log/calls/sessions-index.json` (Hyprnote), `log/calls/zoom-index.json` (Zoom), `log/calls/openoats-index.json` (OpenOats) and `log/calls/voicememos-index.json` (Voice Memos) map source recordings to call filenames and track sync status.

## Workflow

When the user runs `/sync-transcripts`:

### 1. First-time setup (if no index exists)

```bash
bun ~/.claude/skills/sync-transcripts/sync.ts log/calls/ --rebuild
bun ~/.claude/skills/sync-transcripts/zoom.ts log/calls/ --rebuild
bun ~/.claude/skills/sync-transcripts/openoats.ts log/calls/ --rebuild
bun ~/.claude/skills/sync-transcripts/voicememos.ts log/calls/ --rebuild
```

### 2. Check for new recordings

```bash
bun ~/.claude/skills/sync-transcripts/sync.ts log/calls/
bun ~/.claude/skills/sync-transcripts/zoom.ts log/calls/
bun ~/.claude/skills/sync-transcripts/openoats.ts log/calls/
bun ~/.claude/skills/sync-transcripts/voicememos.ts log/calls/
```

Shows which recordings are new and which are already synced.

### 3. Convert new recordings

Hyprnote (already transcribed by the app):

```bash
bun ~/.claude/skills/sync-transcripts/sync.ts log/calls/ --convert
```

Zoom (transcribed with Parakeet TDT locally — free, no API credits; optional `--deepgram` for diarized output via Deepgram). Optional filter limits to folder-name substrings, e.g. a date:

```bash
bun ~/.claude/skills/sync-transcripts/zoom.ts log/calls/ --convert
bun ~/.claude/skills/sync-transcripts/zoom.ts log/calls/ --convert "2026-08-17"
bun ~/.claude/skills/sync-transcripts/zoom.ts log/calls/ --convert --deepgram
```

Local transcription (`transcribe-local.py`) uses `mlx-community/parakeet-tdt-0.6b-v3`
via parakeet-mlx on this machine (M1 Pro, ~25x realtime, Russian auto-detected).
No speaker diarization: single-channel transcripts are labeled **Speaker** in
the markdown. Deepgram mode (`--deepgram`) needs `DEEPGRAM_API_KEY` —
ni-gate-managed; `zoom.ts` calls curl through `ni-gate run DEEPGRAM_API_KEY --
curl ...` (curl is the only command permitted for this var). Each zoom folder
gets a synthetic `_meta.json` next to its audio; the `transcript.json` is
written there too.

OpenOats (already transcribed locally by the app as the call happens — nothing to
transcribe, so this is just a conversion). Optional filter matches the session id:

```bash
bun ~/.claude/skills/sync-transcripts/openoats.ts log/calls/ --convert
bun ~/.claude/skills/sync-transcripts/openoats.ts log/calls/ --convert "2026-09-02"
```

Voice Memos (synced from iPhone via iCloud; transcribed locally with Parakeet TDT,
same engine as the Zoom path). Optional filter matches the recording id or date;
`--limit N` takes the N most recent, which is the usual way to catch up:

```bash
bun ~/.claude/skills/sync-transcripts/voicememos.ts log/calls/ --convert
bun ~/.claude/skills/sync-transcripts/voicememos.ts log/calls/ --convert --limit 3
bun ~/.claude/skills/sync-transcripts/voicememos.ts log/calls/ --convert "2026-09-04"
```

Long recordings take minutes to transcribe — run these in the background rather
than blocking on them, and note that a sandboxed shell with a short timeout will
kill the job mid-run while leaving a partial staging folder behind.

Each generated file has a `<!-- TODO: Add summary -->` placeholder.

### 4. Write summaries

For each newly created file:
1. Read the generated markdown file
2. Write a 3-5 bullet summary of the call based on the transcript content
3. Replace the `<!-- TODO: Add summary -->` placeholder using the Edit tool
4. If you can tell who was on the call, replace `**Participants:** Unknown`

With many files (roughly 5+ or 30k+ words), split them across parallel subagents
and have each return a one-line description per file — that line becomes the title.

### 4b. Rename untitled OpenOats calls (mandatory)

OpenOats titles most sessions with the meeting app's name ("Zoom"), which makes
every file `YYYY-MM-DD-zoom-HHMMSS.md`. Once summaries are written, give each one
a descriptive title. List what still needs a title:

```bash
bun ~/.claude/skills/sync-transcripts/openoats.ts log/calls/ --untitled
```

Then rename each one. This renames the file, rewrites its H1, removes the
"untitled" note and records the new filename in the index (marked `renamed`, so
`--rebuild` keeps it):

```bash
bun ~/.claude/skills/sync-transcripts/openoats.ts log/calls/ --rename 2026-11-06_19-14 "Slava – evening prototype screen-by-screen review"
```

Title style: English, `<Main person or group> – <topic>`, at most ~8 words (the
slug is cut at 60 chars). Use neutral titles for private recordings ("Private
conversation at home"). Rerun `--untitled` at the end; it should print nothing.

### 5. Report

List all newly created files with their titles and dates. Commit the new files and
`log/calls/*-index.json` in dn-kb (a post-commit hook pushes).

Then, in manual runs:

- **Links.** End with a GitHub link to every new transcript
  (`https://github.com/dandaka/dn-kb/blob/main/log/calls/...`), without being asked.
- **Missed calls.** Compare today's calendar events (`gog`, see the `calendar` skill)
  with the transcripts found, and list any call that has no recording.
- **Names.** Take client and participant names from the calendar invite, not from the
  transcript. ASR mangles them ("Nito", not "nido") and can invent a topic outright.
- **Deals.** If a transcript mentions a known deal, list it and ask before touching
  `work/pipeline.md`. Never write deal state there unattended.

## Notes

- Hyprnote sessions with transcripts < 500 bytes are automatically skipped (no real content)
- The convert script skips transcripts with fewer than 10 words (exits with code 2)
- The index handles slug mismatches from older syncs via fuzzy date+title matching during `--rebuild`
- Zoom folders are named `YYYY-MM-DD HH.MM.SS Topic`; only folders with audio files (m4a/mp3/wav/mp4) are picked up
- Zoom output goes to `log/calls/zoom/` so it never collides with the Hyprnote index scan of `log/calls/*.md`
- Channel 0 = **Me** (local user), Channel 1 = **Other** (remote participant), Channel N+ = **Speaker N** (diarized Zoom speakers)
- OpenOats sessions live in `session_YYYY-MM-DD_HH-MM-SS/` with a `transcript.live.jsonl` (one JSON object per line: `speaker` / `text` / `timestamp`) and a `session.json`
- **Since ~2026-11-21 OpenOats (the build from `~/projects/OpenOats`) uses a new layout**: `OpenOats/Meetings/YYYY-MM-DD-HHMMSS-xxxx/` with `meeting.json` (`state`, `startedAt`, `duration`, optional `title`) and `transcript.json`, a JSON array of `{speaker: "You"|"Them", start, text}` already merged across mic and system audio. It also writes `mic.m4a`/`system.m4a` and a notes file in `~/Documents/OpenOats/`. `openoats.ts` scans both layouts and skips meetings whose `state` is not `done`. If calls go missing again, look for a newly created folder under `~/Library/Application Support/OpenOats` before assuming nothing was recorded
- Since ~Nov 2026 OpenOats also keeps raw audio (`audio/mic.caf` + `audio/sys.caf`, 48 kHz Float32 mono) and runs a post-call batch re-transcription into `transcript.final.jsonl` (same schema, much more accurate). `openoats.ts` prefers the final file and falls back to live. The batch pass can fail (see `OpenOats/diagnostics/breadcrumbs.log`, `[batch]` lines); the raw `.caf` files can then be transcribed by hand: `ffmpeg -i sys.caf -ac 1 -ar 16000 audio.wav` into a folder, then `transcribe-local.py <folder>`
- A session with no `endedAt` in `session.json` and no `audio/` folder was never captured (app crashed or the audio tap never started); nothing is recoverable from it
- App titles can carry invisible bidi marks (`‎WhatsApp`); `openoats.ts` strips them before the generic-title check
- OpenOats speaker labels map `you` → **Me** and `them` → **Other**; output goes to `log/calls/openoats/`
- OpenOats only stores a title when the user set one, and otherwise often fills in the meeting app ("Zoom", "Google Meet", ...). Both cases are treated as untitled: they get a `<App or "OpenOats session"> <date> <time>` placeholder and an in-file note, and step 4b renames them
- Sessions where every utterance carries the same speaker label are flagged in-file: OpenOats captured a single channel, so attribution is unreliable even when several people are talking
- Consecutive same-speaker utterances merge into one turn, capped at ~700 chars so a single-channel session stays readable instead of collapsing into one block
- Sessions with fewer than 10 utterances are skipped as empty
- Voice Memos reads `~/Library/Group Containers/group.com.apple.VoiceMemos.shared/Recordings/CloudRecordings.db`. That container is **TCC-protected**: the host app needs Full Disk Access (System Settings → Privacy & Security), and the grant only applies after a full quit and reopen. Without it `stat` still works while every content read fails with "Operation not permitted" — a confusing half-failure the script detects and explains
- The database is WAL-mode and the Voice Memos app may hold uncheckpointed writes, so the script snapshots `.db` + `-wal` + `-shm` together before querying. Reading the `.db` alone silently misses the newest recordings
- Recordings only appear on the Mac after the Voice Memos app has been opened at least once; iCloud does not populate that store in the background beforehand
- Newer recordings are `.qta` (spatial audio), not `.m4a`. These carry several streams — stereo AAC plus a 4-channel spatial mix plus data tracks — so extraction pins `-map 0:a:0`; letting ffmpeg choose can grab the spatial track and produce an unusable transcript
- Voice Memos stores flat files rather than session folders, so each recording is staged into `~/.cache/sync-transcripts/voicememos/<id>/` as `_meta.json` + 16 kHz mono `audio.wav`, then handed to the shared `transcribe-local.py` + `convert.ts` pipeline. Staging is idempotent — a re-run reuses existing wav/transcript instead of redoing the work
- Recordings shorter than 120s are skipped: Voice Memos doubles as a scratchpad for seconds-long personal notes, and meetings are the point here
- Untitled recordings are auto-named by Voice Memos with an ISO timestamp (`2026-09-04T16:27:24Z`), which makes a poor slug. Those are treated as untitled, get a `Voice memo <date> <time>` placeholder, and are flagged at convert time for renaming
- Identity is `ZUNIQUEID`, so renaming a memo on the iPhone does not cause a re-sync. Bulk-imported recordings can share a timestamp *and* title, so filename disambiguation falls back to time and then to the id suffix
- No diarization: everything is one channel, labeled **Speaker** — the same limitation as local Zoom transcription
