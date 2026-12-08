// Brain board, the server of the page (bin/board.mjs): one page and its data on 127.0.0.1.
//   - read only: no request writes a brain, starts a thread or sends mail;
//   - every request carries the token of the board (`k`, or the cookie the page set): the machine has more users and a
//     port of 127.0.0.1 is open to all of them, the token is in a file only the owner reads (boardFile, mode 0600);
//   - the page names no path: a record is opened by its `ref` and the board maps the ref to the file (state.mjs refs);
//   - cost (P-079): the server has no timer of its own for the data. A page somebody sees asks for the state (app.js),
//     and its ask is what looks at the brains (one stat a brain), at the threads of T3 and at the disk: no page, no read
//     (operator 2026-12-07). The asks of several pages are one queue: see `refresh`.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { PLUGIN_ROOT, machineConfigDir, machineCacheDir, readJson } from '../util.mjs';
import { createBoard, brainRepos } from './state.mjs';
import { createThreads } from './threads.mjs';
import { SCAN_SHAPE } from './scan.mjs';

export const BOARD_PORT = 3791;
export const BOARD_HOST = '127.0.0.1';
/** The shortest time between two looks at the brains, the cycle of the T3 threads, the age after which the disk is scanned again. */
const REFRESH_MIN_MS = 1000;
const THREADS_MS = 180_000;
const SCAN_MS = 30 * 60_000;
const HEARTBEAT_MS = 25_000;
/** A record longer than this is cut in the page (a handover with a pasted log). */
const TEXT_MAX = 256 * 1024;
const PAGE_DIR = path.join(PLUGIN_ROOT, 'templates', 'board');
/** Parts of the page in the order they load. One file a concern, the server joins them: the page asks for nothing else. */
const PAGE_JS = ['util.js', 'parts.js', 'model.js', 'viz.js', 'views.js', 'app.js'];

