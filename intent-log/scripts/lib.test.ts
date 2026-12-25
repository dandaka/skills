import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_LOG_DIR,
  appendEntry,
  cleanPrompt,
  collapsePastes,
  contentText,
  createPromptExtractor,
  dayFilePath,
  entryId,
  findGitRoot,
  formatEntry,
  idFromContent,
  idFromPromptId,
  isHumanTurnMeta,
  isInjectedPrompt,
  listDayIds,
  localDate,
  localTime,
  mapRepo,
  parseEntries,
  parseFrontmatter,
  promptFromTranscriptLine,
  readBranch,
  readConfig,
  readContextMeta,
  redactSecrets,
  reduceSlashCommand,
  shortHostname,
  slashCommandName,
  stripInjectedBlocks,
  stripWorktreeSuffix,
} from "./lib.ts";

const FIX = join(import.meta.dir, "fixtures");
/** Prompts that reach the session as if typed, but were written by the app or another session. */
const UNTYPED = [
  '<cross-session-message from="uds:/tmp/a.sock" from-name="Other">\nPlease rerun the check.\n</cross-session-message>',
  'Another Claude session sent a message:\n<cross-session-message from="x">\nhi\n</cross-session-message>',
  '[Cross-session idle notice] "Other", which you asked to be notified about, is idle now.',
  "Claude Code was restarted on the remote host while you were working. Commands that you started may still be running.",
  "Background (from the session that started this one):\nWe are splitting two tools.",
  "Task (from the session that started this one):\nBackground (from the session that started this one):\nWe are splitting.",
];
const readJsonl = (f: string) =>
  readFileSync(join(FIX, f), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

let tmp: string;
beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "intent-lib-"));
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

// ---------------------------------------------------------------- IDs
describe("entry ID", () => {
  test("is 12 lowercase hex chars", () => {
    expect(idFromPromptId("f0000000-0000-4000-8000-000000000001")).toMatch(/^[0-9a-f]{12}$/);
    expect(idFromContent("s", "hello", 0)).toMatch(/^[0-9a-f]{12}$/);
  });

  test("prefers promptId; ignores text and session when promptId is present", () => {
    const a = entryId({ promptId: "p1", sessionId: "s1", text: "/probe alpha" });
    const b = entryId({ promptId: "p1", sessionId: "s2", text: "<command-name>/probe</command-name>" });
    expect(a).toBe(b);
    expect(a).toBe(idFromPromptId("p1"));
  });

  test("falls back to session + text + occurrence", () => {
    const a = entryId({ sessionId: "s1", text: "again", occurrence: 0 });
    const b = entryId({ sessionId: "s1", text: "again", occurrence: 1 });
    expect(a).not.toBe(b);
    expect(entryId({ sessionId: "s1", text: "again" })).toBe(a);
    expect(entryId({ promptId: null, sessionId: "s1", text: "again", occurrence: 0 })).toBe(a);
  });

  test("hook stdin and the transcript line for the same prompt yield the same ID", () => {
    const hook = JSON.parse(readFileSync(join(FIX, "hook-stdin.json"), "utf8"));
    const first = promptFromTranscriptLine(readJsonl("transcript-new.jsonl")[0])!;
    const fromHook = entryId({ promptId: hook.prompt_id, sessionId: hook.session_id, text: cleanPrompt(hook.prompt)! });
    expect(first.id).toBe(fromHook);
  });

  test("a prompt repeated in one session yields two IDs", () => {
    const got = readJsonl("transcript-new.jsonl").map((l) => promptFromTranscriptLine(l)).filter(Boolean);
    const rerun = got.filter((p) => p!.text === "run the tests again");
    expect(rerun.length).toBe(2);
    expect(rerun[0]!.id).not.toBe(rerun[1]!.id);
  });
});

