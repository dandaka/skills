---
name: intent-log
description: Project memory in two layers. L1 is CONTEXT.md at the repo root (goal, state, map, decisions, open threads, gotchas; read first, kept ≤150 lines and ≤15 KB). L2 is an append-only markdown log of every prompt the user typed, written by a UserPromptSubmit hook and used only for retrospectives. Use when the user wants to opt a repo in ("init intent", "set up CONTEXT.md"), backfill history, run a retro ("retro", "what did I keep asking for", "where was the friction"), a cross-project harness retro ("retro --all"), see status, or commit the log.
---

# intent (L1 CONTEXT.md + L2 prompt log + retros)

- **L1, `CONTEXT.md`**: router and goal for the project. A new agent reads it first and should be productive within a minute. You rewrite it at task boundaries and after retros, not append to it. Hard cap: 150 lines and 15 KB.
- **L2, `<log_dir>/YYYY/YYYY-MM-DD.<host>.md`** (default `log_dir: log/intent`): every prompt the user typed, written by the hook. **Never read L2 during normal work.** It exists only for retros.
- **Retro**: periodic analysis of L2. It fixes L1 and proposes harness changes (skills, hooks, CLAUDE.md rules, tools, testing approaches).

All commands live in `~/.claude/skills/intent-log/scripts/`. `cli.ts` dispatches to all of them.

## Commands

| Command | When |
|---------|------|
| `bun ~/.claude/skills/intent-log/scripts/cli.ts init [repo]` | Opt a repo in |
| `bun ~/.claude/skills/intent-log/scripts/export.ts --all --dry-run` | Preview the backfill: project → count → date range |
| `bun ~/.claude/skills/intent-log/scripts/export.ts --project <repo> [--since YYYY-MM-DD]` | Backfill one repo from transcripts |
| `bun ~/.claude/skills/intent-log/scripts/cli.ts retro [repo] [--since YYYY-MM-DD]` | Per-project retro bundle |
| `bun ~/.claude/skills/intent-log/scripts/cli.ts retro --all` | Cross-project (harness) retro bundle |
| `bun ~/.claude/skills/intent-log/scripts/retro.ts --mark-done [repo\|--all]` | After approved proposals are applied |
| `bun ~/.claude/skills/intent-log/scripts/cli.ts status [repo]` | Entries, last entry and last retro per repo |
| `bun ~/.claude/skills/intent-log/scripts/cli.ts commit [repo]` | Commit only the log dir |
| `bun ~/.claude/skills/intent-log/scripts/register.ts [--check]` | Register the hook on this machine (only on request) |

### init

`init` is idempotent. Re-running it changes nothing, and it never overwrites an existing `CONTEXT.md`. It:

1. Creates `CONTEXT.md` from `scripts/templates/CONTEXT.md`, pre-filled from the README, CLAUDE.md headings, package.json and the last ~15 commit subjects. **Then you refine the prose.** Write the Goal paragraph, summarise the commits into Current state and delete the raw list, and annotate the Map. Route to existing docs (goal docs, setup guides, key skills) without copying them.
2. Creates the log dir.
3. Appends the CONTEXT.md rule line to `CLAUDE.md`, if the repo has one. If it doesn't, init only reports that.
4. Adds the repo to `~/.config/intent/config.json` (`repos`). It also sets `home` if that is unset.
5. Checks hook registration and reports it. It never registers the hook.
6. Runs the public-repo guard with `gh repo view --json visibility`. If the repo is PUBLIC, init adds the log dir to `.gitignore` and says so. If `gh` fails or there is no remote, visibility is reported as unknown and `.gitignore` stays untouched.
7. Prints the backfill command. Ask the user before running it, and start with `--all --dry-run`.

### export (backfill)

`export.ts` reads past Claude Code transcripts. It is idempotent: entries are deduped on the shared entry ID, so re-runs and overlaps with hook-written entries add nothing. Projects without `intent: on` are only reported unless you pass `--force`. Ask before backfilling any repo the user didn't name.

### status

For each repo in the config, `status` shows: intent on/off, entry count across all host files, the last entry time and `last_retro`, and it warns when `CONTEXT.md` is over its size limit.

### commit

`commit` stages and commits **only** the log dir, with the message `intent: log YYYY-MM-DD`. Anything else the user has staged stays staged. It never pushes, and it does nothing when the log dir is unchanged or git-ignored. A repo's own post-commit hook can still push, so know the repo.

## Retro workflow

1. Run `cli.ts retro [repo]`. It gathers L2 entries since `last_retro`, or since `--since`; that date is inclusive. It writes a bundle to a temp dir (`--out DIR` overrides) and prints the bundle path and the report path. `index.md` holds the signals:
   - counts per day and session
   - slash commands
   - EN/RU correction and complaint markers
   - repeated phrases
   - long gaps
   - one-off topics

   The `chunk-NN.md` files hold the entries themselves. Every quoted entry carries a `file#heading` link that is already relative to the report directory.
