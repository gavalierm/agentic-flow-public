// Brain board, the scan of the disk (operator 2026-12-07: "ballast, valuable information, things to sort, like a CT scan
// of the data"): every file of a domain's brain, of the data folders of its repos and of its topic worktrees gets one
// class, by rules a reader can check:
//   V valuable  the knowledge of the brain (decisions, memory, skills, rules) and of the repos, sources, outputs;
//   L live      what an open topic works with: its handover and results, its work files changed in the last COLD_DAYS,
//               its worktree;
//   S sort      what waits for a decision: work files of an open topic nobody changed for COLD_DAYS, the saved results of a
//               topic hotovo (the triage of done --topic), the worktree of a topic hotovo, a topic folder without a record
//               (images a thread showed in T3 stay there after the topic ends: L, they go after SHOWN_KEEP_DAYS);
//   B ballast   the work files of a topic hotovo (they end with the topic, P-062), a worktree without a topic;
//   O operation the git history, logs, notes, the state of the machine.
// The code of the repos is not measured. Read only. It walks every file, so it runs as its own process at low priority
// (bin/board.mjs starts it), never in a hook and never in the server's loop (P-079).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { git, shortPath } from '../util.mjs';
import { isMain } from '../hooks-io.mjs';
import { machineRoot } from '../config.mjs';
import { domainBrains } from '../stores.mjs';
import { listTopicRecords } from '../topic-files.mjs';
import { dataPath, hasData, layoutOf, MAIN } from '../layout.mjs';
import { domainRepos, repoWorktrees } from '../repo-knowledge.mjs';
import { diskBytes } from '../leftovers.mjs';
import { BACKUP_DIRS, BACKUP_KEEP } from '../work-classes.mjs';
import { DONE, QUESTION, WAITING } from '../topic-state.mjs';
import { IMAGE_RE, SHOWN_KEEP_DAYS } from '../shown-images.mjs';

/** Work files of an open topic nobody changed for this long are to sort (the board's own threshold, no rule of the flow). */
export const COLD_DAYS = 7;
/** The shape of the scan result: the server scans again when its saved scan has another one (2: place, topic and content of an item; 3: the repo of an item). */
export const SCAN_SHAPE = 3;
/** A CSV this large in the work files is counted as a full export (operator 2026-11-19: mostly full shop exports). */
export const EXPORT_BYTES = 5 * 1024 * 1024;
const KNOWLEDGE = { decisions: 'rozhodnutia', memory: 'pamäť', skills: 'skilly', rules: 'pravidlá' };
const REPO_KNOWLEDGE = ['memory', 'decisions', 'rules', 'skills', 'runbooks'];
const LIVE = new Set([QUESTION, WAITING]);

/** Every file under `dir` (links not followed, a nested .git skipped): cb(abs, stat, segments from dir). */
function walk(dir, cb, segs = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.isSymbolicLink() || e.name === '.git') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, cb, [...segs, e.name]);
    else if (e.isFile()) { let st; try { st = fs.statSync(p); } catch { continue; } cb(p, st, [...segs, e.name]); }
  }
}
const sum = (dir, seen) => { const o = { bytes: 0, files: 0, last: 0 }; if (dir) walk(dir, (p, st) => { o.bytes += diskBytes(st, seen); o.files += 1; if (st.mtimeMs > o.last) o.last = st.mtimeMs; }); return o; };

/** Kind of content of a work file: [label, is a full export, is a backup]. */
export function material(segs, st) {
  const name = segs.at(-1), ext = path.extname(name).toLowerCase(), backup = segs.some((s) => BACKUP_DIRS.has(s));
  if (ext === '.csv' && st.size > EXPORT_BYTES) return [backup ? 'zálohy exportu pred zápisom' : 'pracovné kópie exportu', true, backup];
  if (segs.includes('node_modules') || segs.includes('browsers') || /\.(so|pak|bin|dat)$/.test(ext) || /^chrome/.test(name)) return ['prehliadač a knižnice', false, false];
  if (/\.(json|jsonl|ndjson|csv|tsv|xml)$/.test(ext)) return ['dáta (JSON, CSV, XML)', false, false];
  if (/\.(html?|mhtml)$/.test(ext)) return ['uložené stránky HTML', false, false];
  if (/\.(png|jpe?g|gif|webp|avif|svg|mp4|webm)$/.test(ext)) return ['obrázky a video', false, false];
  if (/\.(mjs|js|ts|py|sh|md|txt)$/.test(ext)) return ['skripty a texty', false, false];
  return ['ostatné', false, false];
}

