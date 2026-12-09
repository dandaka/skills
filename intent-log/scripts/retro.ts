#!/usr/bin/env bun
/**
 * intent retro — the deterministic half of a retrospective.
 *
 * Gathers L2 entries (all host files) since `last_retro` or `--since`, computes cheap
 * signals and writes a markdown working bundle (index.md + chunk-NN.md) for the agent,
 * which then writes the actual report by following SKILL.md.
 *
 *   bun retro.ts [repo] [--since YYYY-MM-DD] [--out DIR] [--chunk-chars N] [--gap-hours N]
 *   bun retro.ts --all [--since YYYY-MM-DD] [--out DIR]
 *   bun retro.ts --mark-done [repo] [--date YYYY-MM-DD]
 *   bun retro.ts --mark-done --all [--date YYYY-MM-DD]
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { type ParsedEntry, findGitRoot, localDate, parseEntries, readConfig, readContextMeta, slashCommandName } from "./lib.ts";

// ============================================================== gathering

export interface LogFile {
  day: string;
  host: string;
  file: string;
}

export interface LogEntry extends ParsedEntry {
  /** Repo root the entry belongs to. */
  repo: string;
  day: string;
  host: string;
  /** Absolute path of the day file. */
  file: string;
  /** Day file path relative to the repo root. */
  relFile: string;
  /** Local date-time of the entry. */
  at: Date;
}

const DAY_FILE_RE = /^(\d{4}-\d{2}-\d{2})\.([a-z0-9-]+)\.md$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function logBase(root: string, logDir: string): string {
  return isAbsolute(logDir) ? logDir : join(root, logDir);
}

