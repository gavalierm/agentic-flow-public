// keep: guarded
// The login guard of the flow (scripts/site-session.mjs, operator 2026-12-15 after Shoptet blocked the IP of a machine):
// one login for concurrent clients and processes, the session reused by the next run, no repeated login, a stop after a
// failed one, nothing sent after a block page; save skill refuses a new script that sends a password without it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createLoginGuard, cookieClient, ensureSiteSession, sessionFile, LoginStopError } from '../scripts/site-session.mjs';
import { loginFindings } from '../scripts/skill-check.mjs';

const MOD = fileURLToPath(new URL('../scripts/site-session.mjs', import.meta.url));
const BLOCK = 'http://we-have-registered-a-login-attack-from-your-ip-address-please-contact-shoptet-support/';

// A site: /account answers 200 to a valid sid, else 302 to /login; POST /login with password=ok gives a new sid.
async function site() {
  const s = { logins: 0, requests: 0, sids: new Set(), block: false };
  const server = http.createServer((req, res) => {
    s.requests++;
    if (s.block) { res.writeHead(302, { location: BLOCK }); return res.end(); }
    const sid = /sid=(\w+)/.exec(req.headers.cookie ?? '')?.[1];
    if (req.url === '/account') {
      if (sid && s.sids.has(sid)) { res.writeHead(200); return res.end('signed in'); }
      res.writeHead(302, { location: '/login' }); return res.end();
    }
    if (req.url === '/login' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => { body += c; });
      return req.on('end', () => {
        s.logins++;
        if (!/password=ok/.test(body)) { res.writeHead(200); return res.end('wrong'); }
        const id = `s${s.logins}`; s.sids.add(id);
        res.writeHead(302, { location: '/account', 'set-cookie': `sid=${id}; Path=/; HttpOnly` }); return res.end();
      });
    }
    res.writeHead(200); return res.end('login form');
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  s.url = `http://127.0.0.1:${server.address().port}`;
  s.close = () => new Promise((r) => { server.close(r); });
  return s;
}

const hooks = (c, base, password = 'ok') => ({
  check: async () => (await (await c.fetch(`${base}/account`)).text()) === 'signed in',
  login: async (attempt) => { attempt.sent = true; await c.fetch(`${base}/login`, { method: 'POST', body: `email=a&password=${password}`, headers: { 'content-type': 'application/x-www-form-urlencoded' } }); },
});
const root = () => fs.mkdtempSync(path.join(os.tmpdir(), 'site-session-'));

test('one login for two clients and two processes; the next run reuses the session', async () => {
  const s = await site();
  try {
    const dir = root();
    const guard = createLoginGuard({ root: dir });
    const [a, b] = [cookieClient({ guard }), cookieClient({ guard })];
    const got = await Promise.all([ensureSiteSession(a, s.url, { ...hooks(a, s.url), guard }), ensureSiteSession(b, s.url, { ...hooks(b, s.url), guard })]);
    assert.equal(s.logins, 1);
    assert.deepEqual(got.map((g) => g.login).sort(), [false, true]);
    assert.equal(fs.statSync(sessionFile(dir, '127.0.0.1')).mode & 0o777, 0o600);
    // Two processes of a next run at once: the saved session holds, nobody signs in.
    s.sids.clear(); // the site ended the session: exactly one of the two processes may sign in (lock, then a check again)
    const guardFile = path.join(dir, 'local', 'prihlasenie', '127.0.0.1.json');
    fs.rmSync(guardFile); // the gap after the first login is the guard's own refusal; here the lock is under test
    const code = `const m = await import(${JSON.stringify(MOD)}); const g = m.createLoginGuard({ root: ${JSON.stringify(dir)} }); const c = m.cookieClient({ guard: g });
      const r = await m.ensureSiteSession(c, ${JSON.stringify(s.url)}, { guard: g, check: async () => (await (await c.fetch(${JSON.stringify(`${s.url}/account`)})).text()) === 'signed in',
        login: async (a) => { a.sent = true; await c.fetch(${JSON.stringify(`${s.url}/login`)}, { method: 'POST', body: 'password=ok' }); } }); console.log(JSON.stringify(r));`;
    const run = () => new Promise((resolve) => { const p = spawn(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, NODE_TEST_CONTEXT: '' } }); let out = ''; p.stdout.on('data', (d) => { out += d; }); p.on('close', () => resolve(out.trim())); });
    const outs = await Promise.all([run(), run()]);
    assert.equal(s.logins, 2, outs.join(' | '));
    assert.deepEqual(outs.map((o) => JSON.parse(o).login).sort(), [false, true]);
    const c = cookieClient({ guard });
    assert.deepEqual(await ensureSiteSession(c, s.url, { ...hooks(c, s.url), guard }), { login: false });
    assert.equal(s.logins, 2);
  } finally { await s.close(); }
});