/** The kinds of content of an item, the largest first: [[label, bytes]] (the page shows what is inside a cell). */
const inside = (mat) => { const list = Object.entries(mat || {}).sort((a, b) => b[1] - a[1]).slice(0, 6); return list.length ? { mat: list } : {}; };
const bucket = () => ({ bytes: 0, files: 0, mat: {} });
const both = (a, b) => { const mat = { ...a.mat }; for (const [k, v] of Object.entries(b.mat)) mat[k] = (mat[k] || 0) + v; return { bytes: a.bytes + b.bytes, files: a.files + b.files, mat }; };

/**
 * The scan of one domain (its brain `b`): { domain, brain, items, mat, exports, backupDirs, oldExports }. An item is
 * { c, g, l, b, n?, st?, why?, act?, t?, r?, p?, mat? }: class, group, label, bytes, files, state of the topic, reason, step,
 * id of its topic, its repo (a project of the domain), its place on the disk, its kinds of content.
 */
export function scanDomain(b, { now = Date.now() } = {}) {
  const domainRoot = b.domainRoot || path.dirname(b.dir);
  const domain = { root: domainRoot };
  const seen = new Set();
  const items = [];
  const add = (c, g, l, s, { dir, ...x } = {}) => { if (s.bytes > 0) items.push({ c, g, l, b: s.bytes, n: s.files, ...x, ...(dir ? { p: shortPath(dir) } : {}), ...inside(s.mat) }); };
  const mat = {};
  const backupDirs = new Set();
  let exports = 0, oldExports = 0;
  const cold = now - COLD_DAYS * 864e5;

  // The brain: its knowledge by name, its topics, the rest as operation.
  const done = new Set();
  const topicsDir = dataPath(b.dir, 'topics');
  const tmpName = layoutOf(b.dir).topicTmp;
  const tracked = new Set((git(['ls-files', '-z'], { cwd: b.dir, maxBuffer: 256 * 1024 * 1024 }).stdout || '').split('\0'));
  const states = new Map();
  try { for (const r of listTopicRecords(b.dir)) states.set(r.id, r.id === MAIN ? MAIN : String(r.topic?.turn?.state || '')); } catch { /* a brain without topics */ }
  let topicNames = [];
  try { topicNames = fs.readdirSync(topicsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { /* none */ }
  for (const id of topicNames) {
    const state = states.get(id);
    const isDone = state === DONE, live = state === MAIN || LIVE.has(state);
    const warm = bucket(), old = bucket(), kept = bucket(), shown = bucket();
    const dir = path.join(topicsDir, id), work = tmpName ? path.join(dir, tmpName) : dir;
    // Images a thread showed in T3 stay after the topic ends (scripts/shown-images.mjs): no folder to look into.
    const ended = !states.has(id) && id !== MAIN;
    walk(dir, (p, st, segs) => {
      const bytes = diskBytes(st, seen);
      if (ended && tmpName && segs[0] === tmpName && IMAGE_RE.test(p)) { shown.bytes += bytes; shown.files += 1; }
      else if (tmpName && segs[0] === tmpName) {
        const [label, isExport, isBackup] = material(segs.slice(1), st);
        (mat[label] ||= { b: 0, n: 0 }).b += bytes; mat[label].n += 1;
        if (isExport) { exports += 1; if (isBackup) backupDirs.add(path.dirname(p)); else if (st.mtimeMs < cold) oldExports += 1; }
        const to = st.mtimeMs < cold ? old : warm;
        to.bytes += bytes; to.files += 1; to.mat[label] = (to.mat[label] || 0) + bytes;
      } else if (tracked.has(path.relative(b.dir, p).split(path.sep).join('/'))) { kept.bytes += bytes; kept.files += 1; }
      else { old.bytes += bytes; old.files += 1; }
    });
    if (isDone) {
      add('B', id, 'pracovné súbory', both(warm, old), { t: id, dir: work, st: state, why: 'téma je hotová, pracovné súbory zaniknú pri zavretí', act: 'zavrieť tému' });
      add('S', id, 'uložené výsledky', kept, { t: id, dir, st: state, why: `${kept.files} súborov čaká na triáž do výstupov`, act: 'triáž pri zavretí témy' });
      done.add(id);
    } else if (live) {
      add('L', id, 'pracovné súbory', warm, { t: id, dir: work, st: state });
      add('S', id, 'studené pracovné súbory', old, { t: id, dir: work, st: state, why: `otvorená téma, súbory bez zmeny ${COLD_DAYS}+ dní`, act: 'uložiť potrebné, zvyšok zmazať' });
      add('L', id, 'handover a výsledky', kept, { t: id, dir, st: state });
    } else {
      const all = both(both(warm, old), kept);
      // `main` without a record is the work folder of the threads that hold no topic (layout.mjs MAIN): nobody closes it.
      if (id === MAIN) add('S', id, 'pracovné súbory vlákien bez témy', all, { dir, why: 'vlákna bez témy tu nechali pracovné súbory, žiadna téma ich nezavrie', act: 'uložiť potrebné, zvyšok zmazať' });
      else add('S', id, 'priečinok bez záznamu témy', all, { dir, why: 'priečinok tém bez záznamu témy', act: 'zistiť pôvod' });
      add('L', id, 'obrázky ukázané v T3', shown, { dir: work, why: `téma skončila, vlákno ich ukázalo a T3 ich kreslí zo súboru; zaniknú ${SHOWN_KEEP_DAYS} dní po zmene` });
    }
  }
  const ops = { bytes: 0, files: 0 };
  let top = [];
  try { top = fs.readdirSync(b.dir, { withFileTypes: true }); } catch { /* gone */ }
  const known = new Map(Object.keys(KNOWLEDGE).filter((k) => hasData(b.dir, k)).map((k) => [path.resolve(dataPath(b.dir, k)), k]));
  for (const e of top) {
    const p = path.join(b.dir, e.name);
    if (path.resolve(p) === path.resolve(topicsDir)) continue;
    // .git is the history: du-like size without a walk of every object file name is not worth a second pass.
    const s = e.name === '.git' ? gitSize(p) : e.isDirectory() ? sum(p, seen) : { bytes: (() => { try { return fs.statSync(p).size; } catch { return 0; } })(), files: 1 };
    const k = known.get(path.resolve(p));
    if (k) add('V', 'poznanie', KNOWLEDGE[k], s, { dir: p });
    else { ops.bytes += s.bytes; ops.files += s.files; }
  }

  // The repos of the domain: sources, outputs and the knowledge of the repo. The code is not measured.
  for (const r of domainRepos(domain, b.dir)) {
    const part = (names) => names.filter((n) => hasData(r.dir, n) && layoutOf(r.dir)[n]).reduce((o, n) => { const s = sum(dataPath(r.dir, n), seen); return { bytes: o.bytes + s.bytes, files: o.files + s.files }; }, { bytes: 0, files: 0 });
    add('V', r.name, 'zdroje', part(['materialy']), { r: r.name, dir: r.dir });
    add('V', r.name, 'výstupy', part(['outputs', 'docs']), { r: r.name, dir: r.dir });
    add('V', r.name, 'vedomosti repa', part(REPO_KNOWLEDGE), { r: r.name, dir: r.dir });
    const doneTrees = { bytes: 0, files: 0, k: 0 };
    for (const w of repoWorktrees(domain, r.name)) {
      const s = sum(w.dir, seen);
      if (!states.has(w.topic)) add('B', w.topic, `worktree bez témy (${r.name})`, s, { r: r.name, dir: w.dir, why: 'téma už neexistuje', act: 'zmazať worktree' });
      else if (done.has(w.topic)) { doneTrees.bytes += s.bytes; doneTrees.files += s.files; doneTrees.k += 1; }
      else add('L', w.topic, `worktree (${r.name})`, s, { t: w.topic, r: r.name, dir: w.dir, st: states.get(w.topic) });
    }
    add('S', r.name, `worktree hotových tém (${doneTrees.k})`, doneTrees, { r: r.name, why: 'téma je hotová, vetva čaká na zlúčenie alebo zavretie', act: 'overiť zlúčenie, zavrieť tému' });
  }
  add('O', 'prevádzka', 'história gitu, logy, zápisky, stav stroja', ops, { dir: b.dir });
  return { domain: path.basename(domainRoot), brain: b.name, items, mat, exports, backupDirs: backupDirs.size, oldExports, backupKeep: BACKUP_KEEP };
}

/** Bytes of a .git folder (files of the folder, a pack counted once). */
function gitSize(dir) { return sum(dir, new Set()); }

/** The scan of the machine: { at, took, coldDays, projects: [scanDomain] }. */
export function scanMachine({ root = null, env = process.env, now = Date.now() } = {}) {
  const base = root ? path.resolve(root) : machineRoot(env);
  const t0 = Date.now();
  const projects = [];
  for (const b of base ? domainBrains(base) : []) { try { projects.push(scanDomain(b, { now })); } catch (err) { projects.push({ domain: path.basename(b.domainRoot || b.dir), brain: b.name, items: [], mat: {}, error: err.message.split('\n')[0] }); } }
  return { at: new Date(now).toISOString(), shape: SCAN_SHAPE, took: Date.now() - t0, coldDays: COLD_DAYS, projects };
}

if (isMain(import.meta.url)) {
  try { os.setPriority(os.constants.priority.PRIORITY_LOW); } catch { /* not allowed: runs at the normal priority */ }
  const i = process.argv.indexOf('--root');
  process.stdout.write(JSON.stringify(scanMachine({ root: i === -1 ? null : process.argv[i + 1] })));
}
