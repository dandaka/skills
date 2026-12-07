#!/usr/bin/env bun
/**
 * Fill in summaries for synced call transcripts using the Claude Agent SDK
 * (runs under the local Claude Code login — no API key).
 *
 * The model gets no tools: it only returns JSON. This script does every edit
 * itself, so a headless run can never stall on a permission prompt, and a bad
 * response just leaves the TODO in place for the next run.
 *
 * For each markdown file under <calls_dir> that still has the
 * `<!-- TODO: Add summary -->` placeholder:
 *   - replaces the placeholder with 3-5 bullets
 *   - fills `**Participants:** Unknown` when the model can tell
 *   - for untitled OpenOats calls, runs `openoats.ts --rename` with a real title
 *
 * Usage:
 *   bun summarize.ts <calls_dir>                # files dated within the last 14 days
 *   bun summarize.ts <calls_dir> --days 30
 *   bun summarize.ts <calls_dir> --all          # whole backlog
 *   bun summarize.ts <calls_dir> --dry-run      # list what would be processed
 *   bun summarize.ts <calls_dir> <file.md>...   # specific files
 *
 * Prints one line per summarized file: `SUMMARIZED <relative path> | <title>`.
 */

import { query } from "@anthropic-ai/claude-agent-sdk";
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from "fs";
import { join, relative, basename, resolve } from "path";

const PLACEHOLDER = "<!-- TODO: Add summary -->";
const UNTITLED_MARK = "Untitled in OpenOats";
const MODEL = process.env.SUMMARIZE_MODEL ?? "sonnet";
const MAX_CHARS = 400_000; // ~100k tokens; longer transcripts are trimmed in the middle
const SKILL_DIR = import.meta.dir;

const CALLS_DIR = process.argv[2];
if (!CALLS_DIR) {
  console.error("Usage: bun summarize.ts <calls_dir> [--days N | --all | --dry-run | files...]");
  process.exit(1);
}
const args = process.argv.slice(3);
const all = args.includes("--all");
const dryRun = args.includes("--dry-run");
const daysIdx = args.indexOf("--days");
const days = daysIdx >= 0 ? Number(args[daysIdx + 1]) : 14;
const explicit = args.filter((a, i) => a.endsWith(".md") && args[i - 1] !== "--days");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) out.push(...walk(p));
    else if (name.endsWith(".md")) out.push(p);
  }
  return out;
}

