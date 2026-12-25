#!/usr/bin/env bun
// Push a login (cookies, and localStorage entries on request) for chosen sites from this Mac's Chrome
// into a Chrome on another machine.
// Usage: bun push-login.ts github.com linear.app --host <ssh-host> [--port 9223] [--browser chrome|beta] [--profile Default] [--storage <key-regex>] [--dry-run]
// See "Copy a login from another machine" in skill.md.

import { Database } from "bun:sqlite";
import { pbkdf2Sync, createDecipheriv } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import { ClassicLevel } from "classic-level@3.0.0"; // Bun auto-installs the pinned version

const LOCAL_TUNNEL_PORT = 19300 + Math.floor(Math.random() * 600);

const BROWSERS = {
  chrome: { dir: "Google/Chrome", keychains: ["Chrome Safe Storage"] },
  // Seen on macOS: Beta keeps its key under the name of the stable Chrome.
  beta: { dir: "Google/Chrome Beta", keychains: ["Chrome Beta Safe Storage", "Chrome Safe Storage"] },
} as const;

type Args = { domains: string[]; host: string; port: number; browser: keyof typeof BROWSERS; profile: string; storage: RegExp | null; dryRun: boolean };

function parseArgs(argv: string[]): Args {
  const a: Args = { domains: [], host: "", port: 9223, browser: "chrome", profile: "Default", storage: null, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const v = argv[i];
    if (v === "--host") a.host = argv[++i];
    else if (v === "--port") a.port = Number(argv[++i]);
    else if (v === "--browser") a.browser = argv[++i] as Args["browser"];
    else if (v === "--profile") a.profile = argv[++i];
    else if (v === "--storage") {
      const pattern = argv[++i];
      if (!pattern || pattern.startsWith("--")) throw new Error("--storage needs a regex for the key names, e.g. auth-token");
      a.storage = new RegExp(pattern);
    }
    else if (v === "--dry-run") a.dryRun = true;
    else if (v.startsWith("--")) throw new Error(`unknown flag ${v}`);
    else a.domains.push(v.replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^\./, "").toLowerCase());
  }
  if (!a.domains.length) throw new Error("name at least one site, e.g. github.com");
  if (!a.host) throw new Error("--host <ssh-host> is required (the machine whose Chrome gets the login)");
  if (!BROWSERS[a.browser]) throw new Error("--browser must be chrome or beta");
  return a;
}

function matchesSite(host: string, domains: string[]): boolean {
  const h = host.replace(/^\./, "").toLowerCase();
  return domains.some((d) => h === d || h.endsWith("." + d));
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

    const matches = rows.filter((r) => matchesSite(r.host_key, a.domains));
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

type StorageItem = { origin: string; key: string; value: string };

// Chrome prefixes localStorage strings with an encoding byte: 0 = UTF-16LE, 1 = Latin-1.
function decodeStorageString(b: Buffer): string {
  if (b[0] === 0) return b.subarray(1).toString("utf16le");
  if (b[0] === 1) return b.subarray(1).toString("latin1");
  throw new Error("unknown localStorage string encoding");
}

async function readStorage(a: Args): Promise<StorageItem[]> {
  const src = join(homedir(), "Library/Application Support", BROWSERS[a.browser].dir, a.profile, "Local Storage", "leveldb");
  if (!existsSync(src)) return [];
  const tmp = mkdtempSync(join(tmpdir(), "push-login-"));
  try {
    // Chrome holds the lock on the live DB, so read a copy.
    const copy = join(tmp, "leveldb");
    cpSync(src, copy, { recursive: true, filter: (p) => !p.endsWith("/LOCK") });
    const db = new ClassicLevel<Buffer, Buffer>(copy, { keyEncoding: "buffer", valueEncoding: "buffer", createIfMissing: false });
    const items: StorageItem[] = [];
    try {
      // Entries are "_<origin>\0<encoded key>".
      for await (const [k, v] of db.iterator({ gte: Buffer.from("_"), lt: Buffer.from("`") })) {
        const sep = k.indexOf(0);
        if (sep < 0) continue;
        const origin = k.subarray(1, sep).toString("latin1");
        if (origin.includes("^") || !/^https?:\/\//.test(origin)) continue; // third-party (partitioned) storage, extensions
        if (!matchesSite(new URL(origin).hostname, a.domains)) continue;
        items.push({ origin, key: decodeStorageString(k.subarray(sep + 1)), value: decodeStorageString(v) });
      }
    } finally {
      await db.close();
    }
    return items;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

class Cdp {
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();
  private listeners = new Set<(m: any) => void>();
  private constructor(private ws: WebSocket) {
    ws.onmessage = (e) => {
      const m = JSON.parse(String(e.data));
      const p = this.pending.get(m.id);
      if (p) {
        this.pending.delete(m.id);
        m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
      } else for (const l of this.listeners) l(m);
    };
    ws.onclose = () => { for (const p of this.pending.values()) p.reject(new Error("CDP connection closed")); this.pending.clear(); };
  }
  static connect(url: string): Promise<Cdp> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.onopen = () => resolve(new Cdp(ws));
      ws.onerror = () => reject(new Error("CDP websocket error"));
    });
  }
  send(method: string, params: object = {}, sessionId?: string): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`${method} timed out`)); }, 15000);
      this.pending.set(id, {
        resolve: (v) => { clearTimeout(timer); resolve(v); },
        reject: (e) => { clearTimeout(timer); reject(new Error(`${method}: ${e.message}`)); },
      });
      this.ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }
  on(listener: (m: any) => void) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  close() { this.ws.close(); }
}

