// Brain board, its machine file and its links: light (no server, no reader of brains), so the PreToolUse hook can make a
// link to the board on each dialog without loading the page code (P-079).
//   - the file `board.json` (mode 0600) keeps the port, the token, the pid of the running server, the public address
//     (`url`: the board behind a tunnel, set by `board.mjs public <url>`) and `lan` (`board.mjs lan on`: the board also
//     answers on the addresses of the machine in its local network); a write keeps the keys it does not name;
//   - a link names a file the page opens by its path (`#s=file:<path>[:<line>]`): the server opens it only when the path
//     is the file of a record it lists (state.mjs refOf), so the link gives nothing the board does not show already;
//   - a page the agent made for the operator opens at `/page/<signature>/<path>` (pageLink): the signature is made with the
//     token of the board, so only the workflow can make a link, and a link opens its one file and nothing else.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { PLUGIN_ROOT, machineConfigDir, readJson, isInside, toPosix, escapeRe } from '../util.mjs';
import { dataPath } from '../layout.mjs';

export const BOARD_PORT = 3791;
export const BOARD_HOST = '127.0.0.1';

export const boardFile = (env = process.env) => path.join(machineConfigDir(env), 'board.json');
/** Port, token, pid and public address of the board of this user. The token stays over restarts, so a saved link works. */
export function boardConfig(env = process.env) {
  const have = readJson(boardFile(env), null) || {};
  return {
    port: Number(have.port) || BOARD_PORT,
    token: typeof have.token === 'string' && have.token.length >= 32 ? have.token : crypto.randomBytes(24).toString('hex'),
    pid: Number(have.pid) || null,
    url: publicUrl(have.url),
    lan: have.lan === true,
  };
}

/**
 * The address the server listens on: 127.0.0.1, or every address of the machine when the operator turned `lan` on
 * (operator 2026-12-11: the board of one machine opened from a notebook in the same home network, no tunnel). The page
 * goes over plain http then: the token travels in the clear in that network, so `lan` is a choice of the machine, off
 * by default; the board of a machine reached from outside goes through a tunnel (`url`).
 */
export const boardHost = (cfg) => (cfg.lan ? '0.0.0.0' : BOARD_HOST);
/** The links of the board in the local network: one an IPv4 address of the machine (none without `lan`). */
export function lanLinks(cfg) {
  if (!cfg.lan) return [];
  const ips = Object.values(os.networkInterfaces()).flat().filter((a) => a && a.family === 'IPv4' && !a.internal).map((a) => a.address);
  return [...new Set(ips)].map((ip) => `http://${ip}:${cfg.port}/?k=${cfg.token}`);
}
/** Writes the keys of `cfg` and keeps the others (the server writes its pid, `board.mjs public` the address). */
export function writeBoardConfig(cfg, env = process.env) {
  const file = boardFile(env);
  const next = { ...(readJson(file, null) || {}), ...cfg };
  for (const k of Object.keys(next)) if (next[k] === null || next[k] === undefined) delete next[k];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

/** An https address without its path, query and hash (`https://brain.example.org`); null for anything else. */
export function publicUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const u = new URL(value.trim());
    return u.protocol === 'https:' && !u.username && !u.password ? u.origin : null;
  } catch { return null; }
}
export const boardUrl = (env = process.env) => publicUrl((readJson(boardFile(env), null) || {}).url);

/**
 * The address of a file on the board: `<url>/#s=file:<path>[:<line>]`, null when the board has no public address. The
 * path stays readable; what would end the parameter or the address (`%`, `&`, `#`, `+`, a space, a letter outside ASCII)
 * is encoded, so a dialog shows the address as one bare link.
 */
export function boardLink(file, { line = 0, url = boardUrl() } = {}) {
  if (!url || typeof file !== 'string' || !file) return null;
  const key = `file:${file}${Number(line) > 0 ? `:${Number(line)}` : ''}`;
  return `${url}/#s=${encodeURI(key).replace(/[&#+]/g, encodeURIComponent)}`;
}

export const PAGE_FILE_RE = /\.html?$/i;
/** The one outside source a page may load (page.mjs PAGE_CSP, page-check.mjs outsideLoads): the fonts of Google. */
export const PAGE_FONTS = { style: 'https://fonts.googleapis.com', font: 'https://fonts.gstatic.com' };
export const alive = (pid) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch { return false; } };
/** The version of the workflow on disk; a board writes the one it runs (`version`), `follow` for --follow-release. */
export const flowVersion = () => readJson(path.join(PLUGIN_ROOT, 'package.json'), null)?.version || null;

