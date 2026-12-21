---
name: infisical
description: Store and read secrets with the Infisical CLI. Use whenever the user needs to add, rotate or check an API key, token or password in Infisical, a tool needs a secret at runtime, or you need to know which Infisical org, project, environment and folder a repo's secrets live in. Covers how projects and folders are laid out, the hidden-input command the user runs to store a key without it ever appearing in chat, the terminal or the process list, and the CLI's traps.
---

# Infisical

Secrets live in Infisical and tools read them at runtime with `infisical run`. Before
touching a secret, work out **where** it lives: login profile (org and region), project,
environment, folder. Read `~/.claude/infisical.local.md` first: it maps each repo and
personal tool to those four (format in `LOCAL.example.md`). If it's missing, build it from the steps
in "Mapping a machine" below.

**When the user asks for a command to read a value, give exactly this and nothing else:**

```bash
infisical secrets get NAME --projectId <id> --env prod --path /<folder> --plain --silent; echo
```

Never `| pbcopy` or any clipboard tool (we're often on SSH or another Mac, and the user copies
from the screen), and never drop the `; echo` (without it zsh adds a `%` that gets copied into
the token). Details: "Handing a secret to the user" below.

## How it's laid out

- **One shared project, a folder per repo.** Most repos share a single project. Each repo gets
  its own top-level folder (`/<repo>`), and the project's root `/` holds only a few
  leftovers. A repo's commands always pass `--path=/<repo>`. Without it you read
  the root and the tool silently gets the wrong (or no) keys.
- **Some repos have a project of their own.** A client or team repo can sit in its own project,
  sometimes in another org on another region (e.g. EU Cloud), with secrets at `/` and its own
  environments (`dev`, `staging`, `prod`). Those repos usually have their own wrapper script and
  rules in their `CLAUDE.md` / `AGENTS.md`. Follow the repo's rules over this skill.
- **A personal project for global tools.** Keys used by personal skills (Cloudflare, Telegram,
  Hetzner, LLM providers…) sit in a separate personal project, usually `prod` only, at `/`.
- **Environments:** `dev` and `prod` per project. A folder can exist in one environment and not the
  other, and the same key can differ between them. Check the environment you mean.
- **Several orgs, one login each.** Each org (and region) is a CLI login profile:
  `infisical profile list`. The default profile is one org. Reach another with
  `--profile <name>` (or `INFISICAL_PROFILE=…`), and `--domain https://eu.infisical.com` for EU.

## Which project a command hits

The CLI picks the project in this order: `--projectId`, then `INFISICAL_PROJECT_ID`, then
`.infisical.yaml` / `.infisical.json` in the current folder or a parent (the `workspaceId` / `projectId` /
`project-id` key). So:

- Run from inside the repo, or pass `--projectId` explicitly. In scripts and skills,
  **always pass `--projectId`, `--env` and `--path`**. A worktree or a `/tmp` cwd may have no
  config file, and then the CLI uses the wrong project or none.
- An `.infisical.json` pins a project but not a folder. The folder always comes from `--path`.
- A repo whose config names a project in another org also needs that org's `--profile`/`--domain`
  (or its wrapper script). Otherwise you get "project not found" or a hang (see Traps).

## Rule: a secret never passes through the chat

Never ask the user to paste a key into the conversation, and never put a value in a command
you run or suggest (`infisical secrets set NAME=value` leaves it in shell history and the
process list). When the user needs to store a key, give them the hidden-input command below
to run in their own terminal. It asks for the value, doesn't echo it, and doesn't print it.

```bash
cd <repo folder> && ~/.claude/skills/infisical/scripts/set-secret.sh NAME /<folder> dev
```

- `NAME`: UPPER_SNAKE_CASE, e.g. `POSTHOG_PERSONAL_API_KEY`. Folder defaults to `/`, environment to `dev`.
- Another project or org: prefix it with `INFISICAL_PROJECT_ID=<id>`, and if needed `INFISICAL_PROFILE=<profile>`.
- It prints only the name, the place, and the value's length, which is enough to spot an empty or truncated paste.
- Non-secret config (IDs, hosts) can go in a normal `infisical secrets set NAME=value` command.
- **Always give this script, never a hand-rolled `read -rsp … && infisical secrets set …`
  one-liner.** The user's shell is zsh, where `read -p` means "read from a coprocess", so the
  one-liner fails with `read: -p: no coprocess` (ac-os retro 2026-12-16). The script runs
  under bash whatever the login shell. If you truly must inline one, wrap it:
  `bash -c 'read -rsp "NAME: " V </dev/tty; echo; …'`.

