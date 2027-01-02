#!/usr/bin/env node
// The browser of this machine for an agent: a page that needs JavaScript, a batch of pages, a form, a screenshot.
// One command is one model turn for the whole batch; the driver (puppeteer-core) and the browser are found here, so no
// agent installs puppeteer or playwright or downloads a second Chrome (scripts/browser.mjs).
//   --profile <service> (text, shot, run before the script, path): the browser keeps its login (cookies, storage) in
//       <project>/local/tajomstva/prehliadac/<service>/, so a site is logged in once, not on every run
//   browser.mjs text <url> [<url> ...] [--out <dir>] [--html] [--wait <css selector>]
//       the rendered text (--html: the rendered HTML) of each page, 4 sites at a time, the pages of one site one by one with a pause; --out writes one file per page
//       and prints "<url> -> <file> (<n> chars)", so a batch does not fill the context
//   browser.mjs shot <url> <file.png> [--full] [--width <px>] [--height <px>]
//   browser.mjs layout <url|file.html> [<url> ...] --out <new dir> [--at <css selector of the changed part>] [--profile <service>]
//       a page of your own before the operator sees it: overlaps, covered buttons, cut-off text, text run out of its box and sideways scroll at 9 window
//       sizes, and sheets of screenshots (mobile, desktop; the whole page without --at); exit 1 with a finding (scripts/page-layout.mjs, skill web)
//   browser.mjs run [--profile <service>] <script.mjs> [args ...]
//       the script is `export default async ({ browser, page, puppeteer, args, ready, windowOf }) => result`; the browser is
//       started and closed here, a returned value is printed as JSON. Before each picture or measure: `await ready(page)`
//       (its loading screen is gone); `page.setViewport(windowOf(390, 844))`: under 1024 px a touch window, else one with a mouse
//   browser.mjs path              the browser, the driver folder and its version, as JSON (for a tool of your own)
//   browser.mjs install-browser   only for a machine with no browser: downloads chrome-headless-shell (about 100 MB)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { fail, parseFlags } from '../scripts/util.mjs';
import { mainCheckout, resolveProject } from '../scripts/config.mjs';
import { CRASH_RE, DRIVER, allBrowsers, browserDir, findBrowser, installBrowser, pageFileName, profileDir, windowOf, withProfile } from '../scripts/browser.mjs';
import { SHIFT_GOOD, SIZES, STILL_NOTE, pageLayout, pageReady } from '../scripts/page-layout.mjs';
import { projectRoot } from '../scripts/site-session.mjs';
import { browserVisit, createPace, isLocalUrl, stopOf } from '../scripts/web.mjs';

const USAGE = 'usage: browser.mjs text <url> [<url> ...] [--out <dir>] [--html] [--wait <selector>] [--profile <service>] | shot <url> <file.png> [--full] [--width <px>] [--height <px>] [--profile <service>] | layout <url|file.html> [<url> ...] --out <new dir> [--at <selector>] [--profile <service>] | run [--profile <service>] <script.mjs> [args ...] | path [--profile <service>] | install-browser';
const [cmd, ...rest] = process.argv.slice(2);
const out = (s) => process.stdout.write(`${s}\n`);
const PARALLEL = 4;
const NAV = { waitUntil: 'networkidle2', timeout: 45000 };

const parse = (argv, valued, flags) => parseFlags(argv, valued, flags, USAGE);
const asUrl = (u) => (/^[a-z][a-z0-9+.-]*:/i.test(u) ? u : fs.existsSync(u) ? pathToFileURL(path.resolve(u)).href : `https://${u}`);

const profileOf = (name) => { try { return profileDir(mainCheckout(resolveProject()), name); } catch (err) { return fail(err.message); } };

/**
 * One run in the browser of this machine. A page that crashes it is read again in the next browser the machine has (a page of
 * an app crashed chrome-headless-shell 159 in 9 of 9 loads and Chromium 156 in none, 2026-12-31): the look of the app was
 * never measured. `again` false (a script of the agent may have written something): only the command that takes the other one.
 * `work` gets `last`: no other browser is left.
 */
async function withBrowser(work, profile = null, { again = true } = {}) {
  const dir = profile && profileOf(profile);
  const { path: now, from } = findBrowser();
  // Another build, not an older version of the same one (the shell 158 crashed on the same page).
  const others = allBrowsers().filter((b) => b.path !== now);
  const next = (others.find((b) => b.from !== from) || others[0])?.path;
  try { return await withProfile((b, p) => work(b, p, !next), dir); } catch (err) {
    if (!next || !CRASH_RE.test(err.message)) throw err;
    if (!again) throw new Error(`${err.message} (${now}); another browser of this machine: run it again with WORKFLOW_BROWSER=${next}`);
    process.stderr.write(`browser.mjs: the page crashed ${now}; read again in ${next}\n`);
    process.env.WORKFLOW_BROWSER = next;
    return withProfile((b, p) => work(b, p, true), dir);
  }
}

