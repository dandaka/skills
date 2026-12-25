import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { formatReport, parseArgs, runExport } from "./export.ts";
import { appendEntry, dayFilePath, formatEntry, idFromPromptId, localDate, parseEntries } from "./lib.ts";

const FIX = join(import.meta.dir, "fixtures");
const FIX_CWD = "/home/user/projects/demo";
const HOST = "testhost";
const DAY = localDate(new Date("2026-11-20T09:01:01.000Z"));

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

let tmp: string;
let projectsDir: string;
let config: string;
beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "intent-export-"));
  roots.push(tmp);
  projectsDir = join(tmp, "transcripts");
  mkdirSync(projectsDir);
  config = join(tmp, "config.json");
  writeFileSync(config, JSON.stringify({ repos: [] }));
});

function makeRepo(name: string, intent: boolean | null = true): string {
  const root = join(tmp, "repos", name);
  mkdirSync(join(root, ".git"), { recursive: true });
  writeFileSync(join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
  if (intent !== null) writeFileSync(join(root, "CONTEXT.md"), `---\nintent: ${intent ? "on" : "off"}\n---\n# ${name}\n`);
  return root;
}

/** Write a transcript file; `lines` are raw jsonl strings or objects. */
function transcript(dir: string, file: string, lines: (string | object)[]): void {
  mkdirSync(join(projectsDir, dir), { recursive: true });
  writeFileSync(join(projectsDir, dir, file), `${lines.map((l) => (typeof l === "string" ? l : JSON.stringify(l))).join("\n")}\n`);
}

function fixtureLines(name: string, cwd: string): string[] {
  return readFileSync(join(FIX, name), "utf8").split("\n").filter(Boolean).map((l) => l.split(FIX_CWD).join(cwd));
}

let seq = 0;
function turn(o: { text: string; cwd: string; ts: string; promptId?: string; uuid?: string; sessionId?: string }) {
  seq++;
  return {
    type: "user",
    userType: "external",
    isSidechain: false,
    promptId: o.promptId ?? `p-${seq}`,
    uuid: o.uuid ?? `u-${seq}`,
    sessionId: o.sessionId ?? "sess-0001",
    timestamp: o.ts,
    cwd: o.cwd,
    gitBranch: "main",
    message: { role: "user", content: o.text },
  };
}

/** Every file under `dir` → contents, keyed by relative path. */
function tree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    if (!existsSync(d)) return;
    for (const f of readdirSync(d).sort()) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else out[relative(dir, p)] = readFileSync(p, "utf8");
    }
  };
  walk(dir);
  return out;
}

const logTree = (root: string) => tree(join(root, "log", "intent"));
const entriesOf = (root: string, day = DAY) => {
  const f = dayFilePath(root, "log/intent", day, HOST);
  return existsSync(f) ? parseEntries(readFileSync(f, "utf8")) : [];
};
const run = (root: string, extra: Parameters<typeof runExport>[0] = {}) =>
  runExport({ projectsDir, config, host: HOST, project: root, ...extra });

