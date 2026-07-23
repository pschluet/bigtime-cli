#!/usr/bin/env node
// bigtime — a zero-dependency Node CLI for the BigTime v2 API.
// https://iq.bigtime.net/BigtimeData/api/v2/Help
//
// Requires Node.js 18+ (uses global fetch/FormData/Blob).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import util from 'node:util';

const DEFAULT_BASE_URL = 'https://iq.bigtime.net/BigtimeData/api/v2';
const CONFIG_DIR = path.join(os.homedir(), '.bigtime');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

function loadConfigFile() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function saveConfigFile(config) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2), { mode: 0o600 });
}

function clearConfigFile() {
  try {
    fs.unlinkSync(CONFIG_FILE);
  } catch {
    // nothing to remove
  }
}

// Resolution order (later wins): config file -> env vars -> CLI flags.
function resolveConfig(flags) {
  const fromFile = loadConfigFile();
  const fromEnv = {
    token: process.env.BIGTIME_TOKEN,
    firm: process.env.BIGTIME_FIRM,
    staffsid: process.env.BIGTIME_STAFF_SID,
    baseUrl: process.env.BIGTIME_BASE_URL,
  };
  const fromFlags = {
    token: flags.token,
    firm: flags.firm,
    staffsid: flags.staff,
    baseUrl: flags['base-url'],
  };
  const merged = { baseUrl: DEFAULT_BASE_URL, ...fromFile };
  for (const src of [fromEnv, fromFlags]) {
    for (const [k, v] of Object.entries(src)) {
      if (v !== undefined && v !== null && v !== '') merged[k] = v;
    }
  }
  return merged;
}

// ---------------------------------------------------------------------------
// Arg parsing
// ---------------------------------------------------------------------------

// Parses a flat argv slice into { positionals: [...], flags: { name: value|true, ... } }.
// Repeated --set is collected into an array under flags.set.
function parseArgs(argv) {
  const positionals = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const name = arg.slice(2);
      const next = argv[i + 1];
      const isBooleanFlag = next === undefined || next.startsWith('--');
      const value = isBooleanFlag ? true : next;
      if (!isBooleanFlag) i++;
      if (name === 'set') {
        flags.set = flags.set || [];
        flags.set.push(value);
      } else {
        flags[name] = value;
      }
    } else if (arg === '-h') {
      flags.help = true;
    } else {
      positionals.push(arg);
    }
  }
  return { positionals, flags };
}

function applySetFlags(body, setFlags) {
  if (!setFlags) return body;
  for (const kv of setFlags) {
    const idx = kv.indexOf('=');
    if (idx === -1) continue;
    const key = kv.slice(0, idx);
    const raw = kv.slice(idx + 1);
    body[key] = coerceValue(raw);
  }
  return body;
}

function coerceValue(raw) {
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (raw !== '' && !Number.isNaN(Number(raw))) return Number(raw);
  return raw;
}

function csvToNumberArray(csv) {
  if (csv === undefined) return undefined;
  return String(csv)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map(Number);
}

// ---------------------------------------------------------------------------
// Output
// ---------------------------------------------------------------------------

function printResult(data, flags) {
  if (flags.json) {
    console.log(JSON.stringify(data, null, 2));
    return;
  }
  if (data === null || data === undefined || data === '') return;
  if (Array.isArray(data)) {
    if (data.length === 0) {
      console.log('(no results)');
    } else if (typeof data[0] === 'object') {
      console.table(data);
    } else {
      console.log(data.join('\n'));
    }
    return;
  }
  if (typeof data === 'object') {
    console.log(util.inspect(data, { colors: true, depth: 6, maxArrayLength: null }));
    return;
  }
  console.log(data);
}

function fail(message) {
  console.error(`Error: ${message}`);
  process.exitCode = 1;
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

function buildUrl(baseUrl, urlPath, query) {
  const url = new URL(baseUrl.replace(/\/+$/, '') + urlPath);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null || v === '') continue;
      url.searchParams.set(k, v);
    }
  }
  return url;
}

function maskToken(token) {
  if (!token) return '(none)';
  if (token.length <= 8) return '****';
  return `${token.slice(0, 4)}...${token.slice(-4)}`;
}

