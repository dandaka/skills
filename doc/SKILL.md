---
name: doc
description: Create Google Docs and Google Sheets with the gog CLI for sharing with external parties (clients, partners, investors, anyone outside the team). Use whenever the user says "doc", "docs", "sheet", "sheets", "gdoc" or "gog", or asks for a document, spreadsheet or write-up that someone else will read, or to update a shared Google Doc (a checklist, a brief). Prefer this over Claude Docs, Artifacts, local .md/.docx/.xlsx files or other connectors when the result is to be shared outside.
metadata:
  author: dandaka
  version: "1.1"
allowed-tools: Bash(gog *)
---

# Docs and Sheets for external parties (gog)

**Rule: documents and spreadsheets meant for people outside the team are made
with the `gog` CLI as Google Docs / Google Sheets.** Do not use Claude Docs,
Artifacts, the Google Drive MCP connector, or a local .md/.docx/.xlsx file for
them. A local file is fine only as the source you import (`--file`), and only
if the user asks for the file itself.

## Account

Always pass `--account "$GOOGLE_ACCOUNT"` (set in `~/.claude/.env`). Use `-j`
for JSON output when you need the new file's ID or URL.

```bash
source ~/.claude/.env
```

## Google Doc

Write the content as Markdown first (scratchpad), then import it in one go:

```bash
gog docs create "Title" --file /path/to/draft.md --pageless --account "$GOOGLE_ACCOUNT" -j
# --parent=<folderId> to put it in a folder. Strip YAML frontmatter from the .md before importing.
```

**Every doc is pageless (user preference), always.** Pass `--pageless` on create, and after
any rewrite or re-import of a doc (`gog docs write --replace`, `--markdown`) set it again,
because that can bring the page layout back:

```bash
gog docs page-layout <docId> --layout=pageless --account "$GOOGLE_ACCOUNT"
```

Edit later:

```bash
gog docs cat <docId> --account "$GOOGLE_ACCOUNT"              # read as text
gog docs write <docId> --help                                  # replace/append content (only docs nobody else edits; see below)
gog docs find-replace <docId> "old" "new" --account "$GOOGLE_ACCOUNT"
gog docs insert-table --rows=3 --cols=2 <docId> --at-end ...  # native table
gog docs export <docId> --format pdf ...                       # pdf|docx|md|html|txt
```

## Editing a doc other people work in

When others tick, comment on or edit the doc (a checklist a client ticks off,
a shared brief), **edit it in place, never rewrite it.** The Docs API can't read
or set a checkbox's ticked state, so `write --replace` (or any rewrite) unticks
every box and drops comment anchors.

```bash
gog docs paragraphs list <docId> -p --account "$GOOGLE_ACCOUNT"   # index, start, end, style, text
gog docs edit <docId> "old text" "new text" --account "$GOOGLE_ACCOUNT"   # change wording in place
# Add an item: insert plain text plus "\n" at the start of an existing item.
# The new paragraph joins that item's list (same checkbox list) and copies its text style.
gog docs insert <docId> --at "Start of an existing item" "Label: rest of the new item
" --account "$GOOGLE_ACCOUNT"
gog docs format <docId> --match "rest of the new item" --no-bold --account "$GOOGLE_ACCOUNT"   # fix inherited bold
# Remove a paragraph: take its start/end from `paragraphs list`. Each delete
# shifts later indices, so re-list before the next one (or delete bottom-up).
gog docs delete <docId> --start <start> --end <end> --force --account "$GOOGLE_ACCOUNT"
```

- **Don't use `insert --markdown` in a checklist.** It turned the doc's
  checklist into plain bullets, wrote `[x]` as literal text, bolded the whole
  item and left empty bullets.
- **Moving an item** (open → Done) means inserting the new text under Done
  and deleting the old paragraph. The inserted item comes in unticked, so tell
  the user which boxes to tick by hand.
- **Try the script on a copy first** (`gog docs copy <docId> "zz test"`, then
  `gog drive delete <copyId> --force`). The copy shows layout and formatting
  but loses ticks, so it can't confirm ticked state.
- **Check after:** `gog docs export <docId> --format md --out /tmp/x.md` shows
  checkboxes as `- [x]` and `- [ ]`. Compare the ticked count before and after.

## Google Sheet

```bash
gog sheets create "Title" --account "$GOOGLE_ACCOUNT" -j
gog sheets update <sheetId> 'Sheet1!A1' 'Name' 'Amount' --account "$GOOGLE_ACCOUNT"
gog sheets append <sheetId> 'Sheet1!A:B' 'Alice' '100' --account "$GOOGLE_ACCOUNT"
gog sheets batch-update <sheetId> --data-json '<json>' --account "$GOOGLE_ACCOUNT"
gog sheets format <sheetId> 'Sheet1!A1:B1' --help             # bold header etc.
gog sheets get <sheetId> 'Sheet1!A1:Z100' --account "$GOOGLE_ACCOUNT"
```

## Sharing

Sharing sends access outside the account, so **ask the user who gets access and
with what role before running it**, unless they already said so.

```bash
gog drive share <fileId> --to=user --email=person@example.com --role=commenter --account "$GOOGLE_ACCOUNT"
gog drive share <fileId> --to=anyone --role=reader --account "$GOOGLE_ACCOUNT"   # link sharing
# roles: reader|commenter|writer; add --notify to send the Drive invitation email
```

Use `-n` (`--dry-run`) to preview any mutating command.

## Finish

Give the user the doc/sheet link (`https://docs.google.com/document/d/<id>` or
`https://docs.google.com/spreadsheets/d/<id>`) and say who it is shared with.
Run `gog <docs|sheets|drive> <command> --help` for flags not listed here.
