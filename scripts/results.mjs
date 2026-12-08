// Results bound to their work file (P-078, operator 2026-11-17: "save result by malo byť poloautomatické; či je niečo v gite
// je irelevantné, ak sú tie súbory zastarané; pointa flow je, aby sa dôležité dáta a vedomosti ukladali").
// Audit of a project 2026-11-17: pages shown to the operator (Artifact) lived only in topics/<id>/tmp/ (outside git, removed by
// done --topic), the generators of saved pages too, and two saved results were older than their work copy (a register
// without the type a decision added). A result now remembers its source in the work files (`results` in .tema.json, in
// git); the end of every turn copies a changed source over its result, and these are saved without a command:
//   - a work file published as an Artifact or shown with html_preview (it was presented to the operator),
//   - a work file the handover cites (the manager named it as part of the state of the work),
//   - an older result of the same name as one work file of the topic (saved before results were bound).
// done --topic syncs before its triage and refuses while a handover cites a folder of the work files that would end.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { dataPath, dataRel, layoutOf, hasScratch } from './layout.mjs';
import { fieldsOp, readTopicRecord, oneTopicFile, HELPER_DIR } from './topic-files.mjs';
import { maxBytes, normalizeName } from './materialy.mjs';
import { readArtifacts, pagePublish } from './artifacts.mjs';
import { toPosix, git } from './util.mjs';

export const RESULTS_FIELD = 'results';
const SKIP = new Set(['node_modules', '.git', '.cache', '__pycache__', '.venv']);
const WALK_BUDGET = 20000;
const sha = (buf) => crypto.createHash('sha1').update(buf).digest('hex');
const readBuf = (abs) => { try { return fs.readFileSync(abs); } catch { return null; } };
const statOf = (abs) => { try { return fs.statSync(abs); } catch { return null; } };
const newer = (a, b) => (statOf(a)?.mtimeMs ?? 0) > (statOf(b)?.mtimeMs ?? 0);

/** Bound results exist in a brain with topic folders and one topic file (data 2.0 and 2.1); not in data 1 (scratch/). */
export const resultsActive = (brainDir) => !!brainDir && !hasScratch(brainDir) && oneTopicFile(brainDir) && fs.existsSync(dataPath(brainDir, 'topics'));

/** A path in the work files of some topic: { topic, rel (inside its tmp/), from (brain-relative posix) } or null. */
export function tmpOwner(brainDir, abs) {
  if (!brainDir || !abs) return null;
  const root = dataPath(brainDir, 'topics');
  const rel = path.relative(root, path.resolve(abs));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  const parts = rel.split(path.sep);
  if (parts.length < 3 || parts[1] !== layoutOf(brainDir).topicTmp || parts.some((p) => SKIP.has(p))) return null;
  return { topic: parts[0], rel: parts.slice(2).join('/'), from: toPosix(path.relative(brainDir, path.resolve(abs))) };
}

/** The bound results of a topic: { <name>: { from, via, url?, at } } (from null = an older result checked, no source). */
export function readBindings(brainDir, id) {
  const r = readTopicRecord(brainDir, id)?.[RESULTS_FIELD];
  return r && typeof r === 'object' && !Array.isArray(r) ? { ...r } : {};
}

/**
 * A project 2026-11-18: a published result page (an Artifact) kept describing an old state; the thread wrote only the
 * handover, turn after turn. The pages of topic `id` published as an Artifact whose source did not change since `sinceMs`
 * (the time of the handover before this one): [{ name, url }].
 */
export function stalePages(brainDir, id, sinceMs) {
  if (!sinceMs) return [];
  return Object.entries(readBindings(brainDir, id))
    .filter(([, b]) => b?.url && b.from && (statOf(path.join(brainDir, ...b.from.split('/')))?.mtimeMs ?? Infinity) < sinceMs)
    .map(([name, b]) => ({ name, url: b.url }));
}

