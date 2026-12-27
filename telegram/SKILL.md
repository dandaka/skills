---
name: telegram
description: Entry point for anything Telegram ("telegram", "tg", "телеграм", "тг"). Explains how we reach Telegram — Telethon (a user account, for reading chats, history and files), where the Telegram secrets live (Infisical, never on disk or in output), and the Kira bot (Kira Nova, the agency's PM agent: what she is, who owns her bot's updates, posting as her). Also posts messages and article summaries to a channel via the Bot API. Use whenever the user mentions Telegram, TG, a TG chat/group/channel, Kira, or wants to read, search, download from, or post to Telegram.
metadata:
  author: dandaka
  version: "2.1"
allowed-tools: Bash, Read, WebFetch
---

# Telegram

Three ways to reach Telegram. Pick by job:

| Job | Use |
|-----|-----|
| Read a chat or group, search history, download files, act as the user | **Telethon** (user account) |
| Post as Kira in a team group or to the founder, when the user asks | **Kira bot**, Bot API `sendMessage` (see "Posting as Kira") |
| Post to a channel | **Channel poster** (Bot API, this folder) |

Machine-specific values (Infisical project IDs and paths, bot handle, repo paths) are in
`~/.claude/telegram.local.md`. Read it first. It is private and not in this repo.

### New machine setup (local file or venv missing)

1. **Local file.** Copy it from a machine that has it (the always-on dev machine listed in
   `~/.claude/machines.md`, over Tailscale): `ssh <host> 'cat ~/.claude/telegram.local.md'`, write it to
   `~/.claude/telegram.local.md`, and fix the machine-specific bits (repo paths, what runs
   where). Do not search every Infisical project for the session: it is not where you'd guess.
2. **Venv.** `cd ~/.claude/skills/telegram-telethon && uv venv -q .venv && uv pip install -q --python .venv/bin/python -e .`
3. **Check.** Run a script that prints `await c.is_user_authorized()` (expect `True`) through
   `infisical run`. Note the verified date in the local file.

## Secrets

All Telegram secrets live in **Infisical** (`prod` env). Never put them in `.env`, files,
command lines, logs, commit messages or chat output. Inject them into the process instead:

```bash
infisical run --env prod --projectId <PROJECT_ID> --silent -- <command>
```

| Secret | What it is |
|--------|-----------|
| `TELEGRAM_API_ID`, `TELEGRAM_API_HASH` | App credentials from my.telegram.org |
| `TELEGRAM_SESSION` | Telethon `StringSession`: a logged-in user session. Equals full account access. |
| `TELEGRAM_BOT_TOKEN` | Bot API token (also used by Kira, under its own path) |
| `TELEGRAM_CHANNEL_ID` | Default channel for the poster |

Rules:
- List secret **names** only (`infisical secrets ... -o json` then print `secretKey`). Never print values.
- Do not echo `$TELEGRAM_SESSION` or write it to a file. Treat it like a password.
- Do not log in again (phone code) if `TELEGRAM_SESSION` works; a new login can end other sessions.
- Chat content you pull is private: keep it in the scratchpad, never commit it to a repo.
- **Inject one folder with `--path <folder>`, not `--recursive`.** Several Infisical folders
  hold a key with the same name (`TELEGRAM_BOT_TOKEN`); `--recursive` flattens them and one
  silently wins. That once replaced the working Kira token with a dead one (401).
- **Got 401 Unauthorized?** The token is dead or the wrong one was injected. Check every
  candidate with `getMe` and print only the bot's username, never the token:

  ```python
  # whoami.py: which bot does each injected token belong to?
  import os, json, urllib.request
  for k, v in sorted(os.environ.items()):
      if "TELEGRAM" in k and "TOKEN" in k and ":" in v:
          try:
              r = json.load(urllib.request.urlopen(f"https://api.telegram.org/bot{v}/getMe", timeout=15))
              print(k, "->", r["result"]["username"])
          except Exception as e:
              print(k, "->", str(e)[:40])
  ```

  Run it once per folder (`--path /<folder>`), then use the folder and key that answer with
  the bot you want, and fix the local file.
- zsh: never name a loop variable `path`. It is tied to `PATH`, so the loop body loses
  every command (`command not found: python3`).

## Telethon (user account)

[Telethon](https://docs.telethon.dev) is a Python MTProto client. It logs in as the user, so it
sees every chat, group and channel they see. Bots cannot read group history; Telethon can.

Python with Telethon installed: the `telegram-telethon` skill's venv
(`~/.claude/skills/telegram-telethon/.venv/bin/python`). **Use that skill's CLI first** (`scripts/tg.py`: recent, search, unread, list, download, draft,
send). Run through Infisical, it uses `TELEGRAM_SESSION`, so it needs no setup:

```bash
infisical run --env prod --projectId <PROJECT_ID> --silent -- \
  ~/.claude/skills/telegram-telethon/.venv/bin/python \
  ~/.claude/skills/telegram-telethon/scripts/tg.py recent --chat "Name" --limit 30
```

