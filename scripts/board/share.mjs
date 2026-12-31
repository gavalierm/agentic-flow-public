// A file of a brain shared by a link (operator 2026-12-31: "I do not want him to have access to the brain, I want him to
// see the files I send him … the sharing must be general"): /s/<token> on the board shows one file, read only, to anyone
// who has the link, with no login and no token of the board.
//   - who may share: the operator, by the button of the board or by an approving option of a dialog that shows the path of
//     the file (bypass.mjs dialogApproval; bin/board.mjs). The flow never makes such a link by itself;
//   - the token is random (144 bits) and tells nothing about the file or the board. The machine keeps one record a share,
//     `<config>/shares/<id>.json` (mode 0600), `id` the hash of the token: one file a share, so the board and a command
//     never write the same file;
//   - the link shows the file as it is now, like the page links (a page of a closed topic from its result, page.mjs
//     pageText). What may be shared is checked at every request: inside a brain or its repos, never local/ or .git, no
//     secret in the text. An unknown, ended or revoked link is one and the same 404;
//   - what a browser would run (a page, an SVG) is served in the sandbox of page.mjs, so it cannot read the board.
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { PLUGIN_ROOT, machineConfigDir, readJson, writeJson, realPathLoose } from '../util.mjs';
import { dataRel } from '../layout.mjs';
import { sensitiveContent, findPersonalData, heldSecrets } from '../secrets.mjs';
import { RASTER } from '../domain-icon.mjs';
import { boardUrl, PAGE_FILE_RE } from './link.mjs';
import { PAGE_CSP, htmlPage, pageText } from './page.mjs';

export const SHARE_DAYS = 30;
export const SHARE_DAYS_MAX = 365;
const DAY_MS = 86400_000;
/** An ended or revoked record stays this long (a revoked consent must not come back, see `revokedAt`), then it is removed. */
const KEEP_MS = 90 * DAY_MS;
/** A text over this size is not checked for a secret at each request; it is refused. */
const TEXT_MAX = 20 * 1024 * 1024;

const sharesDir = (env) => path.join(machineConfigDir(env), 'shares');
const idOf = (token) => crypto.createHash('sha256').update(token).digest('hex').slice(0, 16);
const recordFile = (id, env) => path.join(sharesDir(env), `${id}.json`);
const live = (r, now = Date.now()) => !r.revoked && Date.parse(r.until) > now;

/** All records of this machine, the newest first. */
function records(env) {
  let names = [];
  try { names = fs.readdirSync(sharesDir(env)).filter((n) => /^[0-9a-f]{16}\.json$/.test(n)); } catch { return []; }
  return names.map((n) => readJson(path.join(sharesDir(env), n), null)).filter((r) => r?.token && r.file).sort((a, b) => String(b.created).localeCompare(String(a.created)));
}
export const activeShares = (env = process.env, now = Date.now()) => records(env).filter((r) => live(r, now));
export const shareLink = (r, env = process.env) => { const url = boardUrl(env); return url ? `${url}/s/${r.token}` : null; };
/** When the last share of the file was revoked: an older consent does not share it again. '' for never. */
export const revokedAt = (file, env = process.env) => records(env).filter((r) => r.file === realPathLoose(file) && r.revoked).map((r) => r.revoked).sort().pop() || '';

const isText = (buf) => !buf.subarray(0, 8192).includes(0);
/** The content of a shared file: its file, else (a page or a text) what git keeps of it; null when it is gone. */
function content(file, { brains, repos }) {
  try { return fs.statSync(file).size > TEXT_MAX ? { file, buf: null } : { file, buf: fs.readFileSync(file) }; } catch { /* gone or moved */ }
  if (MEDIA[path.extname(file).toLowerCase()]) return null;
  const text = pageText(file, brains, repos);
  return text === null ? null : { file: null, buf: Buffer.from(text) };
}
/**
 * Why the file cannot be shared, or null. `where`: { brains, repos(b) }. Data for the caller, so each says it in its words:
 * 'gone' | 'outside' (no brain or repo of a brain holds it) | 'private' (local/, .git, an .env) | 'secret'.
 */