describe("export: filtering and IDs", () => {
  test("keeps genuine turns; drops tool results, sidechain, meta and injected turns", async () => {
    const repo = makeRepo("demo");
    transcript("-demo", "11111111.jsonl", fixtureLines("transcript-new.jsonl", repo));
    await run(repo);
    const got = entriesOf(repo);
    expect(got.map((e) => e.text)).toEqual([
      "Add a retry to the upload step",
      "/sync-transcripts",
      "/deep-research compare queue libraries",
      expect.stringContaining("Look at this log\n") as unknown as string,
      "Make the header smaller",
      "!git status",
      "Why is this button misaligned?",
      "run the tests again",
      "run the tests again",
      "use key [REDACTED] and commit 0123456789abcdef0123456789abcdef01234567",
      "Fix the parser:\n### not a heading\n```ts\nconst x = 1;\n```\n<!-- id:000000000000 src:fake -->",
      "/review the upload module",
      "Focus on error handling first",
    ]);
    expect(got.every((e) => e.src === "export")).toBe(true);
    const all = got.map((e) => e.text).join("\n");
    expect(all).not.toContain("Sub-agent brief");
    expect(new Set(got.map((e) => e.id)).size).toBe(got.length);
  });

  test("noise fixture: pipeline runs, harness blocks, agent hand-backs and the canned commit prompt stay out", async () => {
    const repo = makeRepo("demo");
    transcript("-demo", "22222222.jsonl", fixtureLines("transcript-noise.jsonl", repo));
    await run(repo);
    expect(entriesOf(repo).map((e) => e.text)).toEqual([
      `${repo}/docs/HANDOFF.md`,
      "check @sql — challenge.sql",
      "Commit the working tree changes with a sensible message. Then push.",
      '/auto-mode-setup --expect-sha256 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08 --apply-file "/tmp/ccd-auto-mode/proposal.json"',
    ]);
  });

  test("old-shape transcripts (no origin fields, no promptId) are exported", async () => {
    const repo = makeRepo("demo");
    transcript("-demo", "aaaa.jsonl", fixtureLines("transcript-old.jsonl", repo));
    await run(repo);
    expect(entriesOf(repo).map((e) => e.text)).toEqual(["Rename the config loader", "/model haiku", "Plain prompt with no promptId"]);
  });

  test("a repeated prompt text with different promptIds yields two entries", async () => {
    const repo = makeRepo("demo");
    transcript("-demo", "s.jsonl", [
      turn({ text: "again please", cwd: repo, ts: "2026-11-20T10:00:00Z" }),
      turn({ text: "again please", cwd: repo, ts: "2026-11-20T10:05:00Z" }),
    ]);
    await run(repo);
    const got = entriesOf(repo, localDate(new Date("2026-11-20T10:00:00Z")));
    expect(got.map((e) => e.text)).toEqual(["again please", "again please"]);
    expect(got[0]!.id).not.toBe(got[1]!.id);
  });

  test("a long prompt repeated in one session is exported once a day; other sessions and short repeats stay", async () => {
    const root = makeRepo("rounds");
    const round = `15-minute watch: ${"check the open issues. ".repeat(20)}`;
    transcript("-rounds", "a.jsonl", [
      turn({ text: round, cwd: root, ts: "2026-11-20T10:00:00.000Z", promptId: "r1" }),
      turn({ text: "push", cwd: root, ts: "2026-11-20T10:05:00.000Z" }),
      turn({ text: round, cwd: root, ts: "2026-11-20T10:15:00.000Z", promptId: "r2" }),
      turn({ text: "push", cwd: root, ts: "2026-11-20T10:20:00.000Z" }),
      turn({ text: "[Cross-session idle notice] x is idle", cwd: root, ts: "2026-11-20T10:25:00.000Z" }),
      turn({ text: round, cwd: root, ts: "2026-11-21T10:00:00.000Z", promptId: "r3" }),
      turn({ text: round, cwd: root, ts: "2026-11-20T10:30:00.000Z", promptId: "r4", sessionId: "sess-0002" }),
    ]);
    const r = await runExport({ projectsDir, project: root, config, host: HOST });
    expect(r.projects[0]!.written).toBe(5);
    const day = parseEntries(readFileSync(dayFilePath(root, "log/intent", DAY, HOST), "utf8"));
    expect(day.map((e) => e.id).filter((id) => ["r1", "r2", "r4"].some((p) => idFromPromptId(p) === id))).toEqual([
      idFromPromptId("r1"),
      idFromPromptId("r4"),
    ]);
  });

  test("resumed-session copies of a line yield one entry", async () => {
    const repo = makeRepo("demo");
    const lines = fixtureLines("transcript-new.jsonl", repo);
    transcript("-demo", "11111111.jsonl", lines);
    await run(repo);
    const once = logTree(repo);
    rmSync(join(repo, "log"), { recursive: true });
    // a resumed session file repeats the earlier lines, in another project dir too
    transcript("-demo", "22222222.jsonl", lines.slice(0, 12));
    transcript("-demo-elsewhere", "33333333.jsonl", lines);
    await run(repo);
    expect(logTree(repo)).toEqual(once);
  });

  test("part numbering does not depend on file read order", async () => {
    const repo = makeRepo("demo");
    const a = turn({ text: "/review x", cwd: repo, ts: "2026-11-20T10:00:00Z", promptId: "pid-1", uuid: "u-a" });
    const b = turn({ text: "then this", cwd: repo, ts: "2026-11-20T10:00:05Z", promptId: "pid-1", uuid: "u-b" });
    // "aaa" sorts first and holds only the later line (a fork that copied the second line)
    transcript("-demo", "aaa.jsonl", [b]);
    transcript("-demo", "zzz.jsonl", [a, b]);
    await run(repo);
    const got = entriesOf(repo, localDate(new Date("2026-11-20T10:00:00Z")));
    expect(got.map((e) => [e.text, e.id])).toEqual([
      ["/review x", idFromPromptId("pid-1")],
      ["then this", idFromPromptId("pid-1", 1)],
    ]);
  });
});