export const boardFile = (env = process.env) => path.join(machineConfigDir(env), 'board.json');
/** Port, token and pid of the board of this user: { port, token, pid }. The token stays over restarts, so a saved link works. */
export function boardConfig(env = process.env) {
  const have = readJson(boardFile(env), null) || {};
  return { port: Number(have.port) || BOARD_PORT, token: typeof have.token === 'string' && have.token.length >= 32 ? have.token : crypto.randomBytes(24).toString('hex'), pid: Number(have.pid) || null };
}
export function writeBoardConfig(cfg, env = process.env) {
  const file = boardFile(env);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(cfg, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(file, 0o600);
}

/** True when `given` is the token (compared in constant time). */
export function tokenOk(given, token) {
  const a = Buffer.from(String(given ?? ''));
  const b = Buffer.from(String(token));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/**
 * The token of a browser that opened the link once: `brain.<domain>` behind a tunnel opens with no `k` in the address.
 * Lax, not Strict: the login page of the tunnel redirects to the board from another site. The requests are GET and
 * read only, and no other site reads their answer (no CORS header), so the cookie gives another site nothing.
 */
const COOKIE = 'board_k';
const COOKIE_AGE_S = 365 * 86400;
const cookieToken = (req) => /(?:^|;\s*)board_k=([^;]+)/.exec(String(req.headers.cookie || ''))?.[1] ?? null;

const inline = (v) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, '');

/** The page as one document: its style and scripts inlined, `boot` given to it as window.BOARD. */
export function boardPage(boot) {
  const read = (name) => fs.readFileSync(path.join(PAGE_DIR, name), 'utf8');
  return read('index.html')
    .replace('/*BOARD_CSS*/', () => read('board.css'))
    .replace('/*BOARD_JS*/', () => PAGE_JS.map(read).join('\n').replace(/<\/script/gi, '<\\/script'))
    .replace('/*BOARD_BOOT*/', () => `window.BOARD=${inline(boot)};`);
}

const scanFile = (env) => path.join(machineCacheDir(env), 'board-scan.json');

/**
 * The server: `listen()` resolves with the port, `close()` stops it, `snapshot()` is the page with the state inside
 * (no server needed to read it). `handle(req, res)` is the request handler (tests call it without a socket).
 */
export function createBoardServer({ root = null, env = process.env, token, port = BOARD_PORT, host = BOARD_HOST, threads = createThreads({ env, cacheFile: path.join(machineCacheDir(env), 'board-threads.json') }) } = {}) {
  const board = createBoard({ root, env });
  const clients = new Set();
  let scan = readJson(scanFile(env), null);
  let scanning = false;
  let lastThreads = 0;
  let timers = [];

  const send = (event, data) => { for (const res of clients) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  const held = () => board.state().topics.map((t) => t.holder?.thread).filter(Boolean);
  /**
   * The colours of T3 for the page: { project id of T3: name } of the threads, and by place { `b:<brain>`: name,
   * `p:<brain>/<repo>`: name } of the project of T3 in the folder of the brain or of the repo. The page gets no path.
   */
  const colors = () => {
    const out = { ...(threads.colors?.() || {}) };
    const roots = threads.roots?.() || {};
    for (const b of board.brains()) {
      if (roots[path.resolve(b.dir)]) out[`b:${b.name}`] = roots[path.resolve(b.dir)];
      for (const r of brainRepos(b)) if (roots[path.resolve(r.dir)]) out[`p:${b.name}/${r.name}`] = roots[path.resolve(r.dir)];
    }
    return out;
  };
  const versions = () => ({ state: board.version(), threads: threads.version(), scan: scan?.at || null });

  // The scan walks every file of every brain: its own process at low priority, never in this loop (scan.mjs).
  const runScan = () => {
    if (scanning) return;
    scanning = true;
    let out = '';
    const child = spawn(process.execPath, [path.join(PLUGIN_ROOT, 'scripts', 'board', 'scan.mjs'), ...(board.root ? ['--root', board.root] : [])], { env, stdio: ['ignore', 'pipe', 'ignore'] });
    child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    child.on('error', () => { scanning = false; });
    child.on('close', () => {
      scanning = false;
      try { scan = JSON.parse(out); } catch { return; }
      try { fs.mkdirSync(path.dirname(scanFile(env)), { recursive: true }); fs.writeFileSync(scanFile(env), out); } catch { /* the cache is a convenience */ }
      send('scan', versions());
    });
  };
  const scanDue = () => !scan?.at || scan.shape !== SCAN_SHAPE || Date.now() - Date.parse(scan.at) > SCAN_MS;
  const runThreads = async () => {
    lastThreads = Date.now();
    if (await threads.refresh(held())) send('threads', versions());
  };
  /**
   * The look at the data a page asked for. The asks are one queue of one place: the look at the brains is synchronous,
   * so two never run at a time (no race), and an ask that comes inside REFRESH_MIN_MS of the last look starts none
   * (two pages, or one page that asks too often, cost one look). The slow parts keep one run each (the T3 cycle by
   * its time, the scan by `scanning`). What a look finds goes to every open page by the stream.
   */
  let lastRefresh = 0;
  const refresh = () => {
    const now = Date.now();
    if (now - lastRefresh < REFRESH_MIN_MS) return;
    lastRefresh = now;
    if (board.refresh()) send('state', versions());
    if (now - lastThreads > THREADS_MS) runThreads();
    if (scanDue()) runScan();
  };

  const json = (req, res, body, { etag = null } = {}) => {
    const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
    if (etag) {
      headers.etag = `"${etag}"`;
      if (req.headers['if-none-match'] === headers.etag) { res.writeHead(304, headers); res.end(); return; }
    }
    const raw = Buffer.from(JSON.stringify(body));
    if (raw.length > 2048 && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) { headers['content-encoding'] = 'gzip'; res.writeHead(200, headers); res.end(zlib.gzipSync(raw, { level: 5 })); return; }
    res.writeHead(200, headers);
    res.end(raw);
  };
  const plain = (res, code, text) => { res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(text); };

  const handle = (req, res) => {
    let url;
    try { url = new URL(req.url, 'http://board.local'); } catch { plain(res, 400, 'bad request\n'); return; }
    if (req.method !== 'GET') { plain(res, 405, 'the board is read only\n'); return; }
    if (!tokenOk(url.searchParams.get('k') ?? cookieToken(req), token)) { plain(res, 403, 'brain board: open the link that `board.mjs url` prints\n'); return; }
    const route = url.pathname.replace(/\/+$/, '') || '/';
    if (route === '/') {
      board.refresh();
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
        'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'",
        'set-cookie': `${COOKIE}=${token}; Path=/; Max-Age=${COOKIE_AGE_S}; HttpOnly; SameSite=Lax${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`,
      });
      res.end(boardPage({ k: token, live: true }));
      return;
    }
    if (route === '/api/state') { refresh(); json(req, res, board.state(), { etag: board.version() }); return; }
    if (route === '/api/threads') { json(req, res, { version: threads.version(), enabled: threads.enabled, threads: threads.all(), colors: colors() }, { etag: `t${threads.version()}` }); return; }
    if (route === '/api/scan') {
      if (url.searchParams.get('run') === '1' || scanDue()) runScan();
      json(req, res, { scanning, scan });
      return;
    }
    if (route === '/api/text') {
      const ref = String(url.searchParams.get('ref') || '');
      const file = board.file(ref);
      if (!file) { plain(res, 404, 'no such record\n'); return; }
      let text;
      try { text = fs.readFileSync(file, 'utf8'); } catch { plain(res, 404, 'the record is gone\n'); return; }
      json(req, res, { ref, text: text.length > TEXT_MAX ? text.slice(0, TEXT_MAX) : text, cut: text.length > TEXT_MAX });
      return;
    }
    if (route === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no', connection: 'keep-alive' });
      res.write(`retry: 3000\nevent: hello\ndata: ${JSON.stringify(versions())}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      refresh();
      return;
    }
    plain(res, 404, 'not found\n');
  };

  const server = http.createServer(handle);
  return {
    board, handle,
    listen: () => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        timers = [setInterval(() => { for (const res of clients) res.write(': .\n\n'); }, HEARTBEAT_MS)];
        resolve(server.address().port);
      });
    }),
    close: () => new Promise((resolve) => { timers.forEach(clearInterval); for (const res of clients) res.end(); server.close(() => resolve()); server.closeAllConnections?.(); }),
    /** The page with the state, the threads and the scan inside: a file to read without the server (and to check the page). */
    snapshot: async ({ withThreads = true, withScan = true } = {}) => {
      board.refresh();
      if (withThreads) await threads.refresh(held());
      if (withScan && scanDue()) { const { scanMachine } = await import('./scan.mjs'); scan = scanMachine({ root: board.root, env }); }
      return boardPage({ live: false, state: board.state(), threads: threads.all(), colors: colors(), scan: withScan ? scan : null });
    },
  };
}
