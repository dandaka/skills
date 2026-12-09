import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendEntry, dayFilePath, formatEntry, idFromContent } from "./lib.ts";
import {
  buildAllBundle,
  buildProjectBundle,
  computeSignals,
  entryLink,
  findMarkers,
  gatherEntries,
  headingSlug,
  markDone,
} from "./retro.ts";

let tmp: string;
let repo: string;
let repo2: string;
const LOG = "log/intent";

function ctx(lastRetro = "") {
  return `---\nintent: on\nlog_dir: ${LOG}\nlast_retro: ${lastRetro}\nupdated: 2026-11-01\n---\n\n# Demo\n\n## Goal\n\nShip it.\n`;
}

let n = 0;
function add(root: string, day: string, time: string, host: string, session: string, text: string, branch = "main") {
  const date = new Date(`${day}T${time}`);
  const id = idFromContent(session, text, n++);
  appendEntry(dayFilePath(root, LOG, day, host), formatEntry({ date, id, sessionId: session, branch, src: "hook", text }));
}

beforeAll(() => {
  tmp = mkdtempSync(join(tmpdir(), "intent-retro-test-"));
  repo = join(tmp, "demo");
  mkdirSync(join(repo, ".git"), { recursive: true });
  writeFileSync(join(repo, "CONTEXT.md"), ctx("2026-11-02"));
  const A = "aaaaaaaa-1111";
  const B = "bbbbbbbb-2222";
  add(repo, "2026-11-01", "09:00:00", "hosta", A, "old stuff from before the last retro, again");
  add(repo, "2026-11-02", "10:00:00", "hosta", A, "Set up a kubernetes cluster for staging");
  add(repo, "2026-11-02", "10:05:00", "hosta", A, "The kubernetes ingress is broken, fix it");
  add(repo, "2026-11-02", "11:00:00", "hosta", A, "Why did you delete the tests again?");
  add(repo, "2026-11-03", "09:00:00", "hostb", B, "Why did you delete the tests again? I said keep them");
  add(repo, "2026-11-03", "09:30:00", "hostb", B, "опять не так, верни как было");
  add(repo, "2026-11-03", "09:40:00", "hostb", B, "I know the deploy works now");
  add(repo, "2026-11-03", "09:50:00", "hostb", B, "/sync-transcripts");
  add(repo, "2026-11-08", "12:00:00", "hosta", A, "Deploy the docs site\n### not a heading\n```\ncode\n```", "feat/docs");

  repo2 = join(tmp, "other");
  mkdirSync(join(repo2, ".git"), { recursive: true });
  writeFileSync(join(repo2, "CONTEXT.md"), ctx());
  add(repo2, "2026-11-05", "08:00:00", "hosta", "cccccccc-3333", "why did you delete the tests in this repo too");
});

afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe("gather", () => {
  test("gathers since last_retro (inclusive) across host files, in time order", () => {
    const es = gatherEntries(repo, LOG, "2026-11-02");
    expect(es.length).toBe(8);
    expect(es.some((e) => e.text.includes("old stuff"))).toBe(false);
    expect(new Set(es.map((e) => e.host))).toEqual(new Set(["hosta", "hostb"]));
    for (let i = 1; i < es.length; i++) expect(es[i]!.at.getTime()).toBeGreaterThanOrEqual(es[i - 1]!.at.getTime());
    expect(es[es.length - 1]!.text).toContain("### not a heading");
  });

  test("no since → everything", () => {
    expect(gatherEntries(repo, LOG).length).toBe(9);
  });
});

describe("markers", () => {
  test("EN and RU markers on word boundaries", () => {
    expect(findMarkers("I know you can")).toEqual([]);
    expect(findMarkers("No, not that")).toContain("no");
    expect(findMarkers("nothing to do")).toEqual([]);
    expect(findMarkers("опять не так")).toEqual(expect.arrayContaining(["опять", "не так"]));
    expect(findMarkers("не таксист")).toEqual([]);
    expect(findMarkers("зачемто")).toEqual([]);
    expect(findMarkers("I  said so")).toContain("I said");
  });
});

