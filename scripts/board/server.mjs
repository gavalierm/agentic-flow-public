// Brain board, the server of the page (bin/board.mjs): one page and its data on 127.0.0.1.
//   - read only, with four exceptions: no request writes a brain or sends mail. POST /api/share makes or ends the link of
//     one file (share.mjs, operator 2026-12-31). POST /api/start starts a thread for a topic
//     that has none, POST /api/discard gives the topic's thread the operator's instruction to cancel it (operator
//     2026-12-10, one click instead of a prompt to copy), POST /api/notes starts a thread that processes notes (operator
//     2026-12-15): the topic or notes come from the board's own state, the folder from its record, the message is fixed;
//     the token comes only in a header, so another site that the cookie would serve cannot send it;
//   - every request carries the token of the board (`k`, or the cookie the page set): the machine has more users and a
//     port of 127.0.0.1 is open to all of them, the token is in a file only the owner reads (boardFile, mode 0600). The
//     exceptions are a page made for the operator, its address carries a signature made with the token (page.mjs), and a
//     file the operator shared, its address carries a token of its own (share.mjs);
//   - the page names no path: a record is opened by its `ref` and the board maps the ref to the file (state.mjs refs); a
//     link to a cited rule names a file, and the board opens it only when it is the file of a ref (state.mjs refOf);
//   - the pull of the brains (pull.mjs) is the one change of a brain the server makes: every PULL_MS while a page asks,
//     the session-start pull under the brain lock, so the board shows the work of the other machines of a shared brain;
//   - cost (P-079): the server has no timer of its own for the data. A page somebody sees asks for the state (app.js),
//     and its ask is what looks at the brains (one stat a brain), at the threads of T3 and at the disk: no page, no read
//     (operator 2026-12-07). The asks of several pages are one queue: see `refresh`.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { PLUGIN_ROOT, machineCacheDir, readJson, realPathLoose } from '../util.mjs';
import { sameMachine, brainPolicy } from '../config.mjs';
import { defaultRepoName } from '../target.mjs';
import { createBoard, brainRepos } from './state.mjs';
import { BOARD_PORT, BOARD_HOST, boardFile, boardConfig, writeBoardConfig, pagePath, pageRequest, pageSig, PAGE_FILE_RE, boardUrl } from './link.mjs';
import { pageAnswer } from './page.mjs';
import { shareToken, sendShare, shareRefusal, REFUSED, personalData, createShare, revokeShare, activeShares, shareLink, opensOutside } from './share.mjs';
import { createThreads } from './threads.mjs';
import { SCAN_SHAPE } from './scan.mjs';
import { anyTopicRecord } from '../topic-files.mjs';
import { isValidId } from '../keys.mjs';

// The machine file of the board and its links are in link.mjs (light, the hook reads it); the commands import them from here.
export { BOARD_PORT, BOARD_HOST, boardFile, boardConfig, writeBoardConfig };

