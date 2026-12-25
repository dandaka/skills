import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isHeadless, runHook } from "./hook.ts";
import { dayFilePath, idFromPromptId, localDate, parseEntries } from "./lib.ts";

const HOOK = join(import.meta.dir, "hook.ts");
const FIX = join(import.meta.dir, "fixtures");
const HOST = "testhost";
const NOW = new Date(2026, 11, 8, 14, 32, 7);
const SESSION = "11111111-2222-4333-8444-555555555555";

let tmp: string;
let repo: string; // opted in
let offRepo: string; // CONTEXT.md without intent: on
let bareRepo: string; // no CONTEXT.md
let worktree: string; // linked worktree of `repo`
let errLog: string;
let cfgPath: string;

/** Hook env with no headless markers inherited from whatever runs the tests. */
function baseEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined) continue;
    if (k === "CLAUDE_CODE_SESSION_ATTENDED" || k === "CLAUDE_CODE_ENTRYPOINT") continue;
    env[k] = v;
  }
  return { ...env, INTENT_HOOK_LOG: errLog, INTENT_CONFIG: cfgPath, INTENT_HOST: HOST, ...extra };
}

function input(over: Record<string, unknown> = {}) {
  return {
    session_id: SESSION,
    transcript_path: join(tmp, "none.jsonl"),
    cwd: repo,
    prompt_id: "f0000000-0000-4000-8000-000000000001",
    permission_mode: "default",
    hook_event_name: "UserPromptSubmit",
    prompt: "Add a retry to the upload step",
    ...over,
  };
}

const dayFile = (root: string) => dayFilePath(root, "log/intent", NOW, HOST);
const entries = (root: string) => (existsSync(dayFile(root)) ? parseEntries(readFileSync(dayFile(root), "utf8")) : []);

function makeRepo(name: string, context: string | null, branch = "main"): string {
  const r = join(tmp, name);
  mkdirSync(join(r, ".git"), { recursive: true });
  writeFileSync(join(r, ".git", "HEAD"), `ref: refs/heads/${branch}\n`);
  if (context !== null) writeFileSync(join(r, "CONTEXT.md"), context);
  return r;
}

function spawnHook(stdin: string, env = baseEnv()) {
  const t0 = performance.now();
  const p = Bun.spawnSync(["bun", HOOK], { stdin: Buffer.from(stdin), env, cwd: tmp });
  return { ms: performance.now() - t0, code: p.exitCode, stdout: p.stdout.toString(), stderr: p.stderr.toString() };
}

beforeAll(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "intent-hook-")));
  errLog = join(tmp, "intent-hook.log");
  cfgPath = join(tmp, "config.json"); // absent: default config
  repo = makeRepo("demo", "---\nintent: on\nupdated: 2026-12-01\n---\n# Demo\n");
  offRepo = makeRepo("off", "---\nintent: off\n---\n# Off\n");
  bareRepo = makeRepo("bare", null);
  // linked worktree: <repo>/.claude/worktrees/wt1 with its own HEAD on branch feat
  const wtGit = join(repo, ".git", "worktrees", "wt1");
  mkdirSync(wtGit, { recursive: true });
  writeFileSync(join(wtGit, "HEAD"), "ref: refs/heads/feat\n");
  writeFileSync(join(wtGit, "commondir"), "../..\n");
  worktree = join(repo, ".claude", "worktrees", "wt1");
  mkdirSync(join(worktree, "src"), { recursive: true });
  writeFileSync(join(worktree, ".git"), `gitdir: ${wtGit}\n`);
});

afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe("opt-in", () => {
  test("no CONTEXT.md: nothing written", () => {
    expect(runHook(input({ cwd: bareRepo }), { env: baseEnv(), now: NOW }).status).toBe("skip:not-opted-in");
    expect(existsSync(join(bareRepo, "log"))).toBe(false);
  });
  test("intent not on: nothing written", () => {
    expect(runHook(input({ cwd: offRepo }), { env: baseEnv(), now: NOW }).status).toBe("skip:not-opted-in");
    expect(existsSync(join(offRepo, "log"))).toBe(false);
  });
  test("cwd outside any repo: nothing written", () => {
    const loose = join(tmp, "loose");
    mkdirSync(loose, { recursive: true });
    expect(runHook(input({ cwd: loose }), { env: baseEnv(), now: NOW }).status).toBe("skip:unmapped");
  });
});