function safeReaddir(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** Every `<logDir>/YYYY/YYYY-MM-DD.<host>.md`, sorted by day then host. */
export function listLogFiles(root: string, logDir: string): LogFile[] {
  const base = logBase(root, logDir);
  const out: LogFile[] = [];
  for (const y of safeReaddir(base)) {
    if (!/^\d{4}$/.test(y)) continue;
    for (const f of safeReaddir(join(base, y))) {
      const m = f.match(DAY_FILE_RE);
      if (m) out.push({ day: m[1]!, host: m[2]!, file: join(base, y, f) });
    }
  }
  return out.sort((a, b) => (a.day + a.host < b.day + b.host ? -1 : a.day + a.host > b.day + b.host ? 1 : 0));
}

/** All entries on or after `sinceDay` (inclusive), across hosts, in time order. */
export function gatherEntries(root: string, logDir: string, sinceDay?: string): LogEntry[] {
  const out: LogEntry[] = [];
  for (const lf of listLogFiles(root, logDir)) {
    if (sinceDay && lf.day < sinceDay) continue;
    let text: string;
    try {
      text = readFileSync(lf.file, "utf8");
    } catch {
      continue;
    }
    for (const p of parseEntries(text)) {
      out.push({
        ...p,
        repo: root,
        day: lf.day,
        host: lf.host,
        file: lf.file,
        relFile: relative(root, lf.file),
        at: new Date(`${lf.day}T${p.time}`),
      });
    }
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime() || (a.host < b.host ? -1 : a.host > b.host ? 1 : 0));
}

// ============================================================== links

/** GitHub-style anchor slug: lowercase, drop punctuation (keep letters, digits, `-`, `_`), spaces → `-`. */
export function headingSlug(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

/** `file#heading` link to an entry, relative to the directory the report will live in. */
export function entryLink(e: LogEntry, fromDir: string): string {
  return `${relative(fromDir, e.file)}#${headingSlug(e.heading)}`;
}

function oneLine(text: string, max = 160): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

function refLine(e: LogEntry, fromDir: string, max = 160): string {
  return `[${e.day} ${e.time}](${entryLink(e, fromDir)}) s:${e.session} — ${oneLine(e.text, max)}`;
}

// ============================================================== signals

const L = "\\p{L}\\p{N}";
function wordRe(phrase: string): RegExp {
  const body = phrase
    .split(/\s+/)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("\\s+");
  return new RegExp(`(?<![${L}])${body}(?![${L}])`, "iu");
}

/** Correction / complaint markers, EN + RU, matched on unicode word boundaries. */
export const MARKERS: { label: string; re: RegExp }[] = [
  // EN
  "no",
  "again",
  "I said",
  "I told you",
  "why did you",
  "why do you",
  "you forgot",
  "not what I",
  "wrong",
  "still not",
  "still broken",
  "doesn't work",
  "stop",
  // RU
  "не так",
  "опять",
  "снова",
  "я же сказал",
  "я же просил",
  "я просил",
  "зачем",
  "почему ты",
  "не то",
  "не работает",
  "ещё раз",
  "еще раз",
].map((label) => ({ label, re: wordRe(label) }));

export function findMarkers(text: string): string[] {
  return MARKERS.filter((m) => m.re.test(text)).map((m) => m.label);
}

const STOP = new Set(
  (
    "a an the and or but if then so to of in on at by for with from as is are was were be been being it its this that these those " +
    "i me my we our you your he she they them their what which who whom how when where why not no do does did done have has had " +
    "can could should would will shall may might must just also very there here into over about all any some each other than too " +
    "please let lets make made get got use used need want now new one two up out more most only same such own "+
    "и в во не что он она они оно на я с со как а то все всё она так его но да ты к у же вы за бы по только ее её мне было вот от меня " +
    "еще ещё нет о из ему теперь когда даже ну вдруг ли если уже или ни быть был него до вас нибудь опять уж вам ведь там потом себя " +
    "ничего ей может тут где есть надо ней для мы тебя их чем была сам чтоб без будто чего раз тоже себе под будет ж тогда кто этот " +
    "того потому этого какой совсем ним здесь этом один почти мой тем чтобы нее сейчас были куда зачем всех никогда можно при наконец " +
    "два об другой хоть после над больше тот через эти нас про всего них какая много разве три эту моя впрочем хорошо свою этой перед " +
    "иногда лучше чуть том нельзя такой им более всегда конечно всю между это давай сделай нужно"
  ).split(/\s+/),
);

function tokens(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? [];
}

export interface PhraseHit {
  phrase: string;
  count: number;
  entries: LogEntry[];
}

/** 3–5 word phrases that occur in 2+ distinct entries (stopword-only phrases skipped). */
export function repeatedPhrases(entries: LogEntry[], limit = 20): PhraseHit[] {
  const map = new Map<string, LogEntry[]>();
  for (const e of entries) {
    if (slashCommandName(e.text)) continue; // slash commands are counted separately
    const tk = tokens(e.text);
    const seen = new Set<string>();
    for (let n = 3; n <= 5; n++) {
      for (let i = 0; i + n <= tk.length; i++) {
        const g = tk.slice(i, i + n);
        if (g.every((w) => STOP.has(w) || /^\d+$/.test(w))) continue;
        const k = g.join(" ");
        if (seen.has(k)) continue;
        seen.add(k);
        const arr = map.get(k) ?? [];
        arr.push(e);
        map.set(k, arr);
      }
    }
  }
  const hits = [...map.entries()]
    .filter(([, v]) => v.length >= 2)
    .map(([phrase, v]) => ({ phrase, count: v.length, entries: v }))
    .sort((a, b) => b.count - a.count || b.phrase.length - a.phrase.length || (a.phrase < b.phrase ? -1 : 1));
  const kept: PhraseHit[] = [];
  for (const h of hits) {
    if (kept.some((k) => k.count === h.count && ` ${k.phrase} `.includes(` ${h.phrase} `))) continue;
    kept.push(h);
    if (kept.length >= limit) break;
  }
  return kept;
}

export interface MarkerHit {
  label: string;
  entries: LogEntry[];
}

export function markerHits(entries: LogEntry[]): MarkerHit[] {
  const map = new Map<string, LogEntry[]>();
  for (const e of entries) for (const l of findMarkers(e.text)) map.set(l, [...(map.get(l) ?? []), e]);
  return [...map.entries()].map(([label, v]) => ({ label, entries: v })).sort((a, b) => b.entries.length - a.entries.length);
}

export interface Gap {
  before: LogEntry;
  after: LogEntry;
  hours: number;
}

export function longGaps(entries: LogEntry[], gapHours = 48): Gap[] {
  const out: Gap[] = [];
  for (let i = 1; i < entries.length; i++) {
    const hours = (entries[i]!.at.getTime() - entries[i - 1]!.at.getTime()) / 3_600_000;
    if (hours >= gapHours) out.push({ before: entries[i - 1]!, after: entries[i]!, hours });
  }
  return out;
}

export interface Topic {
  term: string;
  day: string;
  entries: LogEntry[];
}

/**
 * Terms (5+ letters, not stopwords) mentioned in 2+ entries, all on a single day, and never
 * again although there was activity on later days. Candidates for "lost threads".
 */
export function oneOffTopics(entries: LogEntry[], limit = 20): Topic[] {
  if (!entries.length) return [];
  const lastDay = entries[entries.length - 1]!.day;
  const map = new Map<string, LogEntry[]>();
  for (const e of entries) {
    if (slashCommandName(e.text)) continue;
    for (const t of new Set(tokens(e.text))) {
      if (t.length < 5 || STOP.has(t) || /\d/.test(t)) continue;
      map.set(t, [...(map.get(t) ?? []), e]);
    }
  }
  const out: Topic[] = [];
  for (const [term, v] of map) {
    const days = new Set(v.map((e) => e.day));
    if (v.length < 2 || days.size !== 1 || v[0]!.day >= lastDay) continue;
    out.push({ term, day: v[0]!.day, entries: v });
  }
  return out.sort((a, b) => b.entries.length - a.entries.length || (a.term < b.term ? -1 : 1)).slice(0, limit);
}

export interface Signals {
  total: number;
  range?: [string, string];
  perDay: [string, number][];
  perSession: { session: string; count: number; first: string; last: string }[];
  hosts: string[];
  commands: [string, number][];
  markers: MarkerHit[];
  phrases: PhraseHit[];
  gaps: Gap[];
  topics: Topic[];
}

export function computeSignals(entries: LogEntry[], gapHours = 48): Signals {
  const perDay = new Map<string, number>();
  const sess = new Map<string, { count: number; first: string; last: string }>();
  const cmds = new Map<string, number>();
  for (const e of entries) {
    perDay.set(e.day, (perDay.get(e.day) ?? 0) + 1);
    const stamp = `${e.day} ${e.time}`;
    const s = sess.get(e.session);
    if (s) {
      s.count++;
      s.last = stamp;
    } else sess.set(e.session, { count: 1, first: stamp, last: stamp });
    const c = slashCommandName(e.text);
    if (c) cmds.set(c, (cmds.get(c) ?? 0) + 1);
  }
  const sig: Signals = {
    total: entries.length,
    perDay: [...perDay.entries()],
    perSession: [...sess.entries()].map(([session, v]) => ({ session, ...v })).sort((a, b) => b.count - a.count),
    hosts: [...new Set(entries.map((e) => e.host))].sort(),
    commands: [...cmds.entries()].sort((a, b) => b[1] - a[1]),
    markers: markerHits(entries),
    phrases: repeatedPhrases(entries),
    gaps: longGaps(entries, gapHours),
    topics: oneOffTopics(entries),
  };
  if (entries.length) sig.range = [entries[0]!.day, entries[entries.length - 1]!.day];
  return sig;
}

// ============================================================== rendering

export function renderEntry(e: LogEntry, fromDir: string): string {
  const branch = e.branch ? ` · ${e.branch}` : "";
  const body = e.text
    .split("\n")
    .map((l) => (l ? `    ${l}` : ""))
    .join("\n");
  return `#### [${e.day} ${e.time}](${entryLink(e, fromDir)}) · s:${e.session}${branch}\n\n${body}\n\n`;
}

/** Split into chunks of at most `maxChars` rendered characters (an oversized entry gets its own chunk). */
export function chunkEntries(entries: LogEntry[], maxChars: number, fromDir: string): LogEntry[][] {
  const chunks: LogEntry[][] = [];
  let cur: LogEntry[] = [];
  let size = 0;
  for (const e of entries) {
    const n = renderEntry(e, fromDir).length;
    if (cur.length && size + n > maxChars) {
      chunks.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(e);
    size += n;
  }
  if (cur.length) chunks.push(cur);
  return chunks;
}

const MAX_REFS = 8;

export function renderSignals(sig: Signals, fromDir: string, h = "##"): string {
  const o: string[] = [];
  o.push(`${h} Signals`, "");
  o.push(`- Entries: ${sig.total}${sig.range ? ` (${sig.range[0]} … ${sig.range[1]})` : ""}`);
  o.push(`- Hosts: ${sig.hosts.join(", ") || "—"}`);
  o.push(`- Sessions: ${sig.perSession.length}`, "");

  o.push(`${h}# Messages per day`, "", "| Day | Count |", "|-----|------:|");
  for (const [d, c] of sig.perDay) o.push(`| ${d} | ${c} |`);
  o.push("");

  o.push(`${h}# Messages per session (top 30)`, "", "| Session | Count | First | Last |", "|---------|------:|-------|------|");
  for (const s of sig.perSession.slice(0, 30)) o.push(`| s:${s.session} | ${s.count} | ${s.first} | ${s.last} |`);
  o.push("");

  if (sig.commands.length) {
    o.push(`${h}# Slash commands`, "", "| Command | Count |", "|---------|------:|");
    for (const [c, n] of sig.commands.slice(0, 30)) o.push(`| \`${c}\` | ${n} |`);
    o.push("");
  }

  o.push(`${h}# Correction / complaint markers`, "");
  if (!sig.markers.length) o.push("None found.");
  for (const m of sig.markers) {
    o.push(`- **${m.label}** × ${m.entries.length}`);
    for (const e of m.entries.slice(0, MAX_REFS)) o.push(`  - ${refLine(e, fromDir)}`);
    if (m.entries.length > MAX_REFS) o.push(`  - … ${m.entries.length - MAX_REFS} more`);
  }
  o.push("");

  o.push(`${h}# Repeated phrases`, "");
  if (!sig.phrases.length) o.push("None found.");
  for (const p of sig.phrases) {
    o.push(`- "${p.phrase}" × ${p.count}`);
    for (const e of p.entries.slice(0, 3)) o.push(`  - ${refLine(e, fromDir, 120)}`);
  }
  o.push("");

  o.push(`${h}# Long gaps`, "");
  if (!sig.gaps.length) o.push("None.");
  for (const g of sig.gaps) {
    o.push(`- ${(g.hours / 24).toFixed(1)} days: ${g.before.day} ${g.before.time} → ${g.after.day} ${g.after.time}`);
    o.push(`  - before: ${refLine(g.before, fromDir, 120)}`);
    o.push(`  - after: ${refLine(g.after, fromDir, 120)}`);
  }
  o.push("");

  o.push(`${h}# One-off topics (one day only, never again)`, "");
  if (!sig.topics.length) o.push("None.");
  for (const t of sig.topics) {
    o.push(`- **${t.term}** × ${t.entries.length} on ${t.day}`);
    for (const e of t.entries.slice(0, 3)) o.push(`  - ${refLine(e, fromDir, 120)}`);
  }
  o.push("");
  return o.join("\n");
}

function renderChunk(chunk: LogEntry[], i: number, n: number, label: string, fromDir: string): string {
  const range = `${chunk[0]!.day} … ${chunk[chunk.length - 1]!.day}`;
  const o = [`# Chunk ${i}/${n} — ${label} — ${range}`, "", `${chunk.length} entries. Links are relative to the report directory.`, ""];
  let day = "";
  for (const e of chunk) {
    if (e.day !== day) {
      day = e.day;
      o.push(`### ${day}`, "");
    }
    o.push(renderEntry(e, fromDir));
  }
  return o.join("\n");
}

// ============================================================== bundle

export interface ProjectInput {
  root: string;
  logDir: string;
  sinceDay?: string;
}

export interface BundleOpts {
  outDir?: string;
  chunkChars?: number;
  gapHours?: number;
  today?: string;
}

export interface BundleResult {
  indexPath: string;
  files: string[];
  reportPath: string;
  entryCount: number;
}

const DEFAULT_CHUNK = 40_000;

function makeOutDir(outDir: string | undefined, tag: string): string {
  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    return resolve(outDir);
  }
  return mkdtempSync(join(tmpdir(), `intent-retro-${tag}-`));
}

function writeChunks(out: string, prefix: string, chunks: LogEntry[][], label: string, fromDir: string): string[] {
  const files: string[] = [];
  chunks.forEach((c, i) => {
    const f = join(out, `${prefix}chunk-${String(i + 1).padStart(2, "0")}.md`);
    writeFileSync(f, renderChunk(c, i + 1, chunks.length, label, fromDir));
    files.push(f);
  });
  return files;
}

/** Single-project bundle. Report target: `<log_dir>/retros/YYYY-MM-DD.md`. */
export function buildProjectBundle(p: ProjectInput, opts: BundleOpts = {}): BundleResult {
  const today = opts.today ?? localDate(new Date());
  const retrosDir = join(logBase(p.root, p.logDir), "retros");
  const reportPath = join(retrosDir, `${today}.md`);
  const entries = gatherEntries(p.root, p.logDir, p.sinceDay);
  const sig = computeSignals(entries, opts.gapHours);
  const out = makeOutDir(opts.outDir, basename(p.root));
  const chunks = chunkEntries(entries, opts.chunkChars ?? DEFAULT_CHUNK, retrosDir);
  const files = writeChunks(out, "", chunks, basename(p.root), retrosDir);
  const idx = [
    `# intent retro bundle — ${basename(p.root)}`,
    "",
    `- Repo: \`${p.root}\``,
    `- Since: ${p.sinceDay ?? "beginning of log"} (inclusive)`,
    `- Generated: ${today}`,
    `- Write the report to: \`${reportPath}\``,
    `- Then, after the user approves proposals: \`bun retro.ts --mark-done ${p.root}\``,
    "",
    "Links below are relative to the report directory, so they can be pasted into the report as-is.",
    "",
    "## Chunks",
    "",
    ...(files.length ? files.map((f, i) => `- [chunk ${i + 1}](${f}) — ${chunks[i]!.length} entries`) : ["No entries in range."]),
    "",
    renderSignals(sig, retrosDir),
  ].join("\n");
  const indexPath = join(out, "index.md");
  writeFileSync(indexPath, idx);
  return { indexPath, files: [indexPath, ...files], reportPath, entryCount: entries.length };
}

/** Cross-project bundle. Report target: `<home log_dir>/retros/harness-YYYY-MM-DD.md`. */
export function buildAllBundle(
  projects: ProjectInput[],
  home: { root: string; logDir: string },
  opts: BundleOpts = {},
  skipped: string[] = [],
): BundleResult {
  const today = opts.today ?? localDate(new Date());
  const retrosDir = join(logBase(home.root, home.logDir), "retros");
  const reportPath = join(retrosDir, `harness-${today}.md`);
  const out = makeOutDir(opts.outDir, "all");
  const files: string[] = [];
  const perProject: { p: ProjectInput; entries: LogEntry[]; sig: Signals }[] = [];
  const sections: string[] = [];
  for (const p of projects) {
    const entries = gatherEntries(p.root, p.logDir, p.sinceDay);
    const sig = computeSignals(entries, opts.gapHours);
    perProject.push({ p, entries, sig });
    const name = basename(p.root);
    const chunks = chunkEntries(entries, opts.chunkChars ?? DEFAULT_CHUNK, retrosDir);
    const cf = writeChunks(out, `${name}-`, chunks, name, retrosDir);
    files.push(...cf);
    sections.push(
      `## Project: ${name}`,
      "",
      `- Repo: \`${p.root}\``,
      `- Since: ${p.sinceDay ?? "beginning of log"} (inclusive)`,
      `- Chunks: ${cf.length ? cf.map((f, i) => `[${i + 1}](${f})`).join(", ") : "none"}`,
      "",
      renderSignals(sig, retrosDir, "###"),
    );
  }

  // cross-project: markers and phrases that recur in 2+ projects
  const cross: string[] = ["## Cross-project", "", "| Project | Entries | Sessions | Marker hits | Range |", "|---------|--------:|---------:|------------:|-------|"];
  for (const { p, sig } of perProject) {
    const hits = sig.markers.reduce((n, m) => n + m.entries.length, 0);
    cross.push(`| ${basename(p.root)} | ${sig.total} | ${sig.perSession.length} | ${hits} | ${sig.range ? `${sig.range[0]} … ${sig.range[1]}` : "—"} |`);
  }
  cross.push("", "### Markers across projects", "");
  const mk = new Map<string, Map<string, number>>();
  for (const { p, sig } of perProject)
    for (const m of sig.markers) {
      const row = mk.get(m.label) ?? new Map<string, number>();
      row.set(basename(p.root), m.entries.length);
      mk.set(m.label, row);
    }
  const mkRows = [...mk.entries()].sort((a, b) => b[1].size - a[1].size);
  if (!mkRows.length) cross.push("None found.");
  for (const [label, row] of mkRows) cross.push(`- **${label}** — ${[...row.entries()].map(([n, c]) => `${n}: ${c}`).join(", ")}`);
  cross.push("", "### Phrases repeated in 2+ projects", "");
  const ph = new Map<string, { name: string; count: number; e: LogEntry }[]>();
  for (const { p, entries } of perProject)
    for (const h of repeatedPhrases(entries, 200)) {
      const arr = ph.get(h.phrase) ?? [];
      arr.push({ name: basename(p.root), count: h.count, e: h.entries[0]! });
      ph.set(h.phrase, arr);
    }
  const shared = [...ph.entries()].filter(([, v]) => v.length >= 2).sort((a, b) => b[1].length - a[1].length).slice(0, 30);
  if (!shared.length) cross.push("None found.");
  for (const [phrase, v] of shared) {
    cross.push(`- "${phrase}" — ${v.map((x) => `${x.name}: ${x.count}`).join(", ")}`);
    for (const x of v) cross.push(`  - ${refLine(x.e, retrosDir, 120)}`);
  }
  cross.push("");

  const total = perProject.reduce((n, x) => n + x.entries.length, 0);
  const idx = [
    "# intent retro bundle — all projects",
    "",
    `- Generated: ${today}`,
    `- Projects: ${projects.map((p) => basename(p.root)).join(", ") || "none"}`,
    ...(skipped.length ? [`- Skipped (no CONTEXT.md with intent: on): ${skipped.map((s) => `\`${s}\``).join(", ")}`] : []),
    `- Write the harness report to: \`${reportPath}\``,
    "- Then, after the user approves proposals: `bun retro.ts --mark-done --all`",
    "",
    "Links are relative to the harness report directory.",
    "",
    ...cross,
    ...sections,
  ].join("\n");
  const indexPath = join(out, "index.md");
  writeFileSync(indexPath, idx);
  return { indexPath, files: [indexPath, ...files], reportPath, entryCount: total };
}

// ============================================================== mark done

/** Set `last_retro` in CONTEXT.md frontmatter, touching nothing else. */
export function markDone(root: string, date: string): { changed: boolean; path: string } {
  if (!DAY_RE.test(date)) throw new Error(`bad date: ${date}`);
  const path = join(root, "CONTEXT.md");
  const text = readFileSync(path, "utf8");
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) throw new Error(`${path} has no frontmatter`);
  const fm = m[1]!;
  let next: string;
  if (/^last_retro\s*:.*$/m.test(fm)) next = fm.replace(/^last_retro\s*:.*$/m, `last_retro: ${date}`);
  else next = `${fm}${nl}last_retro: ${date}`;
  if (next === fm) return { changed: false, path };
  const start = text.indexOf(fm);
  writeFileSync(path, text.slice(0, start) + next + text.slice(start + fm.length));
  return { changed: true, path };
}

// ============================================================== CLI

export function repoRootOf(p: string): string {
  const r = findGitRoot(resolve(p));
  if (r.kind !== "repo") throw new Error(`not inside a git repo: ${p}`);
  return r.root;
}

function optedIn(cfgRepos: string[]): { projects: { root: string; logDir: string; lastRetro?: string }[]; skipped: string[] } {
  const projects: { root: string; logDir: string; lastRetro?: string }[] = [];
  const skipped: string[] = [];
  for (const root of cfgRepos) {
    const meta = readContextMeta(root);
    if (!meta?.intent) skipped.push(root);
    else projects.push({ root, logDir: meta.logDir, ...(meta.lastRetro ? { lastRetro: meta.lastRetro } : {}) });
  }
  return { projects, skipped };
}

export function main(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      all: { type: "boolean" },
      since: { type: "string" },
      out: { type: "string" },
      "chunk-chars": { type: "string" },
      "gap-hours": { type: "string" },
      "mark-done": { type: "boolean" },
      date: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(
      "usage: bun retro.ts [repo] [--since YYYY-MM-DD] [--out DIR] [--chunk-chars N] [--gap-hours N]\n" +
        "       bun retro.ts --all [--since YYYY-MM-DD] [--out DIR]\n" +
        "       bun retro.ts --mark-done [repo|--all] [--date YYYY-MM-DD]",
    );
    return 0;
  }
  if (values.since && !DAY_RE.test(values.since)) throw new Error(`--since must be YYYY-MM-DD: ${values.since}`);
  const today = values.date ?? localDate(new Date());

  if (values["mark-done"]) {
    const roots = values.all ? optedIn(readConfig().repos).projects.map((p) => p.root) : [repoRootOf(positionals[0] ?? process.cwd())];
    for (const r of roots) {
      const { changed, path } = markDone(r, today);
      console.log(`${changed ? "last_retro set to" : "last_retro already"} ${today}: ${path}`);
    }
    return 0;
  }

  const opts: BundleOpts = { today };
  if (values.out) opts.outDir = values.out;
  if (values["chunk-chars"]) opts.chunkChars = Number(values["chunk-chars"]);
  if (values["gap-hours"]) opts.gapHours = Number(values["gap-hours"]);

  let res: BundleResult;
  if (values.all) {
    const cfg = readConfig();
    if (!cfg.home) throw new Error("config has no `home`; run init in your home project first");
    const { projects, skipped } = optedIn(cfg.repos);
    const homeMeta = readContextMeta(cfg.home);
    const inputs = projects.map((p) => ({ root: p.root, logDir: p.logDir, sinceDay: values.since ?? p.lastRetro?.slice(0, 10) }));
    res = buildAllBundle(inputs, { root: cfg.home, logDir: homeMeta?.logDir ?? "log/intent" }, opts, skipped);
  } else {
    const root = repoRootOf(positionals[0] ?? process.cwd());
    const meta = readContextMeta(root);
    if (!meta) throw new Error(`no CONTEXT.md in ${root}; run init first`);
    res = buildProjectBundle({ root, logDir: meta.logDir, sinceDay: values.since ?? meta.lastRetro?.slice(0, 10) }, opts);
  }
  console.log(`entries: ${res.entryCount}`);
  console.log(`report:  ${res.reportPath}`);
  console.log(`bundle:  ${res.indexPath}`);
  return 0;
}

if (import.meta.main) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (e) {
    console.error(`retro: ${(e as Error).message}`);
    process.exit(1);
  }
}
