// Brain board, its machine file and its links: light (no server, no reader of brains), so the PreToolUse hook can make a
// link to the board on each dialog without loading the page code (P-079).
//   - the file `board.json` (mode 0600) keeps the port, the token, the pid of the running server, the public address
//     (`url`: the board behind a tunnel, set by `board.mjs public <url>`) and `lan` (`board.mjs lan on`: the board also
//     answers on the addresses of the machine in its local network); a write keeps the keys it does not name;
//   - a link names a file the page opens by its path (`#s=file:<path>[:<line>]`): the server opens it only when the path
//     is the file of a record it lists (state.mjs refOf), so the link gives nothing the board does not show already.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { PLUGIN_ROOT, machineConfigDir, readJson, isInside } from '../util.mjs';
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
