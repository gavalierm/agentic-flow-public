// Secret detection (P-018, P-052): a secret belongs to local/tajomstva/ (gitignored, never shared), not to scratch/,
// tracked files or the rest of local/ (workflow state, logs and the outbox live there).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from './layout.mjs';
import { normalizeKey } from './keys.mjs';
import { escapeRe, installConfigFile, readJson, plainText as plain } from './util.mjs';

/**
 * Folder of secrets inside local/ (operator 2026-11-16): values as KEY=value lines in `<služba>.env`, secret files
 * (private keys, JSON of a service account) beside them; the folder 700, the files 600.
 */
export const SECRETS_DIR = 'tajomstva';

/** `<repo>/local/tajomstva` of a project or brain. */
export const secretsDir = (root) => dataPath(root, 'local', SECRETS_DIR);

/** Creates `<repo>/local/tajomstva` with mode 700 (also an existing one); returns its path. */
export function ensureSecretsDir(root) {
  const dir = secretsDir(root);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch { /* windows */ }
  return dir;
}

/**
 * The new content of a secret file: { real, text, old }. Without `create` it replaces a stored value (P-059: an approved
 * procedure renews the expired access it already uses), so the file and the line `key=` must exist; with it a value the
 * operator gave is saved, also into a new file or a new line. With `key` only that line of a .env file changes. The value
 * is never in a message.
 */
export function secretText(file, value, { key = null, create = false } = {}) {
  const v = String(value ?? '').replace(/\r?\n$/, '');
  if (!v.trim()) throw new Error('no value on stdin (did the command of the service fail?); nothing written');
  const isNew = !fs.existsSync(file);
  if (isNew && !create) throw new Error(`${file} does not exist: renew replaces a stored value, a new access is approved by the operator (P-059)`);
  let real = path.resolve(file);
  if (isNew) {
    // The folder of a new file may not exist yet: the real path of the part that does.
    let dir = path.dirname(real);
    while (!fs.existsSync(dir)) dir = path.dirname(dir);
    real = path.join(fs.realpathSync(dir), path.relative(dir, real));
  } else real = fs.realpathSync(file);
  if (!real.split(path.sep).join('/').includes(`/local/${SECRETS_DIR}/`) || (!isNew && !fs.statSync(real).isFile())) throw new Error(`${file} is no file in local/${SECRETS_DIR}/`);
  const old = isNew ? '' : fs.readFileSync(real, 'utf8');
  let text = `${v}\n`;
  if (key) {
    if (/[\r\n]/.test(v)) throw new Error('a value of a .env line has one line; nothing written');
    if (!/^[A-Za-z_]\w*$/.test(key)) throw new Error(`${key} is no name of a variable; nothing written`);
    const lines = old ? old.replace(/\n*$/, '\n').split('\n') : [''];
    let at = lines.findLastIndex((l) => l.startsWith(`${key}=`));
    if (at < 0 && create) { at = lines.length - 1; lines.push(''); }
    if (at < 0) throw new Error(`${file} has no line ${key}=; nothing written`);
    lines[at] = `${key}=${/^[\w.:/+=@%-]*$/.test(v) ? v : `'${v.replaceAll("'", `'\\''`)}'`}`;
    text = lines.join('\n');
  }
  return { real, text, old: isNew ? null : old };
}
/** Writes what secretText made; the old content stays beside the file. Returns the path of the old copy, null for a new file. */
export function writeSecret({ real, text, old }, now = new Date()) {
  if (old === text) return null;
  if (old !== null) return replaceSecret(real, text, now);
  fs.mkdirSync(path.dirname(real), { recursive: true, mode: 0o700 });
  fs.writeFileSync(real, text, { mode: 0o600, flag: 'wx' });
  return null;
}
export const renewSecret = (file, value, { key = null, now = new Date() } = {}) => writeSecret(secretText(file, value, { key }), now);

/** Writes `text` over a secret file; the old content stays beside it (P-018). Returns the path of the old copy. */
function replaceSecret(real, text, now = new Date()) {
  const kept = `${real}.stary-${now.toISOString().replace(/[:.]/g, '-')}`;
  fs.copyFileSync(real, kept, fs.constants.COPYFILE_EXCL);
  fs.chmodSync(kept, 0o600);
  const tmp = `${real}.new-${process.pid}`;
  fs.writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' });
  fs.renameSync(tmp, real);
  return kept;
}

