// keep: guarded
// Operator 2026-12-23: one ladder for reading a page (fetch, curl, browser). The risk: a request that goes on after 429,
// a captcha or a refusal gets the IP address of the machine blocked (Shoptet, 2026-12-15).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createLadder, createPace, curlOnce, decodeBody, htmlText, ladderLine } from '../scripts/web.mjs';
import { webStop } from '../scripts/site-session.mjs';

const PAGE = `<html><title>Nôž</title><body><h1>Nôž</h1><p>${'Popis noža s cenou. '.repeat(20)}</p></body></html>`;
const SHELL = '<html><title>App</title><body><div id="root"></div><script src="/a.js"></script></body></html>';
const BLOCK = '<html><iframe src="/_Incapsula_Resource?x"></iframe>Request unsuccessful. Incapsula incident ID: 1</html>';
const CF_BLOCK = `<!DOCTYPE html><head>\n<title>Attention Required! | Cloudflare</title></head><body>Sorry, you have been blocked${' '.repeat(5000)}</body>`;
const ans = (status, body = '', headers = {}) => ({ status, headers: new Headers({ 'content-type': 'text/html', ...headers }), body: Buffer.from(body) });
const seen = (r) => ({ ...r, html: String(r.body), text: htmlText(String(r.body)) });
/** A ladder over given answers: { fetch, curl, browser } are functions of the address; calls lists what was sent. */
function ladder(answers, policy = {}, opts = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'web-ladder-'));
  const calls = [];
  const steps = Object.fromEntries(['fetch', 'curl', 'browser'].map((s) => [s, async (u) => { calls.push(`${s} ${u}`); const a = answers[s]?.(u); if (!a) throw new Error(`no ${s}`); if (a instanceof Error) throw a; return s === 'browser' ? seen(a) : a; }]));
  return { root, calls, get: createLadder({ root, policy, steps, ...(opts.extra ? { ...opts, extra: opts.extra.map((x) => ({ name: x.name, run: async (u) => { calls.push(`${x.name} ${u}`); return x.run(u); } })) } : opts), pace: createPace({ root, gapMs: 0, jitterMs: 1 }) }).get, used: () => calls.map((c) => c.split(' ')[0]).join(' ') };
}
const U = 'https://www.maker.example/p';

test('the first step that brings the page ends the climb; a block page with 200 and a challenge go on', async () => {
  const a = ladder({ fetch: () => ans(200, PAGE) });
  assert.match((await a.get(U)).text, /Popis noža/); assert.equal(a.used(), 'fetch');
  const b = ladder({ fetch: () => ans(200, BLOCK), curl: () => ans(403, '', { 'cf-mitigated': 'challenge' }), browser: () => ans(200, PAGE) });
  assert.equal((await b.get(U)).step, 'browser'); assert.equal(b.used(), 'fetch curl browser');
  assert.equal(webStop(b.root, 'maker.example'), null);
  // Operator 2026-12-29: the block page of Cloudflare (403, over 5000 characters) ended the climb at fetch.
  const c = ladder({ fetch: () => ans(403, CF_BLOCK), curl: () => ans(403, CF_BLOCK), browser: () => ans(200, PAGE) });
  assert.equal((await c.get(U)).step, 'browser');
});

test('a curl that got a refusal page hands the agent the command of the ladder; an API, a device and the ladder do not', () => {
  const line = (cmd, out) => ladderLine(cmd, out, 'site.mjs');
  assert.match(line(`curl -sL "${U}" -o x.html; python3 text.py`, '403\n\nAttention Required! | Cloudflare\nPlease enable cookies.'), /site\.mjs get https:\/\/www\.maker\.example\/p ;/);
  assert.match(line(`wget -qO- ${U}`, '<title>Just a moment...</title>'), /by the ladder/);
  for (const [cmd, out] of [[`curl -s ${U}`, '{"error":{"code":403}}'], ['curl -s http://localhost:8080/', CF_BLOCK], [`node site.mjs get ${U} # not curl`, CF_BLOCK], ['cat page.html', CF_BLOCK]]) assert.equal(line(cmd, out), null, cmd);
});

test('a page without text, or without the expected text, goes to the browser and skips curl', async () => {
  const a = ladder({ fetch: () => ans(200, SHELL), browser: () => ans(200, PAGE) });
  assert.equal((await a.get(U)).step, 'browser'); assert.equal(a.used(), 'fetch browser');
  const b = ladder({ fetch: () => ans(200, PAGE), browser: () => ans(200, PAGE) });
  assert.match((await b.get(U, { expect: 'EAN' })).missing, /EAN/); assert.equal(b.used(), 'fetch browser');
});