// Paths of the work files in a text: `tmp/<…>` (relative to the topic), `<…>/<topics>/<id>/tmp/<…>` (another topic,
// brain-relative, domain-relative or absolute). The end of a sentence or a list is not part of the path.
// Windows: `tmp\<…>` and `D:\Claude projekty\…\topics\<id>\tmp\<…>` (a space in the path cuts the token; its part from
// `topics\` on still names the file) count as well.
const CITE_RE = /(?:^|[\s`'"(\[<])((?:[^\s`'"()\[\]<>,;]*[\\/])?tmp[\\/][^\s`'"()\[\]<>,;]*)/g;

const THROWAWAY = new Set(['test', 'tests', 'skuska', 'skusky', 'skusobny', 'zaloha', 'zalohy', 'backup', 'backups', 'bak', 'export', 'exports', 'exportu', 'download', 'downloads', 'stiahnute', 'stiahnuta', 'dump', 'orig']);
/** A work file that is a test, backup, export or download by its name or folder (`rel` inside tmp/). */
export function throwawayWork(rel) {
  if (!rel) return false;
  const tokens = rel.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/[\/._\s-]+/);
  return tokens.some((t) => THROWAWAY.has(t)) || /\.(bak|orig|log|tmp)$/i.test(rel);
}

/** A bare file name in a text: `tint.mjs` in "tmp/skripty/crops.mjs a tint.mjs". */
const BARE_RE = /(?<![\w\/\\.-])[\w-]+(?:\.[\w-]+)*\.[a-z0-9]{1,5}(?![\w\/\\-])/gi;
const globRe = (glob) => new RegExp(`^${glob.split('*').map((x) => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`);

/**
 * Work files and folders a text cites, resolved for topic `id`: { files: [abs], dirs: [abs] } (existing ones only).
 * The helper folder and a folder in it are never in `dirs`.
 * A report 2026-12-08 (a cancelled topic took the work files another topic cited with it): the handover of the other topic
 * named them the way the first one did, so three more shapes count.
 *   `or`: a topic whose work files a `tmp/…` path names when topic `id` has no such file (done --topic of `or`);
 *   a pattern: `tmp/x/*.png` is the files of the folder that match, `tmp/x/*` the folder;
 *   a bare file name beside a cited file ("tmp/skripty/crops.mjs a tint.mjs") is its neighbour.
 */
export function citedWork(brainDir, id, text, { or = null } = {}) {
  const files = new Set();
  const dirs = new Set();
  const topicsName = dataRel(brainDir, 'topics');
  const src = String(text || '');
  for (const m of src.matchAll(CITE_RE)) {
    let p = m[1].replace(/\\/g, '/').replace(/[.:!?…]+$/, '');
    let glob = null;
    const star = p.indexOf('*');
    if (star >= 0) { const cut = p.lastIndexOf('/', star); glob = p.slice(cut + 1); p = p.slice(0, cut); }
    let abs = null;
    if (path.isAbsolute(p) && p.includes(`/${topicsName}/`)) abs = path.resolve(p);
    else if (p === 'tmp' || p.startsWith('tmp/')) {
      abs = dataPath(brainDir, 'topics', id, ...p.split('/'));
      if (or && !statOf(abs)) abs = dataPath(brainDir, 'topics', or, ...p.split('/'));
    } else {
      const at = p.indexOf(`${topicsName}/`);
      if (at === 0 || (at > 0 && p[at - 1] === '/')) abs = path.join(brainDir, ...p.slice(at).split('/'));
    }
    // A pattern in the root of the work files (`tmp/*.html`) names files of a topic; the root itself is not a cited folder.
    const owner = abs && (tmpOwner(brainDir, abs) || (glob && tmpOwner(brainDir, path.join(abs, '_')) ? { rel: '' } : null));
    if (!owner) continue;
    const st = statOf(abs);
    if (!st) continue;
    if (st.isFile()) files.add(path.resolve(abs));
    else if (!st.isDirectory()) continue;
    else if (glob && !/^\*+$/.test(glob) && !glob.includes('/')) {
      const re = globRe(glob);
      for (const e of fs.readdirSync(abs, { withFileTypes: true })) if (e.isFile() && re.test(e.name)) files.add(path.resolve(abs, e.name));
    // The helper folder (`tmp/_pomocne/`, work-classes.mjs) is no cited folder: the end of every turn removes it, so
    // nothing of it waits for the end of the topic. Every topic has one of that name: the handover of another topic
    // names its own, which its last turn removed, and the path fell to the topic to close (report-acf4fde1, 2026-12-08).
    } else if (owner.rel && owner.rel.split('/')[0] !== HELPER_DIR) dirs.add(path.resolve(abs));
  }
  if (files.size) {
    const bare = new Set(src.match(BARE_RE) || []);
    for (const dir of new Set([...files].map((f) => path.dirname(f)))) for (const name of bare) if (statOf(path.join(dir, name))?.isFile()) files.add(path.join(dir, name));
  }
  return { files: [...files], dirs: [...dirs] };
}

function walkTmp(brainDir, id, visit) {
  let seen = 0;
  const walk = (dir) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (++seen > WALK_BUDGET) return;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(p); } else if (e.isFile()) visit(p);
    }
  };
  walk(dataPath(brainDir, 'topics', id, layoutOf(brainDir).topicTmp));
}