/**
 * Characters a person does not see and an agent reads: zero-width space and joiners of words, direction overrides, the tag
 * block that holds a whole hidden text (review of ECC 2026-12-24). The joiners of emoji and the BOM scripts strip are none.
 */
const HIDDEN_RE = /[\u200B\u2060-\u2064\u202A-\u202E\u2066-\u2069\u{E0000}-\u{E007F}]/gu;
const codeOf = (c) => `U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}`;

/** The text without its hidden characters: { text, codes: ['U+202E 2x', ...] }; codes is empty when it holds none. */
export function withoutHidden(text) {
  const found = new Map();
  const clean = String(text ?? '').replace(HIDDEN_RE, (c) => { found.set(codeOf(c), (found.get(codeOf(c)) || 0) + 1); return ''; });
  return { text: clean, codes: [...found].map(([k, n]) => `${k} ${n}x`) };
}

/** Token formats of known providers and private keys. */
// Built from pieces so the pattern itself does not look like a token to secret scanners (public snapshot gate).
// An sk- key has a capital letter and no hyphen before it: a Slovak slug (`/polovnicky-sk-trofi-…`) is none (2026-12-15:
// 13 result files of SEO data and pages counted as a token, and a Write of such text was denied).
// A private key is its PEM header with a key body after it (a newline, also JSON-escaped, then base64): the header alone
// is the format a check names (startswith), no key (report-123b3205: a format check of a key file was denied as a token).
const TOKEN_RE = new RegExp([
  String.raw`\b(ghp_[A-Za-z0-9]{20,}`, 'github' + String.raw`_pat_[A-Za-z0-9_]{20,}`, String.raw`gh[ousr]_[A-Za-z0-9]{20,}`,
  String.raw`(?<!-)sk-(?=[A-Za-z0-9_-]*[A-Z])(ant-)?[A-Za-z0-9_-]{20,}`, 'xo' + String.raw`x[bap]-[A-Za-z0-9-]{10,}`, String.raw`AKIA[0-9A-Z]{16})\b`,
].join('|') + String.raw`|-----BEGIN ([A-Z]+ )?PRIVATE KEY-----(\s|\\[rn])+[A-Za-z0-9+/=]{40,}`);

