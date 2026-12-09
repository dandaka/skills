# intent-log

Project memory for Claude Code, in two layers, plus a retrospective that reads one to fix the other.

- **L1, `CONTEXT.md`** at the repo root. A short page (150 lines at most) that tells a new agent what the project is for, what is true right now, where things live, what was decided and what is still open. The agent reads it first and rewrites the changed sections when a task ends.
- **L2, the prompt log.** An append-only markdown file of every prompt you typed in the repo, written by a `UserPromptSubmit` hook. Agents never read it during normal work.
- **Retro.** A periodic pass over L2 that shows how your goals moved, which requests were dropped and where you kept repeating yourself. It ends with proposed edits to `CONTEXT.md` and to your harness (skills, hooks, `CLAUDE.md` rules). Nothing is applied without your OK.

## Why

Agent sessions start with no memory of the last one. A hand-written context file drifts, because nobody checks it against what was actually asked. The prompt log is that check: it is the one record of your intent that no agent summarised. The retro compares the two.

## Requirements

- [Bun](https://bun.sh)
- `git`
- `gh`, optional, for the public-repo check in `init`

There are no runtime dependencies. `bun install` is needed only for the test types.

## Install

Place the folder at `~/.claude/skills/intent-log`:

```bash
git clone https://github.com/dandaka/skills.git ~/.claude/skills
```

Register the capture hook on this machine:

```bash
bun ~/.claude/skills/intent-log/scripts/register.ts
```

This adds one `UserPromptSubmit` hook to `~/.claude/settings.json` and writes a timestamped backup of the file first. It is idempotent. `--check` only reports whether the hook is registered.

The hook does nothing in a repo until that repo is opted in.

## Opt a repo in

```bash
bun ~/.claude/skills/intent-log/scripts/cli.ts init ~/path/to/repo
```

`init` is idempotent and never overwrites an existing `CONTEXT.md`. It:

1. Creates `CONTEXT.md` from the template, pre-filled from the README, `CLAUDE.md` headings, `package.json` and recent commit subjects. The agent then refines the prose.
2. Creates the log dir (default `log/intent`).
3. Appends the CONTEXT.md rule line to `CLAUDE.md`, if the repo has one.
4. Adds the repo to `~/.config/intent/config.json`.
5. Checks the repo's visibility with `gh`. If the repo is public, it adds the log dir to `.gitignore`.

Opt-in is the `intent: on` line in the `CONTEXT.md` frontmatter. Set it to `off` to stop logging.

## What gets logged

One file per day and per machine:

```
log/intent/2026/2026-12-09.laptop.md
```

Each entry is a heading with the time, an entry ID, the session and the branch, followed by the prompt:

```markdown
### 10:52:51 · c492f14b72c5 · s:a4762ab0 · main

make README for intent-log skill
```

Only prompts you typed are kept:

- Harness blocks such as `<system-reminder>` are stripped.
- Subagent hand-backs, task notifications and canned app prompts are dropped.
- Non-interactive runs (`claude -p`, the Agent SDK) are skipped.
- Secrets are redacted and long pastes are collapsed.

Prompts typed in a git worktree go to the main checkout's log.

The hook never runs git and never prints. Errors go to `~/Library/Logs/intent-hook.log`.

## Commands

All commands go through `cli.ts`:

```bash
bun ~/.claude/skills/intent-log/scripts/cli.ts <command>
```

- `init [repo]`: opt a repo in.
- `status [repo]`: entries, last entry and last retro for each repo.
- `export --all --dry-run`: preview a backfill from past Claude Code transcripts.
- `export --project <repo> [--since YYYY-MM-DD]`: backfill one repo. Entries are deduped by ID, so re-runs add nothing.
- `retro [repo] [--since YYYY-MM-DD]`: build a retro bundle for one repo.
- `retro --all`: build a cross-project bundle for harness-level friction.
- `retro --mark-done [repo|--all]`: set `last_retro` after the approved proposals are applied.
- `commit [repo]`: commit only the log dir. It never pushes.
- `register [--check]`: register the hook.

## Running a retro

Ask Claude for a retro, or run `cli.ts retro` yourself. The command gathers the entries since the last retro and writes a bundle:

- `index.md` holds the signals: counts per day and session, slash commands, correction and complaint markers (English and Russian), repeated phrases, long gaps and one-off topics.
- `chunk-NN.md` files hold the entries.

The agent reads the bundle and writes `log/intent/retros/YYYY-MM-DD.md` with five sections:

1. Intent evolution
2. Lost threads
3. Friction and repeated complaints
4. Proposed `CONTEXT.md` diff
5. Proposed harness changes

Every cited entry carries a link back to the log. The signals are leads to verify against the entries, not findings. You approve proposals one by one. Check the proposed `CONTEXT.md` diff against the repo before you approve it: a retro can state a guess as a fact.

## Config

`~/.config/intent/config.json`:

```json
{ "home": "~/path/to/home-repo", "repos": ["~/path/to/home-repo", "~/path/to/other"], "host": "laptop" }
```

- `home`: the repo that receives cross-project retros.
- `repos`: the opted-in repos.
- `host`: a stable label for this machine's log files. The default is the short hostname.

`$INTENT_CONFIG` overrides the path.

## Privacy

The log holds your raw prompts. Redaction catches common secret formats, not everything. Do not commit the log in a public repo. `init` git-ignores it there, but only if `gh` can read the visibility; if it cannot, check `.gitignore` yourself.

Do not register the hook on a machine whose checkouts must stay clean, such as an auto-deploying clone. The log shows up as uncommitted changes between `commit` runs.

## Development

```bash
cd ~/.claude/skills/intent-log/scripts && bun install && bun test
```

Run the tests with `TMPDIR` pointing outside any opted-in repo, or the hook tests can write a stray log file into it.

Files:

- `SKILL.md`: instructions for the agent.
- `scripts/`: the code.
  - `hook.ts`: the capture hook.
  - `lib.ts`: prompt cleaning, redaction, entry format, config.
  - `init.ts`, `export.ts`, `retro.ts`, `register.ts`, `cli.ts`: the commands.
  - `templates/CONTEXT.md`: the L1 template.
