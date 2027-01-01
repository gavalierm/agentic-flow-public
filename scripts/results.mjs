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
//
// Where a result lies (operator 2026-12-08: "index tém môže ostať v hlavnom braine, bavíme sa o dátach"; one brain of
// several projects held 76 MB of results of 54 topics, and a change by hand in the results of one topic stopped the sync
// of all): the data of a topic belongs to the repo of its project (resultsRepo, scripts/target.mjs), in topics/<id>/ on
// its target branch, written through the own clone of the workflow. The brain keeps the index: the topic record with the
// bindings, the lock, the handover. A topic without such a repo keeps its results in topics/<id>/ of the brain as before.
// resultsHome is the one place that answers "where are the results of topic X"; every reader and writer goes through it.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { dataPath, dataRel, layoutOf, hasScratch } from './layout.mjs';
import { fieldsOp, readTopicRecord, oneTopicFile, HELPER_DIR } from './topic-files.mjs';
import { maxBytes, normalizeName } from './materialy.mjs';
import { readArtifacts, pagePublish } from './artifacts.mjs';
import { toPosix, git, escapeRe } from './util.mjs';
import { resultsRepo, contentWrite } from './target.mjs';
import { sensitiveContent, isBinary } from './secrets.mjs';

export const RESULTS_FIELD = 'results';
const SKIP = new Set(['node_modules', '.git', '.cache', '__pycache__', '.venv']);
const WALK_BUDGET = 20000;
const sha = (buf) => crypto.createHash('sha1').update(buf).digest('hex');
const readBuf = (abs) => { try { return fs.readFileSync(abs); } catch { return null; } };
const statOf = (abs) => { try { return fs.statSync(abs); } catch { return null; } };

/** The id git gives a content (`git ls-tree`): a result in a repo is compared without a checkout of it. */
const blobSha = (buf) => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

/** Files of a topic folder of the brain that are no part of the topic itself (record, handover, work files): posix, sorted. */
function topicData(brainDir, id) {
  const L = layoutOf(brainDir);
  const skip = new Set([L.topicFile, L.handover, L.holderFile, L.topicTmp].filter(Boolean));
  const found = [];
  const walk = (dir, rel) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!rel && skip.has(e.name)) continue;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(path.join(dir, e.name), r);
      else if (e.isFile()) found.push(r);
    }
  };
  walk(dataPath(brainDir, 'topics', id), '');
  return found.sort();
}

/** The results of a topic in topics/<id>/ of the brain (a topic without a project repo, and every brain before 2026-12-08). */
function brainStore(brainDir, id) {
  const abs = (n) => dataPath(brainDir, 'topics', id, ...n.split('/'));
  return {
    repo: null,
    rel: (n) => dataRel(brainDir, 'topics', id, n),
    label: (n = '') => `${dataRel(brainDir, 'topics', id)}/${n}`,
    files: () => topicData(brainDir, id),
    has: (n) => !!statOf(abs(n))?.isFile(),
    read: (n) => readBuf(abs(n)),
    same(n, buf) { const cur = readBuf(abs(n)); return !!cur && sha(cur) === sha(buf); },
    time: (n) => statOf(abs(n))?.mtimeMs ?? 0,
    left: () => [],
  };
}

/**
 * The results of a topic in topics/<id>/ of its project repo, read from the objects of git (origin/<target branch> as the
 * main checkout knows it): no checkout has to be clean or on that branch.
 * `left`: the results still in the topic folder of the brain (saved before 2026-12-08, or by a machine on an older
 * workflow), tracked there; they read as results until the sync has moved them. Null when the repo has no such branch.
 */
