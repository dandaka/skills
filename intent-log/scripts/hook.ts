#!/usr/bin/env bun
/**
 * intent — L2 capture hook (Claude Code `UserPromptSubmit`).
 *
 * Reads the hook JSON on stdin and, only if the cwd's repo has `CONTEXT.md` with
 * `intent: on`, appends the cleaned prompt to `<repo>/<log_dir>/YYYY/YYYY-MM-DD.<host>.md`
 * with one O_APPEND write. Never prints to stdout, never runs git, always exits 0.
 * Errors go to ~/Library/Logs/intent-hook.log (override: $INTENT_HOOK_LOG).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  type IntentConfig,
  appendEntry,
  cleanPrompt,
  contentText,
  dayFilePath,
  entryId,
  formatEntry,
  idFromPromptId,
  isHumanTurnMeta,
  mapRepo,
  parseEntries,
  readBranch,
  readConfig,
  readContextMeta,
  repeatKey,
  shortHostname,
} from "./lib.ts";

type Env = Record<string, string | undefined>;

export type HookStatus =
  | "written"
  | "skip:headless"
  | "skip:bad-input"
  | "skip:unmapped"
  | "skip:not-opted-in"
  | "skip:injected"
  | "skip:duplicate"
  | "skip:repeated";

export interface HookResult {
  status: HookStatus;
  id?: string;
  file?: string;
}

export interface HookOpts {
  env?: Env;
  now?: Date;
  /** Called for non-fatal problems (bad config); the hook still tries to log the prompt. */
  warn?: (msg: string) => void;
}

export function errorLogPath(env: Env = process.env): string {
  return env.INTENT_HOOK_LOG || join(homedir(), "Library", "Logs", "intent-hook.log");
}

/**
 * Headless (`claude -p`, Agent SDK) prompts are not typed by the user and the export drops
 * them (`turnOrigin: sdk`). Observed on CLI 2.1.323: `claude -p` sets
 * CLAUDE_CODE_SESSION_ATTENDED=0 even when the parent had 1, and sets
 * CLAUDE_CODE_ENTRYPOINT=sdk-cli only when none was inherited.
 */
export function isHeadless(env: Env): boolean {
  const attended = env.CLAUDE_CODE_SESSION_ATTENDED;
  if (attended !== undefined && attended !== "") return attended === "0";
  return /^sdk-/.test(env.CLAUDE_CODE_ENTRYPOINT ?? "");
}

/** Biggest transcript we scan for the (rare) content-hash fallback before giving up and using 0. */
const OCCURRENCE_SCAN_MAX = 8 * 1024 * 1024;

/**
 * Fallback-only (no prompt_id): identical genuine prompts earlier in this session's transcript.
 * Assumes the current prompt is not yet in the transcript when the hook runs.
 */
export function earlierOccurrences(transcriptPath: string | undefined, sessionId: string, raw: string): number {
  if (!transcriptPath) return 0;
  const st = statSync(transcriptPath, { throwIfNoEntry: false });
  if (!st?.isFile() || st.size > OCCURRENCE_SCAN_MAX) return 0;
  const needle = JSON.stringify(raw).slice(1, -1);
  const text = readFileSync(transcriptPath, "utf8");
  if (!text.includes(needle)) return 0;
  const seen = new Set<string>();
  let n = 0;
  for (const line of text.split("\n")) {
    if (!line.includes(needle)) continue;
    try {
      const o = JSON.parse(line);
      if (!isHumanTurnMeta(o) || (o.sessionId && o.sessionId !== sessionId)) continue;
      if (contentText(o.message?.content) !== raw) continue;
      if (typeof o.uuid === "string") {
        if (seen.has(o.uuid)) continue;
        seen.add(o.uuid);
      }
      n++;
    } catch {
      // partial or foreign line
    }
  }
  return n;
}

/** Core of the hook, in-process and testable. Throws only on I/O failures worth logging. */
export function runHook(input: unknown, opts: HookOpts = {}): HookResult {
  const env = opts.env ?? process.env;
  if (isHeadless(env)) return { status: "skip:headless" };
  if (!input || typeof input !== "object") return { status: "skip:bad-input" };
  const i = input as Record<string, unknown>;
  const cwd = typeof i.cwd === "string" && i.cwd ? i.cwd : null;
  const raw = typeof i.prompt === "string" ? i.prompt : null;
  if (!cwd || raw === null) return { status: "skip:bad-input" };
  const sessionId = typeof i.session_id === "string" ? i.session_id : "";
  const promptId = typeof i.prompt_id === "string" && i.prompt_id ? i.prompt_id : null;

  let cfg: IntentConfig = { repos: [] };
  try {
    cfg = readConfig(env.INTENT_CONFIG || undefined);
  } catch (e) {
    opts.warn?.(`config: ${(e as Error).message}`);
  }

  const m = mapRepo(cwd, cfg.repos);
  if (m.kind !== "repo") return { status: "skip:unmapped" };
  const meta = readContextMeta(m.root);
  if (!meta?.intent) return { status: "skip:not-opted-in" };

  const text = cleanPrompt(raw);
  if (!text) return { status: "skip:injected" };

  let id = entryId({
    promptId,
    sessionId,
    text: raw,
    occurrence: promptId ? 0 : earlierOccurrences(typeof i.transcript_path === "string" ? i.transcript_path : undefined, sessionId, raw),
  });
  const now = opts.now ?? new Date();
  const branch = m.via === "fallback" ? null : readBranch(m.gitDir);
  const file = dayFilePath(m.root, meta.logDir, now, shortHostname(cfg.host || env.INTENT_HOST || undefined));
  const repeat = repeatKey(sessionId, text);
  const prior = (promptId || repeat) && existsSync(file) ? parseEntries(readFileSync(file, "utf8")) : [];
  if (promptId) {
    // A message sent while the agent is still working shares its turn's prompt_id (observed).
    // Give it the next part ID, in arrival order, which is how the export numbers them too.
    // Same ID and same text means the hook fired twice for one prompt: log it once.
    for (let part = 0; ; ) {
      const hit = prior.find((e) => e.id === id);
      if (!hit) break;
      if (hit.text === text) return { status: "skip:duplicate", id, file };
      id = idFromPromptId(promptId, ++part);
    }
  }
  // The log keeps only the first 8 characters of a session ID.
  if (repeat && prior.some((e) => e.session === sessionId.slice(0, 8) && e.text === text)) return { status: "skip:repeated", id, file };
  appendEntry(file, formatEntry({ date: now, id, sessionId, branch, src: "hook", text }));
  return { status: "written", id, file };
}

export function logError(msg: string, env: Env = process.env): void {
  try {
    const p = errorLogPath(env);
    mkdirSync(dirname(p), { recursive: true });
    appendFileSync(p, `${new Date().toISOString()} ${msg.replace(/\s*\n\s*/g, " | ")}\n`);
  } catch {
    // nowhere left to report; never disturb the prompt
  }
}

async function main(): Promise<void> {
  let raw = "";
  try {
    raw = await Bun.stdin.text();
    runHook(JSON.parse(raw), { warn: (m) => logError(m) });
  } catch (e) {
    const err = e as Error;
    logError(`${err?.name ?? "Error"}: ${err?.message ?? String(e)} (stdin ${raw.length} bytes)`);
  }
}

if (import.meta.main) {
  await main().catch(() => {});
  process.exit(0);
}
