// Reading a web page by one ladder (operator 2026-12-23): fetch -> curl -> browser with a profile
// of the site, from the lightest step to the heaviest. The code climbs, not the agent: an agent skipped steps or repeated
// a step the site had refused, and each try was a turn.
// - the next step runs when the site does not take this tool (a challenge or block page, also one sent with HTTP 200
//   and about 200 bytes), when the connection fails, and when the page came without its content (built by JavaScript);
// - no next step: 429 and 503 stop the site for STOP_MS (or Retry-After), a captcha for BLOCK_MS and only a person solves
//   it; a plain refusal (401, 403 without a challenge, 404...) is the answer of the site, it is not worked around;
// - of a site only its ENTRY step is kept (policy web.entry of the brain: the same on each machine); what passed in a run
//   is not written down. A step the site refused is not sent again for BLOCK_MS (each page of a batch would repeat it);
// - one request at a time per site with a pause of GAP_MS to GAP_MS + JITTER_MS, also between processes. State and stops:
//   local/web-tempo/<domain>.json (site-session.mjs webStop; the hook refuses a command to a stopped site).
import path from 'node:path';
import { spawn } from 'node:child_process';
import { bareDomain, domainOfUrl, tempoFile, webStop, webStops } from './site-session.mjs';
import { escapeRe, readJson, writeJson } from './util.mjs';
import { withLock } from './lock.mjs';

export const LADDER = ['fetch', 'curl', 'browser'];
export const ENTRY_STEPS = [...LADDER, 'blocked'];
export const GAP_MS = 1000;
export const JITTER_MS = 1000;
export const STOP_MS = 3600 * 1000;
export const BLOCK_MS = 24 * 3600 * 1000;
export const CHALLENGE_WAIT_MS = 30000;
const TIMEOUT_MS = 45000;
const MAX_REDIRECTS = 10;
const THIN_TEXT = 200; // visible characters of a page that is only the shell of an application
const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const sleepMs = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** An address of this machine or network (a preview, a dev server): no pace and no stop. */
export function isLocalUrl(url) {
  let u; try { u = new URL(url); } catch { return false; }
  if (!/^https?:$/.test(u.protocol)) return true;
  const h = u.hostname;
  return !h.includes('.') || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) || /\.(local|localhost|internal|test)$/.test(h);
}

/** The entry of a site: its own domain, else the nearest parent (estore.maker.com -> maker.com). { domain, step, why } or null. */
export function entryOf(policy, url) {
  const map = policy?.web?.entry ?? {};
  for (let d = domainOfUrl(url); d.includes('.'); d = d.slice(d.indexOf('.') + 1)) if (map[d]) return { domain: d, ...map[d] };
  return null;
}

// What a page says about the tool (texts measured on sites of manufacturers, 2026-12).
const CLOUDFLARE_BLOCK = 'Attention Required! | Cloudflare';
/** A block that no wait lifts (a challenge settles by itself in a browser). */
const isFinalBlock = (html) => new RegExp(`<title>\\s*${escapeRe(CLOUDFLARE_BLOCK)}`, 'i').test(html);
export const isBlockPage = (html) => (html.length < 5000 && /_Incapsula_Resource|Incapsula incident ID/i.test(html)) || isFinalBlock(html);
export const isChallengePage = (html) => /<title>\s*Just a moment|cf_chl_opt/i.test(html);
export const isCaptchaPage = (html) => html.length < 5000 && (/<title>[^<]*(captcha|verify you are human|security check)/i.test(html) || /g-recaptcha|recaptcha\/api\.js|hcaptcha\.com|cf-turnstile|verify you are human/i.test(html));
const isCaptchaUrl = (u) => /captcha|are-you-human|verify-human|bot-?check/i.test(String(u ?? ''));

export function retryAfterMs(value, now = Date.now()) {
  const v = String(value ?? '').trim();
  if (/^\d+$/.test(v)) return Number(v) * 1000;
  const t = Date.parse(v);
  return Number.isFinite(t) ? Math.max(0, t - now) : 0;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unescapeHtml = (s) => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) => {
  if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? m;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
});
/** The readable text of an HTML page: the title, then the body with a line per block. */
export function htmlText(html) {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '';
  const body = html.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(head|script|style|noscript|template|svg)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/\s+/g, ' ').replace(/<\/t[dh]\s*>/gi, '\t').replace(/<(br|\/?(p|div|li|ul|ol|tr|table|h[1-6]|section|article|header|footer|main|nav|dt|dd|option))\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, '');
  const lines = unescapeHtml(body).split('\n').map((l) => l.replace(/[^\S\t]+/g, ' ').trim()).filter(Boolean);
  return `${unescapeHtml(title).replace(/\s+/g, ' ').trim()}\n\n${lines.join('\n')}`;
}