function repoStore(brainDir, id, repo) {
  // origin/<branch> as the main checkout knows it: every write of the own clone moves it (fastForwardCheckout), and so do
  // the fetch of a session start (target.mjs refreshResults) and a pull of the operator, which the own clone never sees.
  const cwd = repo.dir;
  const ref = `refs/remotes/origin/${repo.branch}`;
  const base = `${dataRel(repo.dir, 'topics')}/${id}`;
  const ls = git(['ls-tree', '-r', ref, '--', `${base}/`], { cwd });
  if (!ls.ok && !git(['rev-parse', '--verify', '--quiet', ref], { cwd }).ok) return null;
  const tree = new Map(ls.stdout.split('\n').filter(Boolean).map((line) => { const [meta, rel] = line.split('\t'); return [rel.slice(base.length + 1), meta.split(' ')[2]]; }));
  const brain = brainStore(brainDir, id);
  let left = null;
  // Only a tracked file moves: it passed the checks of a commit already. A file somebody put into the topic folder by
  // hand stays there as before (the triage of done lists it).
  const leftNow = () => {
    if (left) return left;
    const found = brain.files();
    const tracked = found.length ? new Set(git(['ls-files', '--', dataRel(brainDir, 'topics', id)], { cwd: brainDir }).stdout.split('\n').filter(Boolean)) : null;
    left = found.filter((n) => tracked.has(brain.rel(n)));
    return left;
  };
  const inBrain = (n) => !tree.has(n) && brain.has(n);
  return {
    repo,
    rel: (n) => `${base}/${n}`,
    label: (n = '') => `${repo.name}/${base}/${n}`,
    files: () => [...new Set([...tree.keys(), ...brain.files()])].sort(),
    has: (n) => tree.has(n) || inBrain(n),
    read(n) {
      if (!tree.has(n)) return inBrain(n) ? brain.read(n) : null;
      const r = spawnSync('git', ['cat-file', 'blob', tree.get(n)], { windowsHide: true, cwd, maxBuffer: 1024 * 1024 * 1024 });
      return r.status === 0 ? r.stdout : null;
    },
    same: (n, buf) => (tree.has(n) ? tree.get(n) === blobSha(buf) : inBrain(n) && brain.same(n, buf)),
    // git keeps whole seconds: the start of that second, so a source changed in the second of the commit counts as newer
    // (the other way a result stayed old for good when its source changed right after the save).
    time(n) {
      if (!tree.has(n)) return inBrain(n) ? brain.time(n) : 0;
      const log = git(['log', '-1', '--format=%ct', ref, '--', `${base}/${n}`], { cwd });
      return log.ok ? Number(log.stdout) * 1000 || 0 : 0;
    },
    left: leftNow,
    inRepo: (n) => tree.has(n),
    blob: (n) => tree.get(n),
    brain,
  };
}

/**
 * Where the results of topic `id` lie: the store of its project repo, or of the brain (no ctx, no project repo of the
 * topic on this machine, a repo the workflow does not write its content into). Read and write only through the store.
 */
export function resultsHome(ctx, id, brainDir = ctx?.brainDir) {
  const topic = ctx && brainDir && id ? readTopicRecord(brainDir, id) : null;
  const repo = topic ? resultsRepo(ctx, { ...topic, id }) : null;
  return (repo && repoStore(brainDir, id, repo)) || brainStore(brainDir, id);
}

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

const THROWAWAY = new Set(['test', 'tests', 'skuska', 'skusky', 'skusobny', 'zaloha', 'zalohy', 'backup', 'backups', 'bak', 'export', 'exports', 'exportu', 'download', 'downloads', 'stiahnute', 'stiahnuta', 'dump', 'orig', 'raw', 'surove', 'surova', 'surovy']);
/** A work file that is a test, backup, export, download or raw data by its name or folder (`rel` inside tmp/). */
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
 *   `or`: a topic whose work files a `tmp/…` path names when topic `id` has no such file and the text names topic `or`
 *   (done --topic of `or`; report-4396e0aa: a handover whose own work files were gone cited `tmp/venv` of its own, and
 *   the close of another topic with a `tmp/venv` took the path for its own and refused);
 *   a pattern: `tmp/x/*.png` is the files of the folder that match, `tmp/x/*` the folder;
 *   a bare file name beside a cited file ("tmp/skripty/crops.mjs a tint.mjs") is its neighbour.
 */
