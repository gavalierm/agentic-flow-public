// Login to a web account with a kept session (operator 2026-12-15, P-018, workflow:login): a skill script that signs in
// with a password goes through ensureSiteSession, not its own POST. Measured 2026-12-15: a supplier module of a domain
// skill kept its login only in the memory of one HTTP client, so every run signed in again and two products at once
// signed in twice (the second login swapped the CSRF token of the first: HTTP 403); five threads sent about 25 logins in
// 20 minutes and Shoptet blocked the IP address of the machine for all its shops. The text skill workflow:login said
// "log in once" a day before; nothing enforced it, so the flow gives the code and save skill refuses a login without it.
// - the session (cookies) of a site is in <main copy of the project>/local/tajomstva/<domain>-session.json (600);
//   each process loads it and checks it with one request (check);
// - a new login only when it does not hold, under the lock of the domain (between processes, threads and topic copies);
//   after the lock the session is loaded and checked again: when another process signed in meanwhile, no login is sent;
// - in one process one login per domain at a time (shared promise: two HTTP clients of one run do not both sign in);
// - limits per domain: LOGIN_GAP_MS between attempts, LOGIN_MAX_PER_HOUR per hour; a failed login stops logins on the
//   domain for LOGIN_FAIL_STOP_MS; nothing retries by itself, the stop goes to the operator;
// - a block page of the site (guard option block.match): no request to the domains of the block for block.ms.
// State: <main copy>/local/prihlasenie/<domain>.json (attempts), <domain>.lock, <block name>-blok.json.
import fs from 'node:fs';
import path from 'node:path';
import { mainCheckout, resolveProject } from './config.mjs';
import { tryLock } from './lock.mjs';
import { readJson, writeJson } from './util.mjs';

export const LOGIN_GAP_MS = 10 * 60 * 1000;
export const LOGIN_MAX_PER_HOUR = 3;
export const LOGIN_FAIL_STOP_MS = 24 * 3600 * 1000;
export const BLOCK_STOP_MS = 24 * 3600 * 1000;
export const LOCK_WAIT_MS = 5 * 60 * 1000;

/** A refusal of the guard: the script stops and reports it to the operator; it does not run again or sign in another way. */
export class LoginStopError extends Error {
  constructor(message) { super(message); this.loginStop = true; }
}

export const bareDomain = (host) => String(host ?? '').toLowerCase().replace(/^www\./, '');
export const domainOfUrl = (url) => bareDomain(new URL(url).hostname);
/** The main copy of the project: a topic copy (worktree) has no local/ of its own. */
export const projectRoot = (dir = resolveProject()) => mainCheckout(dir);
export const loginDir = (root) => path.join(root, 'local', 'prihlasenie');
export const sessionFile = (root, domain) => path.join(root, 'local', 'tajomstva', `${bareDomain(domain)}-session.json`);

/** A secret file (the session signs in as the password does): created 600 before any content goes in. */
function writeSecret(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  try { fs.writeFileSync(file, '', { mode: 0o600, flag: 'wx' }); } catch (err) { if (err.code !== 'EEXIST') throw err; }
  writeJson(file, data);
}

const read = (file) => { try { return readJson(file, null); } catch { return null; } };
const when = (t) => new Date(t).toLocaleString('sk-SK');
const script = () => path.basename(process.argv[1] ?? '') || 'node';
const sleepMs = (ms) => new Promise((r) => { setTimeout(r, ms); });

/**
 * The guard of the logins of one project. block: { name, domains, match(url) -> bool, ms } for a site that answers too many
 * logins with a block page (Shoptet: a redirect to we-have-registered-a-login-attack-...); null for none.
 */
