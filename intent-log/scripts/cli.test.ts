import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { commitLog, renderStatus, repoStatus } from "./cli.ts";
import { appendEntry, dayFilePath, formatEntry, idFromContent } from "./lib.ts";

let tmp: string;
let repo: string;

function sh(cwd: string, ...cmd: string[]) {
  const r = Bun.spawnSync({ cmd, cwd, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`${cmd.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
}

let n = 0;
function add(root: string, day: string, time: string, host: string, text: string) {
  const id = idFromContent("sess", text, n++);
  appendEntry(dayFilePath(root, "log/intent", day, host), formatEntry({ date: new Date(`${day}T${time}`), id, sessionId: "sess1234", src: "hook", text }));
}

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "intent-cli-test-"));
  repo = join(tmp, "demo");
  mkdirSync(repo);
  sh(repo, "git", "init", "-q", "-b", "main");
  sh(repo, "git", "config", "user.email", "test@example.com");
  sh(repo, "git", "config", "user.name", "Test");
  sh(repo, "git", "config", "commit.gpgsign", "false");
  sh(repo, "git", "config", "core.hooksPath", "/dev/null");
  writeFileSync(join(repo, "CONTEXT.md"), "---\nintent: on\nlog_dir: log/intent\nlast_retro: 2026-11-02\n---\n# demo\n");
  writeFileSync(join(repo, "app.ts"), "export const a = 1;\n");
  sh(repo, "git", "add", "-A");
  sh(repo, "git", "commit", "-q", "-m", "init");
});

afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe("status", () => {
  test("counts entries across hosts, last entry, last retro", () => {
    add(repo, "2026-11-01", "09:00:00", "hosta", "one");
    add(repo, "2026-11-03", "10:00:00", "hostb", "two");
    add(repo, "2026-11-03", "08:00:00", "hosta", "three");
    const s = repoStatus(repo);
    expect(s).toEqual({ root: repo, state: "on", logDir: "log/intent", entries: 3, lastEntry: "2026-11-03 10:00:00", lastRetro: "2026-11-02" });
  });

  test("repos without CONTEXT.md or missing on disk", () => {
    const bare = join(tmp, "bare");
    mkdirSync(bare);
    expect(repoStatus(bare)).toEqual({ root: bare, state: "no-context", logDir: "log/intent", entries: 0 });
    expect(repoStatus(join(tmp, "gone")).state).toBe("missing");
    const table = renderStatus([repoStatus(repo)], repo);
    expect(table).toContain("(home) | on | 3 | 2026-11-03 10:00:00 | 2026-11-02 |");
  });
});

describe("CONTEXT.md size", () => {
  const withContext = (name: string, body: string): string => {
    const root = join(tmp, name);
    mkdirSync(root);
    writeFileSync(join(root, "CONTEXT.md"), `---\nintent: on\n---\n${body}`);
    return root;
  };

  test("no warning within both limits", () => {
    const s = repoStatus(withContext("small", "x\n".repeat(100)));
    expect(s.contextOver).toBeUndefined();
    expect(renderStatus([s])).not.toContain("CONTEXT.md");
  });

  test("warns about few but very long lines, counted in bytes", () => {
    const s = repoStatus(withContext("wide", `${"é".repeat(8000)}\n`));
    expect(s.contextOver).toBe("4 lines, 15.6 KB");
    expect(renderStatus([s])).toContain("CONTEXT.md is over the limit (150 lines, 15 KB): 4 lines, 15.6 KB");
  });

  test("warns about too many lines", () => {
    expect(repoStatus(withContext("long", "x\n".repeat(150))).contextOver).toBe("153 lines, 0.3 KB");
  });
});

describe("commit", () => {
  test("stages and commits only the log dir; other changes stay as they were", () => {
    writeFileSync(join(repo, "app.ts"), "export const a = 2;\n"); // unstaged change
    writeFileSync(join(repo, "staged.ts"), "x\n");
    sh(repo, "git", "add", "staged.ts"); // staged, unrelated
    const r = commitLog(repo, "2026-11-03");
    expect(r.committed).toBe(true);
    expect(r.message).toBe("intent: log 2026-11-03");
    expect(sh(repo, "git", "log", "-1", "--pretty=%s")).toBe("intent: log 2026-11-03");
    const files = sh(repo, "git", "show", "--name-only", "--pretty=format:", "HEAD").split("\n").filter(Boolean).sort();
    expect(files).toEqual(["log/intent/2026/2026-11-01.hosta.md", "log/intent/2026/2026-11-03.hosta.md", "log/intent/2026/2026-11-03.hostb.md"]);
    expect(sh(repo, "git", "diff", "--name-only")).toBe("app.ts"); // still unstaged
    expect(sh(repo, "git", "diff", "--cached", "--name-only")).toBe("staged.ts"); // still staged, not committed
    expect(sh(repo, "git", "status", "--porcelain")).not.toContain("log/intent");
  });

  test("no-op when the log dir is unchanged", () => {
    const head = sh(repo, "git", "rev-parse", "HEAD");
    const r = commitLog(repo, "2026-11-03");
    expect(r.committed).toBe(false);
    expect(r.note).toContain("unchanged");
    expect(sh(repo, "git", "rev-parse", "HEAD")).toBe(head);
  });

  test("works from a subdirectory and picks up appended entries", () => {
    add(repo, "2026-11-04", "09:00:00", "hosta", "four");
    const r = commitLog(join(repo, "log"), "2026-11-04");
    expect(r.committed).toBe(true);
    expect(sh(repo, "git", "show", "--name-only", "--pretty=format:", "HEAD")).toBe("log/intent/2026/2026-11-04.hosta.md");
  });

  test("git-ignored log dir → no-op", () => {
    const r2 = join(tmp, "pub");
    mkdirSync(r2);
    sh(r2, "git", "init", "-q", "-b", "main");
    writeFileSync(join(r2, ".gitignore"), "/log/intent/\n");
    add(r2, "2026-11-04", "09:00:00", "hosta", "secret prompt");
    const r = commitLog(r2, "2026-11-04");
    expect(r.committed).toBe(false);
    expect(r.note).toContain("git-ignored");
  });
});
