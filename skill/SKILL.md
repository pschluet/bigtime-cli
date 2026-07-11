---
name: bigtime
description: Interact with BigTime (time tracking, expenses, receipts, projects) via the bigtime CLI. Use when the user asks to log time, submit expenses, upload receipts, or look up BigTime projects/tasks/staff/expense codes.
---

# BigTime CLI skill

Drives the `bigtime` command-line tool (from the `bigtime-cli` repo) to talk to the
[BigTime v2 API](https://iq.bigtime.net/BigtimeData/api/v2/Help). Use this whenever the
user wants to log time, create or submit expenses, attach receipts, or look up BigTime
projects/tasks/staff/expense codes.

## Prerequisites

- Node.js 18+.
- The `bigtime` command must be on PATH (installed per the repo README — `npm install -g .`
  or `npm link` from the `bigtime-cli` repo). If it isn't installed, fall back to
  `node /path/to/bigtime-cli/bin/bigtime.mjs ...`.
- Auth must be configured — check with `bigtime whoami`. If not configured:
  - Interactive: `bigtime login` (prompts for email/password, stores a 7-day session
    token in `~/.bigtime/config.json`).
  - Non-interactive / API key: set `BIGTIME_TOKEN` and `BIGTIME_FIRM` env vars before
    running any command.
- If a command fails with "session expired", re-run `bigtime login`.

## Everyday commands

```
bigtime whoami                                            # confirm auth is set up
bigtime picklist projects                                 # find a project's sid
bigtime picklist expense-codes                            # find an expense category's catsid
bigtime picklist staff                                    # find a staffsid
bigtime picklist tasks <projectId>                        # find a task's sid for a project

bigtime time list --staff <sid> --start 2026-04-21 --end 2026-04-27
bigtime time add --project <id> --date 2026-04-21 --hours 8 --notes "..."

bigtime expense list --start 2026-04-21 --end 2026-04-27
bigtime expense add --project <id> --date 2026-04-21 --category <catsid> --cost 42.80 --notes "..."
bigtime expense receipt upload <expenseSid> ./receipts/IMG_1964.jpg
bigtime expense submit <reportIdOrExisting> --name "April trip"
```

Add `--dry-run` to any command to preview the exact HTTP request without sending it —
useful for confirming field mapping before actually creating/modifying data. Add `--json`
for raw JSON output when you need to parse the result programmatically.

## Workflow: logging a trip's expenses from a log file + receipts folder

This is the most common flow (e.g. turning a Markdown expense log + a folder of receipt
photos into submitted BigTime expenses):

1. **Confirm auth**: `bigtime whoami`. If not set up, run `bigtime login` or ask the user
   for `BIGTIME_TOKEN`/`BIGTIME_FIRM`.
2. **Resolve IDs** the user's log refers to by name:
   - `bigtime picklist projects` → find the `projectsid` for the relevant project/client.
   - `bigtime picklist expense-codes` → map categories like "Meals", "Lodging", "Airfare",
     "Ground Transportation" to their `catsid`.
   - `bigtime picklist staff` → find the `staffsid` if not the logged-in user (usually
     the current user's `staffsid` is already in `~/.bigtime/config.json`, so it can be
     omitted).
3. **Create one expense per line item** with `bigtime expense add`, matching date, cost,
   category, and notes from the log. Use `--dry-run` first on one item to confirm the
   request looks right, then run the rest for real.
4. **Attach the matching receipt file** for each expense with
   `bigtime expense receipt upload <sid> <path-to-file>` (images or PDFs both work).
5. **Submit** the report with `bigtime expense submit <id> --name "<report name>"` once
   all line items are created and receipts attached.

**Important:** once an expense (or time entry) is submitted, BigTime makes it read-only —
`update`/`delete` will fail with a permission error. Double-check amounts/notes before
submitting, and prefer `--dry-run` on the first item of a batch before repeating the
same command shape for the rest.

## Full reference

See `reference.md` in this skill folder for the exhaustive command list, flags, and the
BigTime endpoint each one maps to.
