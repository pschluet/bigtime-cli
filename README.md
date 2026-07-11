# bigtime-cli

A zero-dependency Node.js CLI for the [BigTime v2 API](https://iq.bigtime.net/BigtimeData/api/v2/Help),
plus a [Claude Code](https://claude.com/claude-code) skill that drives it.

Covers session login, time entries, expenses (including receipt upload), projects, and
the picklists you need to resolve IDs (staff, projects, tasks, labor codes, expense codes,
clients).

## Requirements

- Node.js 18 or later (uses the built-in `fetch`, `FormData`, and `Blob` globals — no npm
  dependencies at all).

## Install the CLI

Clone this repo, then install it globally so the `bigtime` command is on your `PATH`:

```sh
git clone <this-repo-url> bigtime-cli
cd bigtime-cli
npm install -g .
# or, to symlink instead of copying (useful while developing):
npm link
```

Verify it worked:

```sh
bigtime --help
```

No-install alternative — run it directly with Node:

```sh
node /path/to/bigtime-cli/bin/bigtime.mjs --help
```

## Set up authentication

Two options:

**Option A — interactive session login** (recommended for personal use). Sessions last
7 days; re-run `login` when one expires.

```sh
bigtime login
# prompts for BigTime email + password, or pass --email/--password
```

This saves a token, firm id, and staff id to `~/.bigtime/config.json` (mode `0600`).

**Option B — pre-issued API token** (for scripts/CI, if your firm has API-key access
enabled). Set environment variables instead of running `login`:

```sh
export BIGTIME_TOKEN="..."
export BIGTIME_FIRM="..."
export BIGTIME_STAFF_SID="..."   # optional, saves passing --staff on every command
```

Check what's active at any time with:

```sh
bigtime whoami
```

## Usage

```sh
bigtime picklist projects                 # find a project's id
bigtime picklist expense-codes            # find an expense category id
bigtime time list --staff 21 --start 2026-04-21 --end 2026-04-27
bigtime expense add --project 5 --date 2026-04-21 --category 3 --cost 42.80 --notes "Dinner"
bigtime expense receipt upload 98765 ./receipts/IMG_1964.jpg
bigtime expense submit 98765 --name "April trip"
```

Add `--dry-run` to any command to print the exact HTTP request without sending it, and
`--json` to get raw JSON output instead of a table. Run `bigtime --help` or
`bigtime <command> --help` for the full command list, or see
[`skill/reference.md`](skill/reference.md) for every command/endpoint mapping.

## Install the Claude Code skill

This repo's `skill/` folder is a ready-to-use Claude Code skill that teaches Claude how to
drive the `bigtime` CLI (logging time, filing expenses, attaching receipts, resolving
IDs via picklists). Install it with either approach:

**Option A — symlink** (keeps it up to date with `git pull`):

```sh
mkdir -p ~/.claude/skills
ln -s "$(pwd)/skill" ~/.claude/skills/bigtime
```

**Option B — copy** (standalone, won't change until you re-copy):

```sh
mkdir -p ~/.claude/skills
cp -r skill ~/.claude/skills/bigtime
```

Once installed, Claude Code will pick it up automatically — just ask it to log time or
file an expense in BigTime.

## License

MIT — see [LICENSE](LICENSE).