// ---------------------------------------------------------------- hygiene
describe("redaction", () => {
  test("removes known key shapes", () => {
    const cases = [
      "sk-ant-api03-FAKEfakeFAKEfake0123456789abcdef",
      "sk-proj-abcdEFGH1234ijklMNOP5678",
      "ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789",
      "github_pat_11ABCDEFG0123456789_abcdefghijklmnop",
      "xoxb-1234567890-abcdefghijkl",
      "xoxp-1234567890-1234567890-abcdefABCDEF",
      "AKIAABCDEFGHIJKLMNOP",
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk",
      "sk_live_abcdefghij0123456789",
      "AIza" + "SyA-abcdefghijklmnopqrstuvwxyz01234", // split so secret scanners skip this fake fixture
    ];
    for (const c of cases) {
      const out = redactSecrets(`token here: ${c} end`);
      expect(out).not.toContain(c);
      expect(out).toContain("[REDACTED]");
    }
  });

  test("redacts the shapes missed in the bracos backfill (retro 2026-12-10)", () => {
    // Fake fixtures with the same shapes, split so secret scanners skip them.
    const accessKeyId = "J1P5Q" + "C4RY3R10K9C1FLM";
    expect(redactSecrets(`access\n${accessKeyId}\nsecret`)).toBe("access\n[REDACTED]\nsecret");
    const enrollment = "bbde_" + "zTjghBLzEjMvLopLhRfUXdUIjyKZedTemueoTUSuMjce";
    expect(redactSecrets(`curl -H 'X-BB-Enrollment: ${enrollment}' https://x.example/install`)).toBe(
      "curl -H 'X-BB-Enrollment: [REDACTED]' https://x.example/install",
    );
    expect(redactSecrets(`token ${enrollment} x`)).toBe("token [REDACTED] x");
    const prefixed = "apikey_" + "2503afbe64d11164f88843280070a8102e6";
    expect(redactSecrets(`key ${prefixed}_rest`)).not.toContain("2503afbe");
    // Plain words and ordinary identifiers survive.
    for (const k of ["SOMETHINGLIKEALLCAPS20", "issue_number_with_a_long_snake_case_name_here", "HTTPSERVERCONFIG2026A"])
      expect(redactSecrets(`see ${k} now`)).toBe(`see ${k} now`);
  });

  test("redacts the shapes missed in the ac-os backfill (retro 2026-12-16)", () => {
    // Fake fixtures with the real shapes: bank details, a phone number, an OAuth callback.
    const bank = [
      "Número de conta: 9876" + "54321098",
      "Número de roteamento para transferências bancárias: ABCD" + "US31",
      "SWIFT/BIC: ABCD" + "US31",
      "BIC do intermediário: WXYZ" + "DEFX",
      "Account number: 12 3456 7890",
      "IBAN: PT50 0002 0123 1234 5678 9015 4",
    ].join("\n");
    const out = redactSecrets(bank);
    for (const s of ["987654321098", "ABCDUS31", "WXYZDEFX", "3456 7890", "PT50 0002"]) expect(out).not.toContain(s);
    expect(out).toContain("Número de conta: [REDACTED]");
    expect(out).toContain("SWIFT/BIC: [REDACTED]\n");
    expect(redactSecrets("call me at +351 912 345 678 tomorrow")).toBe("call me at [REDACTED] tomorrow");
    expect(redactSecrets("+351912345678")).toBe("[REDACTED]");
    const oauth = "http://localhost:8976/oauth/callback?code=cfoac_" + "SpLosmV3sMLa.C_vJ450&scope=account%3Aread&state=LklpYw9EEi85";
    expect(redactSecrets(oauth)).toBe(
      "http://localhost:8976/oauth/callback?code=[REDACTED]&scope=account%3Aread&state=[REDACTED]",
    );
    // Ordinary text around banking words, dates, versions and amounts survives.
    for (const k of [
      "Conta aberta 30 de junho de 2025",
      "the account page shows 3 invoices",
      "bump to 0.45.21 then +2 days",
      "client price — 2.4× cost, $10,000–13,000",
      "https://docs.google.com/document/d/1eQJLG3NipUCDc4bx6v/edit?tab=t.0#heading=h.ly1868u91ke9",
    ])
      expect(redactSecrets(k)).toBe(k);
  });

  test("redacts password= and similar assignments", () => {
    expect(redactSecrets("db password=hunter2pass ok")).toBe("db password=[REDACTED] ok");
    expect(redactSecrets('PASSWORD: "s3cret value"')).toBe("PASSWORD: [REDACTED]");
    expect(redactSecrets("api_key=abc123")).toBe("api_key=[REDACTED]");
  });

  test("redacts long hex (41+) and mixed base64 runs (40+)", () => {
    const hex64 = "a".repeat(8) + "0123456789abcdef".repeat(3) + "deadbeef0123456789";
    expect(redactSecrets(`sum ${hex64}`)).toBe("sum [REDACTED]");
    const b64 = "Zm9vYmFyQmF6UXV4MTIzNDU2Nzg5MEFCQ0RFRkdISUpL";
    expect(redactSecrets(`secret ${b64} x`)).toBe("secret [REDACTED] x");
    expect(redactSecrets("-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----")).toBe(
      "[REDACTED]",
    );
  });

  test("keeps git SHAs, UUIDs, URLs and ordinary paths/identifiers", () => {
    const keep = [
      "0123456789abcdef0123456789abcdef01234567",
      "fd38f13",
      "48c0be06-c552-4eb5-8d97-431057ea82e5",
      "https://github.com/example/repo/blob/0123456789abcdef0123456789abcdef01234567/src/VeryLongFileNameWithCaps2And3.ts",
      "/home/user/projects/some-repo/.claude/worktrees/feature-branch-name/src/index.ts",
      "intent-log-system-with-a-really-long-kebab-case-file-name.md",
      "file-48c0be06-c552-4eb5-8d97-431057ea82e5-48c0be06-c552-4eb5-8d97-431057ea82e5.jsonl",
    ];
    for (const k of keep) expect(redactSecrets(`see ${k} now`)).toBe(`see ${k} now`);
  });
});