2. Read `index.md`, then each chunk in turn. Treat the signals as leads to verify against the actual entries, not as findings.
3. Write `<log_dir>/retros/YYYY-MM-DD.md` with exactly these sections:
   1. **Intent evolution**: how the goals shifted, with dated quotes.
   2. **Lost threads**: things that were asked for but never finished, or never mentioned again.
   3. **Friction & repeated complaints**: frequency, quotes, and a `file#heading` link to every L2 entry cited.
   4. **Proposed L1 diff**: the concrete edits to `CONTEXT.md`.
   5. **Proposed harness changes**: each one names its target (`dn-skills/<skill>`, `~/.claude/CLAUDE.md`, a hook, a test approach), its evidence (links), and the expected effect.
4. **Nothing is applied without the user's OK.** List the proposals, numbered. Apply only the ones the user approves.
5. Run `retro.ts --mark-done [repo]`. It sets `last_retro` to today and changes nothing else.
6. Run `cli.ts commit [repo]` to commit the log and the report. Commit any `CONTEXT.md` change separately, as normal work.

### retro --all (harness retro)

`retro --all` covers every opted-in repo in the config. Each repo is gathered since its own `last_retro`. The bundle adds a cross-project section: totals per project, markers per project, and phrases repeated in 2+ projects. The harness is global, so friction that recurs across projects should turn into harness proposals. Write the report to `harness-YYYY-MM-DD.md` in the retros dir of the config's `home` repo. Use the same five sections, but weight section 5. After approval, run `retro.ts --mark-done --all`.

## CONTEXT.md maintenance rule

CLAUDE.md holds rules and CONTEXT.md holds state and routing. Never duplicate one in the other. At the end of any task that changes project state, decisions or open threads:

- Re-read `CONTEXT.md` right before you write to it. Several sessions may be open at once, and a whole-file rewrite from a stale read loses their updates.
- Edit only the sections that changed, and date any new decision.
- Keep the file at 150 lines and 15 KB or fewer (`status` warns when it is over). Long lines are not a way around the line cap: one entry is a sentence or two and a pointer. Prune closed threads and stale state instead of appending.
- Bump `updated` in the frontmatter. Leave `last_retro` alone: only `--mark-done` sets it.

## Operational notes

- **Dirty tree.** The hook never runs git. Between `commit` runs (or a retro), the log dir shows up as uncommitted changes. That is expected.
- **Worktrees.** The hook maps a worktree back to its main repo, so prompts typed in a worktree session are logged into the **main checkout's** log dir, not the worktree's.
- **Per-host files.** Each machine writes its own day file, so git never conflicts. Set a stable host label with `"host": "<name>"` in `~/.config/intent/config.json`; otherwise the short hostname is used.
- **Hook registration** happens per machine, and only when the user asks for it (`register.ts`). `init` only checks it. Do not register the hook on machines whose checkouts must stay clean, such as an auto-deploying clone.
- **Opt-in.** The hook does nothing unless the repo's `CONTEXT.md` frontmatter has `intent: on`.
- **Only typed prompts.** Harness blocks (`<system-reminder>`, `<cu_window_hints>`, …) are stripped, and subagent `<agent-message>` hand-backs, messages and idle notices from other sessions, the brief a parent session writes for a new one, restart notices, task notifications and the desktop app's canned commit prompt are dropped. A prompt of 300+ characters repeated in the same session is logged once a day (scheduled rounds); short repeats such as "push" stay. Non-interactive runs (`claude -p`, Agent SDK) are skipped: the hook by its environment (`CLAUDE_CODE_SESSION_ATTENDED=0`, else an `sdk-*` `CLAUDE_CODE_ENTRYPOINT`), the export by transcript fields (`turnOrigin: "sdk"`, an `sdk-*` `entrypoint`). Transcripts from CLIs older than ~2.1.250 have no `turnOrigin`; there the export drops a prompt with `promptSource: "sdk"`, a stamped `permissionMode` and no `origin`. That last rule is empirical (it matched every labelled SDK turn and no typed prompt in ~4,600 local transcripts), so re-check it if a backfill looks short.
- **Privacy.** L2 holds raw prompts. Secrets are redacted and long pastes are collapsed, but never commit the log in a public repo; init's guard git-ignores it there.

## Config (`~/.config/intent/config.json`)

```json
{ "home": "~/path/to/home-repo", "repos": ["~/path/to/home-repo", "~/path/to/other"], "host": "laptop" }
```

`$INTENT_CONFIG` overrides the path; tests use it. `home` is the repo that receives harness retros.
