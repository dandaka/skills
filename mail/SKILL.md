---
name: mail
description: Manage Gmail with the gog CLI. Search emails, read messages, compose, draft and send emails, manage labels, and perform common email operations. Use when the user needs to check their email, send messages, or work with Gmail.
compatibility: Requires gog (brew install openclaw/tap/gogcli)
metadata:
  author: dandaka
  version: "2.0"
allowed-tools: Bash(gog gmail *), Bash(gog auth status), Bash(gog auth list)
---

# Gmail (gog)

**Rule: always use the `gog` CLI for Gmail.** Do not use a Gmail connector or a
browser.

## Account

gog picks the default account itself, so no `--account` is needed. Check it with
`gog auth status`. Pass `--account=<email>` only for another account
(`gog auth list`). Do not rely on `$GOOGLE_ACCOUNT`: it may be unset.

## User preferences

- **"Important" mail**: never use the `is:important` filter. Search for unread
  emails, read them, and prioritize by content (customers, time-sensitive
  requests and personal messages over newsletters and promotions).
- **Action items**: label them `!2do`.

## Search and read

```bash
gog gmail search "in:inbox is:unread" --max 30
gog gmail search "from:sender@example.com newer_than:14d"
gog gmail thread get <threadId>
gog gmail messages search "from:sender@example.com"
gog gmail url <threadId>
```

- Queries use Gmail operators (`from:`, `to:`, `subject:`, `newer_than:`).
- `search` returns thread IDs, `messages search` returns message IDs. Both
  return 10 results by default; use `--max` or `--all`.
- `thread get --full` shows untruncated bodies; `--download --out-dir <dir>`
  saves attachments.

## Send

`send` sends immediately. Show the user the full text and recipients and get a
yes first.

```bash
gog gmail send --to "a@example.com" --subject "Subject" --body-file /path/to/body.txt
gog gmail send --to "a@example.com" --cc "b@example.com" --subject "Subject" --body "Short text" --attach /abs/cv.pdf --attach /abs/cover.pdf
gog gmail send --thread-id <threadId> --reply-all --body "Reply text"
gog gmail send --reply-to-message-id <messageId> --reply-all --body "Reply text"
```

- Replies always need `--thread-id` or `--reply-to-message-id`, so they stay in
  the thread. `--reply-all` fills in the recipients.
- Use `--body-file` for multi-line text. `--dry-run` prints the request without
  sending.

## Drafts

Use a draft when the user wants to review or send it from Gmail. It takes the
same recipient, body, reply and attachment flags as `send`.

```bash
gog gmail drafts create --to "a@example.com" --subject "Subject" --body-file /path/to/body.txt
gog gmail drafts list
gog gmail drafts send <draftId>
```

`drafts delete` is permanent: drafts do not go to Trash.

## Labels, archive, trash

```bash
gog gmail labels list
gog gmail labels create <name>
gog gmail labels modify <threadId> ... --add '!2do' --remove UNREAD
gog gmail archive --thread <threadId>
gog gmail trash <messageId> ...
```

- `labels modify` takes **thread** IDs. `archive` (without `--thread`), `trash`,
  `mark-read` and `unread` take **message** IDs.
- Quote `'!2do'` in single quotes, or the shell may expand the `!`.
- To remove mail, use `trash`. Do not delete permanently.

## Job application emails

1. Read `answers.md` and `position.md` from the lead folder for context.
2. Use the cover letter from `answers.md` as the body.
3. Attach `cv.pdf` with `--attach /abs/path/cv.pdf`.
4. Show the full email and get the user's yes before sending.
5. After sending, update the sheet status to `Applied`.

## Setup and errors

- Install: `brew install openclaw/tap/gogcli`
- Add or re-authorize an account: `gog auth add <email>` (opens a browser; the
  user signs in)
- Diagnose auth: `gog auth doctor`
- Flags not listed here: `gog gmail <command> --help`