export function createLoginGuard({ root = projectRoot(), block = null, now = Date.now, sleep = sleepMs, lockWaitMs = LOCK_WAIT_MS } = {}) {
  const dir = loginDir(root);
  const stateFile = (d) => path.join(dir, `${bareDomain(d)}.json`);
  const blockFile = block ? path.join(dir, `${block.name}-blok.json`) : null;
  const rel = (f) => path.relative(root, f);
  const guard = {
    root,
    block,
    state: (d) => read(stateFile(d)) ?? { attempts: [] },
    /** The block record while it lasts, else null. */
    blocked() { const b = blockFile && read(blockFile); return b && b.until > now() ? b : null; },
    /** Why no request may go to the domain now (a block of the site), or null. */
    blockedReason(domain) {
      const b = guard.blocked();
      if (!b || !b.domains?.includes(bareDomain(domain))) return null;
      return `${block.name}: the site blocked the IP address of this machine (${b.reason}, ${when(b.at)}); no request goes to ${b.domains.join(', ')} until ${when(b.until)} (${rel(blockFile)}); the operator settles the block with the site, the script repeats nothing`;
    },
    /** Notes a block page: from now on no request to the domains of the block for block.ms. */
    recordBlock({ domain, reason }) {
      if (!blockFile) return;
      const old = guard.blocked();
      const domains = [...new Set([...(block.domains ?? []).map(bareDomain), ...(old?.domains ?? []), bareDomain(domain)])];
      writeJson(blockFile, { at: old?.at ?? now(), until: now() + (block.ms ?? BLOCK_STOP_MS), domains, reason, script: script() });
    },
    /** Why a new login must not be sent now, or null (one may go). */
    loginRefusal(domain) {
      const d = bareDomain(domain);
      const b = guard.blockedReason(d);
      if (b) return b;
      const st = guard.state(d);
      const t = now();
      const note = rel(stateFile(d));
      if ((st.stopUntil ?? 0) > t) return `login to ${d} is stopped until ${when(st.stopUntil)} (${st.reason}); no new login, report it to the operator (${note})`;
      const tries = (st.attempts ?? []).map((a) => a.at).filter(Number.isFinite);
      const last = Math.max(0, ...tries);
      if (t - last < LOGIN_GAP_MS) return `the last login to ${d} was at ${when(last)} (less than ${LOGIN_GAP_MS / 60000} min ago) and the session does not hold after it: no repeated login, report it to the operator (${note})`;
      if (tries.filter((a) => t - a < 3600 * 1000).length >= LOGIN_MAX_PER_HOUR) return `${LOGIN_MAX_PER_HOUR} logins to ${d} in the last hour: no further one (${note})`;
      return null;
    },
    recordLogin(domain, ok, why = '') {
      const d = bareDomain(domain);
      const st = guard.state(d);
      const t = now();
      st.attempts = [...(st.attempts ?? []).filter((a) => t - a.at < 24 * 3600 * 1000), { at: t, ok, script: script(), pid: process.pid, ...(why ? { note: why } : {}) }];
      if (!ok) { st.stopUntil = t + LOGIN_FAIL_STOP_MS; st.reason = `failed login ${when(t)}${why ? `: ${why}` : ''}`; }
      writeJson(stateFile(d), st);
    },
    /** fn runs under the lock of the domain (between processes); waits at most lockWaitMs; the lock of a dead holder is taken over. */
    async withLoginLock(domain, fn) {
      const lock = path.join(dir, `${bareDomain(domain)}.lock`);
      const until = now() + lockWaitMs;
      let release = tryLock(lock, { staleMs: lockWaitMs });
      while (!release) {
        if (now() >= until) throw new LoginStopError(`the login lock of ${bareDomain(domain)} is held longer than ${Math.round(lockWaitMs / 60000)} min (${rel(lock)}); no login was sent`);
        await sleep(300);
        release = tryLock(lock, { staleMs: lockWaitMs });
      }
      try { return await fn(); } finally { release(); }
    },
  };
  return guard;
}

// Tests (node --test, a *.test.mjs run directly) get no default guard, so a test does not write local/ of the project;
// a test of the guard passes its own (createLoginGuard with a temporary root).
const testRun = () => Boolean(process.env.NODE_TEST_CONTEXT) || /\.test\.m?js$/i.test(process.argv[1] ?? '');
const guards = new Map();
let runRoot = null; // asked once per process (git): a skill passes defaultGuard() as the default of several functions
/** The guard of the project of this run (one per root and block), or null in a test run. */
export function defaultGuard(opts = {}) {
  if (testRun()) return null;
  const root = opts.root ?? (runRoot ??= projectRoot());
  const key = `${root}\0${opts.block?.name ?? ''}`;
  if (!guards.has(key)) guards.set(key, createLoginGuard({ ...opts, root }));
  return guards.get(key);
}

