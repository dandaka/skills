/**
 * intent — shared rules for the L2 hook and the historical export.
 *
 * Pure helpers plus a few tiny fs readers. No top-level work beyond regex
 * literals: the UserPromptSubmit hook has a 50 ms budget end to end.
 */
import { closeSync, mkdirSync, openSync, readFileSync, readdirSync, statSync, writeSync } from "node:fs";
import { homedir, hostname } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

// ============================================================== entry IDs

export const ID_LEN = 12;

export function sha1Hex(s: string): string {
  return new Bun.CryptoHasher("sha1").update(s).digest("hex");
}

/**
 * Primary scheme: the prompt UUID that both hook stdin (`prompt_id`) and transcript lines
 * (`promptId`) carry. `part` > 0 is for the rare extra genuine lines that share one promptId
 * (desktop: a slash-command line followed by a typed line in the same turn); the hook always
 * uses part 0.
 */
export function idFromPromptId(promptId: string, part = 0): string {
  return sha1Hex(part > 0 ? `prompt:${promptId}#${part}` : `prompt:${promptId}`).slice(0, ID_LEN);
}

/** Fallback scheme for lines without a promptId: sha1(session \0 raw text \0 occurrence). */
export function idFromContent(sessionId: string, rawText: string, occurrence: number): string {
  return sha1Hex(`${sessionId}\0${rawText}\0${occurrence}`).slice(0, ID_LEN);
}

export interface IdInput {
  promptId?: string | null;
  sessionId: string;
  /** Raw prompt text (hook stdin `prompt`, or transcript content before cleaning). Only used by the fallback. */
  text: string;
  /** How many identical earlier prompts this session had. Only used by the fallback. Default 0. */
  occurrence?: number;
  /** Index among distinct genuine lines sharing this promptId. Only used with promptId. Default 0. */
  part?: number;
}

export function entryId(i: IdInput): string {
  if (i.promptId) return idFromPromptId(i.promptId, i.part ?? 0);
  return idFromContent(i.sessionId, i.text, i.occurrence ?? 0);
}

/** Index of `member` in the ordered group `key`, appending it if new. Same member → same index. */
export function indexInGroup(groups: Map<string, string[]>, key: string, member: string): number {
  let g = groups.get(key);
  if (!g) groups.set(key, (g = []));
  const i = g.indexOf(member);
  if (i !== -1) return i;
  g.push(member);
  return g.length - 1;
}

// ============================================================== repo mapping

export type RepoMatch =
  | { kind: "repo"; root: string; via: "git"; gitDir: string }
  | { kind: "repo"; root: string; via: "worktree"; worktree: string; gitDir: string }
  | { kind: "repo"; root: string; via: "fallback" }
  | { kind: "unmapped"; cwd: string };

function readText(p: string): string | null {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return null;
  }
}

/**
 * Walk up from `cwd` looking for `.git` (in-process, no git spawn). A `.git` file
 * (linked worktree) is followed via `gitdir:` and `commondir` back to the main repo.
 * `stopAt` (inclusive) bounds the walk; default is the filesystem root.
 */
export function findGitRoot(cwd: string, stopAt?: string): RepoMatch {
  let dir = resolve(cwd);
  const stop = stopAt ? resolve(stopAt) : undefined;
  for (;;) {
    const dotGit = join(dir, ".git");
    const st = statSync(dotGit, { throwIfNoEntry: false });
    if (st?.isDirectory()) return { kind: "repo", root: dir, via: "git", gitDir: dotGit };
    if (st?.isFile()) {
      const m = (readText(dotGit) ?? "").match(/^gitdir:\s*(.+?)\s*$/m);
      if (m) {
        const gitDir = resolve(dir, m[1]!);
        const common = readText(join(gitDir, "commondir"))?.trim();
        if (common) {
          const commonDir = resolve(gitDir, common);
          const root = basename(commonDir) === ".git" ? dirname(commonDir) : commonDir;
          return { kind: "repo", root, via: "worktree", worktree: dir, gitDir };
        }
        // submodule or separate-git-dir checkout: the checkout is its own repo
        return { kind: "repo", root: dir, via: "git", gitDir };
      }
    }
    const parent = dirname(dir);
    if (dir === stop || parent === dir) return { kind: "unmapped", cwd };
    dir = parent;
  }
}

