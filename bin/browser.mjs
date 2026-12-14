#!/usr/bin/env node
// The browser of this machine for an agent: a page that needs JavaScript, a batch of pages, a form, a screenshot.
// One command is one model turn for the whole batch; the driver (puppeteer-core) and the browser are found here, so no
// agent installs puppeteer or playwright or downloads a second Chrome (scripts/browser.mjs).
//   --profile <service> (text, shot, run before the script, path): the browser keeps its login (cookies, storage) in
//       <project>/local/tajomstva/prehliadac/<service>/, so a site is logged in once, not on every run
//   browser.mjs text <url> [<url> ...] [--out <dir>] [--html] [--wait <css selector>]
//       the rendered text (--html: the rendered HTML) of each page, 4 pages at a time; --out writes one file per page
//       and prints "<url> -> <file> (<n> chars)", so a batch does not fill the context
//   browser.mjs shot <url> <file.png> [--full] [--width <px>] [--height <px>]
//   browser.mjs run [--profile <service>] <script.mjs> [args ...]
//       the script is `export default async ({ browser, page, puppeteer, args }) => result`; the browser is started
//       and closed here, a returned value is printed as JSON
//   browser.mjs path              the browser, the driver folder and its version, as JSON (for a tool of your own)
//   browser.mjs install-browser   only for a machine with no browser: downloads chrome-headless-shell (about 100 MB)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fail } from '../scripts/util.mjs';
import { mainCheckout, resolveProject } from '../scripts/config.mjs';
import { withLock, LockBusy } from '../scripts/lock.mjs';
import { DRIVER, browserDir, findBrowser, installBrowser, loadPuppeteer, pageFileName, profileDir, savedCookies, saveCookies } from '../scripts/browser.mjs';

const USAGE = 'usage: browser.mjs text <url> [<url> ...] [--out <dir>] [--html] [--wait <selector>] [--profile <service>] | shot <url> <file.png> [--full] [--width <px>] [--height <px>] [--profile <service>] | run [--profile <service>] <script.mjs> [args ...] | path [--profile <service>] | install-browser';
const [cmd, ...rest] = process.argv.slice(2);
const out = (s) => process.stdout.write(`${s}\n`);
const PARALLEL = 4;
const NAV = { waitUntil: 'networkidle2', timeout: 45000 };

/** Options with a value and flags out of the arguments; the rest stays in order. */
function parse(argv, valued, flags) {
  const opts = {}; const pos = [];
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i].startsWith('--') ? argv[i].slice(2) : null;
    if (k && valued.includes(k)) { if (argv[i + 1] === undefined) fail(`--${k} needs a value`); opts[k] = argv[i += 1]; } else if (k && flags.includes(k)) opts[k] = true; else if (k) fail(`unknown option --${k}\n${USAGE}`); else pos.push(argv[i]);
  }
  return { opts, pos };
}
const asUrl = (u) => (/^[a-z][a-z0-9+.-]*:/i.test(u) ? u : fs.existsSync(u) ? pathToFileURL(path.resolve(u)).href : `https://${u}`);

const profileOf = (name) => { try { return profileDir(mainCheckout(resolveProject()), name); } catch (err) { return fail(err.message); } };

// One run of a profile at a time (serial): chrome-headless-shell does not lock its profile, and two runs at once both
// wrote cookies.json, the later one over the login of the earlier (measured 2026-12-14). A run of a big batch takes minutes.
const PROFILE_LOCK = { waitMs: 15 * 60 * 1000, staleMs: 60 * 60 * 1000, sleepMs: 500, busy: (d, age) => `browser profile ${path.basename(d, '.lock')} is used by another run for ${Math.round(age / 1000)} s; run again when it ends` };

async function withBrowser(work, profile = null) {
  const dir = profile && profileOf(profile);
  if (!dir) return withProfile(work, null);
  try { return await withLock(`${dir}.lock`, PROFILE_LOCK, () => withProfile(work, dir)); } catch (err) { if (err instanceof LockBusy) fail(err.message); throw err; }
}

async function withProfile(work, dir) {
  let loaded;
  try { loaded = loadPuppeteer(); } catch (err) { fail(err.message); }
  const browser = await loaded.puppeteer.launch(dir ? { ...loaded.launchOptions, userDataDir: dir } : loaded.launchOptions);
  try {
    const kept = dir ? savedCookies(dir) : [];
    if (kept.length) await browser.setCookie(...kept);
    return await work(browser, loaded.puppeteer);
  } finally {
    // Saved also after a failed script: its login may have passed before the failure.
    if (dir) saveCookies(dir, await browser.cookies().catch(() => savedCookies(dir)));
    await browser.close().catch(() => {});
  }
}