/** `password|token|secret|api_key = "value"` with a literal value that is not a placeholder. */
const ASSIGN_RE = /(password|passwd|token|secret|api[_-]?key|client[_-]?secret)["']?\s*[:=]\s*["']([^"'\s]{12,})["']/gi;
const PLACEHOLDER_RE = /^(x+|\*+|\.+|…+|•+|<.*>|\$.*|\{.*\}|%.*|changeme|example.*|dummy.*|test.*|fake.*|your.*)$/i;

/** `app:agent-token`, `matrix.bad.token`: lower-case words that end with the name of a secret are its key, not its value (report-2412d562). */
const namesSecret = (value) => /^[a-z]+(?:[:._/-][a-z]+)+$/.test(value) && SECRET_NAME_RE.test(value);

/** Kind of the first secret in text, or null. */
export function findSecret(text) {
  const s = String(text || '');
  const t = TOKEN_RE.exec(s);
  if (t) return 'token';
  for (const m of s.matchAll(ASSIGN_RE)) if (!PLACEHOLDER_RE.test(m[2]) && !namesSecret(m[2])) return `${m[1].toLowerCase()} value`;
  return null;
}

/*
 * A secret value written into a reply (report-b30f9120, operator 2026-12-22: "Prepísal si heslo do chatu … nech hľadá
 * prepisy typu 'heslo … je …' alebo 'heslo: …'"): a word for a secret, then within 5 words a separator (`:`, `=`, je, bolo,
 * ostáva, zostáva, znie, is, was) and the value, or the value quoted (backticks, quotes). The value looks like a secret: 6+
 * characters with a digit, or after a separator 10+ of three kinds; not a path, a placeholder, a version, an address, an id or code. Measured
 * on the replies of 14 days (9 636 text blocks): 2 hits, both a Wi-Fi password written out; a bare "key" or "kľúč" names a
 * field too often to count.
 */
const SECRET_WORD_RE = /(?<![\p{L}\p{N}_`])(hesl(?:o|a|e|om|ami|á)|passw(?:or)?ds?|passphrase|psk|pre-?shared[ -]key|pin(?: ?k[oó]d)?|(?:api|access|secret|private|prístupov[ýé]|pristupov[ye]|tajn[ýé]|tajn[ye]|súkromn[ýé]|sukromn[ye])[ _-]?(?:key|kľúč|kluc|klúč)|(?:kľúč|kluc|klúč) (?:k )?api|token|secret|tajomstvo)(?![\p{L}\p{N}_`])/giu;
const REPLY_PART_RE = /`[^`\n]*`|„[^“”\n]*[“”]|"[^"\n]*"|'[^'\n]*'|\*\*|[:=]|[^\s`"'„:=*]+/gu;
const VALUE_SEPARATORS = new Set([':', '=', 'je', 'bolo', 'ostáva', 'zostáva', 'znie', 'is', 'was']);
const NOT_SECRET_RE = /^(v?\d+(?:[.-]\d+)+|\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?|[A-Z]{1,4}-\d{2,}|\d{8}T\d+Z.*|(?:report|mcp|thread|run|topic)[-:].*)$/i;
const quoted = (part) => /^[`"'„]/.test(part);
const unquote = (part) => (quoted(part) ? part.slice(1, -1) : part).replace(/[,;.]+$/, '');
function secretLike(v, afterSeparator) {
  if (v.length < 6 || v.length > 128 || /[\s()]/.test(v) || PLACEHOLDER_RE.test(v) || NOT_SECRET_RE.test(v)) return false;
  if (/[/\\]|^[~.]|\.(md|txt|env|json|mjs|js|ts|py|sh|ya?ml|conf)$/i.test(v)) return false;
  const kinds = [/\p{Ll}/u, /\p{Lu}/u, /\p{N}/u, /[^\p{L}\p{N}]/u].filter((r) => r.test(v)).length;
  // A quoted word without a separator is often a name (a device `Office_Main_Router`): only a value with a digit counts there.
  return /\d/.test(v) || (afterSeparator && v.length >= 10 && kinds >= 3);
}

/**
 * A bare number that a field of another name holds (report-09ae94bc: "token …_expires_in = 604800" is a validity in seconds):
 * the name next to the value says what it is, not the word before it. A name that ends in a secret word (`…_pin`) counts.
 */
const FIELD_NAME_RE = /^[A-Za-z][A-Za-z0-9]*(?:[_.-][A-Za-z0-9]+)+$|^[a-z]+[A-Z][A-Za-z0-9]*$/;
const SECRET_NAME_RE = /(?:pass(?:word|wd|phrase)?|pwd|heslo|token|secret|key|kluc|psk|pin|code)$/i;
const numberOfField = (name, value) => /^\d+$/.test(value) && FIELD_NAME_RE.test(name) && !SECRET_NAME_RE.test(name);

// Names in a .env that hold an address or an identifier, not a secret; every other name counts as a secret.
const PLAIN_KEY_RE = /(^|_)(id|url|uri|host|user|username|login|email|name|port|dir|path|db|region|zone|site|domain)$/i;
const heldLike = (v) => v.length >= 8 && !/\s/.test(v) && !PLACEHOLDER_RE.test(v) && !NOT_SECRET_RE.test(v) && !/^([a-z+]+:\/\/|~|\.{0,2}\/)|^[^@]+@[^@]+\.\w+$/i.test(v)
  && (/\p{L}/u.test(v) && /\d/.test(v) || v.length >= 10 && [/\p{Ll}/u, /\p{Lu}/u, /\p{N}/u, /[^\p{L}\p{N}]/u].filter((r) => r.test(v)).length >= 3);

/**
 * The exact secret values the flow holds, so a reply that writes one out is found in any language: the files under
 * `local/tajomstva/` of `roots` (of a .env the values of its secret names) and the files of the thread's request_secret
 * cards (`state`). Never log or print them. With `reply`, a value the reply holds that stands in a tracked file of a root
 * is left out: what the repo already publishes is no secret (a server, a model, a login in a .env).
 */
export function heldSecrets(roots, state = {}, reply = null) {
  const out = new Set();
  const read = (f) => { try { return fs.statSync(f).size <= MAX_STORED ? fs.readFileSync(f, 'utf8') : ''; } catch { return ''; } };
  const walk = (dir) => {
    let names = [];
    try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of names) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'prehliadac') walk(f); continue; }
      if (!e.isFile()) continue;
      const text = read(f).trim();
      const pairs = [...text.matchAll(/^[ \t]*(?:export[ \t]+)?([A-Za-z_]\w*)=(.*)$/gm)];
      const values = pairs.length ? pairs.filter((m) => !PLAIN_KEY_RE.test(m[1])).map((m) => m[2].trim().replace(/^(["'])(.*)\1$/, '$2')) : [text];
      for (const v of values) if (heldLike(v)) out.add(v);
    }
  };
  for (const root of roots.filter(Boolean)) walk(secretsDir(root));
  const plainFields = new Set((state.secret_cards || []).flatMap((c) => c.files || []).filter((f) => f.secret === false).map((f) => f.file));
  for (const f of (state.secret_files || []).filter((x) => isT3SecretFile(x) && !plainFields.has(x))) {
    const v = read(f).trim();
    if (v.length >= 6) out.add(v);
  }
  // git runs only for a value the reply holds (the rare hit); the value goes by stdin, never on the command line.
  const tracked = (v) => roots.filter(Boolean).some((root) => spawnSync('git', ['-C', root, 'grep', '-qF', '-f', '-'], { windowsHide: true, input: `${v}\n` }).status === 0);
  return [...out].filter((v) => !(reply && reply.includes(v) && tracked(v)));
}

/** The first secret value written out in a reply: { word, length }, or null. The value itself is not returned. */
export function secretInReply(text, held = []) {
  const s = String(text || '');
  const known = held.find((v) => s.includes(v));
  if (known) return { word: 'a value of local/tajomstva/ or of a request_secret card', length: known.length };
  for (const m of s.matchAll(SECRET_WORD_RE)) {
    const clause = s.slice(m.index + m[0].length).split(/\n|[.!?](?=\s)/)[0].slice(0, 160);
    const parts = (clause.match(REPLY_PART_RE) || []).filter((p) => p !== '**');
    for (let i = 0; i < Math.min(parts.length, 5); i++) {
      const separated = VALUE_SEPARATORS.has(parts[i].toLowerCase());
      const value = separated ? parts[i + 1] && unquote(parts[i + 1]) : quoted(parts[i]) ? unquote(parts[i]) : null;
      const field = /^([^=:]+)[=:](.+)$/.exec(value || '')?.slice(1) || [unquote((separated && parts[i - 1]) || ''), value || ''];
      if (numberOfField(...field)) continue;
      if (value && secretLike(value, separated)) return { word: m[1], length: value.length };
    }
  }
  return null;
}

// `NAME=value` as a line of an environment file, wherever it stands in the text; the value is long and random. A checksum or a
// commit is random too, so a name that says so counts as plain, like PLAIN_KEY_RE.
const ENV_VALUE_RE = /(?<![\w-])([A-Z][A-Z0-9_]{2,})\s*[=:]\s*["'`]?([A-Za-z0-9+/_-]{24,}={0,2})/g;
const CHECKSUM_KEY_RE = /(^|_)(sha\d*|md5|hash|digest|checksum|commit|rev|revision|head|ref|version|public(_key)?|integrity)$/i;
const randomBits = (v) => { const n = {}; for (const c of v) n[c] = (n[c] || 0) + 1; return Object.values(n).reduce((sum, k) => sum - (k / v.length) * Math.log2(k / v.length), 0); };

