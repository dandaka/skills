#!/usr/bin/env bun
/**
 * intent export — backfill L2 (log/intent) from Claude Code transcripts.
 *
 *   bun export.ts [--project <path>] [--since YYYY-MM-DD] [--force]
 *   bun export.ts --all --dry-run
 *
 * Streams `<projects-dir>/<project>/<session>.jsonl` line by line, keeps genuine human turns
 * (lib's rules), maps each turn's cwd to its repo and appends it to that repo's per-host day
 * file with src `export`. Idempotent: entry IDs already present in any host file of that day
 * are skipped. Append-only: existing entries are never rewritten.
 */
import { readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import {
  DEFAULT_LOG_DIR,
  type TranscriptPrompt,
  appendEntry,
  configPath,
  dayFilePath,
  findGitRoot,
  formatEntry,
  idFromContent,
  idFromPromptId,
  listDayIds,
  localDate,
  mapRepo,
  promptFromTranscriptLine,
  readConfig,
  readContextMeta,
  repeatKey,
  shortHostname,
  applyAliases,
} from "./lib.ts";

export interface ExportOptions {
  /** Transcript root. Default `~/.claude/projects`. */
  projectsDir?: string;
  /** Repo to export (any path inside it). Default: the repo containing `cwd`. Ignored with `all`. */
  project?: string;
  /** Every mapped repo instead of one. */
  all?: boolean;
  dryRun?: boolean;
  /** Only entries whose local date is >= this `YYYY-MM-DD`. */
  since?: string;
  /** Write into repos whose CONTEXT.md lacks `intent: on`. */
  force?: boolean;
  /** Config file. Default: lib's configPath(). */
  config?: string;
  /** Host label for file names. Default: config `host`, then lib's shortHostname(). */
  host?: string;
  /** Working directory used to find the default project. Default process.cwd(). */
  cwd?: string;
}

export interface ProjectRow {
  root: string;
  optedIn: boolean;
  /** Messages mapped to this repo (after --since). */
  messages: number;
  /** Messages not yet present in the repo's day files. */
  fresh: number;
  /** Messages appended (on dry-run: that would be appended); 0 when the repo is not opted in. */
  written: number;
  first: string;
  last: string;
}

export interface ExportReport {
  dryRun: boolean;
  host: string;
  files: number;
  prompts: number;
  projects: ProjectRow[];
  unmapped: { count: number; prefixes: [string, number][] };
}

interface Rec {
  p: TranscriptPrompt;
  ms: number;
  /** Stable tiebreak: index of the file in sorted order, then line number. */
  file: number;
  line: number;
}

// ------------------------------------------------------------------ streaming

/** Calls `onLine` for every line of the file without holding more than one chunk + one line. */
export async function forEachLine(path: string, onLine: (line: string, n: number) => void): Promise<void> {
  const dec = new TextDecoder();
  let buf = "";
  let n = 0;
  for await (const chunk of Bun.file(path).stream()) {
    buf += dec.decode(chunk, { stream: true });
    let start = 0;
    let i = buf.indexOf("\n", start);
    while (i !== -1) {
      onLine(buf.slice(start, i), n++);
      start = i + 1;
      i = buf.indexOf("\n", start);
    }
    buf = buf.slice(start);
  }
  buf += dec.decode();
  if (buf) onLine(buf, n);
}

/** `<dir>/*\/*.jsonl` in a stable sorted order (top level only: subagent transcripts are skipped). */
export function listTranscripts(projectsDir: string): string[] {
  const out: string[] = [];
  let dirs: string[];
  try {
    dirs = readdirSync(projectsDir).sort();
  } catch {
    return out;
  }
  for (const d of dirs) {
    const full = join(projectsDir, d);
    let names: string[];
    try {
      if (!statSync(full).isDirectory()) continue;
      names = readdirSync(full).sort();
    } catch {
      continue;
    }
    for (const f of names) if (f.endsWith(".jsonl")) out.push(join(full, f));
  }
  return out;
}

const USER_TYPE_RE = /"type"\s*:\s*"user"/;

/** Cheap pre-filter before JSON.parse; the real decision is lib's isHumanTurnMeta/contentText. */
function mayBeHumanLine(line: string): boolean {
  return line.includes('"user"') && USER_TYPE_RE.test(line) && !line.includes('"type":"tool_result"');
}

/** Stream every transcript and collect genuine human prompts (IDs not final yet). */
export async function collectPrompts(files: readonly string[], concurrency = 8): Promise<Rec[]> {
  const recs: Rec[] = [];
  let next = 0;
  const worker = async () => {
    for (;;) {
      const fi = next++;
      if (fi >= files.length) return;
      await forEachLine(files[fi]!, (line, n) => {
        if (!mayBeHumanLine(line)) return;
        let o: unknown;
        try {
          o = JSON.parse(line);
        } catch {
          return;
        }
        const p = promptFromTranscriptLine(o);
        if (!p) return;
        const ms = Date.parse(p.timestamp);
        if (Number.isNaN(ms)) return;
        recs.push({ p, ms, file: fi, line: n });
      }).catch(() => {});
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, files.length) }, worker));
  return recs;
}