/** The signature of a page: 132 bits of an HMAC of its path with the token of the board. */
export const pageSig = (file, token) => crypto.createHmac('sha256', token).update(`page\0${toPosix(file)}`).digest('base64url').slice(0, 22);
/** The path of a page on the board. `(`, `)` are encoded too: the address goes into a Markdown link. */
export function pagePath(file, token) {
  const p = toPosix(path.resolve(file));
  return `/page/${pageSig(p, token)}${p.startsWith('/') ? '' : '/'}${encodeURI(p).replace(/[?#()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`;
}
/** { file, sig } of the path of a request, or null when it is no page address. */
export function pageRequest(pathname) {
  const m = /^\/page\/([\w-]{22})(\/.+)$/.exec(pathname);
  if (!m) return null;
  let file;
  try { file = decodeURIComponent(m[2]); } catch { return null; }
  return { file: file.replace(/^\/(?=[A-Za-z]:\/)/, ''), sig: m[1] };
}
/**
 * The page links of this machine's board in a text: [{ link, file, part, signed }]; `part`: the query and the anchor of the
 * link, which are no part of the file, as the server reads it (report-1693e708: a right link with #part was called a 403). `signed` false: the signature is of another
 * file (Alice 2026-12-23: the agent took the address of one page and changed its path to another; the board answered 403).
 */