async function text(argv) {
  const { opts, pos } = parse(argv, ['out', 'wait', 'profile'], ['html']);
  if (!pos.length) fail(USAGE);
  if (opts.out) fs.mkdirSync(opts.out, { recursive: true });
  const urls = pos.map(asUrl);
  const results = new Array(urls.length);
  const root = projectRoot();
  const pace = createPace({ root });
  await withBrowser(async (browser, puppeteer, last) => {
    // Sites are independent, so 4 pages load beside each other; the pages of one site go one at a time with a pause and
    // stop at 429, 503 or a captcha (scripts/web.mjs, operator 2026-12-23). The output is printed after, in order.
    let next = 0;
    const worker = async () => {
      for (let i = next++; i < urls.length; i = next++) {
        if (results[i] && !CRASH_RE.test(results[i].error)) continue;   // read by the browser before
        try {
          const r = await pace.send(urls[i], () => browserVisit(browser, urls[i], { wait: opts.wait }));
          const stop = isLocalUrl(urls[i]) ? null : stopOf(r);
          if (stop) { pace.stop(urls[i], stop); throw new Error(`${stop.reason}; the site is stopped (site.mjs status)`); }
          results[i] = { body: opts.html ? r.html : r.text };
        } catch (err) { results[i] = { error: String(err.message).split('\n')[0] }; }
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, urls.length) }, worker));
    const crash = results.find((r) => CRASH_RE.test(r.error));
    if (crash && !last) throw new Error(crash.error);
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
    await page.setViewport(windowOf(Number(opts.width) || 1280, Number(opts.height) || 800));
    await page.goto(asUrl(pos[0]), NAV);
    const got = await pageReady(page);
    if (got === 'still') out(STILL_NOTE);
    if (!got) out('NOT ready: a loading screen still covers the page, the picture shows it and not the page');
    await page.screenshot({ path: pos[1], fullPage: Boolean(opts.full) });
  }, opts.profile);
  out(`${pos[1]} (${fs.statSync(pos[1]).size} bytes)`);
}

async function layout(argv) {
  const { opts, pos } = parse(argv, ['out', 'at', 'profile'], []);
  if (!pos.length || !opts.out) fail(USAGE);
  // T3 draws a shown screenshot from its file: a new run never writes over an older one (scripts/shown-images.mjs).
  if (fs.existsSync(opts.out) && fs.readdirSync(opts.out).length) fail(`${opts.out} is not empty: give a new folder for each run`);
  const pages = await withBrowser((browser) => pageLayout(browser, pos.map(asUrl), { dir: opts.out, at: opts.at, nav: NAV }), opts.profile);
  for (const p of pages) {
    out(`## ${p.url}: ${p.findings.length ? `${p.findings.length} finding(s)` : p.errors.length ? 'NOT measured whole' : `no findings at ${SIZES.length} window sizes`}`);
    for (const f of p.findings) out(`- ${f.text} [${f.sizes.join(' ')}]`);
    for (const e of p.errors) out(`- FAILED ${e}`);
    if (p.still) out(STILL_NOTE);
    out(`layout shift while loading: ${p.shift.toFixed(3)} (good up to ${SHIFT_GOOD})`);
    if (p.sheets.length) out(`look at each (Read), the look and text on a photo are not measured; then show them to the operator in the reply: ${p.sheets.join(' ')}`);
  }
  if (pages.some((p) => p.findings.length || p.errors.length)) process.exitCode = 1;
}

// For the script: no picture of a loading screen, an error instead (an app starts after the network is idle, 2027-01-01).
const ready = async (page, at) => { const got = await pageReady(page, at); if (got === 'still') process.stderr.write(`${STILL_NOTE}\n`); if (!got) throw new Error(`the page is not ready: ${at ? `no visible ${at}, or ` : ''}a loading screen still covers it`); };

async function run(argv) {
  // --profile only before the script: the arguments after it belong to the script.
  const profile = argv[0] === '--profile' ? argv[1] || fail(`--profile needs a value\n${USAGE}`) : null;
  const [script, ...args] = profile ? argv.slice(2) : argv;
  if (!script || !fs.existsSync(script)) fail(`browser.mjs run: no script ${script || ''}\n${USAGE}`);
  const mod = await import(pathToFileURL(path.resolve(script)).href);
  if (typeof mod.default !== 'function') fail(`browser.mjs run: ${script} has no default export; write it as: export default async ({ browser, page, puppeteer, args }) => { await page.goto(args[0]); return await page.title(); }`);
  const result = await withBrowser(async (browser, puppeteer) => mod.default({ browser, page: await browser.newPage(), puppeteer, args, ready, windowOf }), profile, { again: false });
  if (result !== undefined) out(typeof result === 'string' ? result : JSON.stringify(result, null, 2));
}

try {
  if (cmd === 'text') await text(rest);
  else if (cmd === 'shot') await shot(rest);
  else if (cmd === 'layout') await layout(rest);
  else if (cmd === 'run') await run(rest);
  else if (cmd === 'path') { const { opts } = parse(rest, ['profile'], []); const b = findBrowser(); out(JSON.stringify({ browser: b.path, from: b.from || null, driver: `${DRIVER.name}@${DRIVER.version}`, driverDir: browserDir(), ...(opts.profile ? { userDataDir: profileOf(opts.profile) } : {}) }, null, 2)); if (!b.path) process.exitCode = 1; }
  else if (cmd === 'install-browser') { const b = installBrowser(); out(b.path ? `browser: ${b.path} (${b.from})` : 'installed, but no browser found'); if (!b.path) process.exitCode = 1; }
  else fail(USAGE);
} catch (err) { fail(`browser.mjs ${cmd}: ${String(err.message).split('\n')[0]}`); }
