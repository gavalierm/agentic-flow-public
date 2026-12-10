// Brain board, the threads of T3: for the thread that holds a topic its title, link and state in T3 (runs now, settled,
// snoozed), and the threads of the same T3 projects that hold no topic and are not settled (work that no topic covers).
//   - T3 is read through its CLI, the command of policy `thread_title.command` (thread-title.mjs t3ShowCommand): `show` of
//     a thread gives its project, `list --project <id>` gives every thread of the project in one call;
//   - a call of the CLI costs ~0.7 s of CPU (P-079), so: the project of a thread is asked once, a cycle is one `list` a
//     project, at most CONCURRENCY calls run at a time and the server runs a cycle only while a page is open;
//   - a harness without T3 (no command, the CLI fails): no threads, the board works without them;
//   - the colour the operator gave a project in T3 is read from the store of T3 (the CLI does not print it).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { loadPolicy } from '../config.mjs';
import { t3ShowCommand } from '../thread-title.mjs';
import { t3Home } from '../t3-clear.mjs';

export const THREADS_TIMEOUT_MS = 8000;
/** Calls of the CLI at a time: each one starts a runtime, more of them would load the machine the threads work on. */
const CONCURRENCY = 3;

/** `cmd args` -> its JSON, null when it fails. Low priority: the board never competes with a thread's work. */
function runJson(cmd, args, { env = process.env, timeout = THREADS_TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    let out = '';
    let child;
    try { child = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'ignore'], timeout }); } catch { resolve(null); return; }
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_LOW); } catch { /* not allowed or already gone */ }
    child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    child.on('error', () => resolve(null));
    child.on('close', (code) => { if (code !== 0) { resolve(null); return; } try { resolve(JSON.parse(out)); } catch { resolve(null); } });
  });
}

async function pool(items, n, fn) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(n, queue.length) }, async () => { while (queue.length) await fn(queue.shift()); }));
}

/**
 * The address that opens the thread in the app of T3 with no page of the browser between (operator 2026-12-07: the web
 * address `https://<host>/threads/<environment>/<thread>` opens a tab, hands the thread to the app and the tab stays).
 * The app takes the same path under its own scheme; a link of another shape has no such address (null).
 */
