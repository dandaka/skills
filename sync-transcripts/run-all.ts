#!/usr/bin/env bun
/**
 * Unattended sync: convert every source, summarize new calls, commit log/calls.
 * The dn-kb post-commit hook pushes. Meant to be run by launchd
 * (~/Library/LaunchAgents/com.dandaka.sync-transcripts.plist) but safe to run by hand.
 *
 *   bun run-all.ts               # full run
 *   bun run-all.ts --no-commit   # convert + summarize, leave changes uncommitted
 *   bun run-all.ts --push-only   # just rebase onto origin and push stranded commits
 *
 * Steps never abort the run: a failing source is logged and the rest continue.
 * Only paths under log/calls/ are committed (`git commit -- log/calls`), so
 * unrelated work in progress in the repo is never swept in.
 */

import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync, readFileSync, unlinkSync } from "fs";
import { join } from "path";
import { homedir } from "os";

const KB = process.env.SYNC_KB_DIR ?? join(homedir(), "projects/dn-kb");
const CALLS = "log/calls/";
const SKILL = import.meta.dir;
const LOCK = join(homedir(), ".cache/sync-transcripts/run-all.lock");
const OO_MEETINGS = join(homedir(), "Library/Application Support/OpenOats/Meetings");
const SETTLE_MS = 60_000;
const noCommit = process.argv.includes("--no-commit");

const log = (s: string) => console.log(`[${new Date().toISOString()}] ${s}`);

// --- lock: one run at a time; a lock whose pid is gone is stale ---
function acquireLock(): boolean {
  mkdirSync(join(homedir(), ".cache/sync-transcripts"), { recursive: true });
  if (existsSync(LOCK)) {
    const pid = Number(readFileSync(LOCK, "utf-8").trim());
    try {
      process.kill(pid, 0);
      return false;
    } catch {
      /* stale */
    }
  }
  writeFileSync(LOCK, String(process.pid));
  return true;
}
const releaseLock = () => existsSync(LOCK) && unlinkSync(LOCK);

// --- settle: OpenOats writes a meeting in stages; wait until nothing changed for a minute ---
function newestMtime(dir: string, depth = 2): number {
  if (!existsSync(dir)) return 0;
  let max = statSync(dir).mtimeMs;
  if (depth === 0) return max;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    max = Math.max(max, st.isDirectory() ? newestMtime(p, depth - 1) : st.mtimeMs);
  }
  return max;
}
async function settle() {
  const deadline = Date.now() + 15 * 60_000;
  while (Date.now() < deadline) {
    const age = Date.now() - newestMtime(OO_MEETINGS);
    if (age >= SETTLE_MS) return;
    log(`OpenOats changed ${Math.round(age / 1000)}s ago, waiting to settle`);
    await Bun.sleep(SETTLE_MS - age + 1000);
  }
}

function run(cmd: string[], label: string): { ok: boolean; out: string } {
  log(`▶ ${label}`);
  const p = Bun.spawnSync(cmd, { cwd: KB, stdout: "pipe", stderr: "pipe" });
  const out = p.stdout.toString();
  const err = p.stderr.toString();
  if (out.trim()) console.log(out.trimEnd());
  if (err.trim()) console.error(err.trimEnd());
  // convert scripts use exit 2 for "skipped, too short" — not a failure
  const ok = p.exitCode === 0 || p.exitCode === 2;
  if (!ok) log(`✗ ${label} exited ${p.exitCode}`);
  return { ok, out };
}

const git = (...a: string[]) => Bun.spawnSync(["git", ...a], { cwd: KB, stdout: "pipe", stderr: "pipe" });
const aheadCount = () => Number(git("rev-list", "--count", "@{u}..HEAD").stdout.toString().trim() || "0");

/**
 * The post-commit hook pushes, but another machine (e.g. the Mac Mini) may have
 * pushed first, leaving the commit stranded locally. If so: fetch, rebase onto
 * the remote (autostash keeps any unrelated work in progress), push. A rebase
 * conflict is aborted so the repo is never left mid-rebase.
 */