export function citedWork(brainDir, id, text, { or = null } = {}) {
  const files = new Set();
  const dirs = new Set();
  const topicsName = dataRel(brainDir, 'topics');
  const src = String(text || '');
  const orNamed = !!or && new RegExp(`(?<![\\w-])${escapeRe(or)}(?![\\w-])`).test(src);
  for (const m of src.matchAll(CITE_RE)) {
    let p = m[1].replace(/\\/g, '/').replace(/[.:!?…]+$/, '');
    let glob = null;
    const star = p.indexOf('*');
    if (star >= 0) { const cut = p.lastIndexOf('/', star); glob = p.slice(cut + 1); p = p.slice(0, cut); }
    let abs = null;
    if (path.isAbsolute(p) && p.includes(`/${topicsName}/`)) abs = path.resolve(p);
    else if (p === 'tmp' || p.startsWith('tmp/')) {
      abs = dataPath(brainDir, 'topics', id, ...p.split('/'));
      if (orNamed && !statOf(abs)) abs = dataPath(brainDir, 'topics', or, ...p.split('/'));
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
 * of another topic saves its own files into this one, nothing else of this topic: a project 2026-11-18). `ctx`: the
 * session, which names the project repo of the topic (resultsHome); without it the results are those of the brain.
 * Returns { ops, repo, saved: [{ name, via, from }], skipped: [{ from, reason }], dirs: [abs], byHand, moved }: `ops` are
 * the ops of the brain (the bindings; a result of a topic without a project repo), `repo` is null or { name, dir, branch,
 * ops } with the results that go into the project repo. Write them with writeRepoResults or startRepoResults first, the
 * brain ops after (the data before the record that names it); hasWrites says whether there is anything to write.
 */
export function syncResults(brainDir, id, { ctx = null, policy = {}, extra = [], handover = null, onlyExtra = false, now = Date.now() } = {}) {
  const empty = { ops: [], repo: null, saved: [], skipped: [], dirs: [], unread: [] };
  if (!resultsActive(brainDir) || !id || !readTopicRecord(brainDir, id)) return empty;
  const L = layoutOf(brainDir);
  const topicDir = dataPath(brainDir, 'topics', id);
  const reserved = new Set([L.topicFile, L.handover, L.topicTmp, L.holderFile].filter(Boolean));
  const max = maxBytes(policy);
  const before = readBindings(brainDir, id);
  const bindings = { ...before };
  const ops = [];
  const store = resultsHome(ctx, id, brainDir);
  const repoOps = [];
  // The ops of the results: of the project repo, or of the brain.
  const data = store.repo ? repoOps : ops;
  // Cited files the check cannot read: done --topic leaves them on this machine for a while (shown-images.mjs).
  const unread = () => Object.values(bindings).filter((b) => b?.from && b.refused?.unread).map((b) => path.join(brainDir, ...b.from.split('/')));
  const done = (rest = {}) => ({ unread: unread(), ops, repo: store.repo ? { ...store.repo, ops: repoOps } : null, saved, skipped, ...rest });
  const saved = [];
  const skipped = [];
  const at = new Date(now).toISOString();
  const savedNames = () => store.files().filter((n) => !n.includes('/') && !reserved.has(n));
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
      const twin = h && savedNames().find((n) => !bindings[n]?.from && store.same(n, src));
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
    const cur = store.has(n);
    if (cur && store.same(n, src)) return;
    // A result written after its source changed last (a pull of another machine's save, a manual save) is not overwritten
    // by an older work file; the source wins once it changes again.
    if (cur && !((statOf(path.join(brainDir, ...b.from.split('/')))?.mtimeMs ?? 0) > store.time(n))) return;
    // No secret and no list of personal data goes into git without a decision of the agent (report-3bb6d49e, 2026-12-15:
    // raw orders cited by the handover pushed the IBANs of customers into the repo of the project, twice). save.mjs result
    // is that decision; a refused content is remembered by its hash, so an unchanged source is not read again each turn.
    if (b.via !== 'save') {
      const h = sha(src);
      // A file its author closed to everyone else (chmod 600) holds what only the owner may read; a bare password has no
      // form the content check knows (report-8ea2b716, 2026-12-31). 50 of 48 846 work files of all brains are closed.
      const closed = ((statOf(path.join(brainDir, ...b.from.split('/')))?.mode ?? 0o777) & 0o077) === 0;
      if (b.refused?.sha === h && !!b.refused.closed === closed) return;
      // An image, a PDF or an archive is not readable for the check: screenshots of a live app with the names of customers
      // went into git because a handover named them as evidence (report-ccf81a90, 2027-01-01; 109 such files so far).
      const unread = !closed && isBinary(src);
      const why = closed ? 'closed to its owner (mode 600)' : unread ? 'no text to check for personal data (an image, PDF, archive)' : sensitiveContent(src);
      if (why) {
        bindings[n] = { ...b, refused: { sha: h, why, ...(closed ? { closed } : {}), ...(unread ? { unread } : {}) } };
        skipped.push({ from: b.from, reason: unread ? `${why}: stays in tmp/, evidence needs nothing more; only a result without personal data: save.mjs result` : `${why}: not put into git; save a copy without it (save.mjs result), else it stays in tmp/` });
        return;
      }
    }
    if (b.refused) { const { refused, ...kept } = b; bindings[n] = kept; }
    data.push({ path: store.rel(n), content: src });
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
    const same = prev?.from === owner.from;
    bindings[n] = { from: owner.from, via: same ? prev.via : via, ...(url || prev?.url ? { url: url || prev.url } : {}), at: same ? prev.at : at, ...(same && prev.refused ? { refused: prev.refused } : {}) };
  };

  for (const e of extra) bind(path.resolve(e.abs), e.via, { url: e.url || null, name: e.name || null });
  const only = onlyExtra ? new Set(extra.map((e) => tmpOwner(brainDir, path.resolve(e.abs))?.from).filter(Boolean)) : null;
  if (only) {
    for (const [n, b] of Object.entries(bindings)) if (b?.from && only.has(b.from)) copy(n, b);
    if (JSON.stringify(bindings) !== JSON.stringify(before)) ops.push(fieldsOp(brainDir, id, { [RESULTS_FIELD]: bindings }));
    return done({ dirs: [] });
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
  // A work file of another topic is that topic's: its done --topic saves it here before it ends (saveBeforeClose), until
  // then the path is good and a copy would only double it.
  for (const f of cited.files) { const o = tmpOwner(brainDir, f); if (bound.has(o?.from) || (o?.topic === id && !throwawayWork(o.rel))) bind(f, 'handover'); }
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
      if (hits.length === 1) { if ((statOf(hits[0])?.mtimeMs ?? 0) > store.time(n) && !byFrom().has(tmpOwner(brainDir, hits[0])?.from)) bind(hits[0], 'inferred', { name: n }); }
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
  const moved = [];
  const topicRel = dataRel(brainDir, 'topics', id);
  const diff = store.repo ? null : git(['-c', 'core.quotepath=false', 'diff', '--name-status', '--no-renames', 'HEAD', '--', topicRel], { cwd: brainDir });
  for (const line of diff?.ok ? diff.stdout.split('\n').filter(Boolean) : []) {
    const [status, rel] = line.split('\t');
    const n = rel?.slice(topicRel.length + 1);
    if (!n || n.includes('/') || reserved.has(n) || ops.some((op) => op.path === rel)) continue;
    if (status === 'D') { ops.push({ path: rel, remove: true }); delete bindings[n]; byHand.push({ name: n, removed: true }); }
    else if (status === 'M') { const cur = store.read(n); if (cur) { ops.push({ path: rel, content: cur }); byHand.push({ name: n, removed: false }); } }
  }
  // A fresh copy of its source goes into the repo in this write: the brain copy is not moved over it.
  const move = moveOps(brainDir, store, { skip: (rel) => repoOps.some((op) => op.path === rel) });
  repoOps.push(...move.copy);
  ops.push(...move.remove);
  moved.push(...move.moved);
  if (JSON.stringify(bindings) !== JSON.stringify(before)) ops.push(fieldsOp(brainDir, id, { [RESULTS_FIELD]: bindings }));
  return done({ dirs: cited.dirs, byHand, moved });
}

/**
 * The move of the results still in the topic folder of the brain into the project repo of the topic (`store`, resultsHome),
 * in two writes, so no failure loses a result: `copy` are the ops of the repo (a result origin of the repo does not hold
 * yet), `remove` the ops of the brain for a result that is read on origin of the repo (written by an earlier sync).
 * Both places hold another content (a machine on an older workflow saved into the brain after the move): the brain file
 * holds when the copy in the repo is one of its earlier versions, else the later commit; the history of git keeps the
 * other. Used by the sync of a topic and by scripts/results-move.mjs.
 */
export function moveOps(brainDir, store, { skip = () => false } = {}) {
  const out = { copy: [], remove: [], moved: [] };
  if (!store.repo) return out;
  for (const n of store.left()) {
    const rel = store.rel(n);
    if (skip(rel)) continue;
    const cur = store.brain.read(n);
    if (!cur) continue;
    const brainRel = store.brain.rel(n);
    const brainTime = () => Number(git(['log', '-1', '--format=%ct', '--', brainRel], { cwd: brainDir }).stdout) * 1000;
    // The copy in the repo is an earlier version of this very file (the move copied it, and a machine on an older workflow
    // or with unpushed commits changed the brain file since): the brain file is its successor, whatever the times say (the
    // commit of a move carries the time of the move, not of the content; report-f02efebf, 2026-12-09).
    const successor = () => git(['log', '--format=', '--raw', '--no-abbrev', '--', brainRel], { cwd: brainDir }).stdout.includes(store.blob(n));
    if (store.inRepo(n) && (store.same(n, cur) || (!successor() && store.time(n) >= brainTime()))) out.remove.push({ path: brainRel, remove: true });
    else { out.copy.push({ path: rel, content: cur }); out.moved.push(n); }
  }
  return out;
}

/** A sync has something to write (into the project repo or into the brain). */
export const hasWrites = (res) => res.ops.length > 0 || (res.repo?.ops.length ?? 0) > 0;

/** The syncs grouped by the project repo their results go into: [{ repo, ids, ops }]. */
function repoGroups(plans) {
  const groups = new Map();
  for (const { id, res } of plans) {
    if (!res.repo?.ops.length) continue;
    const g = groups.get(res.repo.dir) || { repo: res.repo, ids: [], ops: [] };
    g.ids.push(id);
    g.ops.push(...res.repo.ops);
    groups.set(res.repo.dir, g);
  }
  return [...groups.values()];
}

const errorLine = (err) => String(err?.message || err).split('\n')[0];
// lazyFetch (own-clone.mjs): a result is a whole file of the one holder of its topic, so the write starts on the origin
// the clone knows. A refusal the lazy write could not settle (the same result changed on origin too) is written again on
// the pulled origin: the result of this machine, newer than its source said, holds.
const repoWrite = (ctx, g, message, opts = {}) => contentWrite(ctx, g.repo.dir, g.ids[0], { ops: g.ops, message, ...opts });

/**
 * Write the results of syncs (`plans`: [{ id, res }]) into their project repos, before the brain ops of the same syncs
 * (the data before the record that names it). One commit and one push per repo. Returns { failed, notes }: `failed` maps
 * the id of a topic whose results were not written to the reason (leave its brain ops out), `notes` are lines for the agent.
 */
/**
 * The second way of a write that began without a fetch (lazyFetch): the same write on a fetched clone. Not after a failure
 * of origin (own-clone.mjs remoteError): that one ends the same way and waits for the network a second time (10 s in
 * place of 5 with origin away, measured 2026-12-08). Nor after a commit the repo refused on the same origin (`refused`):
 * its hook runs again and refuses again (report-b06e5017, 2026-12-22).
 */
const again = (err, write) => { if (err?.remote || err?.refused) throw err; return write(); };

export function writeRepoResults(ctx, plans, { message }) {
  const failed = new Map();
  const notes = [];
  for (const g of repoGroups(plans)) {
    try {
      let res;
      try { res = repoWrite(ctx, g, message, { lazyFetch: true }); } catch (err) { res = again(err, () => repoWrite(ctx, g, message)); }
      notes.push(...repoNotes(g, res));
    } catch (err) { for (const id of g.ids) failed.set(id, errorLine(err)); }
  }
  return { failed, notes };
}

/**
 * The same write for a hook (the end of a turn, a page shown to the operator): the commits are made before this returns
 * and the pushes run as promises, so the caller writes and pushes the brain meanwhile (operator 2026-12-08: the pushes
 * of the two repositories in parallel). The order of the local commits stays serial: the data, then the record of the
 * brain. Returns { failed, done }: `failed` as writeRepoResults for a commit that was refused; `done` resolves to
 * { failed, notes } of the pushes. A push that failed after the brain was written loses nothing: the work file stays, and
 * the next sync reads the repo, finds the result missing or older, and writes it again.
 */
export function startRepoResults(ctx, plans, { message }) {
  const failed = new Map();
  const pending = [];
  for (const g of repoGroups(plans)) {
    try {
      let p;
      try { p = repoWrite(ctx, g, message, { lazyFetch: true, overlap: true }); } catch (err) { p = again(err, () => repoWrite(ctx, g, message, { overlap: true })); }
      pending.push(p.catch((err) => again(err, () => repoWrite(ctx, g, message))).then((res) => ({ notes: repoNotes(g, res) }), (err) => ({ ids: g.ids, error: errorLine(err) })));
    } catch (err) { for (const id of g.ids) failed.set(id, errorLine(err)); }
  }
  const done = Promise.all(pending).then((all) => {
    const late = new Map();
    for (const r of all) for (const id of r.ids || []) late.set(id, r.error);
    return { failed: late, notes: all.flatMap((r) => r.notes || []) };
  });
  return { failed, done };
}

/** What a write into a project repo tells the agent beside the saved line: a checkout that does not show the results yet. */
const repoNotes = (g, res) => (res?.committed ? res.notes.map((n) => `${g.repo.name}: ${n}`) : []);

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
  if (res.saved.length) parts.push(`results of ${id} saved from the work files (P-078)${res.repo ? ` into ${res.repo.name}/${dataRel(res.repo.dir, 'topics')}/${id}/ (the repo of its project)` : ''}: ${res.saved.slice(0, 6).map((s) => `${s.name} <- ${s.from} (${s.via}${s.fresh ? ', new' : ''})`).join(', ')}${res.saved.length > 6 ? `, … (+${res.saved.length - 6})` : ''}`);
  for (const reason of [...new Set(res.skipped.map((s) => s.reason))].slice(0, 3)) {
    const of = res.skipped.filter((s) => s.reason === reason).map((s) => s.from);
    parts.push(`not saved: ${of.slice(0, 3).join(', ')}${of.length > 3 ? `, … (+${of.length - 3})` : ''} (${reason})`);
  }
  if (res.moved?.length) parts.push(`${res.moved.length} result(s) of ${id} move from the brain to ${res.repo.name} (the data of a topic belongs to the repo of its project; the brain copy is removed by a later sync)`);
  if (res.byHand?.length) parts.push(`results of ${id} changed by hand are committed as they are: ${res.byHand.slice(0, 6).map((r) => `${r.name}${r.removed ? ' (removed)' : ''}`).join(', ')}; the history of git keeps the state before. Next time save a result with save.mjs result and remove one with brain.mjs remove, not with rm or cp in the topic folder (P-040)`);
  return parts.length ? parts.join('; ') : null;
}
