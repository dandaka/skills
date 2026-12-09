import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addHook, defaultCommand, findIntentHook, register } from "./register.ts";

const REG = join(import.meta.dir, "register.ts");
const CMD = "bun /opt/skills/intent-log/hook.ts";

const SAMPLE = {
  model: "opus",
  hooks: {
    SessionStart: [{ matcher: "", hooks: [{ type: "command", command: "/x/peon.sh", timeout: 10 }] }],
    UserPromptSubmit: [
      { matcher: "", hooks: [{ type: "command", command: "/x/peon.sh", timeout: 10, async: true }] },
      { hooks: [{ type: "command", command: 'node "/x/context-mode/userpromptsubmit.mjs"' }] },
    ],
  },
  permissions: { allow: ["Bash(git:*)"] },
  statusLine: { type: "command", command: "x" },
};

let tmp: string;
beforeAll(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "intent-reg-")));
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

function settingsFile(name: string, content: unknown = SAMPLE): string {
  const p = join(tmp, name, "settings.json");
  Bun.spawnSync(["mkdir", "-p", join(tmp, name)]);
  writeFileSync(p, `${JSON.stringify(content, null, 2)}\n`, { mode: 0o600 });
  return p;
}
const backups = (p: string) => readdirSync(join(p, "..")).filter((f) => f.startsWith("settings.json.bak-"));

describe("addHook (pure)", () => {
  test("appends one group after existing UserPromptSubmit hooks, others untouched", () => {
    const r = addHook(structuredClone(SAMPLE), CMD);
    expect(r.changed).toBe(true);
    const ups = r.settings.hooks.UserPromptSubmit;
    expect(ups.slice(0, 2)).toEqual(SAMPLE.hooks.UserPromptSubmit);
    expect(ups[2]).toEqual({ hooks: [{ type: "command", command: CMD, timeout: 5 }] });
    expect(r.settings.hooks.SessionStart).toEqual(SAMPLE.hooks.SessionStart);
    expect(Object.keys(r.settings)).toEqual(Object.keys(SAMPLE));
  });
  test("second add is a no-op", () => {
    const once = addHook(structuredClone(SAMPLE), CMD).settings;
    const twice = addHook(structuredClone(once), CMD);
    expect(twice.changed).toBe(false);
    expect(twice.settings).toEqual(once);
  });
  test("an intent hook at another path counts as registered", () => {
    const once = addHook(structuredClone(SAMPLE), "bun /elsewhere/intent-log/hook.ts").settings;
    expect(findIntentHook(once)).toBe("bun /elsewhere/intent-log/hook.ts");
    expect(addHook(once, CMD).changed).toBe(false);
  });
  test("creates hooks / UserPromptSubmit when absent", () => {
    expect(addHook({ model: "x" }, CMD).settings).toEqual({
      model: "x",
      hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: CMD, timeout: 5 }] }] },
    });
  });
  test("default command is absolute bun + absolute hook.ts", () => {
    expect(defaultCommand()).toMatch(/^"?\/.*bun"? "?\/.*\/hook\.ts"?$/);
  });
});

describe("register (file)", () => {
  test("writes a backup first, preserves other content, keeps file mode", () => {
    const p = settingsFile("a");
    const before = readFileSync(p, "utf8");
    const r = register({ settingsPath: p, command: CMD });
    expect(r.changed).toBe(true);
    expect(backups(p)).toHaveLength(1);
    expect(readFileSync(join(p, "..", backups(p)[0]!), "utf8")).toBe(before);
    const after = JSON.parse(readFileSync(p, "utf8"));
    expect(after.hooks.UserPromptSubmit).toHaveLength(3);
    expect({ ...after, hooks: { ...after.hooks, UserPromptSubmit: after.hooks.UserPromptSubmit.slice(0, 2) } }).toEqual(SAMPLE);
    expect(statSync(p).mode & 0o777).toBe(0o600);
  });
  test("running twice changes nothing and makes no second backup", () => {
    const p = settingsFile("b");
    register({ settingsPath: p, command: CMD });
    const once = readFileSync(p, "utf8");
    const r = register({ settingsPath: p, command: CMD });
    expect(r.changed).toBe(false);
    expect(readFileSync(p, "utf8")).toBe(once);
    expect(backups(p)).toHaveLength(1);
  });
  test("--check reports only", () => {
    const p = settingsFile("c");
    const before = readFileSync(p, "utf8");
    const r = register({ settingsPath: p, command: CMD, check: true });
    expect(r.registered).toBe(false);
    expect(readFileSync(p, "utf8")).toBe(before);
    expect(backups(p)).toHaveLength(0);
  });
  test("invalid JSON: throws, file untouched", () => {
    const p = settingsFile("d");
    writeFileSync(p, "{ nope");
    expect(() => register({ settingsPath: p, command: CMD })).toThrow();
    expect(readFileSync(p, "utf8")).toBe("{ nope");
    expect(backups(p)).toHaveLength(0);
  });
  test("missing file is created", () => {
    const p = join(tmp, "e", "settings.json");
    register({ settingsPath: p, command: CMD });
    expect(JSON.parse(readFileSync(p, "utf8")).hooks.UserPromptSubmit[0].hooks[0].command).toBe(CMD);
  });
});

describe("CLI", () => {
  test("--settings and --check exit codes", () => {
    const p = settingsFile("f");
    const run = (...a: string[]) => Bun.spawnSync(["bun", REG, ...a]);
    expect(run("--settings", p, "--check").exitCode).toBe(1);
    expect(run("--settings", p).exitCode).toBe(0);
    expect(run("--settings", p, "--check").exitCode).toBe(0);
    expect(existsSync(p)).toBe(true);
    expect(backups(p)).toHaveLength(1);
  });
});