export function shareRefusal(file, where, have = content(file, where)) {
  if (realPathLoose(file) !== file) return 'outside';
  const roots = where.brains.flatMap((b) => [b.dir, b.domainRoot, ...where.repos(b).map((r) => r.dir)]).filter(Boolean).map(realPathLoose);
  const inside = roots.map((r) => ({ r, rel: path.relative(r, file) })).filter(({ rel }) => rel && !rel.startsWith('..') && !path.isAbsolute(rel));
  if (!inside.length) return 'outside';
  const hidden = ({ r, rel }) => rel.startsWith(`${path.normalize(dataRel(r, 'local'))}${path.sep}`) || rel.split(path.sep).some((p) => p === '.git' || /^\.env/i.test(p));
  if (inside.some(hidden)) return 'private';
  if (!have) return 'gone';
  if (have.buf && isText(have.buf)) {
    // A token by its format, or a value the machine keeps in a local/tajomstva/ (a password has no format).
    const text = have.buf.toString('utf8');
    if (/^secret/.test(sensitiveContent(have.buf) || '') || heldSecrets(roots, {}, text).some((v) => text.includes(v))) return 'secret';
  }
  // A large file is shared only when it is no text: a large text is not searched for a secret.
  if (!have.buf) { const fd = fs.openSync(file, 'r'); try { const b = Buffer.alloc(8192); if (isText(b.subarray(0, fs.readSync(fd, b, 0, 8192, 0)))) return 'secret'; } finally { fs.closeSync(fd); } }
  return null;
}
export const REFUSED = {
  gone: 'súbor neexistuje',
  outside: 'súbor nie je v brainoch ani v ich repách na tomto stroji',
  private: 'súbor je v súkromnej časti (local/, .git, .env)',
  secret: 'v texte súboru je tajomstvo, alebo je text príliš veľký na kontrolu',
};
/** The text of the file holds a list of personal data (a note for the operator, not a refusal). */
export function personalData(file) {
  try { const b = fs.statSync(file).size > TEXT_MAX ? null : fs.readFileSync(file); return !!b && isText(b) && !!findPersonalData(b.toString('utf8')); } catch { return false; }
}

/** Shares the file for `days`: its live link when it has one (the end moves), else a new one. The caller has the consent and the check. */
export function createShare(file, { days = SHARE_DAYS, by = null, env = process.env, now = Date.now() } = {}) {
  for (const r of records(env)) if (!live(r, now) && now - Date.parse(r.revoked || r.until) > KEEP_MS) fs.rmSync(recordFile(r.id, env), { force: true });
  const real = realPathLoose(file);
  const have = activeShares(env, now).find((r) => r.file === real);
  const token = have?.token || crypto.randomBytes(18).toString('base64url');
  const rec = { id: idOf(token), token, file: real, created: have?.created || new Date(now).toISOString(), until: new Date(now + days * DAY_MS).toISOString(), by };
  fs.mkdirSync(sharesDir(env), { recursive: true, mode: 0o700 });
  fs.chmodSync(sharesDir(env), 0o700);
  writeJson(recordFile(rec.id, env), rec);
  fs.chmodSync(recordFile(rec.id, env), 0o600);
  return rec;
}
/** Ends a share by its id; the record, or null when no live share has it. */
export function revokeShare(id, env = process.env, now = Date.now()) {
  const rec = activeShares(env, now).find((r) => r.id === id);
  if (!rec) return null;
  writeJson(recordFile(id, env), { ...rec, revoked: new Date(now).toISOString() });
  return rec;
}
/** Whether the link opens with no login now: the login of a tunnel answers a redirect or its own page. */
export async function opensOutside(rec, env = process.env) {
  try { const r = await fetch(shareLink(rec, env), { redirect: 'manual', signal: AbortSignal.timeout(5000) }); await r.body?.cancel(); return r.status === 200 && r.headers.get('x-board-share') === '1'; } catch { return false; }
}