describe("paste collapsing", () => {
  test("collapses <pasted_content> blocks to 300 chars + marker", () => {
    const body = "x".repeat(900);
    const out = collapsePastes(`before\n<pasted_content id="1">${body}</pasted_content id="1">\nafter`);
    expect(out).toContain("before");
    expect(out).toContain("after");
    expect(out).toContain("x".repeat(300) + " [… 900 chars pasted]");
    expect(out).not.toContain("x".repeat(301));
    expect(out).not.toContain("pasted_content");
  });

  test("handles several blocks and an unclosed block", () => {
    const out = collapsePastes(`<pasted_content id="1">a</pasted_content id="1"> and <pasted_content id="2">${"b".repeat(400)}`);
    expect(out).toContain("a and ");
    expect(out).toContain("[… 400 chars pasted]");
  });

  test("collapses any text over 1,500 chars", () => {
    const long = "y".repeat(2000);
    expect(collapsePastes(long)).toBe("y".repeat(300) + "\n[… 2000 chars pasted]");
    expect(collapsePastes("y".repeat(1500))).toBe("y".repeat(1500));
  });
});

describe("injected turns and slash commands", () => {
  test("detects harness-injected prompts", () => {
    for (const t of [
      "",
      "   \n ",
      "<task-notification>\n<task-id>x</task-id>\n</task-notification>",
      "<side-sessions-event>{}</side-sessions-event>",
      "<ci-monitor-event>{}</ci-monitor-event>",
      "<system-reminder>only this</system-reminder>",
      "<system-reminder>a</system-reminder>\n<side-sessions-event>{}</side-sessions-event>",
      "<local-command-stdout>Set model</local-command-stdout>",
      "<local-command-caveat>Caveat</local-command-caveat>",
      "<create-pr-command>\nCreate a pull request\n</create-pr-command>",
      "[Request interrupted by user]",
      "[Request interrupted by user for tool use]",
      "This session is being continued from a previous conversation that ran out of context.",
    ])
      expect(isInjectedPrompt(t)).toBe(true);
    expect(isInjectedPrompt("please fix <task-notification> parsing")).toBe(false);
    expect(isInjectedPrompt("<system-reminder>x</system-reminder>\nreal text")).toBe(false);
  });

  test("strips injected blocks but keeps the typed text", () => {
    expect(stripInjectedBlocks("<system-reminder>\nctx\n</system-reminder>\nhello")).toBe("hello");
    expect(stripInjectedBlocks('<artifact-view-context artifact="x">\nviewing\n</artifact-view-context>\nMake it red')).toBe(
      "Make it red",
    );
  });

  test("reduces slash commands to the command line", () => {
    expect(reduceSlashCommand("<command-message>sync</command-message>\n<command-name>/sync</command-name>")).toBe("/sync");
    expect(
      reduceSlashCommand(
        "<command-message>r</command-message>\n<command-name>/r</command-name>\n<command-args>a b\nc</command-args>",
      ),
    ).toBe("/r a b\nc");
    expect(reduceSlashCommand("<command-name>/model</command-name>\n  <command-message>model</command-message>\n  <command-args>haiku</command-args>")).toBe("/model haiku");
    expect(reduceSlashCommand("<command-name>review</command-name>")).toBe("/review");
    expect(reduceSlashCommand("<bash-input>git status</bash-input>\n<bash-stdout>clean</bash-stdout>")).toBe("!git status");
    expect(reduceSlashCommand("/probecmd alpha beta")).toBe("/probecmd alpha beta");
    expect(reduceSlashCommand("plain text")).toBe("plain text");
  });

  test("cleanPrompt runs the full pipeline", () => {
    expect(cleanPrompt("  hello  ")).toBe("hello");
    expect(cleanPrompt("<task-notification>x</task-notification>")).toBeNull();
    expect(cleanPrompt("key ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")).toBe("key [REDACTED]");
    expect(cleanPrompt("a\r\nb")).toBe("a\nb");
  });
});

