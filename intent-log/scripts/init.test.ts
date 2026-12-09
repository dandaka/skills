import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CLAUDE_MD_LINE, MAX_LINES, init, mdHeadings, readmeInfo, renderContext } from "./init.ts";
import { parseFrontmatter } from "./lib.ts";

let tmp: string;
let stubBin: string;
let cfgFile: string;
const prevConfig = process.env.INTENT_CONFIG;

function sh(cwd: string, ...cmd: string[]) {
  const r = Bun.spawnSync({ cmd, cwd, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`${cmd.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString().trim();
}

function makeRepo(name: string, opts: { remote?: boolean; claude?: boolean } = {}): string {
  const root = join(tmp, name);
  mkdirSync(root, { recursive: true });
  sh(root, "git", "init", "-q", "-b", "main");
  sh(root, "git", "config", "user.email", "test@example.com");
  sh(root, "git", "config", "user.name", "Test");
  sh(root, "git", "config", "commit.gpgsign", "false");
  sh(root, "git", "config", "core.hooksPath", "/dev/null");
  writeFileSync(join(root, "README.md"), `# ${name}\n\n[![ci](https://x.invalid/b.svg)](https://x.invalid)\n\nA tiny demo service\nthat uploads files.\n\n## Usage\n\nRun it.\n`);
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: `${name}-pkg`, scripts: { dev: "bun run src/index.ts", test: "bun test" } }));
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src", "index.ts"), "export {}\n");
  if (opts.claude !== false) writeFileSync(join(root, "CLAUDE.md"), "# Rules\n\n## Testing\n\nUse bun test.\n```\n## not a heading\n```\n");
  sh(root, "git", "add", "-A");
  sh(root, "git", "commit", "-q", "-m", "Initial upload service");
  sh(root, "git", "commit", "-q", "--allow-empty", "-m", "Add retry to upload");
  if (opts.remote) sh(root, "git", "remote", "add", "origin", "https://example.invalid/x.git");
  return root;
}

function env(gh: "public" | "private" | "fail", register: "yes" | "no" = "no") {
  return {
    ...process.env,
    PATH: `${stubBin}:${process.env.PATH}`,
    GH_STUB: gh,
    GH_STUB_LOG: join(tmp, "gh-called"),
    INTENT_REGISTER_SCRIPT: join(stubBin, register === "yes" ? "register-yes.ts" : "register-no.ts"),
  };
}

function snapshot(root: string): Record<string, string | null> {
  const files = ["CONTEXT.md", "CLAUDE.md", ".gitignore"].map((f) => join(root, f)).concat(cfgFile);
  return Object.fromEntries(files.map((f) => [f, existsSync(f) ? readFileSync(f, "utf8") : null]));
}

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "intent-init-test-"));
  cfgFile = join(tmp, "config", "intent.json");
  process.env.INTENT_CONFIG = cfgFile;
  stubBin = join(tmp, "bin");
  mkdirSync(stubBin);
  writeFileSync(
    join(stubBin, "gh"),
    `#!/bin/sh
touch "$GH_STUB_LOG"
case "$GH_STUB" in
  public) echo '{"visibility":"PUBLIC"}' ;;
  private) echo '{"visibility":"PRIVATE"}' ;;
  *) echo "gh: no auth" >&2; exit 1 ;;
esac
`,
  );
  chmodSync(join(stubBin, "gh"), 0o755);
  writeFileSync(join(stubBin, "register-no.ts"), 'console.log("not registered"); process.exit(1);\n');
  writeFileSync(join(stubBin, "register-yes.ts"), 'console.log("registered"); process.exit(0);\n');
});

afterAll(() => {
  if (prevConfig === undefined) delete process.env.INTENT_CONFIG;
  else process.env.INTENT_CONFIG = prevConfig;
  rmSync(tmp, { recursive: true, force: true });
});

describe("helpers", () => {
  test("readmeInfo skips badges and joins the first paragraph", () => {
    const r = readmeInfo("# Title\n\n[![b](x)](y)\n\nFirst line\nsecond line.\n\nMore.\n");
    expect(r).toEqual({ title: "Title", paragraph: "First line second line." });
  });

  test("mdHeadings ignores fenced code", () => {
    expect(mdHeadings("# A\n```\n## B\n```\n## C\n### D\n")).toEqual(["A", "C"]);
  });

  test("renderContext stays within the line cap on a huge repo", () => {
    const many = (p: string) => Array.from({ length: 80 }, (_, i) => `${p}${i}`);
    const text = renderContext(
      {
        name: "big",
        claudeHeadings: many("h"),
        scripts: many("s").map((s) => [s, "echo"] as [string, string]),
        commits: many("c"),
        dirs: many("d"),
        goalDocs: ["GOAL.md"],
      },
      { logDir: "log/intent", today: "2026-11-10" },
    );
    expect(text.split("\n").length).toBeLessThanOrEqual(MAX_LINES);
    expect(text).toContain("[GOAL.md](GOAL.md)");
  });
});