export const appLink = (link) => {
  const m = /^https:\/\/[^/?#]+\/threads\/([\w.-]+)\/([\w.:%-]+)\/?$/.exec(String(link || ''));
  return m ? `t3code://threads/${m[1]}/${m[2]}` : null;
};

const info = (t) => ({
  id: String(t.threadId), project: t.projectId || null, title: typeof t.title === 'string' ? t.title : '', link: typeof t.link === 'string' ? t.link : null, app: appLink(t.link),
  status: t.status || null, settled: t.settled === true, settledAt: t.settledAt || null, snoozed: t.snoozed === true, snoozedUntil: t.snoozedUntil || null,
  archived: t.archived === true, model: t.model || null, updated: t.updatedAt || null, created: t.createdAt || null, parent: t.parentThreadId || null,
});

/** The colour names of a project icon in T3, in the order of T3: the default colour of a project is an index into it. */
const T3_COLORS = ['gray', 'red', 'orange', 'amber', 'yellow', 'lime', 'green', 'emerald', 'teal', 'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink', 'rose'];
/**
 * The colour T3 shows for a project without a chosen icon: the monogram takes it from the title (the client of T3
 * 0.1.14, read 2026-12-07). The store holds no colour then, so the board counts it the same way.
 */
export function t3DefaultColor(title) {
  const text = String(title || '').normalize('NFKC').trim().toLocaleLowerCase('en-US') || 'project';
  let n = 0;
  for (const ch of text) n = (n * 31 + ch.codePointAt(0)) % T3_COLORS.length;
  return T3_COLORS[n];
}

/**
 * The colour a project has in T3 (operator 2026-12-07: the board takes it as the tint of a project and of its brain):
 * { ids: { project id: colour name }, roots: { folder of the project: colour name } }. The colour is the one of the
 * icon the operator chose, else the default one of the title. The CLI of T3 does not print it, so it is read from the
 * store of T3, read-only and in this process (~2 ms, no CLI start). null when there is no store or its shape changed:
 * the board then keeps what it had, and a brain without a colour keeps the tint of its name.
 */
export async function projectColors(env = process.env) {
  const warn = process.emitWarning;
  try {
    // node:sqlite says once that it is experimental: no news for the reader of a board command.
    process.emitWarning = (w, ...a) => (a[0] === 'ExperimentalWarning' ? undefined : warn.call(process, w, ...a));
    let sqlite;
    try { sqlite = await import('node:sqlite'); } finally { process.emitWarning = warn; }
    const db = new sqlite.DatabaseSync(path.join(t3Home(env), 'statev2.sqlite'), { readOnly: true });
    try {
      const rows = db.prepare('select project_id, title, workspace_root, project_icon_json from projection_projects where deleted_at is null').all();
      const ids = {}, roots = {};
      for (const r of rows) {
        let color = null;
        try { color = r.project_icon_json ? JSON.parse(r.project_icon_json)?.color : null; } catch { /* an icon the board cannot read: the default colour */ }
        // An emoji icon has no colour: the board keeps the default one of the title.
        if (!T3_COLORS.includes(color)) color = t3DefaultColor(r.title);
        ids[r.project_id] = color;
        if (r.workspace_root) roots[path.resolve(r.workspace_root)] = color;
      }
      return { ids, roots };
    } finally { db.close(); }
  } catch { return null; }
}

/**
 * Threads of T3 for the board: `refresh(held)` reads the threads that hold topics (`held`: ids as the topic records keep
 * them) and their projects, true when something changed; `all()` is { id: info } with `held` on the ones a topic names,
 * `colors()` is { project id: colour name } of the projects of these threads; `roots()` is { folder: colour name } of
 * every project of T3 (the server gives a repo and a brain the colour of the project in their folder).
 */
export function createThreads({ env = process.env, run = runJson, policy = null, cacheFile = null, readColors = projectColors } = {}) {
  const show = t3ShowCommand(policy || loadPolicy(null), env);
  // The list command is the show command with the other subcommand: one policy key names the CLI (DRY).
  const at = show.indexOf('show');
  const list = at === -1 ? null : show.map((a, i) => (i === at ? 'list' : a));
  const start = at === -1 ? null : show.map((a, i) => (i === at ? 'start' : a));
  const send = at === -1 ? null : show.map((a, i) => (i === at ? 'send' : a));
  // The project of a thread does not change: kept in `cacheFile`, so a restart of the board asks T3 for no thread twice.
  const projectOf = new Map();
  if (cacheFile) { try { for (const [id, p] of Object.entries(JSON.parse(fs.readFileSync(cacheFile, 'utf8')))) projectOf.set(id, p); } catch { /* no cache yet */ } }
  const saveProjects = () => { if (!cacheFile) return; try { fs.mkdirSync(path.dirname(cacheFile), { recursive: true }); fs.writeFileSync(cacheFile, JSON.stringify(Object.fromEntries(projectOf))); } catch { /* the cache is a convenience */ } };
  const asked = new Set();
  const threads = new Map();
  let version = '';
  let busy = false;
  let holders = new Set();
  let allColors = { ids: {}, roots: {} };
  let colors = {};
  // The last read of T3, kept beside the projects: a new server (a release restarts it) gives the page the threads at
  // once and reads T3 behind it, so "Pre teba" does not wait ~5 s for the CLI (operator 2026-12-10).
  const lastFile = cacheFile ? cacheFile.replace(/\.json$/, '-last.json') : null;
  if (lastFile) {
    try {
      const last = JSON.parse(fs.readFileSync(lastFile, 'utf8'));
      for (const t of last.threads) threads.set(t.id, t);
      holders = new Set(last.held);
      allColors = last.allColors;
      colors = last.colors;
      version = String(last.version);
    } catch { /* no read kept yet */ }
  }

  /** `show` of one thread into the map; a thread asked once and not found is not asked again in this run. */
  const showOne = async (id) => {
    asked.add(id);
    const t = (await run(show[0], [...show.slice(1), id], { env }))?.thread;
    if (!t?.threadId) return null;
    projectOf.set(id, t.projectId || null);
    threads.set(id, info(t));
    return threads.get(id);
  };
  const refresh = async (held = []) => {
    if (!list || busy) return false;
    busy = true;
    try {
      const want = new Set(held.filter(Boolean).map(String));
      holders = want;
      // A thread asked once and not found (archived long ago, another machine) is not asked again in this run.
      const unknown = [...want].filter((id) => !projectOf.has(id) && !asked.has(id));
      await pool(unknown, CONCURRENCY, showOne);
      if (unknown.length) saveProjects();
      const projects = new Set([...want].map((id) => projectOf.get(id)).filter(Boolean));
      await pool([...projects], CONCURRENCY, async (project) => {
        const r = await run(list[0], [...list.slice(1), '--project', project], { env });
        const rows = Array.isArray(r) ? r : r?.threads;
        if (!Array.isArray(rows)) return;
        const seen = new Set();
        for (const t of rows) {
          if (!t?.threadId) continue;
          const id = String(t.threadId);
          seen.add(id);
          // A thread without a topic is kept while it is open work: settled ones are the history of T3, not of the board.
          if (want.has(id) || !t.settled) threads.set(id, { ...info(t), id });
          else threads.delete(id);
        }
        // A thread of this project the list no longer names is archived (the list leaves archived threads out).
        for (const [id, t] of threads) if (t.project === project && !seen.has(id)) { if (want.has(id)) threads.set(id, { ...t, archived: true, status: t.status === 'running' ? 'completed' : t.status }); else threads.delete(id); }
      });
      // A holder whose project is known but who is in no list (archived before this run): one `show` a run, else the
      // board offered a new thread for a topic that has one (operator 2026-12-10, topic backlog).
      await pool([...want].filter((id) => !threads.has(id) && !asked.has(id)), CONCURRENCY, showOne);
      allColors = (await readColors(env)) || allColors;
      colors = Object.fromEntries([...projects].sort().filter((p) => allColors.ids[p]).map((p) => [p, allColors.ids[p]]));
      const body = JSON.stringify([[...threads.values()].sort((a, b) => a.id.localeCompare(b.id)).map((t) => ({ ...t, held: want.has(t.id) })), colors, Object.entries(allColors.roots).sort()]);
      const next = crypto.createHash('sha1').update(body).digest('hex').slice(0, 12);
      if (next === version) return false;
      version = next;
      // Written whole and renamed: two servers of the machine (a test one beside the live one) never read half a file.
      if (lastFile) { try { const tmp = `${lastFile}.${process.pid}`; fs.writeFileSync(tmp, JSON.stringify({ version, threads: [...threads.values()], held: [...want], allColors, colors })); fs.renameSync(tmp, lastFile); } catch { /* the cache is a convenience */ } }
      return true;
    } finally { busy = false; }
  };
  /**
   * A new thread in the project of T3 that holds `dir`, `message` its first turn (the board, a topic without a thread,
   * operator 2026-12-10): { id, link, app }, or null when T3 started none (no project in `dir`, no T3).
   */
  const startThread = async (dir, message) => {
    if (!start) return null;
    const id = (await run(start[0], [...start.slice(1), dir, message], { env, timeout: THREADS_TIMEOUT_MS }))?.threadId;
    if (!id) return null;
    const link = (await run(show[0], [...show.slice(1), String(id)], { env }))?.thread?.link || null;
    return { id: String(id), link, app: appLink(link) };
  };
  /** The thread `id` as the board knows it, else as T3 shows it now: { id, link, app, archived, … } or null. */
  const get = async (id) => threads.get(String(id)) || (show ? showOne(String(id)) : null);
  /**
   * `message` as the next turn of the thread `id` (the board, discard of a topic, operator 2026-12-10): { id, link, app }
   * when T3 took it (a busy thread gets it after its turn), else null.
   */
  const sendTo = async (id, message) => {
    const r = send ? await run(send[0], [...send.slice(1), String(id), message], { env, timeout: THREADS_TIMEOUT_MS }) : null;
    return r?.threadId ? { id: String(r.threadId), link: r.link || null, app: appLink(r.link) } : null;
  };
  return { enabled: !!list, refresh, start: startThread, get, send: sendTo, version: () => version, colors: () => colors, roots: () => allColors.roots, all: () => Object.fromEntries([...threads].map(([id, t]) => [id, { ...t, held: holders.has(id) }])) };
}