// ---------------------------------------------------------------- transcript filter
describe("transcript filter (current shape)", () => {
  const lines = readJsonl("transcript-new.jsonl");
  const kept = lines.map((l) => promptFromTranscriptLine(l)).filter(Boolean).map((p) => p!.text);

  test("keeps only genuine human turns, cleaned", () => {
    expect(kept).toEqual([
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
      "Focus on error handling first", // same uuid written twice; deduped by ID below
    ]);
  });

  test("extractor: lines sharing a promptId get distinct IDs; a copied line keeps its ID", () => {
    const extract = createPromptExtractor();
    const got = lines.map((l) => extract(l)).filter(Boolean);
    const review = got.filter((p) => p!.promptId === got.find((q) => q!.text.startsWith("/review"))!.promptId);
    expect(review.length).toBe(3);
    expect(review[0]!.id).toBe(idFromPromptId(review[0]!.promptId!)); // part 0 = what the hook writes
    expect(review[1]!.id).toBe(idFromPromptId(review[0]!.promptId!, 1));
    expect(review[2]!.id).toBe(review[1]!.id);
    expect(new Set(got.map((p) => p!.id)).size).toBe(got.length - 1);
  });

  test("extractor: content fallback counts occurrences per session and text", () => {
    const extract = createPromptExtractor();
    const base = { type: "user", userType: "external", sessionId: "s1", timestamp: "2026-01-01T00:00:00Z" };
    const a = extract({ ...base, uuid: "u1", message: { content: "same" } })!;
    const b = extract({ ...base, uuid: "u2", message: { content: "same" } })!;
    const a2 = extract({ ...base, uuid: "u1", message: { content: "same" } })!;
    expect(a.id).toBe(idFromContent("s1", "same", 0));
    expect(b.id).toBe(idFromContent("s1", "same", 1));
    expect(a2.id).toBe(a.id);
  });

  test("pasted block is collapsed", () => {
    const paste = kept.find((t) => t.startsWith("Look at this log"))!;
    expect(paste).toContain("chars pasted]");
    expect(paste.endsWith("why does it fail?")).toBe(true);
    expect(paste.length).toBeLessThan(500);
  });

  test("carries timestamp, cwd, branch, session and promptId", () => {
    const p = promptFromTranscriptLine(lines[0])!;
    expect(p.sessionId).toBe("11111111-2222-4333-8444-555555555555");
    expect(p.promptId).toBe("f0000000-0000-4000-8000-000000000001");
    expect(p.cwd).toBe("/home/user/projects/demo");
    expect(p.gitBranch).toBe("main");
    expect(p.timestamp).toMatch(/^2026-11-20T/);
  });

  test("isHumanTurnMeta rejects sidechain, meta, compact, non-human origins", () => {
    const base = { type: "user", userType: "external", message: { content: "x" } };
    expect(isHumanTurnMeta(base)).toBe(true);
    expect(isHumanTurnMeta({ ...base, isSidechain: true })).toBe(false);
    expect(isHumanTurnMeta({ ...base, isMeta: true })).toBe(false);
    expect(isHumanTurnMeta({ ...base, isCompactSummary: true })).toBe(false);
    expect(isHumanTurnMeta({ ...base, origin: { kind: "task-notification" } })).toBe(false);
    expect(isHumanTurnMeta({ ...base, origin: { kind: "human" }, turnOrigin: "human" })).toBe(true);
    expect(isHumanTurnMeta({ ...base, turnOrigin: "sdk" })).toBe(false);
    expect(isHumanTurnMeta({ ...base, promptSource: "system" })).toBe(false);
    expect(isHumanTurnMeta({ ...base, type: "assistant" })).toBe(false);
    expect(isHumanTurnMeta({ ...base, userType: "internal" })).toBe(false);
  });

  test("contentText drops tool results and keeps text parts", () => {
    expect(contentText("a")).toBe("a");
    expect(contentText([{ type: "tool_result", content: "x" }])).toBeNull();
    expect(contentText([{ type: "image" }, { type: "text", text: "b" }, { type: "text", text: "c" }])).toBe("b\nc");
    expect(contentText(undefined)).toBeNull();
  });
});

describe("transcript filter (old shape, no origin fields)", () => {
  const got = readJsonl("transcript-old.jsonl").map((l) => promptFromTranscriptLine(l)).filter(Boolean);

  test("falls back to content filters", () => {
    expect(got.map((p) => p!.text)).toEqual(["Rename the config loader", "/model haiku", "Plain prompt with no promptId"]);
  });

  test("lines without promptId get a content-based ID", () => {
    const last = got[2]!;
    expect(last.promptId).toBeUndefined();
    expect(last.id).toBe(idFromContent(last.sessionId, last.rawText, 0));
  });
});

