// The browser of this machine for agents (operator 2026-11-30: work with a browser is a critical part of the flow).
// Agents reached for `npm install puppeteer`, which downloads a second Chrome next to the one the machine has, and the
// preview tools of the harness take one model turn per navigation (200 pages = 400 turns). Here: the browser the machine
// already has (the harness's chrome-headless-shell, else Chrome, Chromium or Edge) driven by puppeteer-core, which
// downloads no browser. The driver is installed once per machine into the cache folder, at a pinned version.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { machineCacheDir, readJson, sleepSync } from './util.mjs';
import { ensureSecretsDir } from './secrets.mjs';
import { withLock } from './lock.mjs';

/** Pinned: a later version is taken by changing this line, never by a floating range (a driver update is a code change). */
export const DRIVER = { name: 'puppeteer-core', version: '25.19.0' };
/**
 * File of one page in `text --out`: its number in the run and its address. An address longer than the name keeps its
 * start and a hash of the whole: two long addresses with the same start got one name, and a later run (its numbers start
 * at 001 again) wrote over the page of an earlier one (report-c5a1a834, 2026-12-07).
 */
export function pageFileName(url, i, ext) {
  const name = url.replace(/^[a-z]+:\/\//i, '').replace(/[^a-z0-9.-]+/gi, '_');
  const short = name.length > 80 ? `${name.slice(0, 71)}-${crypto.createHash('sha1').update(url).digest('hex').slice(0, 8)}` : name;
  return `${String(i + 1).padStart(3, '0')}-${short}.${ext}`;
}
export const browserDir = (env = process.env, platform = process.platform) => path.join(machineCacheDir(env, platform), 'browser');

/**
 * Profile of one service (operator 2026-12-14: agents with a name and a password logged in again on every run, without
 * cookies; each login sent the owner a notice of a login from an unknown place, Incapsula blocked a run without cookies):
 * Chrome keeps cookies and storage in `<project>/local/tajomstva/prehliadac/<service>/`, so the login is done once. The
 * folder is a secret (its cookies sign in as the password does); projectDir is the main checkout, a worktree has no local/.
 */
export function profileDir(projectDir, name) {
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(String(name || ''))) throw new Error(`--profile needs the name of a service (letters, digits, . _ -), not "${name || ''}"`);
  const dir = path.join(ensureSecretsDir(projectDir), 'prehliadac', name);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

// Chrome drops a session cookie (no expiry) when it closes, and most logins are one (PHPSESSID): the cookies of a profile
// are also kept in its own file and set again at the next start.
const cookieFile = (dir) => path.join(dir, 'cookies.json');
const COOKIE_FIELDS = ['name', 'value', 'domain', 'path', 'httpOnly', 'secure', 'sameSite'];

/** Saved cookies of a profile that have not expired, in the shape Browser.setCookie takes. */
export function savedCookies(dir, now = Date.now()) {
  const list = readJson(cookieFile(dir), []);
  return (Array.isArray(list) ? list : []).filter((c) => c && c.name && !(c.expires > 0 && c.expires * 1000 < now))
    .map((c) => Object.assign(Object.fromEntries(COOKIE_FIELDS.filter((k) => c[k] !== undefined).map((k) => [k, c[k]])), c.expires > 0 ? { expires: c.expires } : {}));
}

/** Writes the cookies of a profile (mode 600). */
export function saveCookies(dir, cookies) {
  const file = cookieFile(dir);
  fs.writeFileSync(file, JSON.stringify(cookies), { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch { /* windows */ }
}

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
const subdirs = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; } };
// Version folders by their numbers, so 158.0.8127.88 is newer than 99.0.1.1.
const newestFirst = (names) => [...names].sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));

/** chrome-headless-shell under <root>/<platform>/<version>/ (the layout of the harness and of @puppeteer/browsers), newest first. */
function shellsUnder(root, platform) {
  const exe = platform === 'win32' ? 'chrome-headless-shell.exe' : 'chrome-headless-shell';
  const out = [];
  for (const plat of newestFirst(subdirs(root))) for (const ver of newestFirst(subdirs(path.join(root, plat)))) {
    // @puppeteer/browsers unpacks into one more folder (chrome-headless-shell-linux64/).
    for (const dir of [path.join(root, plat, ver), ...subdirs(path.join(root, plat, ver)).map((d) => path.join(root, plat, ver, d))]) if (isFile(path.join(dir, exe))) out.push(path.join(dir, exe));
  }
  return out;
}

