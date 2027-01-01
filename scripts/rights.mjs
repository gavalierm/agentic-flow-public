// Work on access rights, accounts and passwords is not for a weaker model (P-053; operator 2026-12-31: "a general rule, a
// weak agent must not get the work with rights and access"). Two questions, one place: does a tool call change rights
// (rightsWrite, facts of the call: the program, the HTTP method and path, the SQL statement; never the words of a text), and
// which model makes the call (callModel, callingModels). The PreToolUse hook asks both; bin/rights.mjs asks the second for a
// domain's tool, which alone knows what a right is behind its own functions.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse, programIndex } from './shell-parse.mjs';
import { runsText, heredocBodies, transcriptTail, awaitTranscriptToolUse, pollSync, sessionModel } from './bypass.mjs';
import { weakForRights } from './topic.mjs';
import { inWorkScratch } from './own-files.mjs';
import { isInside } from './util.mjs';

// The first read of every call (P-079): a command without one of these words is not parsed at all.
const HINT = /settings|permission|polic|role|access|users?\b|collaborator|member|passwd|usermod|gpasswd|setfacl|visudo|sudoers|authorized_keys|ssh-copy-id|grant|revoke|\bcap\b/i;
const RUNS_FILE = /\b(?:node|bun|deno|python[\d.]*|perl|ruby|php|(?:ba|z|da)?sh)\s[^\n;&|]*\.\w+/;
const METHOD = '(?:PATCH|POST|PUT|DELETE)';
// A resource of rights as a segment of a path. `users` counts: an account is a right too.
const RESOURCE = '/(?:permissions?|polic(?:y|ies)|roles?|access|users?|collaborators|members(?:hips)?)(?=[/?#\'"`\\s,)]|$)';
const RESOURCE_RE = new RegExp(RESOURCE, 'i');
// Settings of a system are a right when the written key says so (`/settings` with `mcp_allow_deletes`, report-a5f203e3).
const ACCESS_KEY = '\\b\\w*(?:allow|permission|role|access|login|password|public_registration)\\w*[\'"]?\\s*:';
// Code: a method and a path of rights in one call (`fetch(`${base}/roles/3`, { method: 'PATCH' })`, `api('PATCH', '/roles/3')`,
// `requests.patch(f'{base}/roles/3')`). `;` and a blank line end the call.
const CODE_HTTP = new RegExp([
  `['"\`]${METHOD}['"\`](?:(?!;|\\n\\s*\\n)[\\s\\S]){0,200}?${RESOURCE}`,
  `${RESOURCE}(?:(?!;|\\n\\s*\\n)[\\s\\S]){0,200}?method['"]?\\s*[:=]\\s*['"\`]${METHOD}['"\`]`,
  `\\.(?:patch|post|put|delete)\\(\\s*[^,;)\\n]{0,120}?${RESOURCE}`,
  `['"\`]${METHOD}['"\`][^;]{0,60}?/settings['"\`?][^;]{0,300}?${ACCESS_KEY}`,
  `/settings['"\`?][^;]{0,300}?method['"]?\\s*:\\s*['"\`]${METHOD}['"\`][^;]{0,300}?${ACCESS_KEY}`,
].join('|'));
const SQL = /\b(?:GRANT\s[\s\S]{1,300}?\sTO|REVOKE\s[\s\S]{1,300}?\sFROM|(?:CREATE|ALTER|DROP)\s+(?:USER|ROLE|POLICY)|SET\s+PASSWORD|(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+[\w."`]*(?:permissions|policies|roles|users|usermeta|access)\b)/i;
const SQL_STATEMENT = new RegExp(`^['"\`]\\s*${SQL.source}`, 'i'); // in code: a string that is the statement, not a message that names one
const DB = new Set(['psql', 'mysql', 'mariadb', 'sqlite3', 'sqlcmd', 'cockroach']);
const CODE = /^(?:python[\d.]*|node|nodejs|bun|deno|perl|ruby|php)$/;
const ACCOUNTS = new Set(['usermod', 'useradd', 'adduser', 'userdel', 'deluser', 'gpasswd', 'chpasswd', 'passwd', 'setfacl', 'visudo', 'ssh-copy-id']);
const WP = /^(?:user (?:create|update|delete|set-role|add-role|remove-role|add-cap|remove-cap|reset-password|import-csv|application-password (?:create|update|delete))|role (?:create|delete|reset)|cap (?:add|remove)|super-admin (?:add|remove))\b/;
const RIGHTS_FILE = /(?:^|\/)(?:authorized_keys|sudoers(?:\.d\/[^/]+)?)$/;
const name = (w) => String(w || '').split(/[\\/]/).pop();

/** SQL without its comments: a comment that explains a right changes none. */
const sqlHit = (text) => String(text).replace(/--[^\n]*|\/\*[\s\S]*?\*\//g, ' ').match(SQL)?.[0] || null;
const codeHit = (text) => String(text).match(CODE_HTTP)?.[0] || null;

const codeText = (code) => codeHit(code) || (code.match(/(['"`])(?:(?!\1)[\s\S])*\1/g) || []).map((q) => (SQL_STATEMENT.test(q) ? sqlHit(q) : null)).find(Boolean) || null;

/** A path of the command with the variables it set itself; null when a value is not known. */
function pathOf(word, ctx) {
  const p = String(word).replace(/^~(?=\/|$)/, os.homedir()).replace(/\$\{?(\w+)\}?/g, (m, v) => ctx.vars[v] ?? (v === 'HOME' ? os.homedir() : m));
  return /[$`]/.test(p) ? null : path.resolve(ctx.cwd, p);
}

/** The text of a script an agent wrote for one use: written by this command, or a file in its work files or the temp folder. */
function oneOffScript(word, ctx) {
  const file = pathOf(word, ctx);
  if (!file) return null;
  if (ctx.written.has(file)) return ctx.written.get(file);
  try {
    if (fs.statSync(file).size > 200000) return null;
    const text = fs.readFileSync(file, 'utf8');
    return HINT.test(text) && (inWorkScratch(file) || isInside(os.tmpdir(), file)) ? text : null;
  } catch { return null; }
}

function segmentHit(seg, body, depth, ctx) {
  const words = seg.words.map((w) => w.text);
  for (const w of words) { const set = w.match(/^([A-Za-z_]\w*)=(.*)$/s); if (!set) break; ctx.vars[set[1]] = /[$`]/.test(set[2]) ? pathOf(set[2], ctx) ?? set[2] : set[2]; }
  if (words[0] === 'cd' && words[1]) { ctx.cwd = pathOf(words[1], ctx) || ctx.cwd; return null; }
  // A heredoc written to a file: what a later command of the same call runs.
  const out = body != null && seg.redirects.find((r) => /^(?:>|>\||&>)$/.test(r.op))?.target?.text;
  if (out && pathOf(out, ctx)) ctx.written.set(pathOf(out, ctx), body);
  const file = seg.redirects.find((r) => /^(?:&?>>?|>\|)$/.test(r.op) && RIGHTS_FILE.test(r.target?.text || ''));
  if (file) return `> ${file.target.text}`;
  if (!words.length) return null;
  let i = programIndex(seg.words);
  // A one-off shell script is read like its commands.
  if (/^(?:ba|z|da)?sh$/.test(name(words[i])) && !runsText(words) && depth < 3) {
    const at = words.slice(i + 1).find((w) => !w.startsWith('-'));
    const own = at && oneOffScript(at, ctx);
    return own ? commandHit(own, depth + 1, ctx) : null;
  }
  // A shell, ssh, su: what they run is read like the command itself. docker exec: the program after the container.
  if (runsText(words) && depth < 3) {
    const inner = [...words.slice(i + 1).filter((w) => /\s/.test(w)), name(words[i]) === 'ssh' ? words.slice(i + 1).filter((w) => !w.startsWith('-')).slice(1).join(' ') : '', body || ''];
    return inner.map((t) => t && commandHit(t, depth + 1, ctx)).find(Boolean) || null;
  }
  const inBox = words.findIndex((w) => w === 'exec' || w === 'run');
  if (/^(?:docker|podman|docker-compose|kubectl)$/.test(name(words[i])) && inBox > 0) {
    const at = words.findIndex((w, k) => k > inBox && (DB.has(name(w)) || CODE.test(name(w)) || ACCOUNTS.has(name(w)) || name(w) === 'wp' || /^(?:ba|z|da)?sh$/.test(name(w))));
    if (at < 0) return null;
    return segmentHit({ words: seg.words.slice(at), redirects: [] }, body, depth + 1, ctx);
  }
  const prog = name(words[i]);
  const args = words.slice(i + 1);
  if (ACCOUNTS.has(prog)) return args.some((a) => /^(?:--help|--version|-S|--status|-c|--check)$/.test(a)) && /^(?:passwd|visudo)$/.test(prog) ? null : [prog, ...args.slice(0, 2)].join(' ');
  if (prog === 'tee' && args.some((a) => RIGHTS_FILE.test(a))) return `tee ${args.find((a) => RIGHTS_FILE.test(a))}`;
  if (prog === 'wp') return args.filter((a) => !a.startsWith('--')).join(' ').match(WP)?.[0] || null;
  if (DB.has(prog)) return sqlHit([...args, body || ''].join('\n'));
  // Inline code of an interpreter, its heredoc or a one-off script. A script of a repo is not read: a tool of the domain asks
  // bin/rights.mjs itself.
  if (CODE.test(prog)) {
    const inline = args.findIndex((a) => /^-[A-Za-z]*[ce]$|^--eval$|^-[pr]$/.test(a));
    const code = inline >= 0 ? args[inline + 1] : args.every((a) => a.startsWith('-')) ? body : null;
    if (code) return codeText(code);
    const at = args.find((a) => !a.startsWith('-'));
    const own = at && oneOffScript(at, ctx);
    if (own) return codeText(own);
  }
  // An HTTP client, or a tool of a domain called with the method and the path as words: `api.mjs PATCH /permissions/12`.
  if (/^(?:grep|rg|echo|printf|git|cat|sed|awk|ls|find|head|tail|jq)$/.test(prog)) return null;
  const target = args.find((a) => !/\s/.test(a) && RESOURCE_RE.test(a.replace(/[?#].*$/, '')) && !/^(?:@|\.|~)/.test(a) && (/:\/\//.test(a) || a.startsWith('/') || a.startsWith('$') || prog === 'gh') && !fs.existsSync(a));
  if (!target) return null;
  const word = args.find((a) => new RegExp(`^(?:-X|--request=|--method=)?${METHOD}$`).test(a));
  const posts = prog === 'curl' && args.some((a) => /^(?:-d|-F|--data(?:-\w+)?|--json|--form)(?:=|$)/.test(a)) && !args.some((a, k) => /^(?:-XGET|-G|--get)$/.test(a) || (a === 'GET' && /^(?:-X|--request)$/.test(args[k - 1] || '')));
  return word || posts ? `${(word || 'POST').replace(/^-X|^--\w+=/, '')} ${target}` : null;
}

function commandHit(command, depth, ctx) {
  const text = String(command || '');
  if (!HINT.test(text) && !RUNS_FILE.test(text)) return null;
  const bodies = heredocBodies(text);
  let n = 0;
  for (const seg of parse(text)) {
    const body = seg.redirects.some((r) => r.op === '<<' || r.op === '<<-') ? bodies[n++] : null;
    const hit = segmentHit(seg, body, depth, ctx);
    if (hit) return hit.replace(/\s+/g, ' ').trim().slice(0, 120);
  }
  return null;
}

/** What of a tool call changes access rights, accounts or passwords (a short quote of it), or null. */
export function rightsWrite(tool, input = {}, cwd = process.cwd()) {
  if (tool === 'Bash' || tool === 'PowerShell') return commandHit(input.command, 0, { cwd, vars: {}, written: new Map() });
  // A migration of a database: its statements are the change.
  if ((tool === 'Write' || tool === 'Edit') && /\.sql$/i.test(input.file_path || '')) return sqlHit(input.content ?? input.new_string ?? '')?.replace(/\s+/g, ' ').slice(0, 120) || null;
  // A database server of the harness (execute_sql, apply_migration): the statement is an input of the call.
  if (/^mcp__/.test(tool || '')) return sqlHit(input.query ?? input.sql ?? '')?.replace(/\s+/g, ' ').slice(0, 120) || null;
  return null;
}

/** Why `model` may not do it and the way that passes; `worker`: the call is made by a subagent. */
export const weakRightsReason = (ctx, model, { what = '', worker = false } = {}) => `refused${what ? ` (${what})` : ''}: this ${worker ? 'worker' : 'session'} runs on ${model}, a change of access rights, access settings, accounts or passwords (also a small one, also of a test account) runs on the model of class ${ctx.policy.topics.rights_class} (P-053). Nothing was done; do not write it another way. ${worker
  ? 'Return the exact change and its reason in your result; the thread that started you gives it to a worker on that model (delegate.mjs prepare --task "..." --rights).'
  : 'Give it to a worker on that model (delegate.mjs prepare --task "..." --rights prints the model), or the whole work to its own thread: topic.mjs create <id> --subject "..." --class <class> --rights --new-thread --task "...".'}`;

/** The reason to refuse a tool call that changes rights on a weaker model, or null. The transcript is read only for a call that changes rights. */
export function weakRightsDeny(ctx, input, cwd) {
  const what = rightsWrite(input.tool_name, input.tool_input || {}, cwd);
  const model = what && callModel(input);
  return model && weakForRights(ctx, model) ? weakRightsReason(ctx, model, { what, worker: !!input.agent_id }) : null;
}

/** The transcript of the agent that makes the call of a hook input: the session's, or the one of its subagent (null when not found). */
function callTranscript(input) {
  const main = input.transcript_path;
  if (!main || !input.agent_id) return main || null;
  const dir = path.join(main.replace(/\.jsonl$/, ''), 'subagents');
  try {
    const f = fs.readdirSync(dir, { recursive: true }).find((x) => path.basename(String(x)) === `agent-${input.agent_id}.jsonl`);
    return f ? path.join(dir, String(f)) : null;
  } catch { return null; }
}

/** The model that makes the call of a hook input, or null. Waits for the call in the transcript: it is written after the hook starts. */
export function callModel(input) {
  const file = callTranscript(input);
  awaitTranscriptToolUse(file, input.tool_use_id);
  return sessionModel(file, { agent: !!input.agent_id });
}

/**
 * What the last message of a transcript waits for: `shell`: one of its shell calls has no result yet (a message may hold more
 * calls that run side by side); `writing`: the agent works on its next message, no call is open and the last one was not its end.
 */
function lastMessage(file) {
  let id;
  let open = new Map();
  let ended = false;
  for (const line of (transcriptTail(file) || '').split('\n')) {
    let m;
    try { m = JSON.parse(line); } catch { continue; } // the first line of the tail is cut
    if (!['assistant', 'user'].includes(m.type) || !m.message) continue;
    if (m.type === 'assistant' && m.message.id !== id) { id = m.message.id; open = new Map(); }
    ended = m.type === 'assistant' && !!m.message.stop_reason && m.message.stop_reason !== 'tool_use';
    for (const c of Array.isArray(m.message.content) ? m.message.content : []) {
      if (c?.type === 'tool_use') open.set(c.id, c.name);
      else if (c?.type === 'tool_result') open.delete(c.tool_use_id);
    }
  }
  return { shell: [...open.values()].some((n) => n === 'Bash' || n === 'PowerShell'), writing: !open.size && !ended };
}

/**
 * The models that may be the caller of a process a session started: the process knows its session, not the worker it runs
 * in. Those with a shell call open now; none (a background run): the model of the session. The harness starts a call before
 * the message that holds it is whole and in the transcript (2.6 s before, measured 2027-01-01, report-88b9db58), so while no
 * shell call is open and a worker writes a message, the caller may be that worker: wait for its call, at most `waitMs`.
 */
export function callingModels(transcript, { since = Date.now() - 3600000, waitMs = 15000 } = {}) {
  if (!transcript) return [];
  const dir = path.join(transcript.replace(/\.jsonl$/, ''), 'subagents');
  const open = pollSync(() => {
    let workers = [];
    try {
      workers = fs.readdirSync(dir, { recursive: true }).map((x) => path.join(dir, String(x))).filter((f) => /[\\/]agent-[^\\/]+\.jsonl$/.test(f) && fs.statSync(f).mtimeMs > since).map((file) => ({ file, ...lastMessage(file) }));
    } catch { /* no workers */ }
    const models = [...workers.filter((w) => w.shell).map((w) => sessionModel(w.file, { agent: true })), lastMessage(transcript).shell ? sessionModel(transcript) : null].filter(Boolean);
    return models.length || !workers.some((w) => w.writing) ? models : null;
  }, waitMs);
  return open?.length ? open : [sessionModel(transcript)].filter(Boolean);
}