// One record per thing that slipped into the first real log; see fixtures/transcript-noise.jsonl.
describe("transcript filter (noise fixture: only what the user typed)", () => {
  const lines = readJsonl("transcript-noise.jsonl");
  const SHA = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
  const textOf = (o: { message: { content: string } }) => o.message.content;
  const kept = (pick: (raw: string) => boolean) =>
    lines.filter((l) => pick(textOf(l))).map((l) => promptFromTranscriptLine(l)?.text ?? null);

  test("keeps exactly the typed prompts", () => {
    expect(lines.map((l) => promptFromTranscriptLine(l)).filter(Boolean).map((p) => p!.text)).toEqual([
      "/home/user/projects/demo/docs/HANDOFF.md",
      "check @sql — challenge.sql",
      "Commit the working tree changes with a sensible message. Then push.",
      `/auto-mode-setup --expect-sha256 ${SHA} --apply-file "/tmp/ccd-auto-mode/proposal.json"`,
    ]);
  });

  test("1. non-interactive runs (claude -p / Agent SDK) are dropped by their metadata", () => {
    const pipeline = lines.filter((l) => textOf(l).startsWith("You are "));
    expect(pipeline.length).toBe(3);
    for (const l of pipeline) {
      expect(isHumanTurnMeta(l)).toBe(false);
      expect(cleanPrompt(textOf(l))).not.toBeNull(); // nothing in the text gives them away
    }
    // old CLI inside a desktop session: sdk prompt, permissionMode stamped, no origin
    expect(pipeline[0]).toMatchObject({ entrypoint: "claude-desktop", promptSource: "sdk", permissionMode: "bypassPermissions" });
    expect(pipeline[0].origin ?? pipeline[0].turnOrigin).toBeUndefined();
    expect(pipeline[1].entrypoint).toBe("sdk-cli");
    expect(pipeline[2].turnOrigin).toBe("sdk");
    // the same old CLI, typed by the user: no origin and no permissionMode → kept
    const typed = lines.find((l) => textOf(l).endsWith("HANDOFF.md"));
    expect(typed.origin ?? typed.permissionMode).toBeUndefined();
    expect(isHumanTurnMeta(typed)).toBe(true);
    // an sdk-sourced prompt with a human origin is kept whatever the permission mode
    expect(isHumanTurnMeta({ ...pipeline[0], origin: { kind: "human" } })).toBe(true);
  });

  test("2. a harness block is stripped; a prompt that is only the block is dropped", () => {
    expect(kept((t) => t.includes("<cu_window_hints>"))).toEqual(["check @sql — challenge.sql", null]);
    expect(isInjectedPrompt("<cu_window_hints>The user is pointing at: window x</cu_window_hints>")).toBe(true);
  });

  test("3. subagent <agent-message> hand-backs are dropped", () => {
    expect(kept((t) => t.includes("<agent-message"))).toEqual([null, null]);
    for (const l of lines.filter((l) => textOf(l).includes("<agent-message"))) expect(cleanPrompt(textOf(l))).toBeNull();
    expect(isInjectedPrompt("why did the <agent-message> block get logged?")).toBe(false);
  });

  test("3b. messages from other sessions, app notices and parent-session briefs are dropped", () => {
    for (const t of UNTYPED) expect(cleanPrompt(t)).toBeNull();
    for (const t of [
      "why was the <cross-session-message> block logged?",
      "I got a [Cross-session idle notice] again, turn it off",
      "it says Claude Code was restarted on the remote host while you were working. what now?",
      "add Background (from the session that started this one): to the brief",
    ])
      expect(cleanPrompt(t)).toBe(t);
  });

  test("4. the desktop app's canned commit prompt is dropped, only on an exact match", () => {
    expect(kept((t) => t.startsWith("Commit the working tree"))).toEqual([
      null,
      "Commit the working tree changes with a sensible message. Then push.",
    ]);
    expect(cleanPrompt("  Commit the working tree changes with a sensible message.\n")).toBeNull();
    expect(cleanPrompt("commit the working tree changes with a sensible message")).not.toBeNull();
  });

  test("5. the value of a checksum flag is not redacted", () => {
    expect(kept((t) => t.includes("expect-sha256"))[0]).toContain(`--expect-sha256 ${SHA} `);
    expect(redactSecrets(`run --sha256=${SHA}`)).toBe(`run --sha256=${SHA}`);
    expect(redactSecrets(`run --checksum "${SHA}"`)).toBe(`run --checksum "${SHA}"`);
    // the same hex anywhere else is still treated as a secret
    expect(redactSecrets(`token ${SHA}`)).toBe("token [REDACTED]");
    expect(redactSecrets(`--expect-sha256 ${SHA} --token ${SHA}`)).toBe(`--expect-sha256 ${SHA} --token [REDACTED]`);
  });
});