// Stops of a site (report-d319d39a, 2026-12-15): after Shoptet blocked the IP address an agent sent about 15 own requests
// (curl, fetch, a check script) to the blocked domains. The hook refuses a command with an address of a stopped domain;
// these read the stops. A stop is a record local/web-tempo/<domain>.json with blockedUntil and reason (written by the pace
// of a domain skill at 429, 503 or a captcha) or a block of the login guard (local/prihlasenie/<name>-blok.json).
export const tempoFile = (root, domain) => path.join(root, 'local', 'web-tempo', `${bareDomain(domain)}.json`);
const blockFiles = (root) => { try { return fs.readdirSync(loginDir(root)).filter((f) => f.endsWith('-blok.json')).map((f) => path.join(loginDir(root), f)); } catch { return []; } };

/** The stops of the sites of a project: [{ domain, until, reason, kind: 'stop' | 'block' }] (bin/site.mjs status). */
export function webStops(root, now = Date.now()) {
  const out = [];
  const dir = path.dirname(tempoFile(root, 'x'));
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { /* no stop yet */ }
  for (const f of files) { const st = read(path.join(dir, f)); if ((st?.blockedUntil ?? 0) > now) out.push({ domain: f.slice(0, -5), until: st.blockedUntil, reason: st.reason, kind: 'stop' }); }
  for (const f of blockFiles(root)) { const b = read(f); if (b && b.until > now) for (const d of b.domains ?? []) out.push({ domain: d, until: b.until, reason: `${path.basename(f, '-blok.json')}: ${b.reason}`, kind: 'block' }); }
  return out;
}

/** Why no request may go to the domain now (a stop or a block of the site), or null. */
export function webStop(root, domain, now = Date.now()) {
  const d = bareDomain(domain);
  const st = read(tempoFile(root, d));
  if ((st?.blockedUntil ?? 0) > now) return `${d} is stopped until ${when(st.blockedUntil)} (${st.reason})`;
  for (const f of blockFiles(root)) {
    const b = read(f);
    if (b && b.until > now && b.domains?.includes(d)) return `the site blocked the IP address of this machine for ${b.domains.join(', ')} (${b.reason}, ${when(b.at)}) until ${when(b.until)}`;
  }
  return null;
}

const REDIRECT = new Set([301, 302, 303, 307, 308]);

/**
 * fetch with cookies kept per site (bare domain) that follows redirects itself, so the cookie of a 302 answer to the
 * login is not lost (workflow:login). With a guard that has a block: no request to a blocked domain, and a redirect to the
 * block page notes the block and stops (LoginStopError). cookies(host) / setCookies(host, obj) serve ensureSiteSession.
 */
export function cookieClient({ fetchFn = globalThis.fetch, guard = null, maxRedirects = 10 } = {}) {
  const jar = new Map();
  const site = (host) => bareDomain(String(host).replace(/:\d+$/, '')); // cookies do not differ by port
  const cookies = (host) => ({ ...(jar.get(site(host)) ?? {}) });
  const setCookies = (host, obj) => { jar.set(site(host), { ...(jar.get(site(host)) ?? {}), ...obj }); };
  const take = (host, res) => {
    const cur = cookies(host);
    for (const line of res.headers.getSetCookie?.() ?? []) {
      const [pair, ...attrs] = line.split(';');
      const i = pair.indexOf('=');
      if (i < 1) continue;
      const name = pair.slice(0, i).trim();
      const gone = attrs.some((a) => /^\s*max-age\s*=\s*(0|-\d+)\s*$/i.test(a) || ((m) => m && Date.parse(m[1]) < Date.now())(/^\s*expires\s*=(.*)$/i.exec(a)));
      if (gone) delete cur[name]; else cur[name] = pair.slice(i + 1).trim();
    }
    jar.set(site(host), cur);
  };
  const stopAt = (url) => {
    if (!guard?.block) return;
    const why = guard.blockedReason(domainOfUrl(url));
    if (why) throw new LoginStopError(why);
  };
  async function request(url, init = {}) {
    let u = new URL(url);
    let opts = { ...init, redirect: 'manual' };
    for (let hop = 0; ; hop++) {
      stopAt(u.href);
      const headers = new Headers(opts.headers ?? {});
      const jarHeader = Object.entries(cookies(u.hostname)).map(([k, v]) => `${k}=${v}`).join('; ');
      if (jarHeader) headers.set('cookie', jarHeader);
      const res = await fetchFn(u.href, { ...opts, headers });
      take(u.hostname, res);
      const loc = res.headers.get('location');
      const next = loc ? new URL(loc, u) : null;
      if (next && guard?.block?.match?.(next.href)) {
        guard.recordBlock({ domain: domainOfUrl(u.href), reason: `redirect to ${next.href}` });
        throw new LoginStopError(guard.blockedReason(domainOfUrl(u.href)) ?? `${guard.block.name}: block page ${next.href}`);
      }
      if (init.redirect === 'manual' || !REDIRECT.has(res.status) || !next || hop >= maxRedirects) return res;
      if (res.status === 303 || ([301, 302].includes(res.status) && !['GET', 'HEAD', undefined].includes(opts.method?.toUpperCase()))) opts = { ...opts, method: 'GET', body: undefined };
      u = next;
    }
  }
  return { fetch: request, cookies, setCookies };
}

