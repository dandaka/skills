#!/usr/bin/env bun
// Push login cookies for chosen sites from this Mac's Chrome into a Chrome on the Mac Mini.
// Usage: bun push-login.ts github.com linear.app --host <ssh-host> [--port 9223] [--browser chrome|beta] [--profile Default] [--dry-run]
// See "Copy a login from another machine" in skill.md.

import { Database } from "bun:sqlite";
import { pbkdf2Sync, createDecipheriv } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";

const LOCAL_TUNNEL_PORT = 19300 + Math.floor(Math.random() * 600);

const BROWSERS = {
  chrome: { dir: "Google/Chrome", keychains: ["Chrome Safe Storage"] },
  // Seen on macOS: Beta keeps its key under the name of the stable Chrome.
  beta: { dir: "Google/Chrome Beta", keychains: ["Chrome Beta Safe Storage", "Chrome Safe Storage"] },
} as const;

type Args = { domains: string[]; host: string; port: number; browser: keyof typeof BROWSERS; profile: string; dryRun: boolean };

function parseArgs(argv: string[]): Args {
  const a: Args = { domains: [], host: "", port: 9223, browser: "chrome", profile: "Default", dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    if (v === "--host") a.host = argv[++i];
    else if (v === "--port") a.port = Number(argv[++i]);
    else if (v === "--browser") a.browser = argv[++i] as Args["browser"];
    else if (v === "--profile") a.profile = argv[++i];
    else if (v === "--dry-run") a.dryRun = true;
    else if (v.startsWith("--")) throw new Error(`unknown flag ${v}`);
    else a.domains.push(v.replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^\./, "").toLowerCase());
  }
  if (!a.domains.length) throw new Error("name at least one site, e.g. github.com");
  if (!a.host) throw new Error("--host <ssh-host> is required (the machine whose Chrome gets the login)");
  if (!BROWSERS[a.browser]) throw new Error("--browser must be chrome or beta");
  return a;
}

/** The first of these items that exists. Without -w nothing is read, so macOS asks once at most. */
function keychainPassword(services: readonly string[]): string {
  const service = services.find((name) => Bun.spawnSync(["security", "find-generic-password", "-s", name]).exitCode === 0);
  if (!service) throw new Error(`no "${services.join('" or "')}" in the Keychain`);
  const r = Bun.spawnSync(["security", "find-generic-password", "-w", "-s", service]);
  if (r.exitCode !== 0) throw new Error(`could not read "${service}" from Keychain (denied)`);
  return r.stdout.toString().trim();
}

type Row = {
  host_key: string; name: string; value: string; encrypted_value: Uint8Array; path: string;
  expires_utc: number; is_secure: number; is_httponly: number; has_expires: number;
  samesite: number; priority: number; source_scheme: number; source_port: number; top_frame_site_key: string;
};