/**
 * A secret value in a mail to another agent (report-206cf3d7, 2026-12-31: a new encryption key went out as `NAME=value`): a
 * value the flow holds (heldSecrets), a known token format, or an environment line. The body stays in the store of the mail and
 * in the transcript of both threads. Measured on all 3 415 stored messages: 1 hit, the reported one; the words of
 * secretInReply gave 4 false hits there (package lists, a public site token), so they do not count here. { word, length } or null.
 */
export function secretInMail(text, held = []) {
  const s = String(text || '');
  const known = held.find((v) => s.includes(v));
  if (known) return { word: 'a value of local/tajomstva/ or of a request_secret card', length: known.length };
  const token = TOKEN_RE.exec(s);
  if (token) return { word: 'token', length: token[0].length };
  for (const [, name, v] of s.matchAll(ENV_VALUE_RE)) {
    if (!PLAIN_KEY_RE.test(name) && !CHECKSUM_KEY_RE.test(name) && !PLACEHOLDER_RE.test(v) && /\d/.test(v) && !/[a-z]{4,}\//.test(v) && randomBits(v) >= 3) return { word: name, length: v.length };
  }
  return null;
}

/**
 * Personal data in a text (report-3bb6d49e, 2026-12-15: a handover cited raw orders downloaded from the admin of a shop, and
 * the end of the turn pushed the account numbers and phones of customers into the repo of the project, twice). Distinct
 * values of four kinds: an IBAN with its checksum, a domestic account `[prefix-]number/bank`, a phone (+ and a country code,
 * or a Slovak 0xxx xxx xxx), an e-mail. A few are the footer or the contact of a document; PERSONAL_MIN and more are a list
 * of people. Returns { iban, account, phone, email } of a list, else null.
 */
export const PERSONAL_MIN = 5;
const IBAN_RE = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g;
const ACCOUNT_RE = /(?<![\d/-])(?:\d{1,6}-)?\d{6,10}\/\d{4}(?![\d/])/g;
/** The shapes of a phone number, also of the reply check (barePhones in scripts/protocol.mjs). */
export const PHONE_INTL = String.raw`\+\d{2,3}(?:[ -]?\d{2,4}){3,4}`;
export const PHONE_HOME = String.raw`0[1-9]\d{2}(?:[ -]?\d{3}){2}`;
const PHONE_RE = new RegExp(String.raw`(?<![\w+])${PHONE_INTL}(?![\w.,])|(?<![\w.,/-])${PHONE_HOME}(?![\w.,])`, 'g');
const EMAIL_RE = /[\w.%+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/gi;
const ibanOk = (s) => {
  const v = s.replace(/ /g, '');
  if (v.length < 15 || v.length > 34) return false;
  let r = 0;
  for (const c of v.slice(4) + v.slice(0, 4)) r = Number(`${r}${parseInt(c, 36)}`) % 97;
  return r === 1;
};
export function findPersonalData(text) {
  const s = String(text || '');
  const distinct = (re, keep = () => true) => new Set([...s.matchAll(re)].map((m) => m[0]).filter(keep).map((v) => v.replace(/[ -]/g, '').toLowerCase())).size;
  const found = { iban: distinct(IBAN_RE, ibanOk), account: distinct(ACCOUNT_RE), phone: distinct(PHONE_RE), email: distinct(EMAIL_RE) };
  return found.iban + found.account + found.phone + found.email >= PERSONAL_MIN ? found : null;
}

/** A file without text (an image, a PDF, an archive): a NUL in its first 8 KB. No content check reads it. */
export const isBinary = (buf) => buf.subarray(0, 8192).includes(0);

/**
 * Why a file must not go into git without a decision of the agent, or null: a secret or a list of personal data. A binary
 * file (a NUL in its first 8 KB) is not read. The automatic saves of results (P-078) ask it; save.mjs result does not.
 */
export function sensitiveContent(buf) {
  if (!buf?.length || isBinary(buf)) return null;
  const text = buf.toString('utf8');
  // A token format only: an assignment (`token = '…'`) is the CSRF token or the public key of a downloaded page (11 of
  // 1094 saved results, 2026-12-15), not a credential of the operator.
  if (findSecret(text) === 'token') return 'secret (token)';
  const p = findPersonalData(text);
  if (!p) return null;
  const names = { iban: 'IBAN', account: 'account', phone: 'phone', email: 'e-mail' };
  return `personal data (${Object.entries(p).filter(([, n]) => n).map(([k, n]) => `${names[k]} ${n}`).join(', ')})`;
}

/**
 * Text with the credentials of every remote address replaced by ***: user:password@ of any scheme and user@ of http(s)
 * (a token is often the user alone), so https://x-access-token:<token>@host/o/r prints as https://***@host/o/r. Every
 * printed remote address goes through it (origin of a nested clone, git errors). An address without credentials, ssh://git@host
 * and git@host:o/r stay unchanged.
 */
export function redactUrl(text) {
  return String(text ?? '').replace(/\b([a-z][a-z0-9+.-]*):\/\/([^\s/@'"]+)@/gi, (all, scheme, user) =>
    (user.includes(':') || /^https?$/i.test(scheme) ? `${scheme}://***@` : all));
}

/**
 * A file T3 wrote for request_secret (delivery "file", `fields`, a pasted `value`): `<T3 state>/secrets/files/<32 hex>`,
 * the value in clear text. T3 removes it only 24 h later (hourly sweep by mtime, T3 0.1.13), and the write boundary
 * refused the agent's own rm (report-23589fde): the files a thread got are its own to remove, and Stop removes the rest.
 */
const T3_SECRET_FILE = /(?:[A-Za-z]:)?[\\/][^"'\n]*?[\\/]secrets[\\/]files[\\/][0-9a-f]{32}(?!\w)/g;
export const isT3SecretFile = (file) => /[\\/]secrets[\\/]files[\\/][0-9a-f]{32}$/.test(String(file));

/** The secret files in the answer of a request_secret call (PostToolUse input), path -> its key; the answer is JSON or text. */
function answeredFiles(input) {
  const out = new Map();
  if (!/(^|__)request_secret$/.test(String(input?.tool_name || ''))) return out;
  const walk = (v, key) => {
    if (v && typeof v === 'object') return Object.entries(v).forEach(([k, x]) => walk(x, k));
    if (typeof v !== 'string') return;
    let parsed = null;
    try { parsed = JSON.parse(v); } catch { /* plain text */ }
    if (parsed && typeof parsed === 'object') walk(parsed, key);
    else for (const m of v.match(T3_SECRET_FILE) || []) out.set(path.resolve(m), key);
  };
  walk(input.tool_response, '');
  return out;
}
export const t3SecretFiles = (input) => [...answeredFiles(input).keys()];

/*
 * report-23fdf9cd (operator 2026-12-29: "we have a mechanism for it into local, so it is an error of the flow"): Stop removed the values of a
 * card the agent had not saved, and the operator typed one access four times. What the agent left goes to
 * `local/tajomstva/<label>/<field>` of the brain instead. Every value is kept; only a field the agent names `…_once` (a
 * one-time code, a PIN, a sudo password) is not. No word of a label decides it.
 */
const MAX_STORED = 256 * 1024;
const ONCE_FIELD = /[_-]once$/i;
/** The card of this answer for the thread state: { dir, files: [{ file, name, secret }] }; null without a file or for one-time values alone. */
export function secretCard(input) {
  const ti = input?.tool_input || {};
  const fields = Array.isArray(ti.fields) ? ti.fields : [];
  const list = [...answeredFiles(input)].filter(([, key]) => !ONCE_FIELD.test(key)).map(([file, key]) => {
    const field = fields.find((f) => f?.name === key);
    return { file, name: (field && normalizeKey(key)) || 'hodnota', secret: field?.secret !== false };
  });
  return list.length ? { dir: normalizeKey(ti.label || '').slice(0, 60).replace(/-+$/, '') || 'karta', files: list } : null;
}
export const SECRET_CARD_LINE = (card, dir, store = null) => (card
  ? `request_secret: these files are temporary, they go at the end of the turn. Save now what a later turn or another deploy needs, in ${dir}/ (one <service>.env, workflow:secrets), and use it from there;${store ? ` Bitwarden is connected and comes first: \`node ${store} save ${dir}/<service>.env --key <NAME> < <file>\` stores it there and then in the file;` : ''} a value you leave unsaved is moved to ${dir}/${card.dir}/ (${card.files.map((f) => f.name).join(', ')}). Never ask the operator for it again: look there first. A value used once (code, PIN, sudo password) is not kept when its field name ends "_once" (P-018)`
  : 'request_secret: a one-time value; its file is removed at the end of the turn, use it now (P-018)');

/** A file under one of the folders holds the value (the agent saved it itself, in a .env or as a file). */
function storedIn(dirs, value) {
  if (value.length < 4) return false;
  return dirs.some((dir) => {
    let names = [];
    try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return false; }
    return names.some((e) => {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) return e.name !== 'prehliadac' && storedIn([f], value);
      try { return e.isFile() && fs.statSync(f).size <= MAX_STORED && fs.readFileSync(f, 'utf8').includes(value); } catch { return false; }
    });
  });
}

/** Moves what the agent left unsaved of its cards to local/tajomstva/ of the brain; returns the folders written. `roots`: other places it may have saved it. */
export function keepSecrets(cards, brainDir, roots = []) {
  const kept = [];
  for (const card of cards || []) {
    const left = (card.files || []).filter((f) => isT3SecretFile(f.file) && fs.existsSync(f.file)).map((f) => ({ ...f, text: fs.readFileSync(f.file, 'utf8') }));
    const dirs = [brainDir, ...roots].filter(Boolean).map(secretsDir);
    if (!left.some((f) => f.secret && f.text.trim() && !storedIn(dirs, f.text.trim()))) continue;
    const dir = path.join(ensureSecretsDir(brainDir), normalizeKey(card.dir) || 'karta');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    for (const f of left) {
      const target = path.join(dir, normalizeKey(f.name) || 'hodnota');
      if (!fs.existsSync(target)) fs.writeFileSync(target, f.text, { mode: 0o600, flag: 'wx' });
      else if (fs.readFileSync(target, 'utf8') !== f.text) replaceSecret(target, f.text);
    }
    kept.push(dir);
  }
  return kept;
}

/** The target is a secret file this thread got from request_secret (thread state `secret_files`). */
export const ownSecretFile = (state, abs) => isT3SecretFile(abs) && (state?.secret_files || []).includes(path.resolve(abs));

/** Removes the secret files a thread got; only a path of the T3 form is ever removed. Returns the number removed. */
export function removeSecretFiles(files) {
  let n = 0;
  for (const f of (files || []).filter(isT3SecretFile)) { try { if (fs.existsSync(f)) { fs.rmSync(f, { force: true }); n += 1; } } catch { /* T3 removes it after 24 h */ } }
  return n;
}

/*
 * Operator 2026-12-29 (report-8b702400: "ask the persona of the server, do not bother me with it"): the access to a server, a hosting or DNS is
 * a matter of the persona that manages them (`server_persona` of the installation, a mail name), not of the operator. In
 * 30 days other threads asked the operator for it about 14 times, 5 cards on the last day. An ask that names the persona
 * ("@persona has none") passes: only then the operator is the one who has it. No `server_persona`: nothing is checked.
 */
const SERVER_RE = /(?<![a-z0-9])(?:s?ftp|ssh|cloudflare|wrangler|hosting[a-z]*|dns)(?![a-z0-9])/;
const ACCESS_RE = /(?<![a-z])(?:pristup|token|hesl|kluc|prihlas|ucet|access|password|credential|login)/;
const ASK_RE = /(?<![a-z])(?:da[jt]|dajte|dodaj|dodat|posl[iae]|poslat|posles|odkial|zariad|zriad|dostat|mas tam|potrebujem|treba|prihlas sa|zaloz|vytvor|vypyt|give|send|provide)(?![a-z]{4})/;
export function serverPersona(env = process.env) {
  const name = readJson(installConfigFile(env), null)?.server_persona;
  return typeof name === 'string' && /^[a-z0-9][\w-]*$/i.test(name) ? name.toLowerCase() : null;
}
/** The header of a mail the thread read (`comms receive`): a final answer of the persona to its question. */
export const answerOf = (text, persona) => !!persona && new RegExp(`^\\S+ \\| [^|]+ \\| from ${escapeRe(persona)} [^\\n]*\\| reply_to (?![^\\n]*\\| state (?:otázka|čakám))`, 'mi').test(String(text || ''));
/**
 * The persona to ask first in this thread, or null: none set, the project is its own, or it answered the thread in the last
 * 24 h (`server_answered_at`; report-23fdf9cd: the card was refused an hour after its "I have none").
 */
export function serverKeeper(project, state, now = Date.now(), env = process.env) {
  const name = serverPersona(env);
  return name && project !== name && !(now - Date.parse(state?.server_answered_at ?? '') < 24 * 3600 * 1000) ? name : null;
}
const names = (t, persona) => new RegExp(`(?<![a-z0-9])@?${escapeRe(plain(persona))}[a-z]{0,3}(?![a-z0-9])`).test(t);
/** The card (request_secret) asks the operator for an access to a server and does not name the persona. */
export function cardAsksServer(toolInput, persona) {
  const ti = toolInput || {};
  const t = plain([ti.label, ti.reason, ti.url, ...(Array.isArray(ti.fields) ? ti.fields.flatMap((f) => [f?.name, f?.label]) : [])].filter(Boolean).join(' '));
  return SERVER_RE.test(t) && !names(t, persona);
}
/** The first item for the operator that asks for such an access, or null; "Mám …?" asks for a consent and passes. */
export const SERVER_ASK_REASON = (persona, comms) => `access to a server, a hosting, Cloudflare or DNS is asked from @${persona}/main, not from the operator (P-059, operator 2026-12-29: ask the persona of the server, do not bother me with it): it has the accesses or does the step itself. Send it now: node ${comms} send --to @${persona}/main --level blocker --text "<what you need: the site or server, the step, the commit and branch to deploy>", then go on with other work or end the turn waiting for the reply. Ask the operator only when @${persona} answered that it has no such access: once you read that answer the card passes for 24 h; did it answer earlier, write "@${persona} has none" in the reason of the card and send no new mail`;