function fileDate(path: string, text: string): string | null {
  const m = text.match(/^\*\*Date:\*\*\s*(\d{4}-\d{2}-\d{2})/m) ?? basename(path).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function candidates(): string[] {
  if (explicit.length) return explicit.map((f) => resolve(f));
  const cutoff = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
  return walk(CALLS_DIR).filter((p) => {
    const text = readFileSync(p, "utf-8");
    if (!text.includes(PLACEHOLDER)) return false;
    if (all) return true;
    const d = fileDate(p, text);
    return d !== null && d >= cutoff;
  });
}

const SCHEMA = {
  type: "object",
  properties: {
    summary: {
      type: "array",
      items: { type: "string" },
      minItems: 3,
      maxItems: 5,
      description: "3-5 English bullet points, each 1-3 sentences, concrete: decisions, numbers, names, next steps.",
    },
    participants: {
      type: "array",
      items: { type: "string" },
      description: "Names of people on the call, starting with 'Vlad Ra' if he is 'Me'. Empty if unknown.",
    },
    title: {
      type: "string",
      description:
        "English title '<Main person or group> – <topic>', at most ~8 words, en dash. Neutral (e.g. 'Private conversation at home') for private/personal recordings.",
    },
  },
  required: ["summary", "participants", "title"],
  additionalProperties: false,
} as const;

const SYSTEM = `You summarize call transcripts for Vlad Ra's personal knowledge base.
Speaker labels: "Me" is Vlad Ra; "Other" is the remote side; "Speaker" means a single-channel recording with no attribution.
Transcripts are often in Russian with machine-transcription errors; write in English and use the spelling of names as best you can infer.
Be concrete and factual: what was discussed, decided, numbers, owners, next steps. No filler, no meta commentary about the transcript.
For private or family conversations keep the summary discreet and the title neutral.`;

type Result = { summary: string[]; participants: string[]; title: string };

function trimTranscript(text: string): string {
  if (text.length <= MAX_CHARS) return text;
  const half = MAX_CHARS / 2;
  return text.slice(0, half) + "\n\n[... middle of transcript omitted for length ...]\n\n" + text.slice(-half);
}

async function summarize(text: string): Promise<Result> {
  const stream = query({
    prompt: `Summarize this call transcript.\n\n<transcript>\n${trimTranscript(text)}\n</transcript>`,
    options: {
      model: MODEL,
      systemPrompt: SYSTEM,
      tools: [],
      settingSources: [],
      persistSession: false,
      maxTurns: 3,
      cwd: SKILL_DIR,
      outputFormat: { type: "json_schema", schema: SCHEMA as any },
    },
  });
  for await (const msg of stream) {
    if (msg.type !== "result") continue;
    if (msg.subtype !== "success") throw new Error(`query failed: ${msg.subtype}`);
    let out = (msg as any).structured_output;
    if (!out) {
      const raw = String((msg as any).result ?? "");
      try {
        out = JSON.parse(raw);
      } catch {
        throw new Error(`non-JSON result (auth?): ${raw.slice(0, 200)}`);
      }
    }
    if (!Array.isArray(out?.summary) || !out.summary.length || typeof out.title !== "string") {
      throw new Error(`bad output: ${JSON.stringify(out).slice(0, 200)}`);
    }
    return out as Result;
  }
  throw new Error("no result message");
}

/** The model sometimes returns {name, role} objects despite the schema; keep just the name. */
function asName(p: unknown): string {
  if (typeof p === "string") return p.trim();
  if (p && typeof p === "object") {
    const o = p as Record<string, unknown>;
    const v = o.name ?? Object.values(o).find((x) => typeof x === "string");
    return typeof v === "string" ? v.trim() : "";
  }
  return "";
}

function apply(path: string, r: Result): string {
  let text = readFileSync(path, "utf-8");
  const bullets = r.summary.map((b) => `- ${b.trim().replace(/^[-•]\s*/, "")}`).join("\n");
  text = text.replace(PLACEHOLDER, bullets);
  const people = (r.participants ?? []).map(asName).filter(Boolean);
  if (people.length) text = text.replace(/^\*\*Participants:\*\*\s*Unknown\s*$/m, `**Participants:** ${people.join(", ")}`);
  writeFileSync(path, text, "utf-8");

  // Untitled OpenOats calls get a real title through openoats.ts, which also updates the index.
  const oo = text.match(/^\*\*Source:\*\*\s*OpenOats \(`([^`]+)`\)/m);
  if (oo && text.includes(UNTITLED_MARK) && r.title.trim()) {
    const p = Bun.spawnSync(["bun", join(SKILL_DIR, "openoats.ts"), CALLS_DIR, "--rename", oo[1], r.title.trim()]);
    const out = p.stdout.toString();
    if (p.exitCode !== 0) {
      console.error(`  rename failed for ${oo[1]}: ${p.stderr.toString().trim()}`);
      return path;
    }
    const m = out.match(/→\s*(\S+\.md)/);
    if (m) return join(CALLS_DIR, "openoats", m[1]);
  }
  return path;
}

const files = candidates();
if (!files.length) {
  console.log("Nothing to summarize.");
  process.exit(0);
}
if (dryRun) {
  for (const f of files) console.log(`would summarize ${relative(CALLS_DIR, f)}`);
  process.exit(0);
}

let failed = 0;
for (const f of files) {
  if (!existsSync(f)) continue;
  const rel = relative(CALLS_DIR, f);
  try {
    const r = await summarize(readFileSync(f, "utf-8"));
    const finalPath = apply(f, r);
    console.log(`SUMMARIZED ${relative(CALLS_DIR, finalPath)} | ${r.title.trim()}`);
  } catch (e) {
    failed++;
    console.error(`  failed ${rel}: ${(e as Error).message}`);
  }
}
process.exit(failed ? 3 : 0);