// Writes entries from a temporary background tab on the origin. The page itself is replaced by an
// empty one, so the site's own scripts never run and cannot react to a half-written login.
async function writeStorage(cdp: Cdp, origin: string, items: StorageItem[]) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank", background: true });
  let off = () => {};
  try {
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const loaded = new Promise<void>((resolve) => {
      const remove = cdp.on((m) => {
        if (m.sessionId !== sessionId) return;
        if (m.method === "Fetch.requestPaused") {
          cdp.send("Fetch.fulfillRequest", {
            requestId: m.params.requestId, responseCode: 200,
            responseHeaders: [{ name: "Content-Type", value: "text/html" }],
            body: Buffer.from("<!doctype html><title>push-login</title>").toString("base64"),
          }, sessionId).catch(() => {});
        } else if (m.method === "Page.loadEventFired") resolve();
      });
      off = () => { remove(); };
    });
    await cdp.send("Network.enable", {}, sessionId);
    await cdp.send("Network.setBypassServiceWorker", { bypass: true }, sessionId);
    await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*" }] }, sessionId);
    await cdp.send("Page.enable", {}, sessionId);
    const nav = await cdp.send("Page.navigate", { url: `${origin}/` }, sessionId);
    if (nav.errorText) throw new Error(`could not open ${origin}: ${nav.errorText}`);
    await Promise.race([loaded, Bun.sleep(15000).then(() => { throw new Error(`${origin} did not load`); })]);
    const entries = items.map((i) => [i.key, i.value]);
    const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", {
      returnByValue: true,
      expression: `((origin, entries) => {
        if (location.origin !== origin) return "landed on " + location.origin;
        for (const [k, v] of entries) localStorage.setItem(k, v);
        return entries.every(([k, v]) => localStorage.getItem(k) === v) ? "ok" : "read-back mismatch";
      })(${JSON.stringify(origin)}, ${JSON.stringify(entries)})`,
    }, sessionId);
    if (exceptionDetails || result.value !== "ok") throw new Error(`localStorage write failed on ${origin}: ${result.value ?? exceptionDetails.text}`);
  } finally {
    off();
    await cdp.send("Target.closeTarget", { targetId }).catch(() => {});
  }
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
  const stored = await readStorage(a);
  const storage = stored.filter((i) => a.storage?.test(i.key));
  if (stored.length) {
    console.log(`${stored.length} localStorage entries, ${storage.length} selected` + (a.storage ? "" : " (add --storage <key-regex> to push some)"));
    for (const i of stored) console.log(`  ${storage.includes(i) ? "[x]" : "[ ]"} ${i.origin}  ${i.key}  (${i.value.length} chars)`);
  }
  if (!cookies.length && !storage.length) { console.log("nothing to push: are you logged in on this Mac? Chrome writes cookies to disk ~30s after login."); return; }
  if (a.dryRun) return;

  await withTunnel(a.host, a.port, async (base) => {
    const info = await (await fetch(`${base}/json/version`)).json() as { Browser: string; webSocketDebuggerUrl: string };
    const ws = info.webSocketDebuggerUrl.replace(/^ws:\/\/[^/]+/, `ws://127.0.0.1:${LOCAL_TUNNEL_PORT}`);
    const cdp = await Cdp.connect(ws);
    try {
      if (cookies.length) await cdp.send("Storage.setCookies", { cookies });
      for (const origin of new Set(storage.map((i) => i.origin))) {
        await writeStorage(cdp, origin, storage.filter((i) => i.origin === origin));
      }
    } finally {
      cdp.close();
    }
    console.log(`pushed ${cookies.length} cookies and ${storage.length} localStorage entries to ${a.host}:${a.port} (${info.Browser}). Reload the tab there.`);
  });
}

main().catch((e) => { console.error(`push-login: ${e.message}`); process.exit(1); });
