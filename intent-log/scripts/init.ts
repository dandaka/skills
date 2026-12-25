#!/usr/bin/env bun
/**
 * intent init — opt a repo into the L1/L2 system.
 *
 *   bun init.ts [repo] [--log-dir DIR]
 *
 * Creates CONTEXT.md from templates/CONTEXT.md, pre-filled deterministically from the repo
 * (README, CLAUDE.md headings, package.json, recent git log); the agent refines the prose
 * afterwards. Creates the log dir, adds the CONTEXT.md rule line to CLAUDE.md (if there is
 * one), adds the repo to the intent config, checks (never performs) hook registration,
 * guards public repos by git-ignoring the log dir, and prints the backfill command.
 * Idempotent: a second run changes nothing and never overwrites an existing CONTEXT.md.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import { DEFAULT_LOG_DIR, configPath, findGitRoot, localDate, readConfig, readContextMeta } from "./lib.ts";

export const CLAUDE_MD_LINE =
  "Read CONTEXT.md first. At the end of any task that changes project state, decisions or open threads, update CONTEXT.md (re-read it right before writing, edit only the sections that changed, keep ≤150 lines and ≤15 KB).";

export const MAX_LINES = 150;
export const MAX_KB = 15;
const TEMPLATE = join(import.meta.dir, "templates", "CONTEXT.md");

type Env = Record<string, string | undefined>;

function readText(p: string): string | null {
  try {
    return readFileSync(p, "utf8");
  } catch {
    return null;
  }
}

function run(cmd: string[], cwd: string, env: Env): { ok: boolean; out: string; err: string; code: number } {
  const bin = Bun.which(cmd[0]!, { PATH: env.PATH ?? "" });
  if (!bin) return { ok: false, out: "", err: `${cmd[0]} not found`, code: -1 };
  try {
    const r = Bun.spawnSync({ cmd: [bin, ...cmd.slice(1)], cwd, env: env as Record<string, string>, stdout: "pipe", stderr: "pipe" });
    return { ok: r.exitCode === 0, out: r.stdout.toString().trim(), err: r.stderr.toString().trim(), code: r.exitCode ?? -1 };
  } catch (e) {
    return { ok: false, out: "", err: (e as Error).message, code: -1 };
  }
}

// ============================================================== repo facts

export interface RepoFacts {
  name: string;
  readmeTitle?: string;
  readmeParagraph?: string;
  claudeHeadings: string[];
  scripts: [string, string][];
  commits: string[];
  dirs: string[];
  goalDocs: string[];
}

function readmePath(root: string): string | null {
  for (const f of ["README.md", "readme.md", "Readme.md", "README"]) if (existsSync(join(root, f))) return join(root, f);
  return null;
}

/** First `# ` title and first prose paragraph (skips headings, badges, html, fences, tables, quotes). */
export function readmeInfo(text: string): { title?: string; paragraph?: string } {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const out: { title?: string; paragraph?: string } = {};
  let inFence = false;
  let para: string[] = [];
  for (const l of lines) {
    if (/^\s*(```|~~~)/.test(l)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const t = l.trim();
    const h1 = t.match(/^#\s+(.+)$/);
    if (h1 && !out.title) out.title = h1[1]!.trim();
    const prose = t && !/^(#|!\[|\[!\[|<|\||>|---|===|[-*]\s)/.test(t);
    if (prose) para.push(t);
    else if (para.length) break;
  }
  if (para.length) {
    const p = para.join(" ");
    out.paragraph = p.length > 600 ? `${p.slice(0, 597)}…` : p;
  }
  return out;
}

/** `#`/`##` headings outside code fences. */
export function mdHeadings(text: string): string[] {
  const out: string[] = [];
  let inFence = false;
  for (const l of text.replace(/\r\n?/g, "\n").split("\n")) {
    if (/^\s*(```|~~~)/.test(l)) inFence = !inFence;
    else if (!inFence) {
      const m = l.match(/^#{1,2}\s+(.+?)\s*#*\s*$/);
      if (m) out.push(m[1]!);
    }
  }
  return out;
}

export function repoFacts(root: string, env: Env = process.env): RepoFacts {
  const rp = readmePath(root);
  const readme = rp ? readmeInfo(readText(rp) ?? "") : {};
  const claude = readText(join(root, "CLAUDE.md"));
  let pkgName: string | undefined;
  let scripts: [string, string][] = [];
  const pkgText = readText(join(root, "package.json"));
  if (pkgText) {
    try {
      const pkg = JSON.parse(pkgText) as { name?: unknown; scripts?: Record<string, unknown> };
      if (typeof pkg.name === "string") pkgName = pkg.name;
      if (pkg.scripts && typeof pkg.scripts === "object")
        scripts = Object.entries(pkg.scripts).filter((e): e is [string, string] => typeof e[1] === "string");
    } catch {
      /* ignore invalid package.json */
    }
  }
  const log = run(["git", "-C", root, "log", "-n", "15", "--date=short", "--pretty=format:%ad %s"], root, env);
  let dirs: string[] = [];
  try {
    dirs = readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith(".") && d.name !== "node_modules")
      .map((d) => d.name)
      .sort();
  } catch {
    /* unreadable */
  }
  const goalDocs = ["GOAL.md", "GOALS.md", "ROADMAP.md", "VISION.md", "docs/GOAL.md", "docs/ROADMAP.md"].filter((f) => existsSync(join(root, f)));
  const facts: RepoFacts = {
    name: pkgName || readme.title || basename(root),
    claudeHeadings: claude ? mdHeadings(claude) : [],
    scripts,
    commits: log.ok && log.out ? log.out.split("\n") : [],
    dirs,
    goalDocs,
  };
  if (readme.title) facts.readmeTitle = readme.title;
  if (readme.paragraph) facts.readmeParagraph = readme.paragraph;
  return facts;
}

// ============================================================== render

export interface RenderOpts {
  logDir: string;
  today: string;
}

function cap<T>(xs: T[], n: number): { items: T[]; more: number } {
  return { items: xs.slice(0, n), more: Math.max(0, xs.length - n) };
}

/** Fill the template. Lists shrink until the result fits in MAX_LINES. */
export function renderContext(f: RepoFacts, o: RenderOpts, template = readFileSync(TEMPLATE, "utf8")): string {
  for (let limit = 20; ; limit = Math.max(0, limit - 3)) {
    const goal: string[] = [];
    goal.push(f.readmeParagraph ?? "TODO: one paragraph on what this project is for.");
    if (f.goalDocs.length) goal.push("", `Deeper goals: ${f.goalDocs.map((d) => `[${d}](${d})`).join(", ")}.`);

    const c = cap(f.commits, Math.min(15, limit));
    const state = c.items.length ? ["Recent commits (newest first; summarise, then delete this list):", "", ...c.items.map((s) => `- ${s}`)] : ["TODO: what is true right now."];

    const map: string[] = [];
    const d = cap(f.dirs, limit);
    if (d.items.length) map.push("Top-level folders:", "", ...d.items.map((x) => `- \`${x}/\` — TODO`), ...(d.more ? [`- … ${d.more} more`] : []), "");
    if (f.claudeHeadings.length) {
      const h = cap(f.claudeHeadings, limit);
      map.push("CLAUDE.md sections (rules live there):", "", ...h.items.map((x) => `- CLAUDE.md § ${x}`), ...(h.more ? [`- … ${h.more} more`] : []), "");
    }
    if (f.scripts.length) {
      const s = cap(f.scripts, Math.min(12, limit));
      map.push("Scripts (package.json):", "", ...s.items.map(([k, v]) => `- \`${k}\` — \`${v.length > 80 ? `${v.slice(0, 77)}…` : v}\``), ...(s.more ? [`- … ${s.more} more`] : []), "");
    }
    map.push(`L2 intent log: \`${o.logDir}/\` (retros only; see Gotchas).`);

    const vars: Record<string, string> = {
      LOG_DIR: o.logDir,
      UPDATED: o.today,
      NAME: f.name,
      GOAL: goal.join("\n"),
      STATE: state.join("\n"),
      MAP: map.join("\n"),
      DECISIONS: `- ${o.today}: opted into the intent log (L1 \`CONTEXT.md\`, L2 \`${o.logDir}/\`).`,
      THREADS: "- TODO: what is in flight; what is waiting on the user.",
      GOTCHAS: `- \`${o.logDir}/\` is the raw prompt log. Do not read it during normal work; it is for retrospectives only.`,
    };
    const text = template.replace(/\{\{([A-Z_]+)\}\}/g, (m, k: string) => vars[k] ?? m);
    if (text.split("\n").length <= MAX_LINES || limit === 0) return text;
  }
}

// ============================================================== steps

export type Visibility = "PUBLIC" | "PRIVATE" | "INTERNAL" | "unknown";

export interface InitOpts {
  env?: Env;
  today?: string;
  logDir?: string;
  /** Path to register.ts (default: next to this file; env INTENT_REGISTER_SCRIPT overrides). */
  registerScript?: string;
}

export interface InitResult {
  root: string;
  logDir: string;
  context: "created" | "kept" | "kept-intent-off";
  claudeMd: "added" | "present" | "no-file";
  config: { path: string; addedRepo: boolean; setHome: boolean };
  visibility: Visibility;
  visibilityNote: string;
  gitignore: "added" | "present" | "untouched";
  hook: "registered" | "not-registered" | "unknown";
  hookNote: string;
  backfill: string[];
  report: string[];
}

export function addClaudeLine(root: string): InitResult["claudeMd"] {
  const p = join(root, "CLAUDE.md");
  const text = readText(p);
  if (text === null) return "no-file";
  if (text.includes("Read CONTEXT.md first")) return "present";
  appendFileSync(p, `${text.endsWith("\n") || text === "" ? "" : "\n"}\n${CLAUDE_MD_LINE}\n`);
  return "added";
}

export function addToConfig(root: string): InitResult["config"] {
  const path = configPath();
  const text = readText(path);
  const raw = (text ? JSON.parse(text) : {}) as Record<string, unknown>;
  const cfg = readConfig(path);
  const addedRepo = !cfg.repos.includes(root);
  const setHome = !cfg.home;
  if (addedRepo) raw.repos = [...(Array.isArray(raw.repos) ? raw.repos : []), root];
  if (setHome) raw.home = root;
  if (addedRepo || setHome) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(raw, null, 2)}\n`);
  }
  return { path, addedRepo, setHome };
}

export function detectVisibility(root: string, env: Env): { visibility: Visibility; note: string } {
  const remotes = run(["git", "-C", root, "remote"], root, env);
  if (!remotes.ok || !remotes.out) return { visibility: "unknown", note: "no git remote" };
  const r = run(["gh", "repo", "view", "--json", "visibility"], root, env);
  if (!r.ok) return { visibility: "unknown", note: `gh failed: ${(r.err || r.out).split("\n")[0] || `exit ${r.code}`}` };
  let v = r.out;
  try {
    v = (JSON.parse(r.out) as { visibility?: string }).visibility ?? "";
  } catch {
    /* plain output */
  }
  v = v.trim().toUpperCase();
  if (v === "PUBLIC" || v === "PRIVATE" || v === "INTERNAL") return { visibility: v, note: "from gh" };
  return { visibility: "unknown", note: `unexpected gh output: ${r.out.slice(0, 80)}` };
}

export function ignoreLogDir(root: string, logDir: string): "added" | "present" | "untouched" {
  const rel = isAbsolute(logDir) ? relative(root, logDir) : logDir;
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return "untouched";
  const norm = (s: string) => s.trim().replace(/^\/+/, "").replace(/\/+$/, "");
  const p = join(root, ".gitignore");
  const text = readText(p) ?? "";
  if (text.split(/\r?\n/).some((l) => norm(l) === norm(rel))) return "present";
  const sep = text === "" || text.endsWith("\n") ? "" : "\n";
  appendFileSync(p, `${sep}${text ? "\n" : ""}# intent L2 log (raw user prompts): never publish\n/${norm(rel)}/\n`);
  return "added";
}

export function checkHook(env: Env, script?: string): { hook: InitResult["hook"]; note: string } {
  const s = script ?? env.INTENT_REGISTER_SCRIPT ?? join(import.meta.dir, "register.ts");
  if (!existsSync(s)) return { hook: "unknown", note: `${s} not found` };
  try {
    const r = Bun.spawnSync({ cmd: [process.execPath, s, "--check"], env: env as Record<string, string>, stdout: "pipe", stderr: "pipe" });
    const msg = (r.stdout.toString() + r.stderr.toString()).trim().split("\n")[0] ?? "";
    if (r.exitCode === 0) return { hook: "registered", note: msg };
    if (r.exitCode === 1) return { hook: "not-registered", note: msg };
    return { hook: "unknown", note: msg || `exit ${r.exitCode}` };
  } catch (e) {
    return { hook: "unknown", note: (e as Error).message };
  }
}

export function init(repoArg: string, opts: InitOpts = {}): InitResult {
  const env = opts.env ?? process.env;
  const today = opts.today ?? localDate(new Date());
  const m = findGitRoot(resolve(repoArg));
  if (m.kind !== "repo") throw new Error(`not inside a git repo: ${repoArg}`);
  const root = m.root;
  const report: string[] = [`repo: ${root}`];

  // 1. CONTEXT.md
  const meta = readContextMeta(root);
  const logDir = meta?.fields.log_dir || opts.logDir || DEFAULT_LOG_DIR;
  let context: InitResult["context"];
  if (meta) {
    context = meta.intent ? "kept" : "kept-intent-off";
    report.push(
      meta.intent
        ? "CONTEXT.md: exists, kept as is"
        : "CONTEXT.md: exists WITHOUT `intent: on` in its frontmatter — kept as is; add `intent: on` (and `log_dir`) to opt in",
    );
  } else {
    writeFileSync(join(root, "CONTEXT.md"), renderContext(repoFacts(root, env), { logDir, today }));
    context = "created";
    report.push("CONTEXT.md: created from the template — refine the prose (Goal, Current state, Map) now");
  }

  // 2. log dir
  const base = isAbsolute(logDir) ? logDir : join(root, logDir);
  const hadDir = existsSync(base) && statSync(base).isDirectory();
  mkdirSync(base, { recursive: true });
  report.push(`log dir: ${logDir}/ ${hadDir ? "exists" : "created"}`);

  // 3. CLAUDE.md line
  const claudeMd = addClaudeLine(root);
  report.push(
    claudeMd === "added"
      ? "CLAUDE.md: added the CONTEXT.md rule line"
      : claudeMd === "present"
        ? "CLAUDE.md: rule line already present"
        : "CLAUDE.md: none in this repo — nothing created; add the rule line wherever this repo keeps agent rules",
  );

  // 4. config
  const config = addToConfig(root);
  report.push(
    `config ${config.path}: ${config.addedRepo ? "repo added" : "repo already listed"}${config.setHome ? "; home set to this repo" : ""}`,
  );

  // 5. public-repo guard
  const vis = detectVisibility(root, env);
  let gitignore: InitResult["gitignore"] = "untouched";
  if (vis.visibility === "PUBLIC") {
    gitignore = ignoreLogDir(root, logDir);
    report.push(
      gitignore === "added"
        ? `visibility: PUBLIC — added /${logDir}/ to .gitignore (L2 holds raw prompts; it must not be published)`
        : gitignore === "present"
          ? `visibility: PUBLIC — ${logDir}/ already in .gitignore`
          : `visibility: PUBLIC — log dir is outside the repo, .gitignore untouched`,
    );
  } else if (vis.visibility === "unknown") {
    report.push(`visibility: unknown (${vis.note}) — .gitignore untouched; if this repo is or becomes public, git-ignore /${logDir}/`);
  } else {
    report.push(`visibility: ${vis.visibility} — log dir will be committed`);
  }

  // 6. hook registration (check only)
  const hk = checkHook(env, opts.registerScript);
  const regCmd = `bun ${join(import.meta.dir, "register.ts")}`;
  report.push(
    hk.hook === "registered"
      ? "hook: registered on this machine"
      : hk.hook === "not-registered"
        ? `hook: NOT registered on this machine. Register only if the user asks: ${regCmd}`
        : `hook: unknown (${hk.note})`,
  );

  // 7. backfill offer
  const exp = join(import.meta.dir, "export.ts");
  const backfill = [`bun ${exp} --project ${root}`, `bun ${exp} --all --dry-run`];
  report.push("backfill (not run; ask the user first):", ...backfill.map((b) => `  ${b}`));

  return {
    root,
    logDir,
    context,
    claudeMd,
    config,
    visibility: vis.visibility,
    visibilityNote: vis.note,
    gitignore,
    hook: hk.hook,
    hookNote: hk.note,
    backfill,
    report,
  };
}

export function main(argv: string[]): number {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { "log-dir": { type: "string" }, help: { type: "boolean", short: "h" } },
  });
  if (values.help) {
    console.log("usage: bun init.ts [repo] [--log-dir DIR]");
    return 0;
  }
  const r = init(positionals[0] ?? process.cwd(), values["log-dir"] ? { logDir: values["log-dir"] } : {});
  console.log(r.report.join("\n"));
  return 0;
}

if (import.meta.main) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (e) {
    console.error(`init: ${(e as Error).message}`);
    process.exit(1);
  }
}