describe("slash command name", () => {
  test("a command is one token; an absolute path is not a command", () => {
    expect(slashCommandName("/sync-transcripts")).toBe("/sync-transcripts");
    expect(slashCommandName("/deep-research compare queue libraries")).toBe("/deep-research");
    expect(slashCommandName("/context-mode:ctx-stats")).toBe("/context-mode:ctx-stats");
    expect(slashCommandName("/model\nhaiku")).toBe("/model");
    expect(slashCommandName("/Users/me/projects/demo/docs/HANDOFF.md")).toBeNull();
    expect(slashCommandName("/home/user/notes.md read this and continue")).toBeNull();
    expect(slashCommandName("/ 2 is half")).toBeNull();
    expect(slashCommandName("see /sync-transcripts")).toBeNull();
  });
});

// ---------------------------------------------------------------- repo mapping
describe("repo mapping", () => {
  let main: string, wtInside: string, wtOutside: string, sub: string;
  beforeAll(() => {
    main = join(tmp, "repos", "demo");
    mkdirSync(join(main, ".git", "worktrees", "inside"), { recursive: true });
    mkdirSync(join(main, ".git", "worktrees", "outside"), { recursive: true });
    writeFileSync(join(main, ".git", "HEAD"), "ref: refs/heads/main\n");
    sub = join(main, "src", "deep");
    mkdirSync(sub, { recursive: true });

    wtInside = join(main, ".claude", "worktrees", "inside");
    mkdirSync(join(wtInside, "pkg"), { recursive: true });
    writeFileSync(join(wtInside, ".git"), `gitdir: ${join(main, ".git", "worktrees", "inside")}\n`);
    writeFileSync(join(main, ".git", "worktrees", "inside", "commondir"), "../..\n");
    writeFileSync(join(main, ".git", "worktrees", "inside", "HEAD"), "ref: refs/heads/feature/x\n");

    wtOutside = join(tmp, "repos", "demo-wt");
    mkdirSync(wtOutside, { recursive: true });
    // relative gitdir pointer, as written with worktree.useRelativePaths
    writeFileSync(join(wtOutside, ".git"), "gitdir: ../demo/.git/worktrees/outside\n");
    writeFileSync(join(main, ".git", "worktrees", "outside", "commondir"), "../..\n");
    writeFileSync(join(main, ".git", "worktrees", "outside", "HEAD"), "0123456789abcdef0123456789abcdef01234567\n");
  });

  test("walks up to the .git directory", () => {
    const r = findGitRoot(sub);
    expect(r).toEqual({ kind: "repo", root: main, via: "git", gitDir: join(main, ".git") });
  });

  test("follows a worktree .git file back to the main repo", () => {
    const r = findGitRoot(join(wtInside, "pkg"));
    expect(r.kind).toBe("repo");
    if (r.kind !== "repo") return;
    expect(r.root).toBe(main);
    expect(r.via).toBe("worktree");
    if (r.via !== "worktree") return;
    expect(r.worktree).toBe(wtInside);
    expect(r.gitDir).toBe(join(main, ".git", "worktrees", "inside"));
  });

  test("resolves a relative gitdir for a worktree outside the repo", () => {
    const r = findGitRoot(wtOutside);
    expect(r.kind === "repo" && r.root).toBe(main);
  });

  test("returns unmapped when no .git is found", () => {
    const lonely = join(tmp, "nowhere", "x");
    mkdirSync(lonely, { recursive: true });
    expect(findGitRoot(lonely, tmp)).toEqual({ kind: "unmapped", cwd: lonely });
  });

  test("reads the branch from HEAD (worktree and detached)", () => {
    expect(readBranch(join(main, ".git"))).toBe("main");
    expect(readBranch(join(main, ".git", "worktrees", "inside"))).toBe("feature/x");
    expect(readBranch(join(main, ".git", "worktrees", "outside"))).toBe("0123456");
    expect(readBranch(join(tmp, "missing"))).toBeNull();
  });

  test("strips a .claude/worktrees/<name> suffix", () => {
    expect(stripWorktreeSuffix("/r/demo/.claude/worktrees/foo")).toBe("/r/demo");
    expect(stripWorktreeSuffix("/r/demo/.claude/worktrees/foo/src/a")).toBe("/r/demo");
    expect(stripWorktreeSuffix("/r/demo/src")).toBe("/r/demo/src");
  });

  test("mapRepo: live path uses git, dead path uses known roots, else unmapped", () => {
    const known = [main + "/", join(tmp, "repos", "other")];
    expect(mapRepo(sub, known)).toMatchObject({ kind: "repo", root: main, via: "git" });
    expect(mapRepo(join(main, ".claude", "worktrees", "gone", "src"), known)).toEqual({
      kind: "repo",
      root: main,
      via: "fallback",
    });
    expect(mapRepo(join(main, "deleted", "dir"), known)).toEqual({ kind: "repo", root: main, via: "fallback" });
    expect(mapRepo("/definitely/not/here/.claude/worktrees/x", known)).toEqual({
      kind: "unmapped",
      cwd: "/definitely/not/here/.claude/worktrees/x",
    });
    // a known root that is a prefix by string only must not match
    expect(mapRepo(main + "-other/x", known).kind).toBe("unmapped");
  });
});