const PASSIVE_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox";
/** The files a browser shows by itself. A PDF gets no sandbox (the reader of the browser does not open in one); it runs nothing of ours. */
const MEDIA = { ...RASTER, '.svg': 'image/svg+xml', '.avif': 'image/avif', '.pdf': 'application/pdf', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.ogg': 'audio/ogg' };

let reader = null;
/** Markdown as a page, by the reader of the board (templates/board/util.js); it escapes every text. The front matter is left out. */
function mdPage(text, name) {
  if (!reader) { const box = vm.createContext({}); vm.runInContext(fs.readFileSync(path.join(PLUGIN_ROOT, 'templates', 'board', 'util.js'), 'utf8'), box); reader = vm.runInContext('({ md, esc })', box); }
  return `<!doctype html><html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${reader.esc(name)}</title><style>
:root{color-scheme:light dark}body{max-width:46rem;margin:0 auto;padding:24px 16px 64px;font:16px/1.6 system-ui,sans-serif;overflow-wrap:break-word}
.nb{white-space:nowrap}table{border-collapse:collapse;display:block;overflow-x:auto}th,td{border:1px solid #8888;padding:4px 8px;text-align:left}pre{overflow-x:auto;padding:12px;border:1px solid #8888}blockquote{margin:0;padding-left:16px;border-left:3px solid #8888}
</style><body>${reader.md(text).html}</body></html>`;
}

/** The token of the path of a request, '' for a malformed one, null when it is no share address. */
export const shareToken = (pathname) => (pathname.startsWith('/s/') ? /^\/s\/([\w-]{24})$/.exec(pathname)?.[1] || '' : null);

/** Answers a request for a share. `range`: the Range header (a phone plays a video only by parts). */
export function sendShare(res, token, where, { env = process.env, range = '' } = {}) {
  const base = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex, nofollow' };
  const none = () => { res.writeHead(404, { ...base, 'content-type': 'text/plain; charset=utf-8' }); res.end('Odkaz neplatí.\n'); };
  const rec = token ? readJson(recordFile(idOf(token), env), null) : null;
  if (!rec || rec.token !== token || !live(rec)) { none(); return; }
  const have = content(rec.file, where);
  if (shareRefusal(rec.file, where, have)) { none(); return; }
  const name = path.basename(rec.file), ext = path.extname(name).toLowerCase();
  const answer = (headers, body) => { res.writeHead(200, { ...base, 'x-board-share': '1', ...headers }); res.end(body); };
  if (!MEDIA[ext] && have.buf && isText(have.buf)) {
    const text = have.buf.toString('utf8');
    if (PAGE_FILE_RE.test(name)) answer({ 'content-type': 'text/html; charset=utf-8', 'content-security-policy': PAGE_CSP }, htmlPage(text));
    else if (ext === '.md') answer({ 'content-type': 'text/html; charset=utf-8', 'content-security-policy': PAGE_CSP }, mdPage(text, name));
    else answer({ 'content-type': 'text/plain; charset=utf-8', 'content-security-policy': PASSIVE_CSP }, text);
    return;
  }
  const headers = { 'content-type': MEDIA[ext] || 'application/octet-stream', 'accept-ranges': 'bytes', 'content-disposition': `${MEDIA[ext] ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`, ...(ext === '.pdf' ? {} : { 'content-security-policy': PASSIVE_CSP }) };
  const size = have.buf ? have.buf.length : fs.statSync(rec.file).size;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(range));
  const from = !m || (!m[1] && !m[2]) ? null : m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const to = from === null ? size - 1 : m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
  if (from !== null && from > to) { res.writeHead(416, { ...base, 'content-range': `bytes */${size}` }); res.end(); return; }
  res.writeHead(from === null ? 200 : 206, { ...base, 'x-board-share': '1', ...headers, 'content-length': to - (from || 0) + 1, ...(from === null ? {} : { 'content-range': `bytes ${from}-${to}/${size}` }) });
  if (have.buf) { res.end(have.buf.subarray(from || 0, to + 1)); return; }
  fs.createReadStream(rec.file, { start: from || 0, end: to }).on('error', () => res.destroy()).pipe(res);
}