async function request(config, method, urlPath, { query, body, form, flags = {} } = {}) {
  const url = buildUrl(config.baseUrl, urlPath, query);
  const headers = {};
  if (config.token) headers['X-Auth-Token'] = config.token;
  if (config.firm) headers['X-Auth-Realm'] = config.firm;

  let fetchBody;
  if (form) {
    fetchBody = form; // FormData — fetch sets multipart Content-Type + boundary itself
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    fetchBody = JSON.stringify(body);
  }

  if (flags['dry-run']) {
    console.log(`[dry-run] ${method} ${url.toString()}`);
    console.log(`[dry-run] headers: ${JSON.stringify({ ...headers, 'X-Auth-Token': maskToken(config.token) })}`);
    if (form) console.log('[dry-run] body: <multipart form>');
    else if (fetchBody) console.log(`[dry-run] body: ${fetchBody}`);
    return null;
  }

  const doFetch = () => fetch(url, { method, headers, body: fetchBody });

  let res = await doFetch();
  if (res.status === 503) {
    await new Promise((r) => setTimeout(r, 1000));
    res = await doFetch();
  }

  const text = await res.text();
  let parsed;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }

  if (!res.ok) {
    if (res.status === 401) {
      throw new Error("session expired or invalid credentials — run 'bigtime login'");
    }
    if (res.status === 405) {
      throw new Error(`permission denied (405)${parsed ? `: ${JSON.stringify(parsed)}` : ''}`);
    }
    if (res.status === 400) {
      throw new Error(`invalid request (400): ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`);
    }
    if (res.status === 503) {
      throw new Error('rate limited (503) — try again later');
    }
    throw new Error(`HTTP ${res.status}: ${typeof parsed === 'string' ? parsed : JSON.stringify(parsed)}`);
  }

  return parsed;
}

// ---------------------------------------------------------------------------
// Prompt helpers (used by `login`)
// ---------------------------------------------------------------------------

function prompt(query) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question(query, (answer) => { rl.close(); resolve(answer); }));
}

function promptHidden(query) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const stdin = process.stdin;
    let muted = false;
    // Suppress echoed characters while the user types the password.
    const originalWrite = rl._writeToOutput.bind(rl);
    rl._writeToOutput = (str) => {
      if (muted) return;
      originalWrite(str);
    };
    rl.question(query, (value) => {
      rl.close();
      process.stdout.write('\n');
      resolve(value);
    });
    muted = true;
    void stdin;
  });
}

// ---------------------------------------------------------------------------
// Commands: session / auth
// ---------------------------------------------------------------------------

async function cmdLogin(flags) {
  const config = resolveConfig(flags);
  const email = flags.email || (await prompt('BigTime email: '));
  const password = flags.password || (await promptHidden('BigTime password: '));

  // Creating a new session must not carry a stale token/firm from a previous
  // login — BigTime rejects the request outright if those headers are stale.
  const loginConfig = { baseUrl: config.baseUrl };
  const res = await request(loginConfig, 'POST', '/session', {
    body: { UserId: email, Pwd: password },
    flags,
  });
  if (flags['dry-run']) return;

  let firm = res.firm;
  if (flags.firm) {
    const firmRes = await request({ baseUrl: config.baseUrl, token: res.token }, 'POST', `/session/firm/${flags.firm}`, {
      body: { token: res.token },
      flags,
    });
    firm = firmRes.firm || flags.firm;
  }

  saveConfigFile({
    baseUrl: config.baseUrl,
    token: res.token,
    firm,
    staffsid: res.staffsid,
    userid: res.userid,
    fname: res.fname,
    sname: res.sname,
  });
  console.log(`Logged in as ${res.fname || ''} ${res.sname || ''} (firm ${firm}). Config saved to ${CONFIG_FILE}`);
}

async function cmdFirms(flags) {
  const config = resolveConfig(flags);
  const data = await request(config, 'GET', '/session/firmList', { flags });
  printResult(data, flags);
}

function cmdWhoami(flags) {
  const config = resolveConfig(flags);
  printResult(
    {
      baseUrl: config.baseUrl,
      firm: config.firm,
      staffsid: config.staffsid,
      token: maskToken(config.token),
      configFile: fs.existsSync(CONFIG_FILE) ? CONFIG_FILE : '(not created — using env/flags)',
    },
    flags
  );
}

function cmdLogout() {
  clearConfigFile();
  console.log('Logged out (config removed).');
}

// ---------------------------------------------------------------------------
// Commands: picklist
// ---------------------------------------------------------------------------