describe("append", () => {
  test("normal prompt: heading, id comment, indented body", () => {
    const r = runHook(input({ prompt: "line one\n\nline two" }), { env: baseEnv(), now: NOW });
    expect(r.status).toBe("written");
    const id = idFromPromptId("f0000000-0000-4000-8000-000000000001");
    const text = readFileSync(dayFile(repo), "utf8");
    expect(dayFile(repo)).toBe(join(repo, "log/intent/2026", `${localDate(NOW)}.${HOST}.md`));
    expect(text).toContain(`### 14:32:07 · ${id} · s:11111111 · main\n<!-- id:${id} src:hook -->\n\n    line one\n\n    line two\n\n`);
  });

  test("worktree cwd lands in the main repo's log with the worktree branch", () => {
    const r = runHook(input({ cwd: join(worktree, "src"), prompt_id: "f0000000-0000-4000-8000-0000000000aa", prompt: "from worktree" }), {
      env: baseEnv(),
      now: NOW,
    });
    expect(r.status).toBe("written");
    expect(existsSync(join(worktree, "log"))).toBe(false);
    const e = entries(repo).find((x) => x.text === "from worktree");
    expect(e?.branch).toBe("feat");
  });

  test("same prompt_id and text twice is logged once", () => {
    const pid = "f0000000-0000-4000-8000-0000000000bb";
    const a = runHook(input({ prompt_id: pid, prompt: "dup a" }), { env: baseEnv(), now: NOW });
    const b = runHook(input({ prompt_id: pid, prompt: "dup a" }), { env: baseEnv(), now: NOW });
    const ids = entries(repo).filter((x) => x.text === "dup a").map((x) => x.id);
    expect(ids).toEqual([idFromPromptId(pid)]);
    expect(a.status).toBe("written");
    expect(b.status).toBe("skip:duplicate");
  });

  test("a second message in the same turn (same prompt_id, new text) gets the next part ID", () => {
    const pid = "f0000000-0000-4000-8000-0000000000cc";
    runHook(input({ prompt_id: pid, prompt: "first ask" }), { env: baseEnv(), now: NOW });
    runHook(input({ prompt_id: pid, prompt: "one more thing" }), { env: baseEnv(), now: NOW });
    runHook(input({ prompt_id: pid, prompt: "and a third" }), { env: baseEnv(), now: NOW });
    const got = entries(repo).filter((x) => ["first ask", "one more thing", "and a third"].includes(x.text));
    expect(got.map((x) => x.id)).toEqual([idFromPromptId(pid), idFromPromptId(pid, 1), idFromPromptId(pid, 2)]);
  });

  test("a long prompt repeated in the same session (a scheduled round) is logged once a day; short repeats stay", () => {
    const r = makeRepo("rounds", "---\nintent: on\n---\n");
    const opts = { env: baseEnv(), now: NOW };
    const round = `15-minute watch: ${"check the open issues. ".repeat(20)}`;
    const send = (n: number, prompt: string, session = SESSION, now = NOW) =>
      runHook(input({ cwd: r, prompt, session_id: session, prompt_id: `f0000000-0000-4000-8000-0000000001${n}` }), { ...opts, now }).status;
    expect(send(10, round)).toBe("written");
    expect(send(11, round)).toBe("skip:repeated");
    expect(send(12, round, "99999999-2222-4333-8444-555555555555")).toBe("written");
    expect(send(13, round, SESSION, new Date(2026, 11, 9, 0, 5, 0))).toBe("written");
    expect(send(14, "push")).toBe("written");
    expect(send(15, "push")).toBe("written");
    expect(send(16, "x".repeat(299))).toBe("written");
    expect(send(17, "x".repeat(299))).toBe("written");
  });

  test("messages from other sessions and app notices are skipped", () => {
    const r = makeRepo("untyped", "---\nintent: on\n---\n");
    for (const prompt of ['<cross-session-message from="x">\nhi\n</cross-session-message>', "[Cross-session idle notice] x is idle"])
      expect(runHook(input({ cwd: r, prompt }), { env: baseEnv(), now: NOW }).status).toBe("skip:injected");
  });

  test("missing prompt_id falls back to a content hash, distinct per occurrence", () => {
    const tr = join(tmp, "tr.jsonl");
    const line = (uuid: string) =>
      JSON.stringify({ type: "user", userType: "external", sessionId: SESSION, uuid, message: { role: "user", content: "again please" } });
    writeFileSync(tr, `${line("u1")}\n`);
    const a = runHook(input({ prompt_id: undefined, prompt: "again please", transcript_path: tr }), { env: baseEnv(), now: NOW });
    const b = runHook(input({ prompt_id: undefined, prompt: "again please", transcript_path: join(tmp, "none.jsonl") }), {
      env: baseEnv(),
      now: NOW,
    });
    expect(a.status).toBe("written");
    expect(a.id).toMatch(/^[0-9a-f]{12}$/);
    expect(a.id).not.toBe(b.id!); // one earlier identical prompt in the transcript → occurrence 1
  });
});