// ---------------------------------------------------------------- frontmatter & config
describe("CONTEXT.md frontmatter", () => {
  test("parses simple key: value pairs", () => {
    const fm = parseFrontmatter("---\nintent: on\nlog_dir: \"log/intent\"\nlast_retro: 2026-12-01 # comment\nupdated: '2026-12-08'\n---\n# Goal\n");
    expect(fm).toEqual({ intent: "on", log_dir: "log/intent", last_retro: "2026-12-01", updated: "2026-12-08" });
    expect(parseFrontmatter("# no frontmatter")).toBeNull();
    expect(parseFrontmatter("---\r\nintent: on\r\n---\r\n")).toEqual({ intent: "on" });
  });

  test("readContextMeta reports opt-in and defaults", () => {
    const r = join(tmp, "ctx-on");
    mkdirSync(r, { recursive: true });
    writeFileSync(join(r, "CONTEXT.md"), "---\nintent: on\nlast_retro: 2026-12-01\n---\n# Goal\n");
    expect(readContextMeta(r)).toMatchObject({ intent: true, logDir: DEFAULT_LOG_DIR, lastRetro: "2026-12-01" });

    const off = join(tmp, "ctx-off");
    mkdirSync(off, { recursive: true });
    writeFileSync(join(off, "CONTEXT.md"), "---\nintent: off\nlog_dir: notes/l2\n---\n");
    expect(readContextMeta(off)).toMatchObject({ intent: false, logDir: "notes/l2" });

    expect(readContextMeta(join(tmp, "no-such-repo"))).toBeNull();
  });
});

describe("config", () => {
  test("reads home and repos, expands ~, tolerates a missing file", () => {
    const p = join(tmp, "config.json");
    writeFileSync(p, JSON.stringify({ home: "~/kb", repos: ["~/kb/", "/srv/app"], host: "laptop" }));
    const c = readConfig(p);
    expect(c.home).toMatch(/\/kb$/);
    expect(c.home!.startsWith("~")).toBe(false);
    expect(c.repos.length).toBe(2);
    expect(c.repos[0]!.endsWith("/")).toBe(false);
    expect(c.repos[1]).toBe("/srv/app");
    expect(c.host).toBe("laptop");
    expect(readConfig(join(tmp, "missing.json"))).toEqual({ repos: [] });
  });
});

// ---------------------------------------------------------------- time, paths, format
describe("time and paths", () => {
  test("local date/time use the machine's local zone", () => {
    // bun test runs with TZ=UTC unless overridden; compute expectations the same way
    const d = new Date(2026, 11, 8, 4, 5, 6); // local
    expect(localDate(d)).toBe("2026-12-08");
    expect(localTime(d)).toBe("04:05:06");
    const utc = new Date("2026-12-31T23:30:00Z");
    const expected = `${utc.getFullYear()}-${String(utc.getMonth() + 1).padStart(2, "0")}-${String(utc.getDate()).padStart(2, "0")}`;
    expect(localDate(utc)).toBe(expected);
  });

  test("short hostname", () => {
    expect(shortHostname("My-Laptop.local")).toBe("my-laptop");
    expect(shortHostname("box_1.example.com")).toBe("box-1");
    expect(shortHostname("")).toBe("host");
  });

  test("per-host daily file path", () => {
    expect(dayFilePath("/r", "log/intent", "2026-12-08", "mbp")).toBe("/r/log/intent/2026/2026-12-08.mbp.md");
    expect(dayFilePath("/r", "/abs/l2", new Date(2026, 0, 2, 12), "h")).toBe("/abs/l2/2026/2026-01-02.h.md");
  });
});

