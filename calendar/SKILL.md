---
name: calendar
description: Manage Google Calendar with the gog CLI. View upcoming events, create new events, update events, add attendees, and manage calendar entries. Use when the user needs to check their schedule, add calendar events, or work with Google Calendar.
compatibility: Requires gog (brew install openclaw/tap/gogcli)
metadata:
  author: dandaka
  version: "3.0"
allowed-tools: Bash(gog *)
---

# Google Calendar (gog)

**Rule: always use the `gog` CLI for Google Calendar.** Do not use the Google
Calendar or Notion Calendar connectors, or a browser.

## Account and calendar

- gog picks the default account itself, so no `--account` is needed. Check it
  with `gog auth status`. Pass `--account <email>` only for another account
  (`gog auth list`).
- Use `primary` as the calendar ID.
- Do not rely on `$GOOGLE_ACCOUNT`: it may be unset, and then `create` fails
  with `empty calendarId`.

## Time

- The user's timezone is Europe/Lisbon: `+00:00` in winter, `+01:00` in summer
  (last Sunday of March to last Sunday of October).
- `--from` / `--to` are RFC3339 with an offset. Add `--timezone Europe/Lisbon`
  when creating events.
- If the source gives a time in another timezone, convert it and put the
  original time in the description.

## View

```bash
gog calendar events primary --today
gog calendar events primary --days 7 --all-pages
gog calendar events primary --from 2026-01-30 --to 2026-02-06 --all-pages --json
gog calendar search "meeting" --days 30 --json
gog calendar event primary <eventId>
```

`events` returns only 10 results by default. Use `--all-pages` or `--max`.

## Create

Before creating, list that day to check for duplicates and clashes.

```bash
gog calendar create primary --summary "Client call" --from "2026-01-30T14:00:00+00:00" --to "2026-01-30T14:30:00+00:00" --timezone Europe/Lisbon --description "Discuss Q1 roadmap" --location "Zoom"
```

- All-day event: `--all-day` with date-only values; the end date is exclusive
  (`--from 2026-02-01 --to 2026-02-02` is one day).
- Other flags: `--with-meet`, `--reminder popup:30m`, `--rrule 'RRULE:FREQ=WEEKLY'`.
- `--dry-run` prints the request without creating anything.
- `--attendees "a@x.com,b@x.com"` adds guests. Do it only if the user asked.
  Guests are not emailed unless you add `--send-updates all`.

### From an email

Find the thread with the `mail` skill, and read all of it: a later message may
move the time. Put the role or topic, the contact, the meeting link and the
thread URL (`gog gmail url <threadId>`) in the description. If there is no
meeting link, tell the user.

## Update

```bash
gog calendar update primary <eventId> --summary "New title"
gog calendar update primary <eventId> --from "2026-01-30T15:00:00+00:00" --to "2026-01-30T16:00:00+00:00"
gog calendar update primary <eventId> --add-attendee "new@example.com"
```

- `--add-attendee` keeps existing guests; `--attendees` replaces them all.
- Recurring events: the default `--scope` is `all`. For one instance pass
  `--scope single --original-start <start>`.

## Delete

```bash
gog calendar delete primary <eventId>
```

Find the ID with `search` first and confirm the event with the user. `--force`
skips gog's own prompt. The `--scope` default is `all` here too, so for one
instance of a series pass `--scope single --original-start <start>`.

## User preferences

- **Two events for activities with logistics.** When an activity has a start
  time plus a travel buffer, create two events, so the exact start is visible:
  1. The main event at its exact time ("Padel — LRC", 16:00–18:00)
  2. "Logistics" for the 30 min before ("Padel logistics", 15:30–16:00)

## Setup and errors

- Install: `brew install openclaw/tap/gogcli`
- Add or re-authorize an account: `gog auth add <email>` (opens a browser; the
  user signs in)
- Diagnose auth: `gog auth doctor`
- Flags not listed here: `gog calendar <command> --help`