async function text(argv) {
  const { opts, pos } = parse(argv, ['out', 'wait', 'profile'], ['html']);
  if (!pos.length) fail(USAGE);
  if (opts.out) fs.mkdirSync(opts.out, { recursive: true });
  const urls = pos.map(asUrl);
  const results = new Array(urls.length);
  await withBrowser(async (browser) => {
    // Pages are independent (own tab, own file by index), so they load in parallel; the output is printed after, in order.
    let next = 0;
    const worker = async () => {
      for (let i = next++; i < urls.length; i = next++) {
        const page = await browser.newPage();
        try {
          await page.goto(urls[i], NAV);
          if (opts.wait) await page.waitForSelector(opts.wait, { timeout: NAV.timeout });
          const body = opts.html ? await page.content() : await page.evaluate(() => `${document.title}\n\n${document.body ? document.body.innerText : ''}`);
          results[i] = { body };
        } catch (err) { results[i] = { error: String(err.message).split('\n')[0] }; } finally { await page.close().catch(() => {}); }
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, urls.length) }, worker));
  }, opts.profile);
  let failed = 0;
  urls.forEach((url, i) => {
    const r = results[i];
    if (r.error) { failed += 1; out(`${url} FAILED: ${r.error}`); return; }
    if (opts.out) { const file = path.join(opts.out, pageFileName(url, i, opts.html ? 'html' : 'txt')); fs.writeFileSync(file, r.body); out(`${url} -> ${file} (${r.body.length} chars)`); } else out(`${urls.length > 1 ? `## ${url}\n` : ''}${r.body}`);
  });
  if (failed) { out(`${failed} of ${urls.length} page(s) failed: a page not read is not a page without the content; name it in Failures`); process.exitCode = 1; }
}

async function shot(argv) {
  const { opts, pos } = parse(argv, ['width', 'height', 'profile'], ['full']);
  if (pos.length !== 2) fail(USAGE);
  await withBrowser(async (browser) => {
    const page = await browser.newPage();
    await page.setViewport({ width: Number(opts.width) || 1280, height: Number(opts.height) || 800 });
    await page.goto(asUrl(pos[0]), NAV);
    await page.screenshot({ path: pos[1], fullPage: Boolean(opts.full) });
  }, opts.profile);
  out(`${pos[1]} (${fs.statSync(pos[1]).size} bytes)`);
}

async function run(argv) {
  // --profile only before the script: the arguments after it belong to the script.
  const profile = argv[0] === '--profile' ? argv[1] || fail(`--profile needs a value\n${USAGE}`) : null;
  const [script, ...args] = profile ? argv.slice(2) : argv;
  if (!script || !fs.existsSync(script)) fail(`browser.mjs run: no script ${script || ''}\n${USAGE}`);
  const mod = await import(pathToFileURL(path.resolve(script)).href);
  if (typeof mod.default !== 'function') fail(`browser.mjs run: ${script} has no default export; write it as: export default async ({ browser, page, puppeteer, args }) => { await page.goto(args[0]); return await page.title(); }`);
  const result = await withBrowser(async (browser, puppeteer) => mod.default({ browser, page: await browser.newPage(), puppeteer, args }), profile);
  if (result !== undefined) out(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
}

try {
  if (cmd === 'text') await text(rest);
  else if (cmd === 'shot') await shot(rest);
  else if (cmd === 'run') await run(rest);
  else if (cmd === 'path') { const { opts } = parse(rest, ['profile'], []); const b = findBrowser(); out(JSON.stringify({ browser: b.path, from: b.from || null, driver: `${DRIVER.name}@${DRIVER.version}`, driverDir: browserDir(), ...(opts.profile ? { userDataDir: profileOf(opts.profile) } : {}) }, null, 2)); if (!b.path) process.exitCode = 1; }
  else if (cmd === 'install-browser') { const b = installBrowser(); out(b.path ? `browser: ${b.path} (${b.from})` : 'installed, but no browser found'); if (!b.path) process.exitCode = 1; }
  else fail(USAGE);
} catch (err) { fail(`browser.mjs ${cmd}: ${String(err.message).split('\n')[0]}`); }