describe("hygiene", () => {
  test("injected and empty prompts are skipped", () => {
    for (const prompt of ["", "   \n", "<task-notification>done</task-notification>", "<system-reminder>x</system-reminder>", '<agent-message from="a1">\nreport\n</agent-message>']) {
      expect(runHook(input({ prompt }), { env: baseEnv(), now: NOW }).status).toBe("skip:injected");
    }
  });

  test("noise fixture: harness blocks, agent hand-backs and the canned commit prompt are not logged", () => {
    const noise = readFileSync(join(FIX, "transcript-noise.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
    const prompt = (starts: string): string => noise.find((o) => (o.message.content as string).startsWith(starts)).message.content;
    const hook = (p: string, n: number) =>
      runHook(input({ prompt_id: `f0000000-0000-4000-8000-00000000020${n}`, prompt: p }), { env: baseEnv(), now: NOW });

    expect(hook(prompt("<cu_window_hints>"), 1).status).toBe("skip:injected");
    expect(hook(prompt("<agent-message from="), 2).status).toBe("skip:injected");
    expect(hook(prompt("Another Claude session sent a message:"), 3).status).toBe("skip:injected");
    expect(hook(prompt("Commit the working tree changes with a sensible message."), 4).status).toBe("skip:injected");

    // typed text with a harness block appended: the text is logged, the block is not
    const mixed = hook(prompt("check @sql"), 5);
    expect(mixed.status).toBe("written");
    expect(entries(repo).find((x) => x.id === mixed.id)?.text).toBe("check @sql — challenge.sql");

    // a checksum argument is logged as typed
    const sha = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
    const cmd = hook(`/auto-mode-setup --expect-sha256 ${sha} --apply-file "/tmp/p.json"`, 6);
    expect(entries(repo).find((x) => x.id === cmd.id)?.text).toBe(`/auto-mode-setup --expect-sha256 ${sha} --apply-file "/tmp/p.json"`);
  });

  test("slash command is recorded as its command line", () => {
    runHook(input({ prompt_id: "f0000000-0000-4000-8000-0000000000cc", prompt: "/sync-transcripts" }), { env: baseEnv(), now: NOW });
    expect(entries(repo).some((x) => x.text === "/sync-transcripts")).toBe(true);
  });

  test("paste collapse and redaction applied", () => {
    const big = `see this:\n${"x".repeat(2000)}`;
    runHook(input({ prompt_id: "f0000000-0000-4000-8000-0000000000dd", prompt: big }), { env: baseEnv(), now: NOW });
    const key = `sk-${"A1b2C3d4".repeat(4)}`;
    runHook(input({ prompt_id: "f0000000-0000-4000-8000-0000000000ee", prompt: `use ${key} and commit 3f9a1c2` }), {
      env: baseEnv(),
      now: NOW,
    });
    const all = readFileSync(dayFile(repo), "utf8");
    expect(all).toContain("chars pasted]");
    expect(all).not.toContain("x".repeat(400));
    expect(all).not.toContain(key);
    expect(all).toContain("use [REDACTED] and commit 3f9a1c2");
  });

  test("### and code fences survive parseEntries", () => {
    const tricky = "### not a heading\n```ts\nconst a = 1;\n```\n<!-- id:000000000000 src:x -->";
    runHook(input({ prompt_id: "f0000000-0000-4000-8000-0000000000ff", prompt: tricky }), { env: baseEnv(), now: NOW });
    runHook(input({ prompt_id: "f0000000-0000-4000-8000-000000000100", prompt: "after tricky" }), { env: baseEnv(), now: NOW });
    const es = entries(repo);
    expect(es.find((x) => x.id === idFromPromptId("f0000000-0000-4000-8000-0000000000ff"))?.text).toBe(tricky);
    expect(es.find((x) => x.id === idFromPromptId("f0000000-0000-4000-8000-000000000100"))?.text).toBe("after tricky");
  });
});

describe("headless detection", () => {
  test("CLAUDE_CODE_SESSION_ATTENDED=0 is headless", () => {
    expect(isHeadless({ CLAUDE_CODE_SESSION_ATTENDED: "0", CLAUDE_CODE_ENTRYPOINT: "claude-desktop" })).toBe(true);
  });
  test("sdk-* entrypoint without the attended flag is headless", () => {
    expect(isHeadless({ CLAUDE_CODE_ENTRYPOINT: "sdk-cli" })).toBe(true);
    expect(isHeadless({ CLAUDE_CODE_ENTRYPOINT: "sdk-ts" })).toBe(true);
  });
  test("interactive shapes are not headless", () => {
    expect(isHeadless({})).toBe(false);
    expect(isHeadless({ CLAUDE_CODE_ENTRYPOINT: "cli" })).toBe(false);
    expect(isHeadless({ CLAUDE_CODE_ENTRYPOINT: "claude-desktop", CLAUDE_CODE_SESSION_ATTENDED: "1" })).toBe(false);
    expect(isHeadless({ CLAUDE_CODE_ENTRYPOINT: "sdk-cli", CLAUDE_CODE_SESSION_ATTENDED: "1" })).toBe(false);
  });
  test("headless prompt is not logged", () => {
    const r = runHook(input({ prompt_id: "f0000000-0000-4000-8000-000000000101", prompt: "headless" }), {
      env: baseEnv({ CLAUDE_CODE_SESSION_ATTENDED: "0" }),
      now: NOW,
    });
    expect(r.status).toBe("skip:headless");
    expect(entries(repo).some((x) => x.text === "headless")).toBe(false);
  });
});

describe("process", () => {
  test("fixture stdin through the real process: exit 0, silent, appended", () => {
    const fx = JSON.parse(readFileSync(join(FIX, "hook-stdin.json"), "utf8"));
    const r = spawnHook(JSON.stringify({ ...fx, cwd: repo, prompt: "via process" }));
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("");
    const today = dayFilePath(repo, "log/intent", new Date(), HOST);
    expect(parseEntries(readFileSync(today, "utf8")).some((x) => x.text === "via process")).toBe(true);
  });

  test("malformed stdin: exit 0, nothing on stdout, a line in the error log", () => {
    const before = existsSync(errLog) ? readFileSync(errLog, "utf8") : "";
    const r = spawnHook("{not json");
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("");
    const after = readFileSync(errLog, "utf8");
    expect(after.length).toBeGreaterThan(before.length);
    expect(after.slice(before.length)).toMatch(/^\S+ .*\n$/);
  });

  test("write failure is logged, still exit 0", () => {
    const ro = makeRepo("ro", "---\nintent: on\nlog_dir: /dev/null/nope\n---\n");
    const before = existsSync(errLog) ? readFileSync(errLog, "utf8").length : 0;
    const r = spawnHook(JSON.stringify(input({ cwd: ro, prompt: "cannot write" })));
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("");
    expect(readFileSync(errLog, "utf8").slice(before)).toContain("/dev/null/nope");
  });

  test("time budget: median of 20 runs ≤ 50 ms", () => {
    const stdin = JSON.stringify(input({ prompt: "timing run" }));
    spawnHook(stdin); // warm the fs cache
    const times: number[] = [];
    for (let i = 0; i < 20; i++) times.push(spawnHook(stdin).ms);
    times.sort((a, b) => a - b);
    const median = (times[9]! + times[10]!) / 2;
    console.log(`hook median ${median.toFixed(1)} ms (min ${times[0]!.toFixed(1)}, max ${times[19]!.toFixed(1)})`);
    expect(median).toBeLessThanOrEqual(50);
  });
});
