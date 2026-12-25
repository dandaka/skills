#!/usr/bin/env bun
/**
 * intent CLI.
 *
 *   bun cli.ts status [repo]       per opted-in repo: entries, last entry, last retro
 *   bun cli.ts commit [repo]       stage + commit ONLY the repo's log dir (no push)
 *   bun cli.ts init [repo] ...     → init.ts
 *   bun cli.ts retro ...           → retro.ts
 *   bun cli.ts export ...          → export.ts
 *   bun cli.ts register ...        → register.ts
 */
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { DEFAULT_LOG_DIR, localDate, readConfig, readContextMeta } from "./lib.ts";
import { MAX_KB, MAX_LINES, main as initMain } from "./init.ts";
import { gatherEntries, main as retroMain, repoRootOf } from "./retro.ts";

// ============================================================== status

export interface RepoStatus {
  root: string;
  state: "on" | "off" | "no-context" | "missing";
  logDir: string;
  entries: number;
  lastEntry?: string;
  lastRetro?: string;
  /** Size of CONTEXT.md, set only when it is over one of its limits. */
  contextOver?: string;
}

/** Lines alone are not enough: a file can stay under 150 lines by making them very long. */
function contextOver(root: string): string | undefined {
  const text = readFileSync(join(root, "CONTEXT.md"), "utf8");
  const lines = text.replace(/\n$/, "").split("\n").length;
  const kb = Buffer.byteLength(text) / 1024;
  return lines > MAX_LINES || kb > MAX_KB ? `${lines} lines, ${kb.toFixed(1)} KB` : undefined;
}

export function repoStatus(root: string): RepoStatus {
  if (!existsSync(root)) return { root, state: "missing", logDir: DEFAULT_LOG_DIR, entries: 0 };
  const meta = readContextMeta(root);
  const logDir = meta?.logDir ?? DEFAULT_LOG_DIR;
  const entries = gatherEntries(root, logDir);
  const s: RepoStatus = { root, state: meta ? (meta.intent ? "on" : "off") : "no-context", logDir, entries: entries.length };
  const last = entries[entries.length - 1];
  if (last) s.lastEntry = `${last.day} ${last.time}`;
  if (meta?.lastRetro) s.lastRetro = meta.lastRetro;
  const over = meta ? contextOver(root) : undefined;
  if (over) s.contextOver = over;
  return s;
}

function tilde(p: string): string {
  const h = homedir();
  return p === h || p.startsWith(`${h}/`) ? `~${p.slice(h.length)}` : p;
}

export function renderStatus(rows: RepoStatus[], home?: string): string {
  const o = ["| Repo | Intent | Entries | Last entry | Last retro |", "|------|--------|--------:|------------|------------|"];
  for (const r of rows)
    o.push(`| ${tilde(r.root)}${r.root === home ? " (home)" : ""} | ${r.state} | ${r.entries} | ${r.lastEntry ?? "—"} | ${r.lastRetro ?? "—"} |`);
  if (!rows.length) o.push("| (no repos in config; run init) | | | | |");
  for (const r of rows)
    if (r.contextOver) o.push("", `${tilde(r.root)}: CONTEXT.md is over the limit (${MAX_LINES} lines, ${MAX_KB} KB): ${r.contextOver}`);
  return o.join("\n");
}

// ============================================================== commit

export interface CommitResult {
  committed: boolean;
  message: string;
  note: string;
  sha?: string;
}

function git(root: string, args: string[]): { ok: boolean; out: string; err: string } {
  const r = Bun.spawnSync({ cmd: ["git", "-C", root, ...args], stdout: "pipe", stderr: "pipe" });
  return { ok: r.exitCode === 0, out: r.stdout.toString().trim(), err: r.stderr.toString().trim() };
}

/** Stage and commit only `<log_dir>` of the repo. Other staged or unstaged changes are left alone. */
export function commitLog(repoArg: string, today = localDate(new Date())): CommitResult {
  const root = repoRootOf(repoArg);
  const logDir = readContextMeta(root)?.logDir ?? DEFAULT_LOG_DIR;
  const rel = isAbsolute(logDir) ? relative(root, logDir) : logDir;
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error(`log dir ${logDir} is outside the repo ${root}`);
  const message = `intent: log ${today}`;
  if (!existsSync(join(root, rel))) return { committed: false, message, note: `no ${rel}/ yet; nothing to commit` };
  const st = git(root, ["status", "--porcelain", "--untracked-files=all", "--", rel]);
  if (!st.ok) throw new Error(`git status failed: ${st.err}`);
  if (!st.out) {
    const ign = git(root, ["check-ignore", "-q", rel]).ok;
    return { committed: false, message, note: ign ? `${rel}/ is git-ignored; nothing to commit` : `${rel}/ unchanged; nothing to commit` };
  }
  const add = git(root, ["add", "--", rel]);
  if (!add.ok) throw new Error(`git add failed: ${add.err}`);
  // pathspec commit: only the log dir goes in, whatever else is staged stays staged
  const c = git(root, ["commit", "-q", "-m", message, "--", rel]);
  if (!c.ok) throw new Error(`git commit failed: ${c.err || c.out}`);
  return { committed: true, message, note: `committed ${rel}/`, sha: git(root, ["rev-parse", "--short", "HEAD"]).out };
}

// ============================================================== dispatch

const USAGE = `usage: bun cli.ts <command> [args]
  status [repo]              entries, last entry and last retro per opted-in repo
  commit [repo]              commit only the repo's log dir (no push)
  init [repo] [--log-dir D]  opt a repo in (see init.ts)
  retro [repo|--all] ...     build a retro bundle; --mark-done after approval (see retro.ts)
  export ...                 historical backfill (see export.ts)
  register [--check]         register the capture hook on this machine (see register.ts)`;

function runScript(name: string, args: string[]): number {
  const r = Bun.spawnSync({ cmd: [process.execPath, join(import.meta.dir, name), ...args], stdout: "inherit", stderr: "inherit", stdin: "inherit" });
  return r.exitCode ?? 1;
}

export function main(argv: string[]): number {
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case "status": {
      const cfg = readConfig();
      const roots = rest[0] ? [repoRootOf(rest[0])] : cfg.repos;
      console.log(renderStatus(roots.map(repoStatus), cfg.home));
      return 0;
    }
    case "commit": {
      const r = commitLog(rest[0] ?? process.cwd());
      console.log(r.committed ? `${r.note}: ${r.sha} "${r.message}" (not pushed)` : r.note);
      return 0;
    }
    case "init":
      return initMain(rest);
    case "retro":
      return retroMain(rest);
    case "export":
      return runScript("export.ts", rest);
    case "register":
      return runScript("register.ts", rest);
    default:
      console.log(USAGE);
      return cmd && cmd !== "help" && cmd !== "--help" && cmd !== "-h" ? 2 : 0;
  }
}

if (import.meta.main) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (e) {
    console.error(`intent: ${(e as Error).message}`);
    process.exit(1);
  }
}