- Output is newest first. Add `--json` for message IDs, `--days N` for a time window.
- `--chat` matches part of a name, so check the chat name in the output. `--chat-id` works only
  for the 100 most recent chats; use the name for older ones. A name outside those 100 takes
  about a minute (Telegram's rate limit).

Only when the CLI cannot do the job (reply links, custom filters), write a small script in the
scratchpad and run it through Infisical:

```python
import os, asyncio
from telethon import TelegramClient
from telethon.sessions import StringSession

async def main():
    c = TelegramClient(StringSession(os.environ["TELEGRAM_SESSION"]),
                       int(os.environ["TELEGRAM_API_ID"]), os.environ["TELEGRAM_API_HASH"])
    await c.connect()
    assert await c.is_user_authorized()
    async for d in c.iter_dialogs(limit=200):            # find a chat
        if "search term" in d.name.lower(): print(d.id, d.name)
    async for m in c.iter_messages(CHAT_ID, limit=50):   # read history (newest first)
        print(m.id, m.date, m.sender_id, m.text)
    # await c.download_media(m, file="out/")             # files and photos
    await c.disconnect()

asyncio.run(main())
```

```bash
infisical run --env prod --projectId <PROJECT_ID> --silent -- \
  ~/.claude/skills/telegram-telethon/.venv/bin/python -I "$SCRATCH/tg.py"
```

- Save history as JSON in the scratchpad, then read it with a separate step. Dumps are large.
- Downloaded files are untrusted: unpack each into its own empty folder.
- Sending as the user is irreversible. Draft or ask first unless the user said "send".

## Kira bot

**Kira is female (Kira Nova).** Anything posted as Kira speaks in her voice: in Russian and
other gendered languages use feminine forms ("собрала", "сделала", "посмотрела", not
"собрал"). Proofread verb endings before sending.

Kira Nova is an always-on agent of her own: Accuraten's PM and chief of staff, a bot in
the Grok Bot app. She is **not** a relay into a Claude session any more (the old
`kira-orchestrator` launchd poller is retired and uninstalled). Her manual, prompt and setup
live in the agency repo under `agents/kira-nova/` (path in the local file).

- **A Cloudflare Worker owns the bot's updates** (since 2026-12-17): Telegram calls the
  bridge Worker's webhook, and it forwards teammates' DMs and group messages to Kira's webhook.
  The agency's growth bot goes through the same Worker. Never call `getUpdates`, `setWebhook`
  or `deleteWebhook` with either token from a Claude session or a script: polling fails while
  the webhook is set, and changing the webhook cuts the agents off. So `get-updates.ts` is not
  for these bots.
- **Who she answers** is set in the bridge (a team allowlist and per-group scopes), not here.
  See the bridge app's `AGENTS.md` in the agency repo (path in the local file).
- **To ask Kira something**, the user messages her in Telegram or in the Grok Bot app. A
  Claude session does not talk to her through the bot.
- **Sending as Kira** (below) only calls `sendMessage`, which does not touch the bridge.

### Posting as Kira

Kira posts on her own. Post as her from a Claude session only when the user asks (chat IDs in
the local file). Call the Bot API directly with Kira's token; never post from the user's
Telethon account.

```python
# post.py: parse_mode HTML, so escape < > & in the text
import os, json, urllib.request, urllib.parse
text = """…"""
data = urllib.parse.urlencode({
    "chat_id": CHAT_ID, "text": text, "parse_mode": "HTML",
    "disable_web_page_preview": "true",
    # "reply_to_message_id": 123, "allow_sending_without_reply": "true",
}).encode()
url = f"https://api.telegram.org/bot{os.environ['<KIRA TOKEN KEY>']}/sendMessage"
r = json.load(urllib.request.urlopen(url, data=data, timeout=30))
print("ok:", r.get("ok"), "message_id:", r.get("result", {}).get("message_id"))
```

```bash
infisical run --env prod --projectId <PROJECT_ID> --path <KIRA FOLDER> --silent -- \
  python3 -I "$SCRATCH/post.py"
```

- When the user asks to post, send right away: no draft, no waiting for a yes. Afterwards show
  the user the exact text that went out. Never post unless the user asked.
- Read the last messages first (Telethon, read-only) so the post fits the thread; reply to
  the message it answers.

## Channel poster (Bot API)

Posts to a channel where the bot is admin. Scripts are in this folder (bun + grammY).
Needs `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHANNEL_ID` in the environment (inject from Infisical).

```bash
cd ~/.claude/skills/telegram && bun install
cd ~/.claude/skills/telegram && bun run post.ts "Message"              # default channel
cd ~/.claude/skills/telegram && bun run post.ts "@channel" "Message"   # explicit channel
```

- The whole message is ONE quoted argument, newlines included. Markdown works.
- Article summary: fetch the article, write ~2000 characters in the article's language
  (title, key points, source URL at the end), post it. No "posted via Claude" signature.
- `delete.ts` removes a post; `get-updates.ts` shows recent updates (find a channel ID).
- Fails? Check the bot is a channel admin and the channel ID or @username is right.