/** Files of a folder in the work files (for a message): count, without the skipped folders. */
export function countFiles(dir) {
  let n = 0;
  const walk = (d) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (n > WALK_BUDGET) return;
      if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(path.join(d, e.name)); } else if (e.isFile()) n++;
    }
  };
  walk(dir);
  return n;
}

/**
 * One sync of the results of topic `id` (P-078): ops for changed or new results and the bindings field, and what happened.
 * `extra`: [{ abs, via, url }] to bind now (a publish, a preview, save.mjs result); `onlyExtra`: sync only those (done --topic
 * of another topic saves its own files into this one, nothing else of this topic: a project 2026-11-18). Returns
 * { ops, saved: [{ name, via, from }], skipped: [{ from, reason }], dirs: [abs] }.
 */
export function syncResults(brainDir, id, { policy = {}, extra = [], handover = null, onlyExtra = false, now = Date.now() } = {}) {
  const empty = { ops: [], saved: [], skipped: [], dirs: [] };
  if (!resultsActive(brainDir) || !id || !readTopicRecord(brainDir, id)) return empty;
  const L = layoutOf(brainDir);
  const topicDir = dataPath(brainDir, 'topics', id);
  const reserved = new Set([L.topicFile, L.handover, L.topicTmp, L.holderFile].filter(Boolean));
  const max = maxBytes(policy);
  const before = readBindings(brainDir, id);
  const bindings = { ...before };
  const ops = [];
  const saved = [];
  const skipped = [];
  const at = new Date(now).toISOString();
  const resultPath = (name) => path.join(topicDir, name);
  const savedNames = () => (fs.existsSync(topicDir) ? fs.readdirSync(topicDir, { withFileTypes: true }).filter((e) => e.isFile() && !reserved.has(e.name)).map((e) => e.name) : []);
  const byFrom = () => new Map(Object.entries(bindings).filter(([, b]) => b?.from).map(([n, b]) => [b.from, n]));

  // A free name for a new source: the bound one, its own name, an unbound older result of that name (its saved copy),
  // the folder in front of it, then a number.
  const nameFor = (abs, owner, wanted) => {
    const known = byFrom().get(owner.from);
    if (known) return known;
    // An older result with the same content is the saved copy of this source (saved under another name).
    if (!wanted) {
      const src = readBuf(abs);
      const h = src && sha(src);
      const twin = h && savedNames().find((n) => !bindings[n]?.from && sha(readBuf(resultPath(n)) || Buffer.alloc(0)) === h);
      if (twin) return twin;
    }
    // P-049: a result is a name the workflow gives (SKILL-navrh.md of a work file refused the commit of a whole close).
    const base = wanted || normalizeName(path.basename(abs));
    const ext = path.extname(base);
    const stem = base.slice(0, base.length - ext.length);
    const parent = path.basename(path.dirname(abs));
    const tries = [base];
    if (!wanted && parent !== L.topicTmp && owner.topic === id) tries.push(`${parent}-${base}`);
    if (owner.topic !== id) tries.push(`${owner.topic}-${base}`);
    for (let i = 2; i < 50; i++) tries.push(`${stem}-${i}${ext}`);
    for (const n of tries) {
      if (reserved.has(n)) continue;
      if (bindings[n]?.from) continue;
      return n;
    }
    return null;
  };

  const copy = (n, b) => {
    const src = readBuf(path.join(brainDir, ...b.from.split('/')));
    if (!src) return;
    if (src.length > max) { skipped.push({ from: b.from, reason: `${(src.length / 1048576).toFixed(0)} MB over the limit ${max / 1048576} MB` }); return; }
    const cur = readBuf(resultPath(n));
    if (cur && sha(cur) === sha(src)) return;
    // A result written after its source changed last (a pull of another machine's save, a manual save) is not overwritten
    // by an older work file; the source wins once it changes again.
    if (cur && !newer(path.join(brainDir, ...b.from.split('/')), resultPath(n))) return;
    ops.push({ path: dataRel(brainDir, 'topics', id, n), content: src });
    saved.push({ name: n, via: b.via, from: b.from, fresh: !cur });
  };

  const bind = (abs, via, { url = null, name = null } = {}) => {
    const owner = tmpOwner(brainDir, abs);
    if (!owner) return;
    const st = statOf(abs);
    if (!st?.isFile()) return;
    if (st.size > max) { skipped.push({ from: owner.from, reason: `${(st.size / 1048576).toFixed(0)} MB over the limit ${max / 1048576} MB` }); return; }
    const n = nameFor(abs, owner, name);
    if (!n) { skipped.push({ from: owner.from, reason: 'no free name in the topic' }); return; }
    const prev = bindings[n];
    bindings[n] = { from: owner.from, via: prev?.from === owner.from ? prev.via : via, ...(url || prev?.url ? { url: url || prev.url } : {}), at: prev?.from === owner.from ? prev.at : at };
  };

  for (const e of extra) bind(path.resolve(e.abs), e.via, { url: e.url || null, name: e.name || null });
  const only = onlyExtra ? new Set(extra.map((e) => tmpOwner(brainDir, path.resolve(e.abs))?.from).filter(Boolean)) : null;
  if (only) {
    for (const [n, b] of Object.entries(bindings)) if (b?.from && only.has(b.from)) copy(n, b);
    if (JSON.stringify(bindings) !== JSON.stringify(before)) ops.push(fieldsOp(brainDir, id, { [RESULTS_FIELD]: bindings }));
    return { ops, saved, skipped, dirs: [] };
  }
  // Pages published from the work files of this topic, or by its thread from elsewhere in the work files.
  for (const a of readArtifacts(brainDir)) {
    const owner = tmpOwner(brainDir, a.file);
    if (owner && (owner.topic === id || a.key === id)) bind(a.file, 'artifact', { url: a.url || null });
  }
  const text = handover ?? (() => { try { return fs.readFileSync(path.join(topicDir, L.handover), 'utf8'); } catch { return ''; } })();
  const cited = citedWork(brainDir, id, text);
  // A cited test, backup, export or download is no result: the handover names it as where it lies, not as the state of the
  // work (a project 2026-11-18: a downloaded page, a test CSV and a 60 MB export were copied into git). An explicit save
  // (save.mjs result) or a page shown to the operator still binds it; a binding made before stays.
  const bound = byFrom();
  for (const f of cited.files) if (bound.has(tmpOwner(brainDir, f)?.from) || !throwawayWork(tmpOwner(brainDir, f)?.rel)) bind(f, 'handover');
  // Older results without a binding: the one work file of the same name is their source; none = checked (from null).
  let names = null;
  const unbound = savedNames().filter((n) => !(n in bindings));
  if (unbound.length) {
    names = new Map();
    walkTmp(brainDir, id, (p) => { const b = path.basename(p); names.set(b, [...(names.get(b) || []), p]); });
    for (const n of unbound) {
      const hits = names.get(n) || [];
      // Only a newer work file is the source of the older result (a work file older than the result is an earlier draft:
      // audit-skillu-nahodenie, the saved v1-v3 are newer than the draft left in tmp/); checked again in the next turn.
      if (hits.length === 1) { if (newer(hits[0], resultPath(n)) && !byFrom().has(tmpOwner(brainDir, hits[0])?.from)) bind(hits[0], 'inferred', { name: n }); }
      else bindings[n] = { from: null, via: hits.length ? 'ambiguous' : 'none', at };
    }
  }
  // Copy every bound source that differs from its result (a source that is gone keeps the result as it is).
  for (const [n, b] of Object.entries(bindings)) if (b?.from) copy(n, b);
  // A result the holder changed or removed by hand (rm of the saved copy of a page it showed only to check it, cp over a
  // result) goes into git as it is: left uncommitted it blocked the update of the brain and the start of every session
  // of the machine, and no other thread could settle it (report-dd808277, 2026-12-08). The history of git keeps the
  // state before. The topic file and the handover have their own writers and are not touched.
  const byHand = [];
  const topicRel = dataRel(brainDir, 'topics', id);
  const diff = git(['-c', 'core.quotepath=false', 'diff', '--name-status', '--no-renames', 'HEAD', '--', topicRel], { cwd: brainDir });
  for (const line of diff.ok ? diff.stdout.split('\n').filter(Boolean) : []) {
    const [status, rel] = line.split('\t');
    const n = rel?.slice(topicRel.length + 1);
    if (!n || n.includes('/') || reserved.has(n) || ops.some((op) => op.path === rel)) continue;
    if (status === 'D') { ops.push({ path: rel, remove: true }); delete bindings[n]; byHand.push({ name: n, removed: true }); }
    else if (status === 'M') { const cur = readBuf(resultPath(n)); if (cur) { ops.push({ path: rel, content: cur }); byHand.push({ name: n, removed: false }); } }
  }
  if (JSON.stringify(bindings) !== JSON.stringify(before)) ops.push(fieldsOp(brainDir, id, { [RESULTS_FIELD]: bindings }));
  return { ops, saved, skipped, dirs: cited.dirs, byHand };
}