/** Current branch from a git dir's HEAD; detached HEAD gives the 7-char SHA; null if unreadable. */
export function readBranch(gitDir: string): string | null {
  const head = readText(join(gitDir, "HEAD"))?.trim();
  if (!head) return null;
  const ref = head.match(/^ref:\s*refs\/heads\/(.+)$/);
  if (ref) return ref[1]!;
  if (/^[0-9a-f]{40,64}$/.test(head)) return head.slice(0, 7);
  return null;
}

/** `/r/demo/.claude/worktrees/foo[/anything]` → `/r/demo`. Other paths unchanged. */
export function stripWorktreeSuffix(p: string): string {
  const i = p.indexOf("/.claude/worktrees/");
  return i === -1 ? p : p.slice(0, i);
}

function trimSlash(p: string): string {
  return p.length > 1 ? p.replace(/\/+$/, "") : p;
}

/**
 * Map a session cwd to its repo. Live path → `findGitRoot`. Dead path → strip the
 * worktree suffix and take the longest matching known root; otherwise `unmapped`.
 */
export function mapRepo(cwd: string, knownRoots: readonly string[]): RepoMatch {
  if (statSync(cwd, { throwIfNoEntry: false })) return findGitRoot(cwd);
  const p = trimSlash(stripWorktreeSuffix(cwd));
  let best: string | undefined;
  for (const raw of knownRoots) {
    const r = trimSlash(raw);
    if ((p === r || p.startsWith(`${r}/`)) && (!best || r.length > best.length)) best = r;
  }
  return best ? { kind: "repo", root: best, via: "fallback" } : { kind: "unmapped", cwd };
}

/** Rewrite a cwd under a renamed or moved repo's old path to its current root (longest alias wins). */
export function applyAliases(cwd: string, aliases: Readonly<Record<string, string>> = {}): string {
  const p = trimSlash(cwd);
  let best: string | undefined;
  for (const from of Object.keys(aliases)) {
    if ((p === from || p.startsWith(`${from}/`)) && (!best || from.length > best.length)) best = from;
  }
  return best === undefined ? cwd : aliases[best]! + p.slice(best.length);
}

// ============================================================== CONTEXT.md frontmatter

export const DEFAULT_LOG_DIR = "log/intent";

export interface ContextMeta {
  intent: boolean;
  logDir: string;
  lastRetro?: string;
  updated?: string;
  fields: Record<string, string>;
}