test('429, 503 and a captcha stop the site: no next step and no further request, also not of another run', async () => {
  for (const [first, hours] of [[ans(429, ''), 1], [ans(503, '', { 'retry-after': '7200' }), 2], [ans(200, '<html><div class="g-recaptcha"></div></html>'), 24], [ans(302, '', { location: '/captcha.php' }), 24]]) {
    const l = ladder({ fetch: () => first, curl: () => ans(200, PAGE), browser: () => ans(200, PAGE) });
    await assert.rejects(l.get(U), /stopped until/);
    const st = JSON.parse(fs.readFileSync(path.join(l.root, 'local', 'web-tempo', 'maker.example.json'), 'utf8'));
    assert.ok(Math.abs(st.blockedUntil - Date.now() - hours * 3600000) < 10000, first.status);
    await assert.rejects(l.get(U), /no request was sent/); assert.equal(l.used(), 'fetch');
  }
});

test('a plain refusal of the site is its answer; a refused browser stops the site', async () => {
  for (const code of [401, 403, 404]) { const l = ladder({ fetch: () => ans(code, 'no'), curl: () => ans(200, PAGE) }); await assert.rejects(l.get(U), new RegExp(`HTTP ${code}`)); assert.equal(l.used(), 'fetch'); }
  const l = ladder({ fetch: () => ans(200, BLOCK), curl: () => ans(200, BLOCK), browser: () => ans(200, BLOCK) });
  await assert.rejects(l.get(U), /browser: the site refuses/); assert.match(webStop(l.root, 'maker.example'), /last step/);
});

test('the entry step of a site skips the lighter ones, also for a subdomain; blocked sends nothing, also after a redirect', async () => {
  const policy = { web: { entry: { 'maker.example': { step: 'browser', why: 'x' }, 'off.example': { step: 'blocked', why: 'operator' } } } };
  const a = ladder({ browser: () => ans(200, PAGE) }, policy);
  await a.get('https://store.maker.example/p'); assert.equal(a.used(), 'browser');
  const b = ladder({ fetch: () => ans(302, '', { location: 'https://off.example/' }) }, policy);
  await assert.rejects(b.get('https://off.example/'), /takes no request/); assert.equal(b.used(), '');
  await assert.rejects(b.get('https://else.example/'), /takes no request/); assert.equal(b.used(), 'fetch');
});

test('pace: the requests of one site go one at a time with the pause', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'web-pace-'));
  let t = 1e12; let open = 0; const at = [];
  const pace = createPace({ root, now: () => t, sleep: async (ms) => { t += ms; }, gapMs: 1000, jitterMs: 1 });
  await Promise.all([1, 2, 3].map(() => pace.send(U, async () => { assert.equal(open++, 0); at.push(t); await null; open--; })));
  assert.deepEqual(at.map((x) => x - at[0]), [0, 1000, 2000]);
});

test('curl reads status, headers and a windows-1250 body', async () => {
  const s = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=windows-1250' }); r.end(Buffer.from([0x9e, 0x9a])); });
  await new Promise((r) => { s.listen(0, '127.0.0.1', r); });
  try { const r = await curlOnce(`http://127.0.0.1:${s.address().port}/`); assert.equal(r.status, 200); assert.equal(decodeBody(r.body, r.headers.get('content-type')), 'žš'); } finally { s.close(); }
});

test('a refused step is not sent again for the next page of the site', async () => {
  const l = ladder({ fetch: () => ans(200, BLOCK), curl: () => ans(200, BLOCK), browser: () => ans(200, PAGE) });
  await l.get(U); await l.get(`${U}2`); assert.equal(l.used(), 'fetch curl browser browser');
});

test('a domain skill: an own last step, going on after a stop, a window for the challenge; a blocked site stays blocked', async () => {
  const tunnel = { name: 'tunnel', run: () => ans(200, PAGE) };
  const a = ladder({ fetch: () => ans(429), browser: () => ans(200, BLOCK) }, {}, { extra: [tunnel], pastStop: true });
  assert.equal((await a.get(U)).step, 'tunnel'); assert.equal(a.used(), 'fetch browser tunnel');
  let n = 0;
  const b = ladder({ browser: () => (n++ ? ans(200, PAGE) : ans(200, BLOCK)) }, { web: { entry: { 'maker.example': { step: 'browser', why: 'x' } } } }, { onChallenge: async () => true });
  assert.equal((await b.get(U)).step, 'browser'); assert.equal(n, 2);
  const c = ladder({}, {}, { extra: [tunnel], pastStop: true });
  fs.mkdirSync(path.join(c.root, 'local', 'prihlasenie'), { recursive: true });
  fs.writeFileSync(path.join(c.root, 'local', 'prihlasenie', 'x-blok.json'), JSON.stringify({ at: 1, until: Date.now() + 1e6, domains: ['maker.example'], reason: 'r' }));
  await assert.rejects(c.get(U), /blocked/); assert.equal(c.used(), '');
});
