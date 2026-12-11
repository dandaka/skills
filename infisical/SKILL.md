---
name: infisical
description: Store and read secrets with the Infisical CLI. Use whenever the user needs to add, rotate or check an API key, token or password in Infisical, or a tool needs a secret at runtime. Covers the hidden-input command the user runs to store a key without it ever appearing in chat, the terminal or the process list.
---

# Infisical

Secrets live in Infisical and tools read them at runtime. The project's folder and environment
come from its own docs (e.g. AGENTS.md: `dev` env, folder `/nitoai`). Run every command from
the project folder, so the CLI finds its `.infisical.json` / `.infisical.yaml`.

## Rule: a secret never passes through the chat

Never ask the user to paste a key into the conversation, and never put a value in a command
you run or suggest (`infisical secrets set NAME=value` leaves it in shell history and the
process list). When the user needs to store a key, give them the hidden-input command below
to run in their own terminal. It asks for the value, doesn't echo it, and doesn't print it.

```bash
cd <project folder> && ~/.claude/skills/infisical/scripts/set-secret.sh NAME /folder dev
```

- `NAME`: UPPER_SNAKE_CASE, e.g. `POSTHOG_PERSONAL_API_KEY`.
- `/folder` (default `/`) and env (default `dev`).
- It prints only the name, the place, and the value's length, which is enough to spot an empty or truncated paste.
- Non-secret config (IDs, hosts) can go in a normal `infisical secrets set NAME=value` command.

Tell the user to say when it's done. Then confirm the secret exists by name only:

```bash
infisical export --env=dev --path=/folder --format=dotenv | cut -d= -f1
```

## Using secrets

- Run tools with the secrets injected: `infisical run --env=dev --path=/folder -- <command>`.
- To use a value in a shell step, read it into a variable and use it there. Don't echo it:
  `KEY=$(infisical secrets get NAME --env=dev --path=/folder --plain --silent)`.
- `infisical secrets` (the table) masks values unless you pass `--show-values`. Don't pass it.

## Gotchas

- `infisical secrets delete` can return 404 without `--type=shared`. Pass it.
- If `infisical` says you're not logged in, the user runs `infisical login` themselves.
- Other secret stores (like a 1Password vault a client shares) are a source. Copy the value
  into Infisical with the same hidden-input script, or pipe `op read` into it with no echo,
  rather than having tools call them directly.