/** Minimal `key: value` frontmatter reader (no YAML dependency). Null when there is no frontmatter. */
export function parseFrontmatter(text: string): Record<string, string> | null {
  const t = text.replace(/\r\n?/g, "\n");
  if (!t.startsWith("---\n")) return null;
  const end = t.indexOf("\n---", 3);
  if (end === -1) return null;
  const out: Record<string, string> = {};
  for (const line of t.slice(4, end).split("\n")) {
    const m = line.match(/^([A-Za-z_][\w-]*)\s*:\s*(.*)$/);
    if (!m) continue;
    let v = m[2]!.trim();
    const q = v[0];
    if ((q === '"' || q === "'") && v.indexOf(q, 1) > 0) v = v.slice(1, v.indexOf(q, 1));
    else v = v.replace(/\s+#.*$/, "").trim();
    out[m[1]!] = v;
  }
  return out;
}

/** Reads `<repoRoot>/CONTEXT.md`. Null when the file does not exist. */
export function readContextMeta(repoRoot: string): ContextMeta | null {
  const text = readText(join(repoRoot, "CONTEXT.md"));
  if (text === null) return null;
  const fields = parseFrontmatter(text) ?? {};
  const meta: ContextMeta = {
    intent: /^(on|true|yes)$/i.test(fields.intent ?? ""),
    logDir: fields.log_dir || DEFAULT_LOG_DIR,
    fields,
  };
  if (fields.last_retro) meta.lastRetro = fields.last_retro;
  if (fields.updated) meta.updated = fields.updated;
  return meta;
}

// ============================================================== config

export interface IntentConfig {
  /** Home project for cross-project retros (absolute, ~ expanded). */
  home?: string;
  /** Opted-in repo roots (absolute, ~ expanded, no trailing slash). Also the dead-path fallback list. */
  repos: string[];
  /** Optional stable host label; overrides os.hostname() for per-host file names. */
  host?: string;
  /** Old path → current repo root, for repos that were renamed or moved (used by the export). */
  aliases?: Record<string, string>;
}

export function configPath(): string {
  return process.env.INTENT_CONFIG || join(homedir(), ".config", "intent", "config.json");
}

function expandHome(p: string): string {
  if (p === "~") return homedir();
  return p.startsWith("~/") ? join(homedir(), p.slice(2)) : p;
}

/** Missing file → `{ repos: [] }`. Invalid JSON throws. */
export function readConfig(path: string = configPath()): IntentConfig {
  const text = readText(path);
  if (text === null) return { repos: [] };
  const raw = JSON.parse(text) as { home?: unknown; repos?: unknown; host?: unknown };
  const cfg: IntentConfig = {
    repos: Array.isArray(raw.repos)
      ? raw.repos.filter((r): r is string => typeof r === "string").map((r) => trimSlash(expandHome(r)))
      : [],
  };
  if (typeof raw.home === "string") cfg.home = trimSlash(expandHome(raw.home));
  if (typeof raw.host === "string" && raw.host) cfg.host = raw.host;
  const al = (raw as { aliases?: unknown }).aliases;
  if (al && typeof al === "object" && !Array.isArray(al)) {
    cfg.aliases = {};
    for (const [from, to] of Object.entries(al as Record<string, unknown>)) {
      if (typeof to === "string") cfg.aliases[trimSlash(expandHome(from))] = trimSlash(expandHome(to));
    }
  }
  return cfg;
}

// ============================================================== hygiene

export const PASTE_LIMIT = 1500;
export const PASTE_KEEP = 300;
export const REDACTED = "[REDACTED]";

const PASTE_RE = /<pasted_content\b[^>]*>([\s\S]*?)(?:<\/pasted_content\b[^>]*>|$)/g;

function pasteMarker(body: string): string {
  const t = body.trim();
  return t.length > PASTE_KEEP ? `${t.slice(0, PASTE_KEEP)} [… ${body.length} chars pasted]` : t;
}

/** Collapse `<pasted_content …>` blocks, then anything still over 1,500 chars, to 300 chars + marker. */
export function collapsePastes(text: string): string {
  let t = text.replace(PASTE_RE, (_m, body: string) => pasteMarker(body));
  if (t.length > PASTE_LIMIT) t = `${t.slice(0, PASTE_KEEP)}\n[… ${t.length} chars pasted]`;
  return t;
}

const KEY_PATTERNS: RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
  /\bxapp-[A-Za-z0-9-]{10,}/g,
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\bglpat-[A-Za-z0-9_-]{20,}/g,
  /\bnpm_[A-Za-z0-9]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
];
/**
 * Shapes the fixed patterns above missed in the bracos backfill (retro 2026-12-10):
 * a 20-char access key ID (R2/S3-style, letters and digits), and a short lowercase
 * prefix + `_` + a 32+ char token (`bbde_…`, `apikey_<hex>`). Both are checked for
 * mixed characters so plain words and snake_case identifiers survive.
 */