describe("export: idempotency and append-only", () => {
  test("running twice gives a byte-identical tree", async () => {
    const repo = makeRepo("demo");
    transcript("-demo", "11111111.jsonl", fixtureLines("transcript-new.jsonl", repo));
    transcript("-demo", "aaaa.jsonl", fixtureLines("transcript-old.jsonl", repo));
    const first = await run(repo);
    const t1 = logTree(repo);
    const second = await run(repo);
    expect(logTree(repo)).toEqual(t1);
    expect(first.projects[0]!.written).toBe(16);
    expect(second.projects[0]!.written).toBe(0);
  });

  test("an entry the hook already wrote (any host) is not duplicated", async () => {
    const repo = makeRepo("demo");
    const lines = fixtureLines("transcript-new.jsonl", repo);
    transcript("-demo", "11111111.jsonl", lines);
    const firstLine = JSON.parse(lines[0]!);
    const hookId = idFromPromptId(firstLine.promptId);
    const hookFile = dayFilePath(repo, "log/intent", DAY, "laptop");
    appendEntry(
      hookFile,
      formatEntry({ date: new Date(firstLine.timestamp), id: hookId, sessionId: firstLine.sessionId, branch: "main", src: "hook", text: "Add a retry to the upload step" }),
    );
    const before = readFileSync(hookFile, "utf8");
    await run(repo);
    expect(readFileSync(hookFile, "utf8")).toBe(before);
    const exported = entriesOf(repo);
    expect(exported.some((e) => e.id === hookId)).toBe(false);
    expect(exported.length).toBe(12);
  });

  test("new entries are appended after existing ones and are sorted within the run", async () => {
    const repo = makeRepo("demo");
    const ts = "2026-11-20T12:00:00Z";
    const file = dayFilePath(repo, "log/intent", localDate(new Date(ts)), HOST);
    appendEntry(file, formatEntry({ date: new Date(ts), id: "abcdefabcdef", sessionId: "live", src: "hook", text: "later live prompt" }));
    transcript("-demo", "b.jsonl", [turn({ text: "second", cwd: repo, ts: "2026-11-20T11:00:00Z" })]);
    transcript("-demo", "a.jsonl", [turn({ text: "third", cwd: repo, ts: "2026-11-20T11:30:00Z" })]);
    transcript("-demo", "c.jsonl", [turn({ text: "first", cwd: repo, ts: "2026-11-20T10:00:00Z" })]);
    await run(repo);
    expect(parseEntries(readFileSync(file, "utf8")).map((e) => e.text)).toEqual(["later live prompt", "first", "second", "third"]);
  });
});

describe("export: project mapping", () => {
  test("worktree and deleted-path cwds map to the repo; unresolvable ones are unmapped", async () => {
    const repo = makeRepo("demo");
    const wt = join(repo, ".claude", "worktrees", "feat");
    mkdirSync(join(repo, ".git", "worktrees", "feat"), { recursive: true });
    writeFileSync(join(repo, ".git", "worktrees", "feat", "commondir"), "../..\n");
    mkdirSync(join(wt, "src"), { recursive: true });
    writeFileSync(join(wt, ".git"), `gitdir: ${join(repo, ".git", "worktrees", "feat")}\n`);
    writeFileSync(config, JSON.stringify({ repos: [repo] }));
    transcript("-x", "s.jsonl", [
      turn({ text: "in live worktree", cwd: join(wt, "src"), ts: "2026-11-20T10:00:00Z" }),
      turn({ text: "in deleted worktree", cwd: join(repo, ".claude", "worktrees", "gone"), ts: "2026-11-20T10:01:00Z" }),
      turn({ text: "in deleted subdir", cwd: join(repo, "old", "dir"), ts: "2026-11-20T10:02:00Z" }),
      turn({ text: "nowhere", cwd: join(tmp, "vanished", "proj", ".claude", "worktrees", "w"), ts: "2026-11-20T10:03:00Z" }),
    ]);
    const report = await runExport({ projectsDir, config, host: HOST, all: true, dryRun: true });
    expect(report.projects.map((p) => [p.root, p.messages])).toEqual([[repo, 3]]);
    expect(report.unmapped.count).toBe(1);
    expect(report.unmapped.prefixes.length).toBe(1);
    expect(formatReport(report)).toContain("unmapped");

    await run(repo);
    expect(entriesOf(repo, localDate(new Date("2026-11-20T10:00:00Z"))).map((e) => e.text)).toEqual([
      "in live worktree",
      "in deleted worktree",
      "in deleted subdir",
    ]);
    expect(existsSync(join(wt, "log"))).toBe(false);
  });

  test("a deleted worktree of a live repo outside the config maps to that repo", async () => {
    const repo = makeRepo("unlisted");
    transcript("-x", "s.jsonl", [
      turn({ text: "live", cwd: repo, ts: "2026-11-20T10:00:00Z" }),
      turn({ text: "dead worktree", cwd: join(repo, ".claude", "worktrees", "gone"), ts: "2026-11-20T10:01:00Z" }),
    ]);
    const r = await runExport({ projectsDir, config, host: HOST, all: true, dryRun: true });
    expect(r.projects.map((p) => [p.root, p.messages])).toEqual([[repo, 2]]);
    expect(r.unmapped.count).toBe(0);
  });

  test("--project only writes that repo", async () => {
    const a = makeRepo("a");
    const b = makeRepo("b");
    transcript("-x", "s.jsonl", [
      turn({ text: "for a", cwd: a, ts: "2026-11-20T10:00:00Z" }),
      turn({ text: "for b", cwd: b, ts: "2026-11-20T10:01:00Z" }),
    ]);
    await run(a);
    expect(Object.keys(logTree(a)).length).toBe(1);
    expect(existsSync(join(b, "log"))).toBe(false);
  });
});