describe("signals on a crafted log", () => {
  const sig = () => computeSignals(gatherEntries(repo, LOG, "2026-11-02"));

  test("a prompt that starts with an absolute path is not a slash command", () => {
    const r = join(tmp, "paths");
    mkdirSync(join(r, ".git"), { recursive: true });
    writeFileSync(join(r, "CONTEXT.md"), ctx());
    const S = "dddddddd-4444";
    add(r, "2026-11-04", "09:00:00", "hosta", S, "/Users/me/projects/demo/docs/HANDOFF.md");
    add(r, "2026-11-04", "09:01:00", "hosta", S, "/Users/me/projects/demo/docs/runbook.md follow the kubernetes rollout steps");
    add(r, "2026-11-04", "09:02:00", "hosta", S, "/home/me/notes/plan.md and then follow the kubernetes rollout steps again");
    add(r, "2026-11-04", "09:03:00", "hosta", S, "/sync-transcripts");
    add(r, "2026-11-04", "09:04:00", "hosta", S, "/deep-research follow the kubernetes rollout steps");
    add(r, "2026-11-04", "09:05:00", "hosta", S, "/sync-transcripts now");
    const s = computeSignals(gatherEntries(r, LOG));
    expect(s.total).toBe(6);
    expect(s.commands).toEqual([
      ["/sync-transcripts", 2],
      ["/deep-research", 1],
    ]);
    // path prompts are prose: they count towards repeated phrases, real slash commands do not
    expect(s.phrases.find((p) => p.phrase.includes("kubernetes rollout steps"))?.count).toBe(2);
  });

  test("counts per day and session", () => {
    const s = sig();
    expect(s.total).toBe(8);
    expect(s.perDay).toEqual([
      ["2026-11-02", 3],
      ["2026-11-03", 4],
      ["2026-11-08", 1],
    ]);
    expect(s.perSession.find((x) => x.session === "aaaaaaaa")?.count).toBe(4);
    expect(s.perSession.find((x) => x.session === "bbbbbbbb")?.count).toBe(4);
    expect(s.commands).toEqual([["/sync-transcripts", 1]]);
  });

  test("repeated complaint shows up as a phrase and as markers", () => {
    const s = sig();
    const p = s.phrases.find((x) => x.phrase.includes("delete the tests"));
    expect(p?.count).toBe(2);
    const m = (l: string) => s.markers.find((x) => x.label === l)?.entries.length ?? 0;
    expect(m("why did you")).toBe(2);
    expect(m("again")).toBe(2);
    expect(m("I said")).toBe(1);
    expect(m("опять")).toBe(1);
    expect(m("не так")).toBe(1);
    // "know" in "I know the deploy works" must not count as "no"
    expect(s.markers.find((x) => x.label === "no")).toBeUndefined();
  });

  test("long gaps and one-off topics", () => {
    const s = sig();
    expect(s.gaps.length).toBe(1);
    expect(s.gaps[0]!.before.day).toBe("2026-11-03");
    expect(s.gaps[0]!.after.day).toBe("2026-11-08");
    const k = s.topics.find((t) => t.term === "kubernetes");
    expect(k?.entries.length).toBe(2);
    expect(k?.day).toBe("2026-11-02");
    // topics on the last day are not "never again" yet
    expect(s.topics.find((t) => t.term === "docs")).toBeUndefined();
  });
});

describe("links", () => {
  test("GitHub-style heading slug", () => {
    expect(headingSlug("14:32:07 · 3f9a1c2b7d4e · s:1a2b3c4d · main")).toBe("143207--3f9a1c2b7d4e--s1a2b3c4d--main");
    expect(headingSlug("09:00:00 · 0123456789ab · s:abc · feat/x")).toBe("090000--0123456789ab--sabc--featx");
  });

  test("file#heading link relative to the retros dir", () => {
    const e = gatherEntries(repo, LOG, "2026-11-08")[0]!;
    const link = entryLink(e, join(repo, LOG, "retros"));
    expect(link).toBe(`../2026/2026-11-08.hosta.md#120000--${e.id}--saaaaaaaa--featdocs`);
  });
});