const byTime = (a: Rec, b: Rec) => a.ms - b.ms || a.file - b.file || a.line - b.line;

/**
 * Final, order-independent IDs.
 *
 * lib's createPromptExtractor numbers the extra genuine lines of one promptId (`part`) and
 * repeated texts without a promptId (`occurrence`) in first-seen order. First-seen order
 * depends on which file is read first, so a fork/resume file that holds only the second line
 * of a promptId could claim part 0 — that is the "2 uuids, 2 IDs" wart, and a new file
 * appearing later could shift parts of entries already exported (→ duplicates). Here every
 * line is first collapsed to one record per uuid (earliest copy wins), then members of each
 * group are numbered by (timestamp, uuid), which no file order can change. For the usual
 * single-file case this equals the extractor's result, and part 0 is still the earliest line,
 * which is what the hook writes.
 */
export function assignIds(recs: Rec[]): Rec[] {
  const sorted = [...recs].sort(byTime);
  const byUuid = new Map<string, Rec>();
  const unique: Rec[] = [];
  for (const r of sorted) {
    const u = r.p.uuid;
    if (u) {
      if (byUuid.has(u)) continue;
      byUuid.set(u, r);
    }
    unique.push(r);
  }
  const groups = new Map<string, Rec[]>();
  for (const r of unique) {
    const key = r.p.promptId ? `p\0${r.p.promptId}` : `c\0${r.p.sessionId}\0${r.p.rawText}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = []));
    g.push(r);
  }
  for (const g of groups.values()) {
    g.sort((a, b) => a.ms - b.ms || (a.p.uuid ?? "").localeCompare(b.p.uuid ?? "") || byTime(a, b));
    g.forEach((r, i) => {
      r.p.id = r.p.promptId ? idFromPromptId(r.p.promptId, i) : idFromContent(r.p.sessionId, r.p.rawText, i);
    });
  }
  const seen = new Set<string>();
  return unique.filter((r) => (seen.has(r.p.id) ? false : (seen.add(r.p.id), true)));
}

/** Keep the first of a long prompt repeated in one session on one local day, as the hook does. */
export function dropRepeats(recs: Rec[]): Rec[] {
  const seen = new Set<string>();
  return [...recs].sort(byTime).filter((r) => {
    const key = repeatKey(r.p.sessionId, r.p.text);
    if (!key) return true;
    const dayKey = `${localDate(new Date(r.ms))}\0${key}`;
    return seen.has(dayKey) ? false : (seen.add(dayKey), true);
  });
}

// ------------------------------------------------------------------ export

function cwdPrefix(cwd: string, depth = 4): string {
  return cwd.split("/").slice(0, depth + 1).join("/") || "/";
}

export async function runExport(opts: ExportOptions = {}): Promise<ExportReport> {
  const projectsDir = opts.projectsDir ?? join(homedir(), ".claude", "projects");
  const cfg = readConfig(opts.config ?? configPath());
  const host = opts.host ?? cfg.host ?? shortHostname();
  if (opts.since && !/^\d{4}-\d{2}-\d{2}$/.test(opts.since)) throw new Error(`--since wants YYYY-MM-DD, got ${opts.since}`);

  let target: string | undefined;
  if (!opts.all) {
    const p = resolve(opts.project ?? opts.cwd ?? process.cwd());
    const m = findGitRoot(p);
    target = m.kind === "repo" ? m.root : p;
  }
  const knownRoots = [...cfg.repos, ...(target ? [target] : [])];

  const files = listTranscripts(projectsDir);
  const recs = dropRepeats(assignIds(await collectPrompts(files)));

  // Live cwds first (git walk); every repo found that way also serves as a dead-path fallback
  // root next to the configured ones, so a deleted worktree of a live repo is not "unmapped".
  const repoOf = new Map<string, string | null>();
  const dead: string[] = [];
  // Config `aliases` point a renamed or moved repo's old path at its current root.
  const real = (cwd: string) => applyAliases(cwd, cfg.aliases);
  for (const cwd of new Set(recs.map((r) => r.p.cwd ?? ""))) {
    if (!cwd) continue;
    if (!statSync(real(cwd), { throwIfNoEntry: false })) {
      dead.push(cwd);
      continue;
    }
    const m = mapRepo(real(cwd), knownRoots);
    repoOf.set(cwd, m.kind === "repo" ? m.root : null);
  }
  const fallbackRoots = [...new Set([...knownRoots, ...[...repoOf.values()].filter((r): r is string => !!r)])];
  for (const cwd of dead) {
    const m = mapRepo(real(cwd), fallbackRoots);
    repoOf.set(cwd, m.kind === "repo" ? m.root : null);
  }
  const mapCwd = (cwd: string): string | null => repoOf.get(cwd) ?? null;

  const perRepo = new Map<string, Rec[]>();
  const unmappedPrefixes = new Map<string, number>();
  let unmapped = 0;
  for (const r of recs) {
    if (opts.since && localDate(new Date(r.ms)) < opts.since) continue;
    const cwd = r.p.cwd ?? "";
    const root = cwd ? mapCwd(cwd) : null;
    if (!root) {
      if (opts.all) {
        unmapped++;
        const k = cwd ? cwdPrefix(cwd) : "(no cwd)";
        unmappedPrefixes.set(k, (unmappedPrefixes.get(k) ?? 0) + 1);
      }
      continue;
    }
    if (target && root !== target) continue;
    let list = perRepo.get(root);
    if (!list) perRepo.set(root, (list = []));
    list.push(r);
  }

  const projects: ProjectRow[] = [];
  for (const [root, list] of [...perRepo].sort((a, b) => a[0].localeCompare(b[0]))) {
    list.sort(byTime);
    const meta = readContextMeta(root);
    const optedIn = meta?.intent ?? false;
    const logDir = meta?.logDir ?? DEFAULT_LOG_DIR;
    const allowed = optedIn || !!opts.force;

    const byDay = new Map<string, Rec[]>();
    for (const r of list) {
      const day = localDate(new Date(r.ms));
      let d = byDay.get(day);
      if (!d) byDay.set(day, (d = []));
      d.push(r);
    }
    let fresh = 0;
    let written = 0;
    for (const [day, dayRecs] of byDay) {
      const have = listDayIds(root, logDir, day);
      const add = dayRecs.filter((r) => !have.has(r.p.id));
      fresh += add.length;
      if (!allowed || add.length === 0) continue;
      written += add.length;
      if (opts.dryRun) continue;
      // Append-only: when a backfill is older than entries already in the file (e.g. the hook
      // wrote today's later prompts first), the new block goes after them, so the file is no
      // longer strictly time-ordered. That is accepted; each run's own block stays sorted.
      const chunk = add
        .map((r) =>
          formatEntry({ date: new Date(r.ms), id: r.p.id, sessionId: r.p.sessionId, branch: r.p.gitBranch, src: "export", text: r.p.text }),
        )
        .join("");
      appendEntry(dayFilePath(root, logDir, day, host), chunk);
    }
    projects.push({
      root,
      optedIn,
      messages: list.length,
      fresh,
      written,
      first: localDate(new Date(list[0]!.ms)),
      last: localDate(new Date(list[list.length - 1]!.ms)),
    });
  }

  return {
    dryRun: !!opts.dryRun,
    host,
    files: files.length,
    prompts: recs.length,
    projects,
    unmapped: {
      count: unmapped,
      prefixes: [...unmappedPrefixes].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5),
    },
  };
}

// ------------------------------------------------------------------ output / CLI

function tilde(p: string): string {
  const h = homedir();
  return p === h || p.startsWith(`${h}/`) ? `~${p.slice(h.length)}` : p;
}

export function formatReport(r: ExportReport): string {
  const rows: string[][] = [["project", "intent", "messages", "new", r.dryRun ? "would write" : "written", "from", "to"]];
  for (const p of r.projects) {
    rows.push([tilde(p.root), p.optedIn ? "on" : "off", String(p.messages), String(p.fresh), String(p.written), p.first, p.last]);
  }
  if (r.unmapped.count) rows.push(["unmapped", "-", String(r.unmapped.count), "-", "0", "", ""]);
  const w = rows[0]!.map((_, i) => Math.max(...rows.map((row) => row[i]!.length)));
  const line = (row: string[]) => row.map((c, i) => (i >= 2 && i <= 4 ? c.padStart(w[i]!) : c.padEnd(w[i]!))).join("  ").trimEnd();
  const out = [line(rows[0]!), line(w.map((n) => "-".repeat(n))), ...rows.slice(1).map(line)];
  if (r.unmapped.count) {
    out.push("", "unmapped cwd prefixes:");
    for (const [p, n] of r.unmapped.prefixes) out.push(`  ${String(n).padStart(6)}  ${tilde(p)}`);
  }
  const skipped = r.projects.filter((p) => !p.optedIn && p.written === 0 && p.fresh > 0);
  if (skipped.length) out.push("", `not written (no \`intent: on\`; pass --force): ${skipped.map((p) => tilde(p.root)).join(", ")}`);
  out.push("", `${r.dryRun ? "dry run, nothing written" : "done"} · ${r.files} transcript files · ${r.prompts} unique prompts · host ${r.host}`);
  return out.join("\n");
}

const HELP = `intent export — backfill log/intent from ~/.claude/projects transcripts

usage:
  bun export.ts [--project <path>] [--since YYYY-MM-DD] [--force] [--dry-run]
  bun export.ts --all --dry-run

  --project <path>      repo to export (default: the repo containing the cwd)
  --all                 every repo found in the transcripts (pair with --dry-run to survey)
  --dry-run             print project / messages / date range; write nothing
  --since YYYY-MM-DD    only prompts on or after this local date
  --force               also write repos whose CONTEXT.md lacks \`intent: on\`
  --projects-dir <path> transcript root (default ~/.claude/projects)
  --config <path>       config file (default $INTENT_CONFIG or ~/.config/intent/config.json)

Codex / OpenCode history import is not implemented.`;

export function parseArgs(argv: string[]): ExportOptions & { help?: boolean } {
  const o: ExportOptions & { help?: boolean } = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const val = () => {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      return v;
    };
    if (a === "--project") o.project = val();
    else if (a === "--all") o.all = true;
    else if (a === "--dry-run") o.dryRun = true;
    else if (a === "--since") o.since = val();
    else if (a === "--force") o.force = true;
    else if (a === "--projects-dir") o.projectsDir = val();
    else if (a === "--config") o.config = val();
    else if (a === "-h" || a === "--help") o.help = true;
    else throw new Error(`unknown argument: ${a}`);
  }
  return o;
}

if (import.meta.main) {
  try {
    const o = parseArgs(process.argv.slice(2));
    if (o.help) {
      console.log(HELP);
    } else {
      console.log(formatReport(await runExport(o)));
    }
  } catch (e) {
    console.error(`intent export: ${(e as Error).message}`);
    process.exit(1);
  }
}