/** Bytes to text by the charset of the header, else of <meta>, else UTF-8. */
export function decodeBody(buf, type = '') {
  const label = (/charset=["']?([\w-]+)/i.exec(type) || /<meta[^>]+charset=["']?([\w-]+)/i.exec(buf.subarray(0, 2048).toString('latin1')) || [])[1] || 'utf-8';
  try { return new TextDecoder(label).decode(buf); } catch { return buf.toString('utf8'); }
}

/** One GET without redirects, by fetch: { status, headers, body }. */
async function fetchOnce(url, { timeoutMs = TIMEOUT_MS } = {}) {
  const r = await fetch(url, { redirect: 'manual', headers: { 'user-agent': USER_AGENT }, signal: AbortSignal.timeout(timeoutMs) });
  return { status: r.status, headers: r.headers, body: Buffer.from(await r.arrayBuffer()) };
}

/** One GET without redirects, by curl (another TLS stack than Node: a site that refuses the one may take the other). */
export function curlOnce(url, { timeoutMs = TIMEOUT_MS } = {}) {
  const args = ['-sS', '--compressed', '--proto', '=http,https', '-D', '-', '--max-time', String(Math.ceil(timeoutMs / 1000)), '-H', `user-agent: ${USER_AGENT}`, '--', url];
  return new Promise((resolve, reject) => {
    const p = spawn('curl', args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const out = []; const err = [];
    p.stdout.on('data', (d) => out.push(d)); p.stderr.on('data', (d) => err.push(d));
    p.on('error', reject);
    p.on('close', (code) => {
      if (code !== 0) { reject(new Error(Buffer.concat(err).toString().trim() || `curl ${code}`)); return; }
      let buf = Buffer.concat(out); let status = 0; let headers = new Headers();
      while (buf.subarray(0, 5).toString('latin1') === 'HTTP/') { // also the block of a 1xx answer or a proxy
        const end = buf.indexOf('\r\n\r\n');
        if (end < 0) break;
        const [first, ...lines] = buf.subarray(0, end).toString('latin1').split('\r\n');
        status = Number(first.split(' ')[1]); headers = new Headers();
        for (const l of lines) { const i = l.indexOf(':'); if (i > 0) headers.append(l.slice(0, i).trim(), l.slice(i + 1).trim()); }
        buf = buf.subarray(end + 4);
      }
      if (status) resolve({ status, headers, body: buf }); else reject(new Error('curl: an answer without HTTP headers'));
    });
  });
}

/** One page in a tab of the browser: waits for a challenge the page settles by itself. { status, headers, html, text }. */
export async function browserVisit(browser, url, { wait = null, timeoutMs = TIMEOUT_MS } = {}) {
  const page = await browser.newPage();
  try {
    // After a challenge the page of the site comes as a second document: the status is the one of the last document.
    let last = null;
    page.on('response', (r) => { try { if (r.request().isNavigationRequest() && r.frame() === page.mainFrame()) last = r; } catch { /* a closed frame */ } });
    const first = await page.goto(url, { waitUntil: 'networkidle2', timeout: timeoutMs });
    let html = await page.content();
    if (!isFinalBlock(html) && (isChallengePage(html) || isBlockPage(html))) {
      await page.waitForNavigation({ waitUntil: 'networkidle2', timeout: CHALLENGE_WAIT_MS }).catch(() => null);
      html = await page.content();
    }
    const res = last ?? first;
    const status = res?.status() ?? 200;
    if (wait && status < 400) { await page.waitForSelector(wait, { timeout: timeoutMs }); html = await page.content(); }
    const text = await page.evaluate(() => `${document.title}\n\n${document.body ? document.body.innerText : ''}`);
    return { status, headers: new Headers({ 'content-type': 'text/html; charset=utf-8', 'retry-after': res?.headers()?.['retry-after'] ?? '' }), html, text, url: page.url() };
  } finally { await page.close().catch(() => {}); }
}

/**
 * Operator 2026-12-29 ("ako je možné, že keď ťa blokuje, si nepoužil rebrík?"): a curl or wget of the agent brought a page
 * that refuses the tool. The line gives the command of the ladder, or null. Only these pages: a bare 403 is mostly an API,
 * a device or the agent's own site (45 of 64 refusals in three weeks). The output may be the page or its text.
 */
export function ladderLine(command, output, script) {
  if (!/\b(?:curl|wget)\b/.test(command) || /\bsite\.mjs\b/.test(command)) return null;
  const url = /https?:\/\/[^\s"'`;|&)<>]+/.exec(command)?.[0];
  if (!url || isLocalUrl(url) || !(output.includes(CLOUDFLARE_BLOCK) || /^\s*Just a moment\.\.\./m.test(output) || isChallengePage(output) || isBlockPage(output))) return null;
  return `the site refused curl, not the page: read it by the ladder (fetch, curl, browser), one command: node ${script} get ${url.includes('$') ? '<url>' : url} ; when it is refused too, take another public source, do not ask the operator for what is public (workflow:browser)`;
}

/** Why this answer stops the site ({ ms, reason }), or null. */
export function stopOf(r, now = Date.now()) {
  if (r.status === 429 || r.status === 503) {
    if (r.html && isCaptchaPage(r.html)) return { ms: BLOCK_MS, reason: 'a page with a captcha' };
    return { ms: Math.min(BLOCK_MS, Math.max(STOP_MS, retryAfterMs(r.headers.get('retry-after'), now))), reason: `HTTP ${r.status}: too many requests or an overloaded server` };
  }
  if (r.status >= 300 && r.status < 400 && isCaptchaUrl(r.headers.get('location'))) return { ms: BLOCK_MS, reason: 'a redirect to a captcha' };
  if (r.html && !isChallengePage(r.html) && isCaptchaPage(r.html)) return { ms: BLOCK_MS, reason: 'a page with a captcha' };
  return null;
}

/** The site refuses this tool, not the visitor. */
export const refusesTool = (r) => /challenge/i.test(r.headers.get('cf-mitigated') || '') || Boolean(r.html && (isChallengePage(r.html) || isBlockPage(r.html)));

/**
 * The pace of the sites of one project: one request at a time per site, a pause, the stops. Serial by intent (a site takes
 * parallel requests for an attack); different sites run beside each other.
 */
export function createPace({ root, now = Date.now, sleep = sleepMs, gapMs = GAP_MS, jitterMs = JITTER_MS } = {}) {
  const queues = new Map();
  const file = (d) => tempoFile(root, d);
  // Read and write of the shared state under a lock: two processes would otherwise take the same slot.
  const update = (d, change) => withLock(`${file(d)}.lock`, { waitMs: 5000, staleMs: 30000 }, () => { const st = readJson(file(d), {}) ?? {}; const res = change(st); writeJson(file(d), st); return res; });
  // A lane (d@step) has a pace and stops of its own (another IP address, a domain that goes on after a stop); a block of
  // the whole site by the login guard holds for each lane.
  const refuse = (d) => { const [site, lane] = d.split('@'); const block = lane && webStops(root, now()).find((s) => s.kind === 'block' && s.domain === site); const why = block ? `${site} is blocked (${block.reason})` : webStop(root, d, now()); if (why) throw Object.assign(new Error(`${why}; no request was sent`), { siteStop: true, final: Boolean(block) }); };
  const one = async (d, go) => {
    refuse(d);
    const slot = update(d, (st) => { st.last = Math.max(now(), (st.last ?? 0) + gapMs + Math.floor(Math.random() * jitterMs)); return st.last; });
    if (slot > now()) { await sleep(slot - now()); refuse(d); } // stopped by another process while this one waited
    try { return await go(); } finally { update(d, (st) => { st.last = Math.max(st.last ?? 0, now()); }); }
  };
  const key = (url, lane) => `${domainOfUrl(url)}${lane ? `@${lane}` : ''}`;
  return {
    send(url, go, lane = null) {
      if (isLocalUrl(url)) return go();
      const d = key(url, lane);
      const next = (queues.get(d) ?? Promise.resolve()).then(() => one(d, go));
      queues.set(d, next.catch(() => {}));
      return next;
    },
    /** The site refused this step (not the visitor): the step is left out for BLOCK_MS, the site is not stopped. */
    refuse(url, step) { if (!isLocalUrl(url)) update(domainOfUrl(url), (st) => { st.refused = { ...st.refused, [step]: now() + BLOCK_MS }; }); },
    refused: (url, step) => !isLocalUrl(url) && (readJson(file(domainOfUrl(url)), {})?.refused?.[step] ?? 0) > now(),
    stop(url, { ms, reason }, lane = null) { if (!isLocalUrl(url)) update(key(url, lane), (st) => { st.blockedUntil = now() + ms; st.reason = reason; st.url = url; }); },
  };
}

const isHtml = (r) => /html/i.test(r.headers.get('content-type') || '');
const has = (text, expect) => text.toLowerCase().includes(expect.toLowerCase());

/**
 * A client of the ladder. browser(domain, fn): runs fn with a started browser of the site's profile. steps: replacements
 * of the steps (tests). get(url, { expect }) returns { step, status, url, type, body (bytes) | html, text, tried } or
 * throws an Error whose message names what each step met. For a domain skill with a decision of its operator:
 * extra: steps after the browser, [{ name, run(url) -> { status, headers, body } }], each in its own lane of the pace;
 * pastStop: after 429, 503 or a captcha the next step still runs (curl shares the stop of fetch, the browser has a lane);
 * onChallenge(url): a person settles the challenge of the browser step in a window; true = the page is read once more.
 */
export function createLadder({ root, policy = {}, browser, pace = createPace({ root }), steps = {}, extra = [], pastStop = false, onChallenge = null } = {}) {
  const order = [...LADDER, ...extra.map((x) => x.name)];
  const laneOf = (step) => (!LADDER.includes(step) || (pastStop && step === 'browser') ? step : null);
  const tools = {
    fetch: (u) => fetchOnce(u),
    curl: (u) => curlOnce(u),
    browser: (u) => browser(entryOf(policy, u)?.domain ?? domainOfUrl(u), (b) => browserVisit(b, u)),
    ...Object.fromEntries(extra.map((x) => [x.name, x.run])),
    ...steps,
  };
  // One step: its redirects one by one, so each hop has the pace, the entry "blocked" and the stops of its own site.
  const walk = async (step, start) => {
    let u = start;
    for (let hop = 0; ; hop++) {
      const at = entryOf(policy, u);
      if (at?.step === 'blocked') throw Object.assign(new Error(`${at.domain} takes no request (web.entry: ${at.why})`), { final: true });
      const r = await pace.send(u, () => tools[step](u), laneOf(step));
      if (r.html === undefined && isHtml(r)) { r.html = decodeBody(r.body, r.headers.get('content-type')); }
      const stop = stopOf(r);
      if (stop) { pace.stop(u, stop, laneOf(step)); throw Object.assign(new Error(`${bareDomain(new URL(u).hostname)}: ${stop.reason}; the site is stopped until ${new Date(Date.now() + stop.ms).toLocaleString('sk-SK')}`), { siteStop: true }); }
      const loc = r.status >= 300 && r.status < 400 && r.headers.get('location');
      if (!loc) return { ...r, url: r.url ?? u };
      if (hop >= MAX_REDIRECTS) throw Object.assign(new Error('too many redirects'), { final: true });
      const next = new URL(loc, u);
      if (!/^https?:$/.test(next.protocol)) throw Object.assign(new Error(`a redirect to ${next.protocol}`), { final: true });
      u = next.href;
    }
  };
  async function get(url, { expect = null } = {}) {
    const entry = entryOf(policy, url);
    const tried = [];
    let thin = null; // a page that came, but without its content
    const from = Math.max(0, order.indexOf(entry?.step ?? 'fetch'));
    for (let i = from; i < order.length; i++) {
      const step = order[i];
      if (pace.refused(url, step)) { tried.push(`${step}: the site refused this tool in the last 24 h, not sent`); continue; }
      let r;
      try { r = await walk(step, url); } catch (err) {
        const why = err.cause?.code || String(err.message).split('\n')[0];
        // No name in DNS and no server on the port: another tool meets the same.
        if ((err.siteStop && !pastStop) || err.final || /ENOTFOUND|ECONNREFUSED/.test(why)) throw new Error([...tried, `${step}: ${why}`].join(' | '));
        tried.push(`${step}: ${why}`); continue;
      }
      if (step === 'browser' && onChallenge && refusesTool(r) && await onChallenge(url)) { try { r = await walk(step, url); } catch (err) { tried.push(`${step}: ${err.message}`); if (!pastStop || err.final) throw new Error(tried.join(' | ')); continue; } }
      if (refusesTool(r)) {
        tried.push(`${step}: the site refuses this tool`);
        if (step === order.at(-1)) pace.stop(url, { ms: BLOCK_MS, reason: 'the site refuses the last step of the ladder' }, laneOf(step)); else pace.refuse(url, step);
        continue;
      }
      if (r.status >= 400) throw new Error([...tried, `${step}: HTTP ${r.status} is the answer of the site`].join(' | '));
      const done = { step, status: r.status, url: r.url, type: r.headers.get('content-type') || '', body: r.body, html: r.html, text: r.html === undefined ? null : r.text ?? htmlText(r.html), tried };
      if (done.html === undefined) return done; // a file: an image, PDF, JSON
      const missing = expect && !has(done.text, expect) ? `"${expect}" is not on the page` : !expect && order.indexOf(step) < order.indexOf('browser') && done.text.length < THIN_TEXT && /<script\b/i.test(done.html) ? 'the page has no text without JavaScript' : null;
      if (!missing) return done;
      tried.push(`${step}: ${missing}`);
      thin = { ...done, missing };
      if (step === 'fetch') i = order.indexOf('browser') - 1; // curl brings the same page
    }
    if (thin) return thin;
    throw new Error(tried.join(' | '));
  }
  return { get };
}