const ACCESS_KEY_ID_RE = /\b(?=[A-Z0-9]{20}\b)(?=(?:[A-Z]*[0-9]){3})(?=(?:[0-9]*[A-Z]){3})[A-Z0-9]{20}\b/g;
const PREFIXED_TOKEN_RE = /\b[a-z]{2,8}_([A-Za-z0-9]{32,})(?![A-Za-z0-9])/g;
function mixedToken(run: string): boolean {
  const lower = /[a-z]/.test(run);
  const upper = /[A-Z]/.test(run);
  const digit = /[0-9]/.test(run);
  return (lower && upper) || (digit && (lower || upper));
}
/** An HTTP header value passed on a command line: `-H 'X-Token: <value>'`. */
const HEADER_VALUE_RE = /(-H\s+["'][A-Za-z0-9-]+:\s*)([^"'\s]{16,})/g;

const ASSIGN_RE =
  /(?<![A-Za-z0-9])(password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret)(\s*[=:]\s*)("[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi;
const URL_RE = /https?:\/\/[^\s<>"'`)\]]+/g;
const HEX_RUN_RE = /(?<![0-9A-Za-z])[0-9a-fA-F]{41,}(?![0-9A-Za-z])/g;
const B64_RUN_RE = /[A-Za-z0-9+/_=-]{40,}/g;

function count(s: string, re: RegExp): number {
  return s.match(re)?.length ?? 0;
}

/** A 40+ char run counts as a secret only if it looks random: mixed case + digits, few word separators. */
function looksRandom(run: string): boolean {
  const segs = run.includes("/") ? run.split("/") : [run];
  const min = run.includes("/") ? 24 : 40;
  return segs.some(
    (s) =>
      s.length >= min &&
      count(s, /[0-9]/g) >= 2 &&
      count(s, /[A-Z]/g) >= 2 &&
      count(s, /[a-z]/g) >= 2 &&
      count(s, /[-_]/g) / s.length <= 0.1,
  );
}

/** Text right before a hex run that marks it as a checksum argument: `--expect-sha256 <hex>`, `--checksum=<hex>`. */
const CHECKSUM_FLAG_RE = /--[A-Za-z0-9-]*(?:sha(?:1|224|256|384|512)|checksum|digest)[A-Za-z0-9-]*(?:=|\s+)["']?$/i;

function redactRuns(seg: string): string {
  return seg
    .replace(HEX_RUN_RE, (m, off: number) => (CHECKSUM_FLAG_RE.test(seg.slice(Math.max(0, off - 80), off)) ? m : REDACTED))
    .replace(B64_RUN_RE, (m) => (looksRandom(m) ? REDACTED : m));
}

/**
 * Shapes missed in the ac-os backfill (retro 2026-12-16): bank details pasted for an invoice,
 * phone numbers, and an OAuth callback URL.
 *
 * Bank details: after a banking keyword (any of EN/PT/ES/DE/RU), within the same line, the
 * first IBAN, SWIFT/BIC or 6+ digit account number. The value regexes are case-sensitive, so
 * ordinary words after the keyword survive.
 */
const BANK_KEYWORD_RE =
  /(?<!\p{L})(account(?:\s*(?:number|no\.?|#))?|acct|iban|routing|swift|bic|sort\s*code|bsb|conta|roteamento|cuenta|kontonummer|счёт|счет|бик|р\/с)(?!\p{L})/giu;
const BANK_VALUE_RE =
  /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,4})?\b|(?<!\[)\b[A-Z]{6}[A-Z0-9]{2}(?:[A-Z0-9]{3})?\b|\d[\d -]{4,}\d/;
const BANK_GAP = 60;
function redactBank(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      let out = line;
      // Right to left, so a redaction never shifts the offsets still to visit.
      for (const m of [...line.matchAll(BANK_KEYWORD_RE)].reverse()) {
        const from = m.index! + m[0].length;
        const window = out.slice(from, from + BANK_GAP);
        const v = window.match(BANK_VALUE_RE);
        if (!v || v.index === undefined) continue;
        if (/^\d/.test(v[0]) && count(v[0], /\d/g) < 6) continue;
        const at = from + v.index;
        out = out.slice(0, at) + REDACTED + out.slice(at + v[0].length);
      }
      return out;
    })
    .join("\n");
}
/** A phone number in international form: `+` then 9+ digits, spaces, dots, dashes, parens allowed. */
const PHONE_RE = /(?<![\w+])\+\d[\d ().-]{7,18}\d(?!\d)/g;
/** Query values that carry credentials: `?code=…&state=…`, `token=`, `sig=` and the like. */
const URL_SECRET_PARAM_RE =
  /([?&#](?:code|state|token|access_token|id_token|refresh_token|auth|key|api_key|apikey|signature|sig|secret|client_secret|password)=)[^&#\s]+/gi;

/**
 * Redact API-key shapes everywhere, `password=`-style assignments, bank details, phone
 * numbers, credential query values in URLs, and (outside URLs)
 * hex runs of 41+ and random-looking base64 runs of 40+. Git SHAs (≤40 hex), UUIDs, URLs and
 * the hex value of a checksum flag (`--expect-sha256 <hash>`) survive.
 */
export function redactSecrets(text: string): string {
  let t = text;
  for (const re of KEY_PATTERNS) t = t.replace(re, REDACTED);
  t = t.replace(ACCESS_KEY_ID_RE, REDACTED);
  t = t.replace(PREFIXED_TOKEN_RE, (m, run: string) => (mixedToken(run) ? REDACTED : m));
  t = t.replace(HEADER_VALUE_RE, (_m, head: string) => `${head}${REDACTED}`);
  t = t.replace(ASSIGN_RE, (_m, k: string, sep: string) => `${k}${sep}${REDACTED}`);
  t = redactBank(t);
  t = t.replace(PHONE_RE, (m) => (count(m, /\d/g) >= 9 ? REDACTED : m));
  let out = "";
  let last = 0;
  for (const m of t.matchAll(URL_RE)) {
    out += redactRuns(t.slice(last, m.index)) + m[0].replace(URL_SECRET_PARAM_RE, `$1${REDACTED}`);
    last = m.index! + m[0].length;
  }
  return out + redactRuns(t.slice(last));
}

const INJECTED_BLOCK_RE =
  /<(system-reminder|side-sessions-event|ci-monitor-event|artifact-view-context|cu_window_hints)\b[^>]*>[\s\S]*?<\/\1>/g;
const INJECTED_START_RE =
  /^(?:(?:Another Claude session sent a message:\s*)?<(?:agent|cross-session)-message\b|\[Cross-session idle notice\]|Claude Code was restarted on the remote host while you were working\b|(?:Task|Background) \(from the session that started this one\):|<(?:task-notification|side-sessions-event|ci-monitor-event|local-command-stdout|local-command-stderr|local-command-caveat|create-pr-command|user-prompt-submit-hook)\b|\[Request interrupted by user|This session is being continued from a previous conversation|Caveat: The messages below were generated by the user while running local commands)/;

/** Prompts an app button sends verbatim on the user's behalf (exact match after trimming). */
export const CANNED_PROMPTS: ReadonlySet<string> = new Set([
  // desktop app "Commit" button
  "Commit the working tree changes with a sensible message.",
]);

/**
 * Remove harness wrapper blocks (system-reminder, side-sessions-event, ci-monitor-event,
 * artifact-view-context, cu_window_hints). A prompt that is only such blocks becomes "".
 */
export function stripInjectedBlocks(text: string): string {
  return text.replace(INJECTED_BLOCK_RE, "").trim();
}

/**
 * True for empty prompts and turns the harness injected rather than the user typed: injected
 * openers (subagent `<agent-message from="…">` hand-backs, messages and idle notices from other
 * sessions, a parent session's brief, restart notices, task notifications, …), prompts that
 * are only harness blocks, and the apps' canned prompts.
 */
export function isInjectedPrompt(text: string): boolean {
  const t = text.trim();
  if (!t) return true;
  if (INJECTED_START_RE.test(t)) return true;
  if (CANNED_PROMPTS.has(t)) return true;
  return stripInjectedBlocks(t) === "";
}

const CMD_NAME_RE = /<command-name>\s*([^<]*?)\s*<\/command-name>/;
const CMD_ARGS_RE = /<command-args>([\s\S]*?)<\/command-args>/;
const BASH_INPUT_RE = /^\s*<bash-input>([\s\S]*?)<\/bash-input>/;

/** `<command-name>/x</command-name>…<command-args>a</command-args>` → `/x a`; `<bash-input>c</bash-input>` → `!c`. */
export function reduceSlashCommand(text: string): string {
  if (/^\s*<command-(?:name|message|args)>/.test(text)) {
    const name = text.match(CMD_NAME_RE)?.[1];
    if (name) {
      const cmd = name.startsWith("/") ? name : `/${name}`;
      const args = text.match(CMD_ARGS_RE)?.[1]?.trim();
      return args ? `${cmd} ${args}` : cmd;
    }
  }
  const bash = text.match(BASH_INPUT_RE);
  if (bash) return `!${bash[1]!.trim()}`;
  return text;
}

const SLASH_CMD_RE = /^\/[A-Za-z][\w:.-]*(?=\s|$)/;

/**
 * `/sync-transcripts now` → `/sync-transcripts`; `/plugin:cmd` → `/plugin:cmd`. Null for
 * anything else, including a prompt that starts with an absolute path (`/Users/me/notes.md`):
 * a command name is one token with no further slash.
 */
export function slashCommandName(text: string): string | null {
  return text.match(SLASH_CMD_RE)?.[0] ?? null;
}

/** From this length on, the same text again in one session on one day is a scheduled round, not typing. */
const REPEAT_MIN = 300;

/** Key of a prompt that is logged once per session and day; null for short ones ("push" may repeat). */
export function repeatKey(session: string, text: string): string | null {
  return text.length >= REPEAT_MIN ? `${session}\0${text}` : null;
}

/** Full hygiene pipeline shared by hook and export. Null means "do not log". */
export function cleanPrompt(raw: string): string | null {
  let t = reduceSlashCommand(raw.replace(/\r\n?/g, "\n"));
  if (isInjectedPrompt(t)) return null;
  t = collapsePastes(redactSecrets(stripInjectedBlocks(t))).trim();
  return t || null;
}

// ============================================================== transcript lines

/** String content as-is; text parts joined by "\n"; null if any tool_result part or no usable content. */
export function contentText(content: unknown): string | null {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  if (content.some((p) => p?.type === "tool_result")) return null;
  return content
    .filter((p) => p?.type === "text" && typeof p.text === "string")
    .map((p) => p.text as string)
    .join("\n");
}

/**
 * Metadata half of the "genuine human turn" rule: type user, external, not sidechain/meta/
 * compact summary; if `origin.kind` exists it must be "human"; if `turnOrigin` exists it must
 * be "human"; `promptSource: "system"` is rejected. Content filters still apply afterwards.
 *
 * Non-interactive runs (`claude -p`, Agent SDK pipelines) are rejected by, in order of strength:
 *   1. `turnOrigin: "sdk"` (CLI ≥ ~2.1.250 labels them; covered by the turnOrigin rule above);
 *   2. `entrypoint: "sdk-*"` (only set when the run did not inherit an entrypoint, e.g. cron);
 *   3. older CLIs launched from inside another session (inherited `entrypoint`, no turnOrigin):
 *      `promptSource: "sdk"` with a stamped `permissionMode` but no `origin`. The app stamps
 *      `origin` on what the user sends; its few origin-less user prompts carry no
 *      permissionMode either. This shape is exactly that of the turns newer CLIs label
 *      `turnOrigin: "sdk"`. Empirical, not documented: see the note in SKILL.md.
 */
// biome-ignore lint/suspicious/noExplicitAny: raw transcript JSON
export function isHumanTurnMeta(o: any): boolean {
  if (!o || o.type !== "user") return false;
  if (o.userType !== undefined && o.userType !== "external") return false;
  if (o.isSidechain || o.isMeta || o.isCompactSummary || o.isVisibleInTranscriptOnly) return false;
  const kind = o.origin && typeof o.origin === "object" ? o.origin.kind : undefined;
  if (kind !== undefined && kind !== "human") return false;
  if (o.turnOrigin !== undefined && o.turnOrigin !== "human") return false;
  if (o.promptSource === "system") return false;
  if (typeof o.entrypoint === "string" && o.entrypoint.startsWith("sdk-")) return false;
  if (o.promptSource === "sdk" && kind === undefined && o.turnOrigin === undefined && o.permissionMode !== undefined) return false;
  return true;
}

export interface TranscriptPrompt {
  id: string;
  promptId?: string;
  sessionId: string;
  uuid?: string;
  /** ISO UTC timestamp from the transcript. */
  timestamp: string;
  cwd?: string;
  gitBranch?: string;
  /** Content before hygiene (input to the fallback ID). */
  rawText: string;
  /** Cleaned text, ready for formatEntry. */
  text: string;
}

export interface LineIdOpts {
  /** Index among distinct genuine lines sharing the promptId (see indexInGroup). Default 0. */
  part?: number;
  /** For lines without promptId: identical earlier prompts in the session. Default 0. */
  occurrence?: number;
}

/**
 * Parse one transcript jsonl object into a loggable prompt, or null if it is not a genuine
 * human turn. Stateless: part/occurrence default to 0. Use createPromptExtractor() when
 * streaming whole transcripts so those indexes are tracked for you.
 */
// biome-ignore lint/suspicious/noExplicitAny: raw transcript JSON
export function promptFromTranscriptLine(o: any, opts: LineIdOpts = {}): TranscriptPrompt | null {
  if (!isHumanTurnMeta(o)) return null;
  const rawText = contentText(o.message?.content);
  if (rawText === null) return null;
  const text = cleanPrompt(rawText);
  if (!text) return null;
  const sessionId = typeof o.sessionId === "string" ? o.sessionId : "";
  const promptId = typeof o.promptId === "string" && o.promptId ? o.promptId : undefined;
  const p: TranscriptPrompt = {
    id: entryId({ promptId, sessionId, text: rawText, part: opts.part, occurrence: opts.occurrence }),
    sessionId,
    timestamp: typeof o.timestamp === "string" ? o.timestamp : "",
    rawText,
    text,
  };
  if (promptId) p.promptId = promptId;
  if (typeof o.uuid === "string") p.uuid = o.uuid;
  if (typeof o.cwd === "string") p.cwd = o.cwd;
  if (typeof o.gitBranch === "string" && o.gitBranch) p.gitBranch = o.gitBranch;
  return p;
}

/**
 * Stateful wrapper for the export: feed every transcript line (any order of files, one
 * extractor per run). Tracks `part` per promptId and `occurrence` per (session, text), keyed by
 * line uuid so a line copied into a resumed/forked session file gets the same ID again.
 */
// biome-ignore lint/suspicious/noExplicitAny: raw transcript JSON
export function createPromptExtractor(): (o: any) => TranscriptPrompt | null {
  const parts = new Map<string, string[]>();
  const occ = new Map<string, string[]>();
  let anon = 0;
  return (o) => {
    const p = promptFromTranscriptLine(o);
    if (!p) return null;
    const member = p.uuid ?? `anon:${anon++}`;
    if (p.promptId) {
      const part = indexInGroup(parts, p.promptId, member);
      if (part > 0) p.id = idFromPromptId(p.promptId, part);
    } else {
      const occurrence = indexInGroup(occ, `${p.sessionId}\0${p.rawText}`, member);
      if (occurrence > 0) p.id = idFromContent(p.sessionId, p.rawText, occurrence);
    }
    return p;
  };
}

// ============================================================== time, host, paths

const pad = (n: number) => String(n).padStart(2, "0");

/** Local date `YYYY-MM-DD` of the machine running this code. */
export function localDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Local time `HH:MM:SS`. */
export function localTime(d: Date): string {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** First DNS label, lowercased, [a-z0-9-] only. Default source: $INTENT_HOST, then os.hostname(). */
export function shortHostname(h?: string): string {
  const src = h ?? (process.env.INTENT_HOST || hostname());
  const s = (src.split(".")[0] ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || "host";
}

/** `<root>/<logDir>/YYYY/YYYY-MM-DD.<host>.md` (absolute logDir is used as-is). */
export function dayFilePath(repoRoot: string, logDir: string, day: string | Date, host: string = shortHostname()): string {
  const d = typeof day === "string" ? day : localDate(day);
  const base = isAbsolute(logDir) ? logDir : join(repoRoot, logDir);
  return join(base, d.slice(0, 4), `${d}.${host}.md`);
}

// ============================================================== entry format / parse

export interface Entry {
  /** When the prompt was sent; rendered in local time. */
  date: Date;
  id: string;
  sessionId: string;
  branch?: string | null;
  /** "hook" | "export" | other short tag. */
  src: string;
  /** Cleaned text (cleanPrompt output). */
  text: string;
}

export interface ParsedEntry {
  time: string;
  id: string;
  /** Short session (first 8 chars). */
  session: string;
  branch?: string;
  src: string;
  text: string;
  /** Heading text without the leading `### ` (for file#heading links). */
  heading: string;
  /** 1-based line number of the heading. */
  line: number;
}

/**
 * ### 14:32:07 · 3f9a1c2b7d4e · s:1a2b3c4d · main
 * <!-- id:3f9a1c2b7d4e src:hook -->
 *
 *     body, every non-empty line indented four spaces
 *
 */
export function formatEntry(e: Entry): string {
  if (!/^[0-9a-f]{12}$/.test(e.id)) throw new Error(`bad entry id: ${e.id}`);
  if (!/^[A-Za-z0-9_-]+$/.test(e.src)) throw new Error(`bad src: ${e.src}`);
  if (!e.text.trim()) throw new Error("empty entry text");
  const branch = e.branch?.trim() ? ` · ${e.branch.trim()}` : "";
  const sess = e.sessionId.slice(0, 8) || "unknown";
  const body = e.text
    .split("\n")
    .map((l) => (l ? `    ${l}` : ""))
    .join("\n");
  return `### ${localTime(e.date)} · ${e.id} · s:${sess}${branch}\n<!-- id:${e.id} src:${e.src} -->\n\n${body}\n\n`;
}

const HEAD_RE = /^### (\d{2}:\d{2}:\d{2}) · ([0-9a-f]{12}) · s:([^\s·]+)(?: · (.+))?$/;
const COMMENT_RE = /^<!-- id:([0-9a-f]{12}) src:(\S+) -->$/;

export function parseEntries(md: string): ParsedEntry[] {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const out: ParsedEntry[] = [];
  let cur: (ParsedEntry & { body: string[] }) | null = null;
  const flush = () => {
    if (!cur) return;
    const body = cur.body.map((l) => l.replace(/^ {4}/, ""));
    while (body.length && !body[0]!.trim()) body.shift();
    while (body.length && !body[body.length - 1]!.trim()) body.pop();
    const { body: _b, ...rest } = cur;
    out.push({ ...rest, text: body.join("\n") });
    cur = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    const h = l.match(HEAD_RE);
    if (h) {
      flush();
      cur = { time: h[1]!, id: h[2]!, session: h[3]!, branch: h[4], src: "", text: "", heading: l.slice(4), line: i + 1, body: [] };
      const c = lines[i + 1]?.match(COMMENT_RE);
      if (c) {
        cur.src = c[2]!;
        i++;
      }
      continue;
    }
    cur?.body.push(l);
  }
  flush();
  return out;
}

// ============================================================== append / read

/** One `O_APPEND` write of the whole chunk (creates parent dirs). Throws on a short write. */
export function appendEntry(filePath: string, chunk: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const buf = Buffer.from(chunk, "utf8");
  const fd = openSync(filePath, "a");
  try {
    const n = writeSync(fd, buf);
    if (n !== buf.length) throw new Error(`short write to ${filePath}: ${n}/${buf.length}`);
  } finally {
    closeSync(fd);
  }
}

const ID_COMMENT_RE = /^<!-- id:([0-9a-f]{12}) src:/gm;

/** Entry IDs already present for `day` across every host's file in that year dir. */
export function listDayIds(repoRoot: string, logDir: string, day: string | Date): Set<string> {
  const d = typeof day === "string" ? day : localDate(day);
  const dir = dirname(dayFilePath(repoRoot, logDir, d, "x"));
  const ids = new Set<string>();
  let files: string[];
  try {
    files = readdirSync(dir);
  } catch {
    return ids;
  }
  for (const f of files) {
    if (!f.startsWith(`${d}.`) || !f.endsWith(".md")) continue;
    const text = readText(join(dir, f));
    if (text) for (const m of text.matchAll(ID_COMMENT_RE)) ids.add(m[1]!);
  }
  return ids;
}