/** The shortest time between two looks at the brains, the cycle of the T3 threads, the age after which the disk is scanned again. */
const REFRESH_MIN_MS = 1000;
const THREADS_MS = 180_000;
const SCAN_MS = 30 * 60_000;
/** The cycle of the pull of the brains (one fetch a brain, in a process at low priority): the cycle of the threads of T3. */
const PULL_MS = THREADS_MS;
const HEARTBEAT_MS = 25_000;
/** A record longer than this is cut in the page (a handover with a pasted log). */
const TEXT_MAX = 256 * 1024;
const PAGE_DIR = path.join(PLUGIN_ROOT, 'templates', 'board');
/** Parts of the page in the order they load. One file a concern, the server joins them: the page asks for nothing else. */
const PAGE_JS = ['util.js', 'parts.js', 'model.js', 'viz.js', 'views.js', 'app.js'];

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
  const board = createBoard({ root, env, pageHref: (file) => pagePath(file, token) });
  const clients = new Set();
  let scan = readJson(scanFile(env), null);
  let scanning = false;
  let lastThreads = 0;
  let lastPull = 0;
  let pulling = false;
  let timers = [];

  const send = (event, data) => { for (const res of clients) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
  // The threads of T3 to read: the ones that hold a topic on this machine. A thread of another machine is in the T3 of
  // that machine; asking this T3 for it cost ~0.6 s of CLI a thread at every start of the server (52 threads, ~10 s
  // before the page showed "Pre teba", operator 2026-12-10).
  const held = () => board.state().topics.filter((t) => t.holder?.thread && sameMachine(t.holder.machine, env)).map((t) => t.holder.thread);
  /**
   * The project of T3 a brain works in is the root of its domain (operator 2026-12-21, one project a domain); a domain
   * that is not moved yet has projects in the folders of the brain and the repos.
   * The colours of T3 for the page: { project id of T3: name } of the threads, and by place { `b:<brain>`: name,
   * `p:<brain>/<repo>`: name } of the project of T3 in the folder of the brain or of the repo. The page gets no path.
   */
  const colors = () => {
    const out = { ...(threads.colors?.() || {}) };
    const roots = threads.roots?.() || {};
    for (const b of board.brains()) {
      const own = (b.domainRoot && roots[path.resolve(b.domainRoot)]) || roots[path.resolve(b.dir)];
      if (own) out[`b:${b.name}`] = own;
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
    const child = spawn(process.execPath, [path.join(PLUGIN_ROOT, 'scripts', 'board', 'scan.mjs'), ...(board.root ? ['--root', board.root] : [])], { windowsHide: true, env, stdio: ['ignore', 'pipe', 'ignore'] });
    child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    child.on('error', () => { scanning = false; });
    child.on('close', () => {
      scanning = false;
      try { scan = JSON.parse(out); } catch { return; }
      try { fs.mkdirSync(path.dirname(scanFile(env)), { recursive: true }); fs.writeFileSync(scanFile(env), out); } catch { /* the cache is a convenience */ }
      send('scan', versions());
    });
  };
  // The pull runs in its own process (brainPull is synchronous); what it took in shows at once, not at the next ask.
  const runPull = () => {
    if (pulling) return;
    pulling = true;
    lastPull = Date.now();
    const dirs = board.brains().map((b) => b.dir);
    if (!dirs.length) { pulling = false; return; }
    const child = spawn(process.execPath, [path.join(PLUGIN_ROOT, 'scripts', 'board', 'pull.mjs'), ...dirs], { windowsHide: true, env, stdio: ['ignore', 'ignore', 'ignore'] });
    child.on('error', () => { pulling = false; });
    child.on('close', () => { pulling = false; if (board.refresh()) send('state', versions()); });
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
    if (now - lastPull > PULL_MS) runPull();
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

  /**
   * The two writes of the page, POST {key} with the token in a header; neither writes a brain, the flow of the thread does:
   *   - /api/start: the thread of the topic `key`. A held topic gets the thread of its holder, a free one a new
   *     thread in the project of the topic (the repo of the domain, else the brain), its first turn `Zaber tému <id>`
   *     (operator 2026-12-10: "when the thread exists it opens it, when it does not it starts it");
   *   - /api/discard: the operator does not tend the topic (operator 2026-12-10, "skartovať"): the holder thread gets the
   *     instruction as its next turn, a free topic a new thread that takes it first. The thread cancels it with
   *     `done --topic --cancel` (spec 5.4: the holder cancels, on the operator's instruction; a turn the operator sent is one).
   * A holder of this machine that T3 no longer has, or that is archived, is gone: T3 refuses a message to an archived thread
   * (2026-12-11) and its app opens none (operator 2026-12-15: "I clicked and nothing opened"). A new thread takes the topic
   * over first, the click being the operator's explicit instruction (P-037).
   * One write a topic and kind: a second click gets the first answer (`sent`), until the topic leaves the board.
   */
  const sent = new Map();
  /**
   * The folders a new thread of a brain may start in, in order: T3 starts a thread only in one of its projects, and the
   * brain of a domain is none (2026-12-15: the board answered "no project of the brain in T3"). The root of the domain (the
   * one project of a domain, operator 2026-12-21); in a domain that is not moved yet T3 refuses it: the repo of the topic,
   * the default repo of the domain, the brain (an agent brain is a project), then the repos of the domain, the one with
   * the most open topics first.
   */
  const threadDirs = (b, project) => {
    if (!b) return [];
    const repos = brainRepos(b);
    const dirOf = (name) => (name ? repos.find((r) => r.name === name)?.dir : null);
    const use = new Map();
    for (const t of board.state().topics) if (t.brain === b.name && t.project) use.set(t.project, (use.get(t.project) || 0) + 1);
    const rest = [...repos].sort((x, y) => (use.get(y.name) || 0) - (use.get(x.name) || 0)).map((r) => r.dir);
    return [...new Set([b.domainRoot, dirOf(project), dirOf(defaultRepoName(brainPolicy(b.dir).policy)), b.dir, ...rest].filter(Boolean))];
  };
  /** A new thread in the first folder T3 takes (threadDirs), `message` its first turn; null when T3 took none. */
  const startIn = async (dirs, message) => {
    for (const dir of dirs) { const made = await threads.start?.(dir, message); if (made) return made; }
    return null;
  };
  const discardText = (id) => `Pokyn operátora (brain board): tému ${id} skartuj, nebudem sa jej venovať. Zruš ju bez triáže a zlúčenia: done --topic --cancel --topic-id ${id}.`;
  const once = (k, write) => {
    if (!sent.has(k)) sent.set(k, write());
    return sent.get(k).then((r) => { if (!r) sent.delete(k); return r; });
  };
  /** The JSON body of a write of the page, given to `then` once the token in the header is the board's. */
  const postBody = (req, res, then) => {
    if (!tokenOk(req.headers['x-board-k'], token)) { plain(res, 403, 'brain board: no token\n'); return; }
    let raw = '';
    req.setEncoding('utf8').on('data', (d) => { raw += d; if (raw.length > 4096) req.destroy(); });
    req.on('end', () => { let body = {}; try { body = JSON.parse(raw) || {}; } catch { /* an empty body: answered by `then` */ } then(body); });
  };
  const topicPost = (kind) => (req, res) => {
    postBody(req, res, async (body) => {
      const key = String(body.key || '');
      board.refresh();
      const t = board.state().topics.find((x) => x.key === key && !x.main);
      if (!t) { json(req, res, { ok: false, why: 'Téma nie je na boarde.' }); return; }
      const prompt = kind === 'discard' ? discardText(t.id) : `Zaber tému ${t.id}`;
      const holder = t.holder?.thread ? String(t.holder.thread) : null;
      if (holder && !sameMachine(t.holder.machine, env)) { json(req, res, { ok: false, prompt, why: `Vlákno témy je na stroji ${t.holder.machine || 'iný stroj'}: otvor ho tam.` }); return; }
      const th = holder ? await threads.get?.(holder) : null;
      const gone = holder && (!th?.link || th.archived);
      if (holder && !gone) {
        if (kind === 'start') { json(req, res, { ok: true, id: holder, link: th.link, app: th.app }); return; }
        const r = await once(`discard:${key}`, () => threads.send?.(holder, prompt) ?? Promise.resolve(null));
        json(req, res, r ? { ok: true, sent: true, ...r, prompt } : { ok: false, prompt, link: th.link, app: th.app, why: 'Vlákno pokyn neprijalo.' });
        return;
      }
      const b = board.brains().find((x) => x.name === t.brain);
      const take = gone
        ? `Pokyn operátora (brain board): tému ${t.id} drží vlákno ${holder}, ktoré je ${th ? 'archivované' : 'v T3 preč'}. Prevezmi ju: topic.mjs claim ${t.id} --force --operator-approved.`
        : `Zaber tému ${t.id}`;
      const first = kind === 'discard' ? `${gone ? take : `${take}.`} ${prompt}` : take;
      const made = await once(`start:${key}`, () => startIn(threadDirs(b, t.project), first));
      json(req, res, made ? { ok: true, ...made, prompt: first } : { ok: false, prompt: first, project: t.project || t.domain, why: 'T3 vlákno nezaložil: projekt témy v T3 nie je.' });
    });
  };
  /**
   * /api/notes, POST {brain, channel, topic}: the operator orders the processing of the open notes of one topic of a
   * channel (operator 2026-12-15: "I do not know how to work with it"; save.mjs note: processing is only on the operator's
   * order). A new thread in the brain gets the order as its first turn, the ids of the notes in it. No request orders a
   * whole channel (operator 2026-12-15: "process all is a dangerous button"): `topic` is required, '' for no topic.
   */
  const notesText = (channel, ids) => `Pokyn operátora (brain board): spracuj zápisky ${ids.join(', ')} kanála ${channel}. `
    + `Prečítaj ich (save.mjs note ${channel} --list), každý vyrieš a uzavri: save.mjs note ${channel} <id> --state processed|rejected --reason "…".`;
  const notesPost = (req, res) => postBody(req, res, async (body) => {
    const brain = String(body.brain || ''), channel = String(body.channel || ''), topic = typeof body.topic === 'string' ? body.topic : null;
    if (topic === null) { json(req, res, { ok: false, why: 'Pokyn platí pre zápisky jednej témy.' }); return; }
    board.refresh();
    const notes = board.state().notes.filter((n) => n.brain === brain && n.channel === channel && n.state === 'open' && (n.topic || '') === topic);
    if (!notes.length) { json(req, res, { ok: false, why: 'Žiadny otvorený zápisok v tomto výbere.' }); return; }
    const prompt = notesText(channel, notes.map((n) => n.id));
    const b = board.brains().find((x) => x.name === brain);
    const made = await once(`notes:${brain}/${channel}/${topic}`, () => startIn(threadDirs(b, (topic && board.state().topics.find((t) => t.brain === brain && t.id === topic)?.project) || null), prompt));
    json(req, res, made ? { ok: true, ...made, prompt } : { ok: false, prompt, project: notes[0].domain, why: 'T3 vlákno nezaložil: projekt brainu v T3 nie je.' });
  });
  const where = { get brains() { return board.brains(); }, repos: brainRepos };
  /** The live shares for the page: { id, link, until } and the thing on the board it is, `page` (its address) or `ref`. */
  const shares = () => activeShares(env).map((r) => ({ id: r.id, link: shareLink(r, env), until: r.until, ...(PAGE_FILE_RE.test(r.file) ? { page: pagePath(r.file, token) } : { ref: board.refOf(r.file) }) }));
  /**
   * /api/share, POST {page} | {ref} | {revoke: <id>}: the click of the operator shares the page or the record by a link, or
   * ends the link (share.mjs). The page is named by its signed address, the record by its ref, never by a path.
   */
  const sharePost = (req, res) => postBody(req, res, async (body) => {
    if (body.revoke) { json(req, res, { ok: !!revokeShare(String(body.revoke), env), shares: shares() }); return; }
    const page = body.page ? pageRequest(String(body.page)) : null;
    const named = page ? (tokenOk(page.sig, pageSig(page.file, token)) ? page.file : null) : body.ref ? board.file(String(body.ref)) : null;
    const file = named && realPathLoose(named);
    const no = !file ? REFUSED.gone : !boardUrl(env) ? 'board nemá verejnú adresu (board.mjs public https://…)' : REFUSED[shareRefusal(file, where)];
    if (no) { json(req, res, { ok: false, why: `Nedá sa zdieľať: ${no}.` }); return; }
    const rec = createShare(file, { by: 'board', env });
    json(req, res, { ok: true, id: rec.id, link: shareLink(rec, env), until: rec.until, open: await opensOutside(rec, env), personal: personalData(file), shares: shares() });
  });
  const POSTS = { '/api/start': topicPost('start'), '/api/discard': topicPost('discard'), '/api/notes': notesPost, '/api/share': sharePost };

  const handle = (req, res) => {
    let url;
    try { url = new URL(req.url, 'http://board.local'); } catch { plain(res, 400, 'bad request\n'); return; }
    if (req.method === 'POST' && POSTS[url.pathname]) { POSTS[url.pathname](req, res); return; }
    if (req.method !== 'GET') { plain(res, 405, 'the board is read only\n'); return; }
    const shared = shareToken(url.pathname);
    if (shared !== null) { sendShare(res, shared, where, { env, range: req.headers.range }); return; }
    const page = pageRequest(url.pathname);
    // A page address with the signature of another page (an agent wrote it by hand, Alice 2026-12-23: 403 twice): the
    // browser with the cookie of the board holds the token, which signs any page, so it goes to the signed address and
    // gets nothing it could not open already; without the cookie the address stays refused.
    if (page && page.sig !== pageSig(page.file, token) && PAGE_FILE_RE.test(page.file) && tokenOk(cookieToken(req), token)) { res.writeHead(302, { location: pagePath(page.file, token), 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }); res.end(); return; }
    if (page) { const a = pageAnswer(page, { token, same: tokenOk, brains: board.brains(), repos: brainRepos }); res.writeHead(a.code, a.headers); res.end(a.body); return; }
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
    if (route === '/api/shares') { json(req, res, { shares: shares() }); return; }
    if (route === '/api/scan') {
      if (url.searchParams.get('run') === '1' || scanDue()) runScan();
      json(req, res, { scanning, scan });
      return;
    }
    if (route === '/api/text') {
      // A link to a cited rule names its file (link.mjs): it opens only as the file of a ref the board lists.
      const named = url.searchParams.get('file');
      if (named !== null) board.refresh();
      const ref = named !== null ? board.refOf(String(named)) || '' : String(url.searchParams.get('ref') || '');
      const file = ref ? board.file(ref) : null;
      if (!file) { plain(res, 404, 'no such record\n'); return; }
      let text;
      try { text = fs.readFileSync(file, 'utf8'); } catch { plain(res, 404, 'the record is gone\n'); return; }
      json(req, res, { ref, text: text.length > TEXT_MAX ? text.slice(0, TEXT_MAX) : text, cut: text.length > TEXT_MAX });
      return;
    }
    if (route === '/api/prompt') {
      // The first prompt of a topic (topic.mjs topicPrompt, operator 2026-12-16), also of a closed one: asked when a detail shows it.
      const b = board.brains().find((x) => x.name === url.searchParams.get('brain'));
      const id = String(url.searchParams.get('topic') || '');
      const found = b && isValidId(id) ? anyTopicRecord(b.dir, id) : null;
      json(req, res, { prompt: found?.topic?.prompt || null, closed: !!found?.closed, found: !!found });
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
