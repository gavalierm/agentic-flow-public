// T3 workaround registry check (PLAN decision 35): every T3 upgrade verifies the workarounds in docs/t3-workarounds.json.
// Automatic checks read what the installed T3 writes or prints; behaviour that needs a thread is a pilot step (MANUAL).
// Status per line: OK, FAIL (the workaround's T3 dependency changed), PENDING (nothing to judge yet), MANUAL (pilot step),
// REMOVE (the upstream fix is merged: check the T3 version and drop the workaround).
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { versionAtLeast, t3Runtime, t3Home as serverHome } from './t3-clear.mjs';
import { THREAD_GONE } from './thread-title.mjs';
import { runCommand } from './spawn-target.mjs';
import { t3Account, t3Projects } from './t3-projects.mjs';

export const REGISTRY = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 't3-workarounds.json');
export const MARKER_RE = /T3-WORKAROUND\(([a-z0-9-]+)\)/g;

export function readRegistry(file = REGISTRY) {
  return JSON.parse(fs.readFileSync(file, 'utf8')).workarounds;
}

/** How long the check waits for a T3 server that just started (measured 2026-11-25: it writes server-runtime.json ~2.5 s after its start). */
export const SERVER_WAIT_MS = 30_000;

const portOpen = (host, port) => new Promise((resolve) => {
  const s = net.connect({ host: host || '127.0.0.1', port, timeout: 1000 });
  const done = (ok) => { s.destroy(); resolve(ok); };
  s.once('connect', () => done(true)).once('error', () => done(false)).once('timeout', () => done(false));
});

/**
 * Waits until the T3 server of `t3Home` runs: server-runtime.json names its port and the port takes a connection. A running
 * server costs one connect. Cause (Bob 2026-11-25, T3 0.1.11 and 0.1.12): the upgrade ran the check right after the start of
 * the service, so the version was unknown and `t3 thread show` failed with "No running T3 Code server". After `timeoutMs`
 * the checks run anyway and name what is missing.
 */
export async function waitForServer(t3Home, { timeoutMs = SERVER_WAIT_MS, stepMs = 500, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const end = now() + timeoutMs;
  for (;;) {
    const rt = t3Runtime(t3Home);
    if (rt.port && await portOpen(rt.host, rt.port)) return rt;
    if (now() >= end) return rt;
    await sleep(stepMs);
  }
}

/** Upstream state of the fix PR (GitHub API, no token: public repo). */
export async function checkUpstream(up, fetchImpl = globalThis.fetch) {
  if (!up?.fix_pr) return null;
  try {
    const r = await fetchImpl(`https://api.github.com/repos/${up.repo}/pulls/${up.fix_pr}`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'agentic-flow-t3-workarounds' }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) return ['PENDING', `upstream ${up.repo}#${up.fix_pr}: GitHub HTTP ${r.status}`];
    const d = await r.json();
    if (d.merged_at) return ['REMOVE', `upstream fix ${up.repo}#${up.fix_pr} merged ${d.merged_at}; if the installed T3 contains it, remove the workaround`];
    return ['OK', `upstream fix ${up.repo}#${up.fix_pr} not merged (${d.state}); workaround still needed`];
  } catch (err) {
    return ['PENDING', `upstream ${up.repo}#${up.fix_pr}: ${err.message}`];
  }
}

/** `t3 thread show --json <thread>` must print the thread's title (thread-title.mjs reads .thread.title). */
export function checkCliShow(t3Bin, thread, run = spawnSync) {
  if (!thread) return ['PENDING', 'no thread id (pass --thread or keep a provider log)'];
  const r = runCommand([t3Bin, 'thread', 'show', '--json', thread], { run, timeout: 15000 });
  if (r.error || r.status !== 0) return ['FAIL', `${t3Bin} thread show --json ${thread}: ${(r.error?.message || r.stderr || `exit ${r.status}`).trim().split('\n')[0]}`];
  try {
    const d = JSON.parse(r.stdout);
    if (typeof (d?.thread?.title ?? d?.title) === 'string') return ['OK', `${t3Bin} thread show --json prints the title`];
  } catch { /* not JSON */ }
  return ['FAIL', `${t3Bin} thread show --json ${thread}: no thread.title in the output`];
}

/** A missing thread must be named as gone (thread-title.mjs THREAD_GONE): the limit of automatic topics leaves its holder out. */
export function checkCliGone(t3Bin, run = spawnSync) {
  const r = runCommand([t3Bin, 'thread', 'show', '--json', '00000000-0000-4000-8000-000000000000'], { run, timeout: 15000 });
  if (r.error) return ['FAIL', `${t3Bin} thread show: ${r.error.message}`];
  const text = `${r.stdout || ''}${r.stderr || ''}`.trim();
  if (r.status !== 0 && THREAD_GONE.test(text)) return ['OK', `${t3Bin} thread show names a missing thread as gone ("${text.split('\n')[0].slice(0, 80)}")`];
  return ['FAIL', `${t3Bin} thread show of a missing thread: exit ${r.status}, "${text.split('\n')[0].slice(0, 80)}" does not match THREAD_GONE (thread-title.mjs)`];
}

/** The flags topic.mjs startTopicThread passes to `t3 thread start`. */
export const START_FLAGS = ['--json', '--title', '--provider', '--model', '--option'];