Tell the user to say when it's done. Then confirm it by name only (see the listing below).

## Reading secrets

- Run tools with the secrets injected:
  `infisical run --projectId <id> --env dev --path /<folder> --silent -- <command>`.
- Use a value in one shell step without echoing it:
  `KEY=$(infisical secrets get NAME --env=dev --path=/<folder> --plain --silent)`.
- **List names only**, as JSON, not dotenv. Multi-line values (PEM keys, `.p8` files) break
  `--format=dotenv | cut -d= -f1` and spill key material into the output:
  ```bash
  infisical export --projectId <id> --env dev --path /<folder> --format json --silent \
    | python3 -c 'import json,sys; print([x["key"] for x in json.load(sys.stdin)])'
  ```
- Folders: `infisical secrets folders get --projectId <id> --env dev --path / -o json` (field `folderName`).
- Projects in the current org: `infisical secrets-manager projects get -o json` (add `--profile` for another org).
- Never pass `--show-values` and never print values.

## Handing a secret to the user (to paste somewhere else)

We often work on a remote machine over SSH, or the app that needs the value is on another Mac, so
`pbcopy` and other clipboard tools don't help: never suggest them.
When the user must paste a value into another app or another agent's secret store, first try to skip
the paste: pipe the value straight into whatever stores it, for example
`infisical secrets get NAME … --plain --silent | ssh host 'umask 077; cat > ~/.config/x/token'`.
When they really have to copy it off the screen, print it with a newline after it:

```bash
infisical secrets get NAME --projectId <id> --env prod --path /<folder> --plain --silent; echo
```

- Why the `; echo`: `--plain` prints the value with no trailing newline, so zsh prints a highlighted
  `%` (its "no newline at end" marker) right after it. Copying from the screen then picks up that `%`, and the
  pasted token is wrong. That happened with a 64-character API token: the receiving side got 401
  until the stray `%` was stripped. With the trailing newline, zsh prints no `%`.
- Tell them to select only the value (no spaces, quotes or line break), then `clear` the terminal.
- To check what they stored without showing it, compare lengths or hash prefixes on both sides, e.g.
  `printf %s "$VAR" | shasum -a 256 | cut -c1-12` (`sha256sum` on Linux), never the value.
- If a service rejects a freshly pasted token (401), suspect the paste first (stray `%`, quotes,
  spaces, newline), then confirm that the server's copy and Infisical's match by hash.

## Traps

- **A non-tty hang.** With no stored login for a project's region, `infisical run` drops into an
  interactive region picker and prints nothing, forever. A child `infisical login` in
  `ps` is the sign. Pass `--domain`/`--profile`, or use the repo's wrapper.
- **Machine identities can be read-only.** A repo that authenticates with a Universal Auth
  identity (`INFISICAL_UNIVERSAL_AUTH_*` in `.env.local`) may get 403 on `secrets set`. Edits then
  go through the dashboard, by whoever the repo's docs name.
- **The sandbox can't reach the API.** Inside a network sandbox the CLI warns on stderr and serves
  a stale local cache. A key count from there can be wrong. Run Infisical commands unsandboxed.
- **`infisical secrets delete` can 404** without `--type=shared`.
- Not logged in: the user runs `infisical login` themselves (or `infisical login --profile …`).
- Other secret stores (a client's 1Password vault) are a source, not the runtime store. Copy the
  value in with `set-secret.sh` rather than having tools call them.

## Mapping a machine (to write `~/.claude/infisical.local.md`)

1. `infisical profile list`: the orgs and regions.
2. Per profile: `infisical secrets-manager projects get -o json --profile <p>`: project ids, names, environments.
3. Per project and environment: walk `secrets folders get` from `/`, then list key names per folder (JSON, as above).
4. `find ~/projects -maxdepth 2 -name '.infisical.*'`: which repo pins which project. Then grep each repo for
   `infisical run` to see the `--path`, environment and wrapper it uses.