function ensurePushed(): boolean {
  for (let attempt = 1; attempt <= 3; attempt++) {
    git("fetch", "-q");
    if (aheadCount() === 0) return true;
    log(`local is ahead of origin (attempt ${attempt}), rebasing and pushing`);
    const r = git("pull", "--rebase", "--autostash", "-q");
    if (r.exitCode !== 0) {
      console.error(r.stderr.toString().trimEnd());
      git("rebase", "--abort");
      log("✗ rebase failed and was aborted; leaving commits unpushed");
      return false;
    }
    const p = git("push", "-q", "origin", "HEAD");
    if (p.exitCode === 0 && aheadCount() === 0) {
      log("pushed");
      return true;
    }
    console.error(p.stderr.toString().trimEnd());
  }
  log("✗ push still failing after 3 attempts");
  return false;
}

function notify(title: string, body: string) {
  const esc = (s: string) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  Bun.spawnSync(["osascript", "-e", `display notification "${esc(body)}" with title "${esc(title)}"`]);
}

/**
 * The interactive `claude auth login` session expires within weeks. For unattended
 * runs, a long-lived token from `claude setup-token` can be stored in the Keychain:
 *   security add-generic-password -a "$USER" -s sync-transcripts-claude-token -w '<token>'
 * When present it is passed to the Agent SDK; otherwise the normal login is used.
 */
function loadToken() {
  if (process.env.CLAUDE_CODE_OAUTH_TOKEN) return;
  const p = Bun.spawnSync(["security", "find-generic-password", "-s", "sync-transcripts-claude-token", "-w"]);
  const tok = p.stdout.toString().trim();
  if (p.exitCode === 0 && tok) process.env.CLAUDE_CODE_OAUTH_TOKEN = tok;
}

async function main() {
  if (process.argv.includes("--push-only")) {
    process.exitCode = ensurePushed() ? 0 : 1;
    return;
  }
  loadToken();
  if (!acquireLock()) {
    log("another run is in progress, exiting");
    return;
  }
  try {
    await settle();

    const sources: [string, string][] = [
      ["sync.ts", "Hyprnote"],
      ["zoom.ts", "Zoom"],
      ["openoats.ts", "OpenOats"],
      ["voicememos.ts", "Voice Memos"],
    ];
    for (const [script, label] of sources) {
      run(["bun", join(SKILL, script), CALLS, "--convert"], `${label} convert`);
    }

    const sum = run(["bun", join(SKILL, "summarize.ts"), CALLS], "summarize");
    if (!sum.ok) notify("Call transcript sync", "Summaries failed (Claude login expired?) — see ~/Library/Logs/sync-transcripts.log");
    const titles = sum.out
      .split("\n")
      .filter((l) => l.startsWith("SUMMARIZED "))
      .map((l) => l.split(" | ").slice(1).join(" | ").trim());

    const status = Bun.spawnSync(["git", "status", "--porcelain", "--", CALLS], { cwd: KB }).stdout.toString().trim();
    if (!status) {
      log("no changes in log/calls");
      return;
    }
    if (noCommit) {
      log(`--no-commit: leaving changes:\n${status}`);
      return;
    }

    Bun.spawnSync(["git", "add", "--", CALLS], { cwd: KB });
    const subject = titles.length
      ? `Calls: auto-sync ${titles.length} transcript${titles.length > 1 ? "s" : ""}`
      : "Calls: auto-sync transcripts";
    const body = titles.length ? "\n\n" + titles.map((t) => `- ${t}`).join("\n") : "";
    const c = run(["git", "commit", "-m", subject + body, "--", CALLS], "git commit (post-commit hook pushes)");
    if (!c.ok) {
      notify("Call transcript sync", "git commit failed — see ~/Library/Logs/sync-transcripts.log");
      return;
    }
    const pushed = ensurePushed();
    if (titles.length) notify("Call transcripts synced", titles.join("\n") + (pushed ? "" : "\n⚠ not pushed"));
    else if (!pushed) notify("Call transcript sync", "Committed but not pushed — see ~/Library/Logs/sync-transcripts.log");
  } finally {
    releaseLock();
  }
}

await main();