// One login per HTTP client and domain (the client checks once), and one per project and domain in the process.
const perClient = new WeakMap();
const inflight = new Map();

/**
 * The session of a site for the HTTP client `http` ({ cookies(host), setCookies(host, obj) }: cookieClient or a client
 * of the skill). check(): is the client signed in (one request to a page behind the login). login(attempt): sends the
 * login without checking it and sets attempt.sent = true just before it sends. Returns { login: true|false }.
 * A failed run is not repeated in the process: the next caller gets the same error.
 */
export function ensureSiteSession(http, url, { check, login, guard = defaultGuard(), what = 'login', now = Date.now } = {}) {
  const d = domainOfUrl(url);
  let m = perClient.get(http);
  if (!m) { m = new Map(); perClient.set(http, m); }
  if (!m.has(d)) m.set(d, siteSession(http, url, d, { check, login, guard, what, now }));
  return m.get(d);
}

async function siteSession(http, url, d, { check, login, guard, what, now }) {
  const host = new URL(url).host;
  const file = guard ? sessionFile(guard.root, d) : null;
  const load = () => { const s = file && read(file); if (!s?.cookies) return null; http.setCookies(s.host ?? host, s.cookies); return s.savedAt ?? 0; };
  const persist = () => { if (file) writeSecret(file, { host, savedAt: now(), cookies: http.cookies(host) }); };
  if (guard) { const b = guard.blockedReason(d); if (b) throw new LoginStopError(`${what}: ${b}`); }
  const seen = load();
  if (seen !== null && await check()) { persist(); return { login: false }; }
  const once = async () => {
    const attempt = { sent: false }; // an error before the login was sent (network, a missing token) is no attempt
    try { await login(attempt); } catch (err) { if (attempt.sent) guard?.recordLogin(d, false, String(err.message).slice(0, 200)); throw err; }
    const ok = await check();
    guard?.recordLogin(d, ok, ok ? '' : 'after the login the account page does not show a signed-in user');
    if (!ok) throw new Error(`${what} failed: after the login the account page does not show a signed-in user (check the credentials); no further login ${guard ? `for ${LOGIN_FAIL_STOP_MS / 3600000} h` : ''}`.trim());
    persist();
    return { login: true };
  };
  if (!guard) return once();
  const key = `${guard.root}\0${d}`;
  // Another client of this process signs in now: wait for it and take its session.
  while (inflight.has(key)) {
    await inflight.get(key).catch(() => {});
    const again = load();
    if (again !== null && again !== seen && await check()) { persist(); return { login: false, fromOther: true }; }
  }
  const run = guard.withLoginLock(d, async () => {
    const again = load();
    if (again !== null && again !== seen && await check()) { persist(); return { login: false, fromOther: true }; } // another process signed in meanwhile
    const refusal = guard.loginRefusal(d);
    if (refusal) throw new LoginStopError(`${what}: ${refusal}`);
    return once();
  });
  inflight.set(key, run);
  try { return await run; } finally { inflight.delete(key); }
}