describe("entry format and parse", () => {
  const text = "Fix the parser:\n### not a heading\n\n```ts\nconst x = 1;\n```\n<!-- id:000000000000 src:fake -->";
  const e = {
    date: new Date(2026, 11, 8, 14, 32, 7),
    id: "3f9a1c2b7d4e",
    sessionId: "1a2b3c4d-0000-4000-8000-000000000000",
    branch: "main",
    src: "hook",
    text,
  };

  test("formats heading, id comment and four-space body", () => {
    expect(formatEntry(e)).toBe(
      "### 14:32:07 · 3f9a1c2b7d4e · s:1a2b3c4d · main\n<!-- id:3f9a1c2b7d4e src:hook -->\n\n" +
        "    Fix the parser:\n    ### not a heading\n\n    ```ts\n    const x = 1;\n    ```\n    <!-- id:000000000000 src:fake -->\n\n",
    );
    expect(formatEntry({ ...e, branch: null }).split("\n")[0]).toBe("### 14:32:07 · 3f9a1c2b7d4e · s:1a2b3c4d");
  });

  test("rejects empty text and bad IDs", () => {
    expect(() => formatEntry({ ...e, text: "  " })).toThrow();
    expect(() => formatEntry({ ...e, id: "XYZ" })).toThrow();
  });

  test("round-trips through parseEntries, even with ### and fences in the body", () => {
    const md = formatEntry(e) + formatEntry({ ...e, id: "aaaaaaaaaaaa", branch: undefined, src: "export", text: "second" });
    const got = parseEntries(md);
    expect(got.length).toBe(2);
    expect(got[0]).toMatchObject({ time: "14:32:07", id: "3f9a1c2b7d4e", session: "1a2b3c4d", branch: "main", src: "hook", text });
    expect(got[0]!.heading).toBe("14:32:07 · 3f9a1c2b7d4e · s:1a2b3c4d · main");
    expect(got[1]).toMatchObject({ id: "aaaaaaaaaaaa", branch: undefined, src: "export", text: "second" });
  });
});

describe("append and day IDs", () => {
  test("appendEntry creates dirs and appends", () => {
    const f = join(tmp, "app", "log", "intent", "2026", "2026-12-08.h1.md");
    appendEntry(f, "one\n");
    appendEntry(f, "two\n");
    expect(readFileSync(f, "utf8")).toBe("one\ntwo\n");
  });

  test("concurrent appends from many processes never interleave", async () => {
    const f = join(tmp, "conc", "day.md");
    const lib = join(import.meta.dir, "lib.ts");
    const procs = Array.from({ length: 8 }, (_, i) =>
      Bun.spawn(
        [
          process.execPath,
          "-e",
          `const { appendEntry, formatEntry } = await import(${JSON.stringify(lib)});
           for (let j = 0; j < 25; j++) appendEntry(${JSON.stringify(f)}, formatEntry({ date: new Date(), id: ((${i} * 100 + j).toString(16)).padStart(12, "0"), sessionId: "s${i}", src: "hook", text: ${JSON.stringify("line\n".repeat(200))} + "end" }));`,
        ],
        { stdout: "ignore", stderr: "inherit" },
      ),
    );
    await Promise.all(procs.map((p) => p.exited));
    const parsed = parseEntries(readFileSync(f, "utf8"));
    expect(parsed.length).toBe(200);
    expect(new Set(parsed.map((p) => p.id)).size).toBe(200);
    for (const p of parsed) expect(p.text).toBe("line\n".repeat(200) + "end");
  });

  test("listDayIds collects IDs across all host files of that day only", () => {
    const repo = join(tmp, "ids");
    const mk = (day: string, host: string, id: string, text = "t") =>
      appendEntry(
        dayFilePath(repo, "log/intent", day, host),
        formatEntry({ date: new Date(2026, 11, 8, 9), id, sessionId: "s", src: "hook", text }),
      );
    // an ID-like comment inside a message body is indented, so it must not count
    mk("2026-12-08", "a", "111111111111", "quoting\n<!-- id:999999999999 src:hook -->");
    expect(readFileSync(dayFilePath(repo, "log/intent", "2026-12-08", "a"), "utf8")).toContain("999999999999");
    mk("2026-12-08", "b", "222222222222");
    mk("2026-12-09", "a", "333333333333");
    expect([...listDayIds(repo, "log/intent", "2026-12-08")].sort()).toEqual(["111111111111", "222222222222"]);
    expect(listDayIds(repo, "log/intent", "2025-01-01").size).toBe(0);
  });
});

describe("import cost", () => {
  test("lib.ts imports in well under the hook budget", async () => {
    const p = Bun.spawn([process.execPath, "-e", `const t=performance.now(); await import(${JSON.stringify(join(import.meta.dir, "lib.ts"))}); console.log(performance.now()-t)`], { stdout: "pipe" });
    const ms = Number((await new Response(p.stdout).text()).trim());
    expect(ms).toBeLessThan(15);
  });
});

describe("aliases", () => {
  test("old path maps to the current root, longest alias wins, others untouched", () => {
    const { applyAliases } = require("./lib.ts");
    const a = { "/p/old-name": "/p/new-name", "/p/old-name/sub": "/p/other" };
    expect(applyAliases("/p/old-name", a)).toBe("/p/new-name");
    expect(applyAliases("/p/old-name/src/x", a)).toBe("/p/new-name/src/x");
    expect(applyAliases("/p/old-name/sub/y", a)).toBe("/p/other/y");
    expect(applyAliases("/p/old-name-2", a)).toBe("/p/old-name-2");
    expect(applyAliases("/p/elsewhere")).toBe("/p/elsewhere");
  });
});
