// The operator under a text the agent writes to an issue tracker or a pull request (operator 2026-12-22: the agent
// account wrote the issues, and who the operator is got lost). The agent account of a machine (gh, the tools of T3)
// writes issues, comments and pull requests for its operator, and the page showed only the agent account. The text gets
// one last line with the operator's GitHub login: the login of the operator's token (github.mjs DEFAULT_TOKEN_FILE).
// No line when the writer is the operator's account itself or the operator is not known (no token on this machine). A
// profile link, not an @mention: a mention would notify the operator of every such text.
//
//   node scripts/operator-note.mjs <file>        prints the path of a copy of <file> with the line (else <file> itself)
//   node scripts/operator-note.mjs --text <text> prints <text> with the line
//   node scripts/operator-note.mjs --identity    reads the logins again: {"operator": …, "writer": …}
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { machineConfigDir, readJson } from './util.mjs';
import { gh, DEFAULT_TOKEN_FILE, DEFAULT_API_URL } from './github.mjs';
import { isMain } from './hooks-io.mjs';

const SELF = fileURLToPath(import.meta.url);
const identityFile = (env = process.env) => path.join(machineConfigDir(env), 'github-identity.json');
// Logins hardly change: read again after 30 days (two calls to GitHub), never on each text.
const IDENTITY_TTL_MS = 30 * 86400000;

/** GitHub logins of this machine: the operator's token and the account of gh (the writer). Reads GitHub. */
export async function readIdentity(env = process.env) {
  let operator = null;
  try {
    const token = fs.readFileSync(env.WORKFLOW_GITHUB_TOKEN_FILE || DEFAULT_TOKEN_FILE, 'utf8').trim();
    const me = token ? await gh(env.WORKFLOW_GITHUB_API || DEFAULT_API_URL, token, 'GET', '/user', null, {}, { timeoutMs: 10000 }) : null;
    operator = me?.status === 200 && me.json.login ? me.json.login : null;
  } catch { /* no token on this machine */ }
  const w = spawnSync(env.WORKFLOW_GH_CLI || 'gh', ['api', 'user', '-q', '.login'], { windowsHide: true, encoding: 'utf8', timeout: 10000, env });
  const writer = w.status === 0 && w.stdout.trim() ? w.stdout.trim() : null;
  const identity = { operator, writer, at: new Date().toISOString() };
  try { fs.mkdirSync(path.dirname(identityFile(env)), { recursive: true }); fs.writeFileSync(identityFile(env), `${JSON.stringify(identity, null, 2)}\n`); } catch { /* read again next time */ }
  return identity;
}

/** The logins from the file of the machine; read again in a child process when missing or older than 30 days (sync). */
export function identity(env = process.env) {
  const cur = readJson(identityFile(env), null);
  if (cur && Date.now() - Date.parse(cur.at) < IDENTITY_TTL_MS) return cur;
  const r = spawnSync(process.execPath, [SELF, '--identity'], { windowsHide: true, encoding: 'utf8', timeout: 25000, env });
  try { return JSON.parse(r.stdout); } catch { return cur || { operator: null, writer: null }; }
}

/** The last line for a text the agent account writes, or null (operator unknown, or the writer is the operator). */
export function operatorLine(id) {
  if (!id?.operator || String(id.writer || '').toLowerCase() === id.operator.toLowerCase()) return null;
  return `Operator: [${id.operator}](https://github.com/${id.operator})`;
}

/** `body` with the operator line at its end; a body that names the operator's profile already stays as it is. */
export function withOperator(body, line) {
  const text = String(body ?? '');
  if (!line) return text;
  const url = /\(([^)]+)\)$/.exec(line)?.[1];
  if (url && text.toLowerCase().includes(url.toLowerCase())) return text;
  return `${text.trimEnd()}${text.trim() ? '\n\n---\n' : ''}${line}\n`;
}