test('no repeated login after a lost session, a failed login stops further ones', async () => {
  const s = await site();
  try {
    let t = Date.now();
    const guard = createLoginGuard({ root: root(), now: () => t });
    const a = cookieClient({ guard });
    await ensureSiteSession(a, s.url, { ...hooks(a, s.url), guard, now: () => t });
    s.sids.clear();
    const b = cookieClient({ guard });
    await assert.rejects(ensureSiteSession(b, s.url, { ...hooks(b, s.url), guard, now: () => t }), (e) => e instanceof LoginStopError && /no repeated login/.test(e.message));
    assert.equal(s.logins, 1);
    t += 11 * 60 * 1000;
    const c = cookieClient({ guard });
    await assert.rejects(ensureSiteSession(c, s.url, { ...hooks(c, s.url, 'bad'), guard, now: () => t }), /failed/);
    t += 11 * 60 * 1000;
    const d = cookieClient({ guard });
    await assert.rejects(ensureSiteSession(d, s.url, { ...hooks(d, s.url), guard, now: () => t }), (e) => e instanceof LoginStopError && /stopped until/.test(e.message));
    assert.equal(s.logins, 2);
  } finally { await s.close(); }
});

test('a block page stops every request to the domains of the block', async () => {
  const s = await site();
  try {
    const block = { name: 'shoptet', domains: ['example.test'], match: (u) => /we-have-registered-a-login-attack/.test(u) };
    const guard = createLoginGuard({ root: root(), block });
    const c = cookieClient({ guard });
    s.block = true;
    await assert.rejects(c.fetch(`${s.url}/account`), (e) => e instanceof LoginStopError && /blocked the IP address/.test(e.message));
    const sent = s.requests;
    await assert.rejects(cookieClient({ guard }).fetch(`${s.url}/account`), LoginStopError);
    assert.equal(s.requests, sent);
    assert.deepEqual(guard.blocked().domains.sort(), ['127.0.0.1', 'example.test']);
  } finally { await s.close(); }
});

test('save skill: a new script that sends a password needs the flow session, an old one gets a warning', () => {
  const dir = root();
  fs.writeFileSync(path.join(dir, 'old.mjs'), "await post('/login', { email, password: env.PASS });\n");
  fs.writeFileSync(path.join(dir, 'lib-login.mjs'), "const { ensureSiteSession } = await import(path.join(PLUGIN, 'scripts', 'site-session.mjs'));\n");
  const own = ['old.mjs', 'new.mjs', 'kept.mjs', 'jar.py'];
  const found = loginFindings(dir, own, {
    'new.mjs': "// sign in\nconst body = new URLSearchParams({ email, password: secret('X') });\n",
    'kept.mjs': "import { login } from './lib-login.mjs';\nawait login({ password: env.PASS });\n",
    'jar.py': "s = requests.Session(); s.cookies = http.cookiejar.MozillaCookieJar('local/tajomstva/x-cookies.txt')\ns.post(u, data={'password': p})\n",
  });
  assert.deepEqual(found.map(([level, m]) => `${level} ${m.split(':').slice(0, 2).join(':')}`), ['warn old.mjs:1', 'error new.mjs:2']);
});

test('hook: a Bash command with an address of a stopped or blocked domain is refused, another domain passes', async () => {
  const { webStopped } = await import('../hooks/pre-tool-use.mjs');
  const dir = root();
  const until = Date.now() + 3600 * 1000;
  fs.mkdirSync(path.join(dir, 'local', 'web-tempo'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'local', 'web-tempo', 'maker.example.json'), JSON.stringify({ blockedUntil: until, reason: 'a page with a captcha' }));
  createLoginGuard({ root: dir, block: { name: 'shoptet', domains: ['shop.example', 'b2b.example'] } }).recordBlock({ domain: 'b2b.example', reason: 'redirect to the block page' });
  const ctx = { projectDir: dir };
  assert.match(webStopped('curl -sI https://www.b2b.example/', ctx), /blocked the IP address .*no request goes there/);
  assert.match(webStopped("node -e \"fetch('https://maker.example/x')\"", ctx), /maker\.example is stopped/);
  assert.equal(webStopped('curl -s https://example.org/', ctx), null);
  assert.equal(webStopped('ls -la', ctx), null);
});