/** `t3 thread start --help` must list every flag the flow passes; an unknown one starts no thread. */
export function checkCliStart(t3Bin, run = spawnSync) {
  const r = run(t3Bin, ['thread', 'start', '--help'], { encoding: 'utf8', timeout: 15000, windowsHide: true });
  if (r.error || r.status !== 0) return ['FAIL', `${t3Bin} thread start --help: ${(r.error?.message || r.stderr || `exit ${r.status}`).trim().split('\n')[0]}`];
  const help = `${r.stdout || ''}${r.stderr || ''}`;
  const missing = START_FLAGS.filter((f) => !new RegExp(`${f}\\b`).test(help));
  if (missing.length) return ['FAIL', `${t3Bin} thread start --help lists no ${missing.join(', ')} (topic.mjs passes it)`];
  return ['OK', `${t3Bin} thread start has ${START_FLAGS.join(', ')}`];
}

/** The files of T3 must still name the default account of every project (t3-projects.mjs); else topic threads run on the account of the class. */
export function checkProjectAccount(t3Home) {
  const roots = (t3Projects(t3Home) || []).map((p) => p.root).filter(Boolean);
  if (!roots.length) return ['FAIL', 'the store of T3 (statev2.sqlite, projection_projects) gives no project with a folder'];
  const accounts = roots.map((r) => t3Account(null, [r], t3Home));
  if (accounts.some((a) => !a)) return ['FAIL', 'settings.json of T3 names no default account (projectSettingsOverrides.<project>.defaultModelSelection, defaultModelSelection)'];
  return ['OK', `${roots.length} projects of T3 have a default account (${[...new Set(accounts)].join(', ')})`];
}

/** The installed T3 against the version that fixed the bug (`fixed_in`): the workaround code turns itself off from it. */
export function checkFixedIn(w, version) {
  if (!w.fixed_in) return ['FAIL', 'automatic check "fixed-in" without fixed_in in the registry'];
  if (!version) return ['PENDING', `T3 version unknown (server-runtime.json); the workaround is off from T3 ${w.fixed_in}`];
  if (versionAtLeast(version, w.fixed_in)) return ['OK', `T3 ${version} contains the fix (${w.fixed_in}): the workaround is off here; remove its code once no machine runs T3 < ${w.fixed_in}`];
  return ['OK', `T3 ${version} < ${w.fixed_in}: the workaround stays active; upgrade T3 to drop it`];
}

/** Thread id of the newest provider log. The file name turns every ":" of the id into "-", so the name
 * cannot be read back: "events.mcp-launch-<hash>.log" is thread "mcp:launch:<hash>" (report-3d1e56e8). The id comes
 * from the providerSessionId of the first line ("…:thread:<URL-encoded id>:<session>"). */
export function newestThread(t3Home) {
  const dir = path.join(t3Home, 'logs', 'provider');
  try {
    const n = fs.readdirSync(dir).filter((f) => /^events\..+\.log$/.test(f)).map((f) => ({ f, m: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.m - a.m)[0]?.f;
    if (!n) return null;
    const fd = fs.openSync(path.join(dir, n), 'r');
    const head = Buffer.alloc(2048);
    const len = fs.readSync(fd, head, 0, head.length, 0);
    fs.closeSync(fd);
    const m = head.toString('utf8', 0, len).match(/"providerSessionId":"[^"]*?:thread:([^:"]+):/);
    return m ? decodeURIComponent(m[1]) : null;
  } catch { return null; }
}

/** Run all checks; returns { version, results: [{ id, status, message }] }. */
export async function checkAll({ t3Home = serverHome(), t3Bin = 't3', thread, upstream = true, fetchImpl, run, registry = REGISTRY, waitMs = SERVER_WAIT_MS } = {}) {
  const rt = await waitForServer(t3Home, { timeoutMs: waitMs });
  const results = [];
  const add = (id, r) => { if (r) results.push({ id, status: r[0], message: r[1] }); };
  for (const w of readRegistry(registry)) {
    for (const a of w.auto) {
      if (a === 'upstream') add(w.id, upstream ? await checkUpstream(w.upstream, fetchImpl) : ['PENDING', 'upstream check skipped']);
      else if (a === 'cli-show') add(w.id, checkCliShow(t3Bin, thread ?? newestThread(t3Home), run));
      else if (a === 'cli-gone') add(w.id, checkCliGone(t3Bin, run));
      else if (a === 'cli-start') add(w.id, checkCliStart(t3Bin, run));
      else if (a === 'project-account') add(w.id, checkProjectAccount(t3Home));
      else if (a === 'fixed-in') add(w.id, checkFixedIn(w, rt.version));
      else add(w.id, ['FAIL', `unknown automatic check "${a}"`]);
    }
    if (w.pilot) add(w.id, ['MANUAL', w.pilot]);
  }
  return { version: rt.version, results };
}

export function formatResults({ version, results }) {
  const count = (s) => results.filter((r) => r.status === s).length;
  const lines = results.map((r) => `${r.status} ${r.id}: ${r.message}`);
  lines.push(`t3 ${version ?? 'unknown'}: ${['OK', 'FAIL', 'PENDING', 'REMOVE', 'MANUAL'].map((s) => `${count(s)} ${s.toLowerCase()}`).join(', ')}; MANUAL and PENDING go to the workflow maintainer (error.mjs report) for the pilot check`);
  return lines.join('\n');
}