describe("export: modes", () => {
  test("--dry-run writes nothing", async () => {
    const repo = makeRepo("demo");
    transcript("-demo", "11111111.jsonl", fixtureLines("transcript-new.jsonl", repo));
    const before = tree(tmp);
    const r = await runExport({ projectsDir, config, host: HOST, all: true, dryRun: true });
    expect(tree(tmp)).toEqual(before);
    expect(r.projects[0]!.messages).toBe(13);
    expect(r.projects[0]!.written).toBe(13); // would write
    expect(r.projects[0]!.first).toBe(DAY);
  });

  test("--since filters by local date", async () => {
    const repo = makeRepo("demo");
    transcript("-demo", "s.jsonl", [
      turn({ text: "old", cwd: repo, ts: "2026-11-10T12:00:00Z" }),
      turn({ text: "new", cwd: repo, ts: "2026-11-25T12:00:00Z" }),
    ]);
    await run(repo, { since: "2026-11-20" });
    const files = Object.keys(logTree(repo));
    expect(files).toEqual([`2026/${localDate(new Date("2026-11-25T12:00:00Z"))}.${HOST}.md`]);
    await expect(run(repo, { since: "20-11-2026" })).rejects.toThrow("YYYY-MM-DD");
  });

  test("a repo without `intent: on` is only reported unless --force", async () => {
    for (const [name, intent] of [["off", false], ["none", null]] as const) {
      const repo = makeRepo(name, intent);
      transcript(`-${name}`, "s.jsonl", [turn({ text: "hello", cwd: repo, ts: "2026-11-20T10:00:00Z" })]);
      const r = await run(repo);
      expect(r.projects[0]).toMatchObject({ optedIn: false, messages: 1, fresh: 1, written: 0 });
      expect(formatReport(r)).toContain("--force");
      expect(existsSync(join(repo, "log"))).toBe(false);
      const f = await run(repo, { force: true });
      expect(f.projects[0]!.written).toBe(1);
      expect(Object.keys(logTree(repo)).length).toBe(1);
    }
  });

  test("parseArgs", () => {
    expect(parseArgs(["--all", "--dry-run", "--since", "2026-11-01", "--projects-dir", "/x"])).toEqual({
      all: true,
      dryRun: true,
      since: "2026-11-01",
      projectsDir: "/x",
    });
    expect(() => parseArgs(["--bogus"])).toThrow();
    expect(() => parseArgs(["--project"])).toThrow();
  });
});

describe("export: local time", () => {
  const ts = "2026-11-20T23:30:00Z";
  for (const [tz, day, time] of [
    ["America/Los_Angeles", "2026-11-20", "15:30:00"],
    ["Pacific/Auckland", "2026-11-21", "12:30:00"],
  ] as const) {
    test(`UTC timestamp lands in the ${tz} local-date file`, () => {
      const repo = makeRepo(`tz-${day}`);
      transcript("-tz", "s.jsonl", [turn({ text: "late night", cwd: repo, ts })]);
      const p = Bun.spawnSync(["bun", join(import.meta.dir, "export.ts"), "--projects-dir", projectsDir, "--project", repo], {
        env: { ...process.env, TZ: tz, INTENT_CONFIG: config, INTENT_HOST: HOST },
      });
      expect(p.exitCode).toBe(0);
      const file = join(repo, "log", "intent", "2026", `${day}.${HOST}.md`);
      expect(existsSync(file)).toBe(true);
      expect(readFileSync(file, "utf8")).toContain(`### ${time} · `);
    });
  }
});