async function cmdPicklist(sub, positionals, flags) {
  const config = resolveConfig(flags);
  const routes = {
    projects: () => request(config, 'GET', '/picklist/projects', { flags }),
    staff: () => request(config, 'GET', '/picklist/staff', { flags }),
    tasks: () => request(config, 'GET', `/picklist/AllTasksByProject/${requirePositional(positionals, 0, 'projectId')}`, { flags }),
    'labor-codes': () =>
      flags.project
        ? request(config, 'GET', `/picklist/LaborCodesByProject/${flags.project}`, { flags })
        : request(config, 'GET', '/picklist/LaborCodes', { flags }),
    'expense-codes': () => request(config, 'GET', '/picklist/ExpenseCodes', { flags }),
    clients: () => request(config, 'GET', '/picklist/clients', { flags }),
  };
  const handler = routes[sub];
  if (!handler) throw new Error(`unknown picklist subcommand '${sub}'. Try: ${Object.keys(routes).join(', ')}`);
  printResult(await handler(), flags);
}

// ---------------------------------------------------------------------------
// Commands: projects
// ---------------------------------------------------------------------------

async function cmdProjects(sub, positionals, flags) {
  const config = resolveConfig(flags);
  if (sub === 'list') {
    printResult(await request(config, 'GET', '/project', { flags }), flags);
    return;
  }
  if (sub === 'get') {
    const sid = requirePositional(positionals, 0, 'sid');
    const view = flags.detailed ? 'Detailed' : 'Basic';
    printResult(await request(config, 'GET', `/project/detail/${sid}`, { query: { View: view }, flags }), flags);
    return;
  }
  throw new Error(`unknown projects subcommand '${sub}'. Try: list, get`);
}

// ---------------------------------------------------------------------------
// Commands: time
// ---------------------------------------------------------------------------

async function cmdTime(sub, positionals, flags) {
  const config = resolveConfig(flags);

  if (sub === 'list') {
    const staffsid = flags.staff || config.staffsid;
    requireFlag(staffsid, 'staff');
    requireFlag(flags.start, 'start');
    requireFlag(flags.end, 'end');
    const data = await request(config, 'GET', `/time/Sheet/${staffsid}`, {
      query: { StartDt: flags.start, EndDt: flags.end, View: flags.view || 'Detailed' },
      flags,
    });
    printResult(data, flags);
    return;
  }

  if (sub === 'get') {
    const sid = requirePositional(positionals, 0, 'sid');
    printResult(await request(config, 'GET', `/time/${sid}`, { flags }), flags);
    return;
  }

  if (sub === 'add') {
    const staffsid = flags.staff || config.staffsid;
    requireFlag(staffsid, 'staff');
    requireFlag(flags.project, 'project');
    requireFlag(flags.date, 'date');
    requireFlag(flags.hours, 'hours');
    let body = {
      staffsid: Number(staffsid),
      projectsid: Number(flags.project),
      dt: flags.date,
      hours_in: Number(flags.hours),
      notes: flags.notes,
      tasksid: flags.task ? Number(flags.task) : undefined,
      budgcatid: flags.labor ? Number(flags.labor) : undefined,
    };
    body = applySetFlags(stripUndefined(body), flags.set);
    const query = flags.submit !== undefined ? { MarkSubmitted: flags.submit === true ? 'true' : flags.submit } : undefined;
    printResult(await request(config, 'POST', '/time', { body, query, flags }), flags);
    return;
  }

  if (sub === 'update') {
    const sid = requirePositional(positionals, 0, 'sid');
    let body = {
      hours_in: flags.hours !== undefined ? Number(flags.hours) : undefined,
      notes: flags.notes,
      tasksid: flags.task ? Number(flags.task) : undefined,
      budgcatid: flags.labor ? Number(flags.labor) : undefined,
    };
    body = applySetFlags(stripUndefined(body), flags.set);
    const query = flags.submit !== undefined ? { MarkSubmitted: flags.submit === true ? 'true' : flags.submit } : undefined;
    printResult(await request(config, 'POST', `/time/${sid}`, { body, query, flags }), flags);
    return;
  }

  if (sub === 'delete') {
    const sid = requirePositional(positionals, 0, 'sid');
    await request(config, 'DELETE', `/time/${sid}`, { flags });
    console.log(`Deleted time entry ${sid}.`);
    return;
  }

  throw new Error(`unknown time subcommand '${sub}'. Try: list, get, add, update, delete`);
}

// ---------------------------------------------------------------------------
// Commands: expense
// ---------------------------------------------------------------------------