describe("bundle", () => {
  test("project bundle: index with signals, chunks, report path", () => {
    const out = join(tmp, "bundle1");
    const r = buildProjectBundle({ root: repo, logDir: LOG, sinceDay: "2026-11-02" }, { outDir: out, today: "2026-11-10", chunkChars: 300 });
    expect(r.entryCount).toBe(8);
    expect(r.reportPath).toBe(join(repo, LOG, "retros", "2026-11-10.md"));
    expect(r.indexPath).toBe(join(out, "index.md"));
    expect(r.files.length).toBeGreaterThan(2);
    const idx = readFileSync(r.indexPath, "utf8");
    expect(idx).toContain("Correction / complaint markers");
    expect(idx).toContain("](../2026/2026-11-03.hostb.md#090000--");
    const chunk = readFileSync(r.files[1]!, "utf8");
    expect(chunk).toMatch(/^# Chunk 1\/\d+/);
    expect(chunk).toContain("](../2026/2026-11-02.hosta.md#100000--");
  });

  test("default out dir is under the system temp dir", () => {
    const r = buildProjectBundle({ root: repo, logDir: LOG }, { today: "2026-11-10" });
    expect(r.indexPath.startsWith(tmpdir())).toBe(true);
    rmSync(join(r.indexPath, ".."), { recursive: true, force: true });
  });

  test("--all bundle has a cross-project section and targets the home retros dir", () => {
    const out = join(tmp, "bundle-all");
    const r = buildAllBundle(
      [
        { root: repo, logDir: LOG, sinceDay: "2026-11-02" },
        { root: repo2, logDir: LOG },
      ],
      { root: repo, logDir: LOG },
      { outDir: out, today: "2026-11-10" },
      ["/nowhere"],
    );
    expect(r.reportPath).toBe(join(repo, LOG, "retros", "harness-2026-11-10.md"));
    const idx = readFileSync(r.indexPath, "utf8");
    expect(idx).toContain("## Cross-project");
    expect(idx).toContain("## Project: demo");
    expect(idx).toContain("## Project: other");
    expect(idx).toMatch(/\*\*why did you\*\* — demo: 2, other: 1/);
    expect(idx).toContain("../../../../other/log/intent/2026/2026-11-05.hosta.md#");
    expect(idx).toContain("`/nowhere`");
    expect(existsSync(join(out, "other-chunk-01.md"))).toBe(true);
  });
});

describe("--mark-done", () => {
  test("changes only last_retro", () => {
    const before = readFileSync(join(repo, "CONTEXT.md"), "utf8");
    const r = markDone(repo, "2026-11-10");
    expect(r.changed).toBe(true);
    const after = readFileSync(join(repo, "CONTEXT.md"), "utf8");
    expect(after).toBe(before.replace("last_retro: 2026-11-02", "last_retro: 2026-11-10"));
    expect(markDone(repo, "2026-11-10").changed).toBe(false);
  });

  test("fills an empty last_retro and adds a missing one inside the frontmatter", () => {
    const before = readFileSync(join(repo2, "CONTEXT.md"), "utf8");
    markDone(repo2, "2026-11-10");
    expect(readFileSync(join(repo2, "CONTEXT.md"), "utf8")).toBe(before.replace("last_retro: \n", "last_retro: 2026-11-10\n"));
    const r3 = join(tmp, "r3");
    mkdirSync(r3);
    writeFileSync(join(r3, "CONTEXT.md"), "---\nintent: on\n---\nbody\n");
    markDone(r3, "2026-11-10");
    expect(readFileSync(join(r3, "CONTEXT.md"), "utf8")).toBe("---\nintent: on\nlast_retro: 2026-11-10\n---\nbody\n");
  });

  test("rejects a bad date", () => {
    expect(() => markDone(repo, "yesterday")).toThrow();
  });
});
