#!/usr/bin/env bun
/**
 * intent — register the L2 hook as a global `UserPromptSubmit` hook.
 *
 *   bun register.ts [--settings <path>] [--check]
 *
 * Default settings file: ~/.claude/settings.json. Idempotent: if any UserPromptSubmit hook
 * already runs `intent-log/hook.ts`, nothing changes. Otherwise a timestamped backup is written
 * next to the file, then one new group is appended after the existing ones. Other keys and
 * hooks are kept as they are (order included). `--check` only reports: exit 0 if registered,
 * 1 if not.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const HOOK_PATH = join(import.meta.dir, "hook.ts");
export const HOOK_TIMEOUT_S = 5;

// biome-ignore lint/suspicious/noExplicitAny: arbitrary settings JSON
type Settings = Record<string, any>;

const shq = (s: string) => (/^[\w@%+=:,./-]+$/.test(s) ? s : `"${s.replace(/(["\\$`])/g, "\\$1")}"`);

/** Absolute bun (hooks may run without ~/.bun/bin on PATH) + absolute hook.ts. */
export function defaultCommand(): string {
  const bun = process.execPath.endsWith("/bun") ? process.execPath : "bun";
  return `${shq(bun)} ${shq(HOOK_PATH)}`;
}

const INTENT_HOOK_RE = /(^|[\s"'/])intent-log\/(scripts\/)?hook\.ts(["'\s]|$)/;

/** The command of an already-registered intent hook, or null. */
export function findIntentHook(settings: Settings): string | null {
  const groups = settings?.hooks?.UserPromptSubmit;
  if (!Array.isArray(groups)) return null;
  for (const g of groups) {
    for (const h of Array.isArray(g?.hooks) ? g.hooks : []) {
      if (typeof h?.command === "string" && INTENT_HOOK_RE.test(h.command)) return h.command;
    }
  }
  return null;
}

/** Pure: returns settings with the hook appended (mutates and returns the given object). */
export function addHook(settings: Settings, command: string): { changed: boolean; settings: Settings } {
  if (findIntentHook(settings)) return { changed: false, settings };
  if (settings.hooks === undefined) settings.hooks = {};
  if (!settings.hooks || typeof settings.hooks !== "object" || Array.isArray(settings.hooks)) {
    throw new Error("settings.hooks is not an object");
  }
  const ups = settings.hooks.UserPromptSubmit;
  if (ups !== undefined && !Array.isArray(ups)) throw new Error("settings.hooks.UserPromptSubmit is not an array");
  settings.hooks.UserPromptSubmit = [...(ups ?? []), { hooks: [{ type: "command", command, timeout: HOOK_TIMEOUT_S }] }];
  return { changed: true, settings };
}

export interface RegisterOpts {
  settingsPath?: string;
  command?: string;
  check?: boolean;
}

export interface RegisterResult {
  settingsPath: string;
  /** Registered after this run (or already, for --check). */
  registered: boolean;
  changed: boolean;
  existing?: string;
  backup?: string;
}

function stamp(d = new Date()): string {
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}-${p(d.getMilliseconds(), 3)}`;
}

export function register(opts: RegisterOpts = {}): RegisterResult {
  const settingsPath = opts.settingsPath ?? join(homedir(), ".claude", "settings.json");
  const command = opts.command ?? defaultCommand();
  const exists = existsSync(settingsPath);
  const text = exists ? readFileSync(settingsPath, "utf8") : "{}\n";
  const settings = JSON.parse(text) as Settings;
  if (!settings || typeof settings !== "object" || Array.isArray(settings)) throw new Error(`${settingsPath}: not a JSON object`);

  const existing = findIntentHook(settings);
  if (existing) return { settingsPath, registered: true, changed: false, existing };
  if (opts.check) return { settingsPath, registered: false, changed: false };

  const { settings: next } = addHook(settings, command);
  const out = `${JSON.stringify(next, null, 2)}\n`;
  JSON.parse(out); // paranoia: never write something unparseable

  // Write through a symlink to its target; keep the file mode.
  const target = exists ? realpathSync(settingsPath) : settingsPath;
  const mode = exists ? statSync(target).mode & 0o777 : 0o600;
  let backup: string | undefined;
  if (exists) {
    backup = `${settingsPath}.bak-${stamp()}`;
    copyFileSync(target, backup);
  } else {
    mkdirSync(dirname(target), { recursive: true });
  }
  const tmp = `${target}.intent-tmp-${process.pid}`;
  writeFileSync(tmp, out, { mode });
  renameSync(tmp, target);
  return { settingsPath, registered: true, changed: true, backup };
}

function usage(): never {
  console.error("usage: bun register.ts [--settings <path>] [--check]");
  process.exit(2);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const opts: RegisterOpts = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--check") opts.check = true;
    else if (a === "--settings") opts.settingsPath = args[++i] ?? usage();
    else if (a === "-h" || a === "--help") usage();
    else usage();
  }
  try {
    const r = register(opts);
    if (r.existing) console.log(`registered: ${r.settingsPath} already runs ${r.existing}`);
    else if (!r.registered) console.log(`not registered in ${r.settingsPath}`);
    else console.log(`registered in ${r.settingsPath}${r.backup ? ` (backup: ${r.backup})` : ""}`);
    process.exit(r.registered ? 0 : 1);
  } catch (e) {
    console.error(`register: ${(e as Error).message}`);
    process.exit(2);
  }
}