async function cmdExpense(sub, positionals, flags) {
  const config = resolveConfig(flags);

  if (sub === 'list') {
    requireFlag(flags.start, 'start');
    requireFlag(flags.end, 'end');
    const body = stripUndefined({
      mindate: flags.start,
      maxdate: flags.end,
      staffsids: csvToNumberArray(flags.staff),
      projectsids: csvToNumberArray(flags.project),
      view: flags.view || 'Detailed',
      showapproval: flags['show-approval'],
    });
    printResult(await request(config, 'POST', '/expense/reportbyfilter', { body, flags }), flags);
    return;
  }

  if (sub === 'reports') {
    printResult(await request(config, 'GET', '/expense/reports', { query: { showAll: flags.all ? 'true' : undefined }, flags }), flags);
    return;
  }

  if (sub === 'report') {
    const rptSid = requirePositional(positionals, 0, 'rptSid');
    printResult(
      await request(config, 'GET', `/expense/report/${rptSid}`, {
        query: { staffsid: flags.staff || config.staffsid, view: flags.view || 'Basic' },
        flags,
      }),
      flags
    );
    return;
  }

  if (sub === 'get') {
    const sid = requirePositional(positionals, 0, 'sid');
    printResult(await request(config, 'GET', `/expense/detail/${sid}`, { flags }), flags);
    return;
  }

  if (sub === 'add') {
    const staffsid = flags.staff || config.staffsid;
    requireFlag(staffsid, 'staff');
    requireFlag(flags.project, 'project');
    requireFlag(flags.date, 'date');
    requireFlag(flags.category, 'category');
    if (flags.cost === undefined && flags.bill === undefined && flags.units === undefined) {
      throw new Error('one of --cost, --bill, or --units is required');
    }
    let body = {
      staffsid: Number(staffsid),
      dt: flags.date,
      projectsid: Number(flags.project),
      catsid: Number(flags.category),
      CostIN: flags.cost !== undefined ? Number(flags.cost) : undefined,
      CostBill: flags.bill !== undefined ? Number(flags.bill) : undefined,
      Units: flags.units !== undefined ? Number(flags.units) : undefined,
      notes: flags.notes,
      TaskSID: flags.task ? Number(flags.task) : undefined,
      NoCharge: flags['no-charge'],
      PaidByCo: flags['paid-by-co'],
    };
    body = applySetFlags(stripUndefined(body), flags.set);
    printResult(await request(config, 'POST', '/expense/detail', { body, flags }), flags);
    return;
  }

  if (sub === 'update') {
    const sid = requirePositional(positionals, 0, 'sid');
    let body = {
      CostIN: flags.cost !== undefined ? Number(flags.cost) : undefined,
      CostBill: flags.bill !== undefined ? Number(flags.bill) : undefined,
      Units: flags.units !== undefined ? Number(flags.units) : undefined,
      notes: flags.notes,
      NoCharge: flags['no-charge'],
      PaidByCo: flags['paid-by-co'],
      TaskSID: flags.task ? Number(flags.task) : undefined,
    };
    body = applySetFlags(stripUndefined(body), flags.set);
    printResult(await request(config, 'POST', `/expense/detail/${sid}`, { body, flags }), flags);
    return;
  }

  if (sub === 'delete') {
    const sid = requirePositional(positionals, 0, 'sid');
    await request(config, 'DELETE', `/expense/detail/${sid}`, { flags });
    console.log(`Deleted expense ${sid}.`);
    return;
  }

  if (sub === 'submit') {
    const id = requirePositional(positionals, 0, 'id');
    printResult(await request(config, 'GET', `/expense/submit/${id}`, { query: { name: flags.name }, flags }), flags);
    return;
  }

  if (sub === 'receipt') {
    return cmdExpenseReceipt(positionals, flags, config);
  }

  throw new Error(`unknown expense subcommand '${sub}'. Try: list, reports, report, get, add, update, delete, submit, receipt`);
}

async function cmdExpenseReceipt(positionals, flags, config) {
  const [action, ...rest] = positionals;

  if (action === 'upload') {
    const sid = requirePositional(rest, 0, 'sid');
    const filePath = requirePositional(rest, 1, 'file');
    if (flags['dry-run']) {
      console.log(`[dry-run] POST /expense/receipt/${sid} — upload file ${filePath}`);
      return;
    }
    const buffer = fs.readFileSync(filePath);
    const form = new FormData();
    form.append('file', new Blob([buffer]), path.basename(filePath));
    printResult(await request(config, 'POST', `/expense/receipt/${sid}`, { form, flags }), flags);
    return;
  }

  if (action === 'get') {
    const sid = requirePositional(rest, 0, 'sid');
    printResult(await request(config, 'GET', `/expense/receipt/${sid}`, { flags }), flags);
    return;
  }

  if (action === 'delete') {
    const sid = requirePositional(rest, 0, 'sid');
    await request(config, 'DELETE', `/expense/receipt/${sid}`, { flags });
    console.log(`Deleted receipt for expense ${sid}.`);
    return;
  }

  throw new Error(`unknown expense receipt subcommand '${action}'. Try: upload, get, delete`);
}