/** The work file a tool call shows to the operator: an Artifact page publish or html_preview of a file; else null. */
export function shownFile(input) {
  const page = pagePublish(input);
  if (page) return page.file;
  if (/(^|__)html_preview$/.test(String(input?.tool_name || '')) && typeof input.tool_input?.path === 'string' && input.tool_input.path) return path.resolve(input.cwd || process.cwd(), input.tool_input.path);
  return null;
}

/** One line of what a sync saved, or null. */
export function savedLine(id, res) {
  const parts = [];
  if (res.saved.length) parts.push(`results of ${id} saved from the work files (P-078): ${res.saved.slice(0, 6).map((s) => `${s.name} <- ${s.from} (${s.via}${s.fresh ? ', new' : ''})`).join(', ')}${res.saved.length > 6 ? `, … (+${res.saved.length - 6})` : ''}`);
  if (res.skipped.length) parts.push(`not saved: ${res.skipped.slice(0, 3).map((s) => `${s.from} (${s.reason})`).join(', ')}`);
  if (res.byHand?.length) parts.push(`results of ${id} changed by hand are committed as they are: ${res.byHand.slice(0, 6).map((r) => `${r.name}${r.removed ? ' (removed)' : ''}`).join(', ')}; the history of git keeps the state before. Next time save a result with save.mjs result and remove one with brain.mjs remove, not with rm or cp in the topic folder (P-040)`);
  return parts.length ? parts.join('; ') : null;
}