describe("init", () => {
  test("creates CONTEXT.md, log dir, CLAUDE.md line, config entry; checks hook; private repo keeps .gitignore", () => {
    const root = makeRepo("alpha", { remote: true });
    const r = init(root, { env: env("private"), today: "2026-11-10" });
    expect(r.root).toBe(root);
    expect(r.context).toBe("created");
    const ctx = readFileSync(join(root, "CONTEXT.md"), "utf8");
    expect(ctx.split("\n").length).toBeLessThanOrEqual(MAX_LINES);
    expect(parseFrontmatter(ctx)).toEqual({ intent: "on", log_dir: "log/intent", last_retro: "", updated: "2026-11-10" });
    expect(ctx).toContain("# alpha-pkg");
    expect(ctx).toContain("A tiny demo service that uploads files.");
    expect(ctx).toContain("Add retry to upload");
    expect(ctx).toContain("CLAUDE.md § Testing");
    expect(ctx).not.toContain("not a heading");
    expect(ctx).toContain("`dev` — `bun run src/index.ts`");
    expect(ctx).toContain("`src/`");
    expect(ctx).not.toMatch(/\{\{[A-Z_]+\}\}/);
    for (const s of ["Goal", "Current state", "Map", "Decisions & conventions", "Open threads", "Gotchas"]) expect(ctx).toContain(`## ${s}\n`);

    expect(existsSync(join(root, "log", "intent"))).toBe(true);
    expect(r.claudeMd).toBe("added");
    expect(readFileSync(join(root, "CLAUDE.md"), "utf8").endsWith(`\n\n${CLAUDE_MD_LINE}\n`)).toBe(true);

    const cfg = JSON.parse(readFileSync(cfgFile, "utf8"));
    expect(cfg).toEqual({ repos: [root], home: root });

    expect(r.hook).toBe("not-registered");
    expect(r.report.join("\n")).toContain("Register only if the user asks");
    expect(r.visibility).toBe("PRIVATE");
    expect(r.gitignore).toBe("untouched");
    expect(existsSync(join(root, ".gitignore"))).toBe(false);
    expect(r.backfill[0]).toMatch(/export\.ts --project /);
  });

  test("second run changes nothing", () => {
    const root = join(tmp, "alpha");
    const before = snapshot(root);
    const r = init(root, { env: env("private", "yes"), today: "2026-11-11" });
    expect(r.context).toBe("kept");
    expect(r.claudeMd).toBe("present");
    expect(r.config.addedRepo).toBe(false);
    expect(r.config.setHome).toBe(false);
    expect(r.hook).toBe("registered");
    expect(snapshot(root)).toEqual(before);
  });

  test("never overwrites an existing CONTEXT.md, also from a subdirectory", () => {
    const root = join(tmp, "alpha");
    writeFileSync(join(root, "CONTEXT.md"), "---\nintent: on\nlog_dir: log/intent\n---\nhand-written\n");
    init(join(root, "src"), { env: env("private") });
    expect(readFileSync(join(root, "CONTEXT.md"), "utf8")).toBe("---\nintent: on\nlog_dir: log/intent\n---\nhand-written\n");
  });

  test("reports an existing CONTEXT.md without intent: on and leaves it alone", () => {
    const root = makeRepo("gamma");
    writeFileSync(join(root, "CONTEXT.md"), "# notes\n");
    const r = init(root, { env: env("private") });
    expect(r.context).toBe("kept-intent-off");
    expect(readFileSync(join(root, "CONTEXT.md"), "utf8")).toBe("# notes\n");
  });

  test("PUBLIC repo: log dir git-ignored once, and git really ignores it", () => {
    const root = makeRepo("beta", { remote: true });
    writeFileSync(join(root, ".gitignore"), "node_modules/");
    const r1 = init(root, { env: env("public") });
    expect(r1.visibility).toBe("PUBLIC");
    expect(r1.gitignore).toBe("added");
    expect(r1.report.join("\n")).toContain("added /log/intent/ to .gitignore");
    const r2 = init(root, { env: env("public") });
    expect(r2.gitignore).toBe("present");
    const gi = readFileSync(join(root, ".gitignore"), "utf8");
    expect(gi.match(/^\/log\/intent\/$/gm)?.length).toBe(1);
    expect(gi.startsWith("node_modules/\n")).toBe(true);
    mkdirSync(join(root, "log", "intent", "2026"), { recursive: true });
    writeFileSync(join(root, "log", "intent", "2026", "x.md"), "x");
    expect(sh(root, "git", "check-ignore", "log/intent/2026/x.md")).toBe("log/intent/2026/x.md");
  });

  test("gh failure → visibility unknown, .gitignore untouched", () => {
    const root = makeRepo("delta", { remote: true });
    const r = init(root, { env: env("fail") });
    expect(r.visibility).toBe("unknown");
    expect(r.visibilityNote).toContain("gh failed");
    expect(r.gitignore).toBe("untouched");
    expect(existsSync(join(root, ".gitignore"))).toBe(false);
    expect(r.report.join("\n")).toContain("visibility: unknown");
  });

  test("no remote → visibility unknown without calling gh", () => {
    const root = makeRepo("epsilon");
    rmSync(join(tmp, "gh-called"), { force: true });
    const r = init(root, { env: env("public") });
    expect(r.visibility).toBe("unknown");
    expect(r.visibilityNote).toBe("no git remote");
    expect(existsSync(join(tmp, "gh-called"))).toBe(false);
    expect(existsSync(join(root, ".gitignore"))).toBe(false);
  });

  test("no CLAUDE.md → nothing created, just reported; config keeps the first home", () => {
    const root = makeRepo("zeta", { claude: false });
    const r = init(root, { env: env("private") });
    expect(r.claudeMd).toBe("no-file");
    expect(existsSync(join(root, "CLAUDE.md"))).toBe(false);
    const cfg = JSON.parse(readFileSync(cfgFile, "utf8"));
    expect(cfg.home).toBe(join(tmp, "alpha"));
    expect(cfg.repos).toContain(root);
  });

  test("not a git repo → throws", () => {
    const d = join(tmp, "plain");
    mkdirSync(d);
    // findGitRoot walks up to / ; the temp dir is not inside a repo
    expect(() => init(d, { env: env("private") })).toThrow(/not inside a git repo/);
  });
});