function readCookies(a: Args) {
  const b = BROWSERS[a.browser];
  const folder = join(homedir(), "Library/Application Support", b.dir, a.profile);
  // Newer Chrome keeps it in Network/.
  const src = [join(folder, "Network/Cookies"), join(folder, "Cookies")].find((path) => existsSync(path));
  if (!src) throw new Error(`no cookie DB in ${folder}`);
  const tmp = mkdtempSync(join(tmpdir(), "push-login-"));
  try {
    const copy = join(tmp, "Cookies");
    copyFileSync(src, copy);
    if (existsSync(src + "-journal")) copyFileSync(src + "-journal", copy + "-journal");
    const db = new Database(copy, { readonly: true });
    const version = Number((db.query("select value from meta where key='version'").get() as { value: string }).value);
    const rows = db.query("select * from cookies").all() as Row[];
    db.close();

    const matches = rows.filter((r) => {
      const h = r.host_key.replace(/^\./, "").toLowerCase();
      return a.domains.some((d) => h === d || h.endsWith("." + d));
    });
    if (!matches.length) return { cookies: [], skipped: 0 };

    const key = pbkdf2Sync(keychainPassword(b.keychains), "saltysalt", 1003, 16, "sha1");
    const iv = Buffer.alloc(16, " ");
    let skipped = 0;
    const cookies: Record<string, unknown>[] = [];
    for (const r of matches) {
      if (r.top_frame_site_key) { skipped++; continue; } // partitioned (CHIPS) cookies: not login state
      let value = r.value;
      const enc = Buffer.from(r.encrypted_value);
      if (!value && enc.length) {
        if (enc.subarray(0, 3).toString() !== "v10") { skipped++; continue; }
        const d = createDecipheriv("aes-128-cbc", key, iv);
        let plain = Buffer.concat([d.update(enc.subarray(3)), d.final()]);
        if (version >= 24) plain = plain.subarray(32); // SHA-256 of host_key prefix
        value = plain.toString("utf8");
        if (/[\x00-\x08\x0e-\x1f]/.test(value)) throw new Error(`decrypt produced garbage for ${r.host_key} ${r.name}: wrong Keychain key?`);
      }
      const hostOnly = !r.host_key.startsWith(".");
      const secure = !!r.is_secure;
      const c: Record<string, unknown> = {
        name: r.name, value, path: r.path, secure, httpOnly: !!r.is_httponly,
        priority: ["Low", "Medium", "High"][r.priority] ?? "Medium",
      };
      if (hostOnly) c.url = `${secure ? "https" : "http"}://${r.host_key}${r.path}`;
      else c.domain = r.host_key;
      const ss = { 0: "None", 1: "Lax", 2: "Strict" }[r.samesite as 0 | 1 | 2];
      if (ss) c.sameSite = ss;
      if (r.has_expires) c.expires = r.expires_utc / 1e6 - 11644473600;
      cookies.push(c);
    }
    return { cookies, skipped };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

async function cdpCall(wsUrl: string, method: string, params: object) {
  const ws = new WebSocket(wsUrl);
  return await new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => { ws.close(); reject(new Error(`${method} timed out`)); }, 15000);
    ws.onopen = () => ws.send(JSON.stringify({ id: 1, method, params }));
    ws.onerror = () => { clearTimeout(timer); reject(new Error("CDP websocket error")); };
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data));
      if (m.id !== 1) return;
      clearTimeout(timer); ws.close();
      m.error ? reject(new Error(`${method}: ${m.error.message}`)) : resolve(m.result);
    };
  });
}

async function withTunnel<T>(host: string, remotePort: number, fn: (base: string) => Promise<T>): Promise<T> {
  const ssh = Bun.spawn(["ssh", "-N", "-o", "ExitOnForwardFailure=yes", "-o", "ConnectTimeout=8",
    "-L", `${LOCAL_TUNNEL_PORT}:127.0.0.1:${remotePort}`, host], { stderr: "pipe" });
  const base = `http://127.0.0.1:${LOCAL_TUNNEL_PORT}`;
  try {
    for (let i = 0; i < 40; i++) {
      if (ssh.exitCode !== null) throw new Error(`ssh tunnel failed: ${await new Response(ssh.stderr).text()}`);
      try { await fetch(`${base}/json/version`); break; } catch { await Bun.sleep(250); }
      if (i === 39) throw new Error(`no Chrome answering on ${host}:${remotePort}`);
    }
    return await fn(base);
  } finally {
    ssh.kill();
  }
}

async function main() {
  const a = parseArgs(Bun.argv.slice(2));
  const { cookies, skipped } = readCookies(a);
  const hosts = [...new Set(cookies.map((c) => (c.domain ?? new URL(c.url as string).host) as string))].sort();
  console.log(`${cookies.length} cookies from ${a.browser}/${a.profile} for ${a.domains.join(", ")}` +
    (skipped ? ` (${skipped} skipped: partitioned or unknown format)` : ""));
  for (const h of hosts) console.log(`  ${h}`);
  if (!cookies.length) { console.log("nothing to push: are you logged in on this Mac? Chrome writes cookies to disk ~30s after login."); return; }
  if (a.dryRun) return;

  await withTunnel(a.host, a.port, async (base) => {
    const info = await (await fetch(`${base}/json/version`)).json() as { Browser: string; webSocketDebuggerUrl: string };
    const ws = info.webSocketDebuggerUrl.replace(/^ws:\/\/[^/]+/, `ws://127.0.0.1:${LOCAL_TUNNEL_PORT}`);
    await cdpCall(ws, "Storage.setCookies", { cookies });
    console.log(`pushed to ${a.host}:${a.port} (${info.Browser}). Reload the tab there.`);
  });
}

main().catch((e) => { console.error(`push-login: ${e.message}`); process.exit(1); });
