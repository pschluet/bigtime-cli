# bigtime CLI — full command reference

Base URL: `https://iq.bigtime.net/BigtimeData/api/v2` (override with `--base-url` or
`BIGTIME_BASE_URL`). All authenticated requests send `X-Auth-Token` and `X-Auth-Realm`
headers, populated from (in increasing priority) `~/.bigtime/config.json` →
`BIGTIME_TOKEN`/`BIGTIME_FIRM`/`BIGTIME_STAFF_SID`/`BIGTIME_BASE_URL` env vars →
`--token`/`--firm`/`--staff`/`--base-url` flags.

Global flags on every command: `--json` (raw JSON output), `--dry-run` (print the request,
don't send it), `-h`/`--help`.

For any `add`/`update` command, `--set field=value` can be repeated to pass additional
raw fields the named flags don't cover (numeric-looking values are coerced to numbers,
`true`/`false` to booleans).

## Auth / session

| Command | Endpoint | Notes |
|---|---|---|
| `bigtime login [--email <e>] [--password <p>] [--firm <id>]` | `POST /session`, then `POST /session/firm/{id}` if `--firm` given | Prompts for missing email/password (password input is masked). Saves token/firm/staffsid to `~/.bigtime/config.json`. |
| `bigtime firms` | `GET /session/firmList` | Lists firms available to the logged-in user. |
| `bigtime whoami` | (local) | Shows resolved config with the token masked. |
| `bigtime logout` | (local) | Deletes `~/.bigtime/config.json`. |

## Picklists

| Command | Endpoint |
|---|---|
| `bigtime picklist projects` | `GET /picklist/projects` |
| `bigtime picklist staff` | `GET /picklist/staff` |
| `bigtime picklist tasks <projectId>` | `GET /picklist/AllTasksByProject/{projectId}` |
| `bigtime picklist labor-codes [--project <id>]` | `GET /picklist/LaborCodes` or `GET /picklist/LaborCodesByProject/{id}` |
| `bigtime picklist expense-codes` | `GET /picklist/ExpenseCodes` |
| `bigtime picklist clients` | `GET /picklist/clients` |

## Projects

| Command | Endpoint |
|---|---|
| `bigtime projects list` | `GET /project` |
| `bigtime projects get <sid> [--detailed]` | `GET /project/detail/{sid}?View=Basic\|Detailed` |

## Time entries

| Command | Endpoint | Required flags |
|---|---|---|
| `bigtime time list --start <d> --end <d> [--staff <sid>] [--view Detailed\|Basic]` | `GET /time/Sheet/{staffsid}` | `--start`, `--end`, and `--staff` (unless set in config) |
| `bigtime time get <sid>` | `GET /time/{sid}` | — |
| `bigtime time add --project <id> --date <d> --hours <n> [--staff <sid>] [--notes <t>] [--task <id>] [--labor <id>] [--submit[=true\|false]]` | `POST /time[?MarkSubmitted=]` | `--project`, `--date`, `--hours` |
| `bigtime time update <sid> [--hours <n>] [--notes <t>] [--task <id>] [--labor <id>] [--submit]` | `POST /time/{sid}` | at least one field |
| `bigtime time delete <sid>` | `DELETE /time/{sid}` | — (fails if entry already submitted) |

Field mapping for `time add`/`update`: `--hours` → `hours_in`, `--task` → `tasksid`,
`--labor` → `budgcatid`, `--notes` → `notes`. Use `--set field=value` for anything else
(`qbclass`, `payrollitem`, `nocharge`, `invoicesid`, `costrate`, `billrate`, ...).

## Expenses

| Command | Endpoint | Required flags |
|---|---|---|
| `bigtime expense list --start <d> --end <d> [--staff <sid,sid>] [--project <id,id>] [--view Detailed\|Basic]` | `POST /expense/reportbyfilter` | `--start`, `--end` |
| `bigtime expense reports [--all]` | `GET /expense/reports[?showAll=true]` | — |
| `bigtime expense report <rptSid> [--staff <sid>]` | `GET /expense/report/{rptSid}?staffsid=...` | — |
| `bigtime expense get <sid>` | `GET /expense/detail/{sid}` | — |
| `bigtime expense add --project <id> --date <d> --category <catsid> (--cost <n>\|--bill <n>\|--units <n>) [--staff <sid>] [--notes <t>] [--task <id>] [--no-charge] [--paid-by-co]` | `POST /expense/detail` | `--project`, `--date`, `--category`, and one of `--cost`/`--bill`/`--units` |
| `bigtime expense update <sid> [--cost <n>] [--bill <n>] [--units <n>] [--notes <t>] [--no-charge] [--paid-by-co] [--task <id>]` | `POST /expense/detail/{sid}` | at least one field |
| `bigtime expense delete <sid>` | `DELETE /expense/detail/{sid}` | — (fails if already submitted) |
| `bigtime expense submit <id> [--name <reportName>]` | `GET /expense/submit/{id}?name=...` | `id` is a new-report name key or an existing report sid — BigTime's own docs are ambiguous here; use `--dry-run` first to confirm, and check the response for the actual report sid created. |

Field mapping: `--cost` → `CostIN`, `--bill` → `CostBill`, `--units` → `Units`,
`--task` → `TaskSID`, `--no-charge` → `NoCharge`, `--paid-by-co` → `PaidByCo`.

**Bug: `--notes` → `notes` is wrong for expenses.** The CLI sends the description under a
`notes` body key, but the API's expense model only reads/writes it as `Nt` (confirmed via
`bigtime expense get <sid> --json`, which always returns the field as `Nt`). A POST with
`notes` succeeds silently and the description is dropped — `Nt` comes back `""`. Workaround:
pass the description with `--set Nt="..."` on both `expense add` and `expense update`
instead of `--notes`. Not verified whether `time add`/`time update --notes` have the same
bug — check with `bigtime time get <sid> --json` before relying on it there.

## Receipts

| Command | Endpoint |
|---|---|
| `bigtime expense receipt upload <sid> <filePath>` | `POST /expense/receipt/{sid}` (multipart upload) |
| `bigtime expense receipt get <sid>` | `GET /expense/receipt/{sid}` (returns a temporary download URL) |
| `bigtime expense receipt delete <sid>` | `DELETE /expense/receipt/{sid}` |

**Limitation: one receipt per expense, last upload wins.** The server stores receipts as a
single blob per expense, keyed as `rcpt_<sid>`. Uploading a second file to a sid that
already has a receipt *overwrites* it rather than adding a second attachment — there is no
multi-receipt-per-expense support in this API. `expense get <sid>` exposes a boolean
`HasReceipt`, not a count or list, which is consistent with "at most one." If a single
expense line legitimately needs multiple receipts attached (e.g. a hotel folio plus
room-charged meal receipts kept as one line item instead of being split out), merge the
source files into one PDF locally and upload the merged PDF as that expense's one receipt.
Plain image files can be converted to PDF pages with Pillow
(`Image.open(path).convert('RGB').save(buf, format='PDF')`) and concatenated with an
existing PDF using `pypdf.PdfWriter`/`PdfReader`.

## Error handling

- **401** → session expired or bad credentials; re-run `bigtime login`.
- **405** → permission denied for the operation (e.g. editing a submitted entry, or
  missing admin rights for a picklist like `staff`/`clients`).
- **400** → validation error; the server's message is printed.
- **503** → rate limited; the CLI retries once automatically after 1s, then reports the
  error if it recurs.