// Commands of gh that write a text of the agent into an issue or a pull request, and the options of that text.
const GH_WRITE = /(^|[\s;&|(])gh\s+(?:-R\s+\S+\s+|--repo[=\s]\S+\s+)?(?:issue|pr)\s+(?:create|comment|edit|review)\b/;
const BODY_OPT = /(?<=\s)(--body-file|-F|--body|-b)(=|\s+)/g;

/** End of the shell word that starts at `i`: quotes, $( … ) and backticks inside it are skipped whole. */
function wordEnd(s, i) {
  let depth = 0;
  for (; i < s.length; i++) {
    const c = s[i];
    if (c === '\\') { i++; continue; }
    if (c === "'") { const e = s.indexOf("'", i + 1); if (e < 0) return -1; i = e; continue; }
    if (c === '"') {
      for (i++; i < s.length && s[i] !== '"'; i++) { if (s[i] === '\\') i++; else if (s[i] === '$' && s[i + 1] === '(') { const e = wordEnd(s, i); if (e < 0) return -1; i = e - 1; } }
      if (i >= s.length) return -1;
      continue;
    }
    if (c === '`') { const e = s.indexOf('`', i + 1); if (e < 0) return -1; i = e; continue; }
    if (c === '$' && s[i + 1] === '(') { depth++; i++; continue; }
    if (c === ')' && depth) { depth--; if (!depth) return i + 1; continue; }
    if (!depth && /[\s;&|<>()]/.test(c)) return i;
  }
  return depth ? -1 : i;
}

/**
 * A shell command whose `gh issue|pr create|comment|edit|review` carries the operator line: the text option becomes
 * "$(node operator-note.mjs …)", which adds the line when the command runs. Null: no such command (or a form left as it
 * is: a text from stdin, a word that does not end).
 */
export function operatorShellRewrite(command, script = SELF) {
  const cmd = String(command || '');
  if (!GH_WRITE.test(cmd) || cmd.includes('operator-note.mjs')) return null;
  const note = `node "${script.split(path.sep).join('/')}"`;
  const parts = [];
  let at = 0;
  for (const m of cmd.matchAll(BODY_OPT)) {
    // Only an option of a gh write: the text before it, back to the last separator, holds the gh command.
    const head = cmd.slice(0, m.index);
    const seg = head.slice(Math.max(head.lastIndexOf('\n'), head.lastIndexOf(';'), head.lastIndexOf('&&'), head.lastIndexOf('||'), head.lastIndexOf('|')) + 1);
    if (!GH_WRITE.test(` ${seg}`)) continue;
    const start = m.index + m[0].length;
    const end = wordEnd(cmd, start);
    const word = end > start ? cmd.slice(start, end) : '';
    if (!word || word === '-' || m.index < at) continue;
    const file = m[1] === '--body-file' || m[1] === '-F';
    parts.push(cmd.slice(at, start), `"$(${note} ${file ? '' : '--text '}${word})"`);
    at = end;
  }
  if (!parts.length) return null;
  return parts.join('') + cmd.slice(at);
}

/** The tools of T3 that write a text into a tracker or a pull request, and the field of that text. */
const TOOL_TEXT = /__(create_issue|comment_on_issue|pull_request_(?:create|respond|review|update))$/;

export const operatorTextTool = (toolName) => TOOL_TEXT.test(String(toolName || ''));

/** tool_input of such a tool with the operator line in its text, or null (another tool, no text, no line). */
export function operatorToolInput(toolName, toolInput, line) {
  if (!operatorTextTool(toolName) || !line || typeof toolInput?.body !== 'string' || !toolInput.body.trim()) return null;
  const body = withOperator(toolInput.body, line);
  return body === toolInput.body ? null : { ...toolInput, body };
}

if (isMain(import.meta.url)) {
  const [a, b] = process.argv.slice(2);
  if (a === '--identity') { process.stdout.write(`${JSON.stringify(await readIdentity())}\n`); process.exit(0); }
  let line = null;
  try { line = operatorLine(identity()); } catch { /* the text as it is */ }
  if (a === '--text') { process.stdout.write(withOperator(b, line)); process.exit(0); }
  // A file: its copy with the line in the temp folder (the file of the agent stays as it is); the file itself without one.
  try {
    const text = fs.readFileSync(a, 'utf8');
    const out = withOperator(text, line);
    if (out === text) { process.stdout.write(a); process.exit(0); }
    const copy = path.join(os.tmpdir(), `workflow-operator-${crypto.createHash('sha256').update(out).digest('hex').slice(0, 16)}${path.extname(a) || '.md'}`);
    fs.writeFileSync(copy, out, { mode: 0o600 });
    process.stdout.write(copy);
  } catch { process.stdout.write(String(a ?? '')); }
}