// ---------------------------------------------------------------------------
// Small validation helpers
// ---------------------------------------------------------------------------

function requirePositional(positionals, index, name) {
  const value = positionals[index];
  if (value === undefined) throw new Error(`missing required argument <${name}>`);
  return value;
}

function requireFlag(value, name) {
  if (value === undefined || value === null || value === '') {
    throw new Error(`missing required --${name}`);
  }
}

function stripUndefined(obj) {
  for (const k of Object.keys(obj)) {
    if (obj[k] === undefined) delete obj[k];
  }
  return obj;
}

// ---------------------------------------------------------------------------
// Help
// ---------------------------------------------------------------------------

const HELP = `bigtime — CLI for the BigTime v2 API

Usage: bigtime <command> [subcommand] [args] [--flags]

Auth:
  login [--email <e>] [--password <p>] [--firm <id>]   Create a session (prompts if omitted)
  firms                                                 List firms available to your account
  whoami                                                Show the active config (token masked)
  logout                                                Remove saved config

Picklists (look up IDs):
  picklist projects
  picklist staff
  picklist tasks <projectId>
  picklist labor-codes [--project <id>]
  picklist expense-codes
  picklist clients

Projects:
  projects list
  projects get <sid> [--detailed]

Time entries:
  time list --staff <sid> --start <YYYY-MM-DD> --end <YYYY-MM-DD> [--view Detailed|Basic]
  time get <sid>
  time add --project <id> --date <YYYY-MM-DD> --hours <n> [--staff <sid>] [--notes <t>] [--task <id>] [--labor <id>] [--submit]
  time update <sid> [--hours <n>] [--notes <t>] [--set field=value ...]
  time delete <sid>

Expenses & receipts:
  expense list --start <d> --end <d> [--staff <sid,sid>] [--project <id,id>]
  expense reports [--all]
  expense report <rptSid> [--staff <sid>]
  expense get <sid>
  expense add --project <id> --date <d> --category <catsid> (--cost <n>|--bill <n>|--units <n>) [--staff <sid>] [--notes <t>] [--task <id>]
  expense update <sid> [--cost <n>] [--notes <t>] [--set field=value ...]
  expense delete <sid>
  expense submit <id> [--name <reportName>]
  expense receipt upload <sid> <file>
  expense receipt get <sid>
  expense receipt delete <sid>

Global flags:
  --json          Print raw JSON instead of a table/inspect view
  --dry-run       Print the request that would be sent, without sending it
  --token <t>     Override auth token (else ~/.bigtime/config.json or $BIGTIME_TOKEN)
  --firm <f>      Override firm id (else config file or $BIGTIME_FIRM)
  --staff <sid>   Override staff sid (else config file or $BIGTIME_STAFF_SID)
  --base-url <u>  Override API base URL (else $BIGTIME_BASE_URL or default)
  -h, --help      Show this help

Config is stored in ~/.bigtime/config.json after 'bigtime login'.
For API-key style auth (no interactive login), set BIGTIME_TOKEN and BIGTIME_FIRM.
`;

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const argv = process.argv.slice(2);
  const [command, ...rest] = argv;

  if (!command || command === 'help' || command === '--help' || command === '-h') {
    console.log(HELP);
    return;
  }

  const { positionals, flags } = parseArgs(rest);
  if (flags.help) {
    console.log(HELP);
    return;
  }

  const [sub, ...subPositionals] = positionals;

  switch (command) {
    case 'login':
      return cmdLogin(flags);
    case 'firms':
      return cmdFirms(flags);
    case 'whoami':
      return cmdWhoami(flags);
    case 'logout':
      return cmdLogout();
    case 'picklist':
      return cmdPicklist(sub, subPositionals, flags);
    case 'projects':
      return cmdProjects(sub, subPositionals, flags);
    case 'time':
      return cmdTime(sub, subPositionals, flags);
    case 'expense':
      return cmdExpense(sub, subPositionals, flags);
    default:
      throw new Error(`unknown command '${command}'. Run 'bigtime --help' for usage.`);
  }
}

main().catch((err) => fail(err.message || String(err)));