export function pageLinksIn(text, env = process.env) {
  if (!String(text || '').includes('/page/')) return [];
  const have = readJson(boardFile(env), null) || {};
  if (typeof have.token !== 'string' || have.token.length < 32) return [];
  const port = Number(have.port) || BOARD_PORT;
  const bases = [publicUrl(have.url), `http://${BOARD_HOST}:${port}`, `http://localhost:${port}`].filter(Boolean).map(escapeRe);
  const found = new Map();
  for (const m of String(text).matchAll(new RegExp(`(?:${bases.join('|')})/page/[\\w-]{22}/[^\\s)<>"\\]]+`, 'g'))) {
    const { pathname, search, hash } = new URL(m[0]);
    const req = pageRequest(pathname);
    if (req && !found.has(m[0])) found.set(m[0], { link: m[0], file: req.file, part: search + hash, signed: req.sig === pageSig(req.file, have.token) });
  }
  return [...found.values()];
}
// P-077 "one file without outside sources" (Alice 2026-12-23: a reel page with its photos in ../foto/ and GSAP from a CDN
// played in the thread and opened empty in the browser: the board serves the page file alone under page.mjs PAGE_CSP).
// What a page would fetch from outside itself: tags, CSS and the plain literals of its scripts; the fonts of Google pass.
const INSIDE = /^(?:data:|blob:|about:|javascript:|#|$)/i;
const SRC_TAGS = /<(img|image|script|video|audio|source|track|iframe|embed|object|link)\b([^>]*)>/gi;
const SCRIPT_LOADS = /(?:\bnew\s+Audio|\bfetch|\bimport)\(\s*["'`]([^"'`$]+)["'`]|\.src\s*=\s*["'`]([^"'`$]+)["'`]/g;
const attr = (attrs, name) => { const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(attrs); return m ? m[1] ?? m[2] ?? m[3] : ''; };
const fontUrl = (v) => v.startsWith(`${PAGE_FONTS.style}/`) || v.startsWith(`${PAGE_FONTS.font}/`);
/** The addresses a page loads from outside itself, in order, each once. */
export function outsideLoads(html) {
  const scripts = [];
  const markup = String(html || '').replace(/<!--[\s\S]*?-->/g, ' ').replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script\s*>)/gi, (_, a, body, b) => { scripts.push(body); return a + b; });
  const out = new Set();
  const add = (value, ok = () => false) => { const v = String(value || '').trim(); if (!INSIDE.test(v) && !ok(v)) out.add(v.slice(0, 100)); };
  for (const [, tag, attrs] of markup.matchAll(SRC_TAGS)) {
    const t = tag.toLowerCase();
    if (t === 'link') { if (/(?:^|\s)rel\s*=\s*["']?[^"'>]*\bstylesheet\b/i.test(attrs)) add(attr(attrs, 'href'), fontUrl); continue; }
    for (const name of t === 'object' ? ['data'] : t === 'image' ? ['href', 'xlink:href'] : ['src', 'poster']) add(attr(attrs, name));
    for (const part of attr(attrs, 'srcset').split(',')) add(part.trim().split(/\s+/)[0]);
  }
  for (const m of markup.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi)) add(m[1] ?? m[2] ?? m[3], fontUrl);
  for (const m of markup.matchAll(/@import\s+["']([^"']+)["']/gi)) add(m[1], fontUrl);
  for (const body of scripts) for (const m of body.matchAll(SCRIPT_LOADS)) add(m[1] ?? m[2]);
  return [...out];
}
// A page over this size is not read for it (a hook; a page with its media inside is large and loads nothing).
const OUTSIDE_MAX_BYTES = 1500000;
/** What the page file loads from outside itself, [] when it cannot be read. */
export function fileOutsideLoads(file, read = (f) => fs.readFileSync(f, 'utf8')) {
  try { const html = read(file); return typeof html === 'string' && html.length <= OUTSIDE_MAX_BYTES ? outsideLoads(html) : []; } catch { return []; }
}
/** The line for a page that loads from outside itself (P-077): in the browser it shows without them. */
export const outsideLine = (file, list) => `the page ${file} loads from outside itself ${list.slice(0, 5).join(', ')}${list.length > 5 ? ` and ${list.length - 5} more` : ''}: the board serves the page file alone (P-077: one file, from outside only the fonts of Google), so the browser shows it without them. Put them into the page (an image, a sound or a video as a data: URI, the text of a script inside <script>) and show it again; a page that needs them (a mockup on the live CSS of a shop) keeps them and the reply says the browser shows it without them`;
/**
 * Stop: the board page links of a reply whose signature is of another file (Alice 2026-12-23: 403), one line each with the
 * right address, and the outside sources of that page; [] for none. A page whose address came from html_render or
 * `board.mjs page` got its outside line there, so a signed link is not checked again (a mockup would cost a round a reply).
 */
export function forgedPageLinks(text, { env = process.env, read } = {}) {
  return pageLinksIn(text, env).filter((l) => !l.signed).flatMap(({ link, file, part }) => {
    const right = pageLink(file, env);
    const out = fileOutsideLoads(file, read);
    return [`the link ${link} opens no page (403): the board signs each page apart, so the address of one page with the path of another is refused; never write a page address yourself, the one of ${file} is ${right ? right + part : `printed by node ${toPosix(path.join(PLUGIN_ROOT, 'bin', 'board.mjs'))} page ${file}`}`, ...(out.length ? [outsideLine(file, out)] : [])];
  });
}
/**
 * The address that opens an HTML file of this machine in the browser of the operator (operator 2026-12-19: "have the
 * artifacts locally, open them in the system browser without claude.ai"): under the public address of the board, else on
 * 127.0.0.1 while a board of this version runs. Null when no board serves it (`board.mjs page <file>` starts one).
 */
export function pageLink(file, env = process.env) {
  if (typeof file !== 'string' || !PAGE_FILE_RE.test(file)) return null;
  const have = readJson(boardFile(env), null) || {};
  if (typeof have.token !== 'string' || have.token.length < 32) return null;
  const here = () => (alive(Number(have.pid)) && (have.version === 'follow' || have.version === flowVersion()) ? `http://${BOARD_HOST}:${Number(have.port) || BOARD_PORT}` : null);
  const base = publicUrl(have.url) || here();
  return base ? `${base}${pagePath(file, have.token)}` : null;
}

// An absolute path to a Markdown file, with its line: in a Markdown link, after a space or a quote. Not a part of a web
// address (`https://host/a/README.md`) or of a board link (`…#s=file:/x.md`): the slash before the path follows no
// letter, digit, dot, `~`, `:` or slash.
const MD_PATH_RE = /(?<![\w.~:/-])(\/[^\s()<>[\]{}"'`„“”|]+?\.md)(?::(\d+))?(?![\w/.-])/g;
/** The Markdown files a text names by an absolute path: [{ file, line }], each file and line once. */
export function mdPaths(text) {
  const out = new Map();
  for (const m of String(text || '').matchAll(MD_PATH_RE)) out.set(`${m[1]}:${m[2] || ''}`, { file: m[1], line: Number(m[2]) || 0 });
  return [...out.values()];
}

/** Where the rules of a brain and of the workflow live: the knowledge of the brain and the principles and rules of the workflow. */
const RULE_KINDS = ['decisions', 'memory', 'skills', 'rules'];
const ruleDirs = (brainDir) => [
  ...(brainDir ? RULE_KINDS.map((k) => dataPath(brainDir, k)) : []),
  path.join(PLUGIN_ROOT, 'docs', 'principles'), path.join(PLUGIN_ROOT, 'rules'),
];
/**
 * The rules a text cites by their file (P-061, operator 2026-12-10: a cited rule opens with one click): an existing
 * Markdown file of the knowledge of the brain or of the principles and rules of the workflow, with its board link.
 * [] without a public address of the board.
 */
export function ruleLinks(text, { brainDir = null, url = boardUrl() } = {}) {
  if (!url) return [];
  const dirs = ruleDirs(brainDir);
  return mdPaths(text).filter(({ file }) => fs.existsSync(file) && dirs.some((d) => isInside(d, file)))
    .map(({ file, line }) => ({ file, line, link: boardLink(file, { line, url }) }));
}