/** Installed browsers of the system by platform; a name without a slash is looked up on PATH. */
function systemBrowsers(env, platform) {
  if (platform === 'win32') {
    const roots = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean);
    return roots.flatMap((r) => [path.join(r, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe')]);
  }
  if (platform === 'darwin') return ['Google Chrome', 'Chromium', 'Microsoft Edge'].map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`);
  const dirs = String(env.PATH || '').split(path.delimiter).filter(Boolean);
  return ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'].flatMap((n) => dirs.map((d) => path.join(d, n)));
}

/** What puppeteer says when the browser lost the page: a fault of that browser, another one may show the page. */
export const CRASH_RE = /page crashed/i;

/**
 * The browser of this machine: { path, from } or { path: null, tried }. Order: WORKFLOW_BROWSER (an explicit path), the
 * chrome-headless-shell of the harness (T3 Code keeps it for its preview), an installed Chrome, Chromium or Edge, then
 * the one `browser.mjs install-browser` put into the cache folder.
 */
export function findBrowser(env = process.env, platform = process.platform) {
  return allBrowsers(env, platform)[0] || { path: null, tried: ['WORKFLOW_BROWSER', path.join(env.T3CODE_HOME || path.join(env.HOME || os.homedir(), '.t3'), 'tools', 'chrome-headless-shell'), 'Chrome, Chromium, Edge of the system', path.join(browserDir(env, platform), 'chrome-headless-shell')] };
}

/** Every browser of this machine, in the order of findBrowser. */
export function allBrowsers(env = process.env, platform = process.platform) {
  const home = env.HOME || os.homedir();
  const t3 = env.T3CODE_HOME || path.join(home, '.t3');
  const candidates = [
    ...(env.WORKFLOW_BROWSER ? [{ path: env.WORKFLOW_BROWSER, from: 'WORKFLOW_BROWSER' }] : []),
    ...shellsUnder(path.join(t3, 'tools', 'chrome-headless-shell'), platform).map((p) => ({ path: p, from: 'harness' })),
    ...systemBrowsers(env, platform).map((p) => ({ path: p, from: 'system' })),
    ...shellsUnder(path.join(browserDir(env, platform), 'chrome-headless-shell'), platform).map((p) => ({ path: p, from: 'installed' })),
  ];
  return candidates.filter((c) => isFile(c.path));
}

const driverVersion = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'node_modules', DRIVER.name, 'package.json'), 'utf8')).version; } catch { return null; } };
const npm = (args, dir) => spawnSync('npm', args, { windowsHide: true, cwd: dir, encoding: 'utf8', shell: process.platform === 'win32' });

/**
 * The driver in the cache folder at the pinned version; installed once (about 2 s, 33 MB, no browser download). Serial
 * under a lock folder: two agents that start together would run npm in one folder (a shared write, so no parallel run).
 * Returns { dir, installed }.
 */
export function ensureDriver(env = process.env) {
  const dir = browserDir(env);
  if (driverVersion(dir) === DRIVER.version) return { dir, installed: false };
  fs.mkdirSync(dir, { recursive: true });
  const lock = path.join(dir, 'install.lock');
  for (let waited = 0; ; waited += 250) {
    try { fs.mkdirSync(lock); break; } catch (err) {
      if (err.code !== 'EEXIST') throw err;
      if (driverVersion(dir) === DRIVER.version) return { dir, installed: false };
      // A lock of a killed install: npm needs seconds, so a lock older than 3 minutes has no owner.
      let age = 0; try { age = Date.now() - fs.statSync(lock).mtimeMs; } catch { continue; }
      if (age > 180000) { fs.rmSync(lock, { recursive: true, force: true }); continue; }
      if (waited > 120000) throw new Error(`browser driver: another install holds ${lock} for over 2 minutes`);
      sleepSync(250);
    }
  }
  try {
    if (!fs.existsSync(path.join(dir, 'package.json'))) fs.writeFileSync(path.join(dir, 'package.json'), '{"name":"agentic-flow-browser","private":true}\n');
    const r = npm(['install', `${DRIVER.name}@${DRIVER.version}`, '--no-audit', '--no-fund', '--save-exact'], dir);
    if (r.status !== 0 || driverVersion(dir) !== DRIVER.version) throw new Error(`browser driver: npm install ${DRIVER.name}@${DRIVER.version} in ${dir} failed: ${String(r.stderr || r.error?.message || '').trim().split('\n').pop()}`);
    return { dir, installed: true };
  } finally { fs.rmSync(lock, { recursive: true, force: true }); }
}

// The unpacker of the browser download: without it the download needs `unzip` of the system, and on a machine without
// unzip every `npm install puppeteer` of an agent left an empty version folder and no browser (this server, 2026-11-30).
const UNPACKER = { name: 'yauzl', version: '3.4.0' };
/** chrome-headless-shell into the cache folder, for a machine with no browser at all (a download of about 280 MB unpacked). */
export function installBrowser(env = process.env) {
  const { dir } = ensureDriver(env);
  const root = path.join(dir, 'chrome-headless-shell');
  let r = npm(['install', `${UNPACKER.name}@${UNPACKER.version}`, '--no-audit', '--no-fund', '--save-exact'], dir);
  if (r.status === 0) r = npm(['exec', '--', 'browsers', 'install', 'chrome-headless-shell@stable', '--path', dir], dir);
  if (r.status !== 0) {
    // A download that did not finish leaves its version folder, and the next install stops on it: remove what has no browser.
    for (const v of subdirs(root)) if (!shellsUnder(root, process.platform).some((p) => p.startsWith(path.join(root, v) + path.sep))) fs.rmSync(path.join(root, v), { recursive: true, force: true });
    const lines = String(r.stderr || r.stdout || r.error?.message || '').split('\n').map((l) => l.trim()).filter(Boolean);
    throw new Error(`browser install failed: ${lines.find((l) => /^- \w+Provider:|^npm error|Error:/.test(l)) || lines.pop() || 'no output'}`);
  }
  return findBrowser(env);
}

/**
 * A mouse. A server has none, so its browser said `hover: none` at every width and a page drew its touch form on a desktop too
 * (every browser of this server, 2027-01-02). Chrome has no command of its driver for it. Valid from the first page load; a
 * window with touch (windowOf) turns it off. A machine with a mouse says the same without it.
 */
const MOUSE = '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4';
/** The window of a page at this size: a phone or a tablet has touch and no mouse, a desktop the other way round. */
export const windowOf = (width, height) => ({ width, height, hasTouch: width < 1024 });

/** puppeteer-core of the cache folder and the launch options of this machine's browser. */
export function loadPuppeteer(env = process.env) {
  const found = findBrowser(env);
  if (!found.path) throw new Error(`no browser on this machine (looked at: ${found.tried.join('; ')}): node <plugin>/bin/browser.mjs install-browser downloads chrome-headless-shell, or set WORKFLOW_BROWSER=<path of chrome>`);
  const { dir } = ensureDriver(env);
  const puppeteer = createRequire(path.join(dir, 'package.json'))(DRIVER.name);
  // Chrome refuses its sandbox for root; a server agent that runs as root has no other way to start it.
  const args = [MOUSE, ...(typeof process.getuid === 'function' && process.getuid() === 0 ? ['--no-sandbox'] : [])];
  return { puppeteer, launchOptions: { executablePath: found.path, args }, browser: found, driverDir: dir };
}

/**
 * Starts the first browser of this machine that starts. A file that is there may still not run (a broken download, a policy
 * of the system: `spawn UNKNOWN` of the harness's shell on Windows, report-9572d91c), while another browser is installed.
 * No page was read yet, so the next one is always safe to take.
 */
async function launch({ puppeteer, launchOptions }, options) {
  const failed = [];
  for (const { path: executablePath } of allBrowsers()) {
    try {
      const browser = await puppeteer.launch({ ...launchOptions, ...options, executablePath });
      if (failed.length) process.stderr.write(`browser.mjs: did not start: ${failed.join('; ')}; used ${executablePath}\n`);
      return browser;
    } catch (err) { failed.push(`${executablePath} (${String(err.message).split('\n')[0]})`); }
  }
  throw new Error(`no browser of this machine starts: ${failed.join('; ')}; node <plugin>/bin/browser.mjs install-browser downloads chrome-headless-shell`);
}

/**
 * Runs work(browser, puppeteer) with a started browser and closes it. dir: a profile folder (profileDir), whose cookies
 * stay between runs. One run of a profile at a time (serial): chrome-headless-shell does not lock its profile, and two
 * runs at once both wrote cookies.json, the later one over the login of the earlier (measured 2026-12-14). A run of a big
 * batch takes minutes, so the next one waits up to waitMs.
 */
export async function withProfile(work, dir = null, { waitMs = 15 * 60 * 1000 } = {}) {
  const start = async () => {
    const loaded = loadPuppeteer();
    const browser = await launch(loaded, dir ? { userDataDir: dir } : {});
    try {
      const kept = dir ? savedCookies(dir) : [];
      if (kept.length) await browser.setCookie(...kept);
      return await work(browser, loaded.puppeteer);
    } finally {
      // Saved also after a failed script: its login may have passed before the failure.
      if (dir) saveCookies(dir, await browser.cookies().catch(() => savedCookies(dir)));
      await browser.close().catch(() => {});
    }
  };
  if (!dir) return start();
  return withLock(`${dir}.lock`, { waitMs, staleMs: 60 * 60 * 1000, sleepMs: 500, busy: (d, age) => `browser profile ${path.basename(d, '.lock')} is used by another run for ${Math.round(age / 1000)} s; run again when it ends` }, start);
}

/**
 * Browsers of several profiles that stay open during one run: use(dir, fn) starts the browser of dir at its first use,
 * close() closes all (a start per page would cost a second or more for each page of a batch).
 */
export function browserPool({ open = withProfile } = {}) {
  const pool = new Map();
  return {
    async use(dir, fn) {
      if (!pool.has(dir)) {
        const slot = {};
        // A short wait: a run that holds one profile and waits long for another could wait for a run that waits for it.
        slot.ready = new Promise((resolve, reject) => { slot.run = open((browser) => new Promise((release) => { slot.release = release; resolve(browser); }), dir, { waitMs: 60000 }); slot.run.catch(reject); });
        pool.set(dir, slot);
      }
      return fn(await pool.get(dir).ready);
    },
    async close() { for (const s of pool.values()) { s.release?.(); await s.run.catch(() => {}); } pool.clear(); },
  };
}
