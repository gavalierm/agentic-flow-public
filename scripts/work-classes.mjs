// Classes of the work files in topics/<id>/tmp/ (operator 2026-11-19: 13 GB of work files in one domain, mostly full shop
// exports; "helper files go at once, temporary ones stay until the triage"):
//   - helper (tmp/_pomocne/): the output of one step that can be made again (an export to read, a download, a log, a
//     script for one run); the end of every turn that does not wait for a job removes it;
//   - backup (tmp/_zalohy/, also a folder named zaloha or zalohy in tmp/): a copy taken before a write to production
//     (D-0021 of a domain); the first one of the topic and the last BACKUP_KEEP stay, the end of a turn removes the rest.
//     The limit counts all backup folders of the topic together (operator 2026-12-07: a limit for each folder left 62
//     full shop exports, 4.2 GB, in 24 backup folders of one brain);
//   - a series of snapshots (a large file whose name has a UTC stamp, `export-20261214T081822Z.csv`, outside the backup and
//     helper folders): a full download a tool takes again at each run; the newest of each series in a folder and the one
//     before it stay, the end of a turn removes the older ones (operator 2026-12-15: 41 full shop exports of 75 MB in the
//     work files of one brain; "keep always one previous, so it can go back to it");
//   - temporary (the rest of tmp/): the state of the work; it stays until done --topic (P-062).
//   - a work copy of a skill (a folder with SKILL.md in tmp/) is temporary while it holds a change. One that holds only
//     versions the git of the brain has, and that nobody changed for a day, goes at the end of a turn (operator
//     2026-11-29, audit of one brain: 4 511 scripts in the work files of 14 topics, 3 305 of them a version of a skill
//     script; a skill is edited in a copy and saved by save.mjs skill --script (P-013), a new copy came with every
//     round of edits (sk, sk2, ... sk17), one skill held 143 scripts, and nothing removed a copy before done --topic).
// Names linked to one file (a hardlink) are one backup. The size of a held work folder is checked at most once an hour.
import fs from 'node:fs';
import path from 'node:path';
import { sizeOf, human, tmpFiles, workFinding } from './leftovers.mjs';
import { MAIN, hasScratch, topicHome } from './layout.mjs';
import { workDir, HELPER_DIR, BACKUP_DIR } from './topic-files.mjs';
export { HELPER_DIR, BACKUP_DIR };
import { git, removeTreeExcept, lexicallyInside } from './util.mjs';

export const BACKUP_DIRS = Object.freeze(new Set([BACKUP_DIR, 'zaloha', 'zalohy']));
export const BACKUP_KEEP = 3;
/** The lifetime of the helper folder, told to the agent after a shell call of `work-dir.mjs --helper` (hooks/post-tool-use.mjs):
 * an agent kept in it the data a build read in the next turn (2026-12-15). Not on stderr of work-dir.mjs: an agent read the
 * path with 2>&1 and made folders named by this note in the clone of the workflow (a machine with Windows, 2026-12-22). */
export const HELPER_NOTE = 'the end of this turn empties the helper folder (work-dir.mjs --helper): put there only what one step makes again (an export to read, a download, a log); a file a later turn, a build or a page reads goes to the work files folder itself (work-dir.mjs without --helper); read the path from stdout only, without 2>&1';
export const SIZE_CHECK_MS = 60 * 60 * 1000;
const SKIP = new Set(['node_modules', '.git']);
/** A work copy of a skill that holds nothing new stays this long after its last change. */
export const SKILL_COPY_KEEP_MS = 24 * 60 * 60 * 1000;
const SKILL_FILE = 'SKILL.md';

/**
 * The helper folder of this thread's work files where the end of a turn empties it (layouts without scratch/, a held
 * topic other than main), else null: the start block and a worker brief name it (operator 2026-11-29, audit: of 2 415
 * script files agents wrote in 21 days at least half ran once, workers wrote 68 %, 4 % went to the helper folder, because
 * only the line of a folder over the size limit named it).
 */
export function helperDir(ctx, dir = workDir(ctx)) {
  if (!dir || !ctx?.projectDir || hasScratch(topicHome(ctx.brainDir, ctx.projectDir))) return null;
  return path.basename(path.dirname(dir)) === MAIN ? null : path.join(dir, HELPER_DIR);
}

/**
 * Folders of tmp/ named one of `names` (to the depth 3, not in node_modules or a dot folder). A helper or backup folder is
 * not searched inside: what is in it is of its class.
 */
function foldersNamed(tmp, names, depth = 3) {
  const found = [];
  const walk = (dir, d) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || SKIP.has(e.name)) continue;
      const p = path.join(dir, e.name);
      if (names.has(e.name)) found.push(p);
      else if (d > 1 && e.name !== HELPER_DIR && !BACKUP_DIRS.has(e.name)) walk(p, d - 1);
    }
  };
  walk(tmp, depth);
  return found;
}
const HELPER_DIRS = new Set([HELPER_DIR]);

/**
 * Remove the content of the helper folders of tmp/ (the folders stay) except the files of `keep` (images shown in T3):
 * { files, bytes } removed. Also a helper folder in a folder of the work (`work-dir.mjs --helper` of a skill given
 * --work-dir <folder>): 13 of them in one brain, never emptied while only tmp/_pomocne was (2026-12-15).
 */
export function clearHelpers(tmp, keep = []) {
  const out = { files: 0, bytes: 0 };
  for (const dir of foldersNamed(tmp, HELPER_DIRS)) {
    let entries = [];
    try { entries = fs.readdirSync(dir); } catch { continue; }
    for (const name of entries) {
      const p = path.join(dir, name);
      if (keep.some((f) => lexicallyInside(p, f))) { removeTreeExcept(p, keep); continue; }
      const w = sizeOf(p);
      try { fs.rmSync(p, { recursive: true, force: true }); out.files += w.files; out.bytes += w.bytes; } catch { /* in use */ }
    }
  }
  return out;
}

/** Backup folders in tmp/ (to the depth 3, not in node_modules, a dot folder or a helper folder). */
export const backupFolders = (tmp, depth = 3) => foldersNamed(tmp, BACKUP_DIRS, depth);

/** The UTC stamp in the name of one snapshot of a series (`export-20261214T081822Z.csv`). */
const STAMP = /\d{8}T\d{6}Z/;
/** A snapshot this large is a full download (a shop export has 75 MB); a series of small files may be a history: it stays. */
export const SERIES_MIN_BYTES = 10 * 1024 * 1024;
/** Snapshots of a series that stay: the newest and the one before it (operator 2026-12-15: "it cannot go back to it then"). */
export const SERIES_KEEP = 2;
/**
 * The older snapshots of each series of tmp/ (operator 2026-12-15: "how can the skill still make tens of GB"): files of one
 * folder whose names differ only by the stamp, a full download a tool takes again at each run (a skill of a shop saves the
 * whole export of the shop at each read, 75 MB; one brain held 41 of them in work folders, 19 from one day). The newest
 * SERIES_KEEP of a series stay, the older ones of SERIES_MIN_BYTES or more go. Never in a backup folder (the copy before a write keeps its
 * own rotation, pruneBackups) nor in a helper folder (emptied whole); a file of `keep` stays. [{ file, bytes }] removed.
 */
export function pruneSeries(tmp, { keep = [], depth = 3 } = {}) {
  const removed = [];
  const walk = (dir, d) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    const series = new Map();
    for (const e of entries) {
      if (e.isDirectory()) {
        if (d > 1 && !e.name.startsWith('.') && !SKIP.has(e.name) && e.name !== HELPER_DIR && !BACKUP_DIRS.has(e.name)) walk(path.join(dir, e.name), d - 1);
        continue;
      }
      const m = e.isFile() ? STAMP.exec(e.name) : null;
      if (!m) continue;
      const key = e.name.replace(STAMP, '\0');
      if (!series.has(key)) series.set(key, []);
      series.get(key).push({ name: e.name, stamp: m[0] });
    }
    for (const list of series.values()) {
      list.sort((a, b) => a.stamp.localeCompare(b.stamp));
      for (const f of list.slice(0, -SERIES_KEEP)) {
        const file = path.join(dir, f.name);
        if (keep.some((k) => lexicallyInside(file, k))) continue;
        let st;
        try { st = fs.statSync(file); } catch { continue; }
        if (st.size < SERIES_MIN_BYTES) continue;
        try { fs.unlinkSync(file); removed.push({ file, bytes: st.size }); } catch { /* in use */ }
      }
    }
  };
  walk(tmp, depth);
  return removed;
}

/**
 * Keep the first backup and the last `keep` of the given backup folders taken together (the folders of one topic; files
 * directly in a folder, by time; the names of one hardlinked file are one backup), remove the other files:
 * [{ name, dir, bytes }] removed.
 */
export function pruneBackups(dirs, keep = BACKUP_KEEP) {
  const groups = new Map();
  for (const dir of [dirs].flat()) {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (!e.isFile()) continue;
      let st;
      try { st = fs.statSync(path.join(dir, e.name)); } catch { continue; }
      const key = `${st.dev}:${st.ino}`;
      const g = groups.get(key) || { files: [], time: st.mtimeMs, bytes: st.size };
      g.files.push({ dir, name: e.name });
      groups.set(key, g);
    }
  }
  const list = [...groups.values()].sort((a, b) => a.time - b.time);
  if (list.length <= keep + 1) return [];
  const removed = [];
  for (const g of list.slice(1, list.length - keep)) {
    for (const f of g.files) {
      try { fs.unlinkSync(path.join(f.dir, f.name)); removed.push({ ...f, bytes: g.files.at(-1) === f ? g.bytes : 0 }); } catch { /* gone */ }
    }
  }
  return removed;
}

/** Folders with a SKILL.md in tmp/ (to the depth 5; not in a clone, node_modules, a dot, helper or backup folder). */
export function skillCopies(tmp, depth = 5) {
  const found = [];
  const walk = (dir, d) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    if (entries.some((e) => e.name === '.git')) return;
    if (dir !== tmp && entries.some((e) => e.isFile() && e.name === SKILL_FILE)) { found.push(dir); return; }
    if (d < 1) return;
    for (const e of entries) {
      if (!e.isDirectory() || e.isSymbolicLink() || e.name.startsWith('.') || SKIP.has(e.name) || e.name === HELPER_DIR || BACKUP_DIRS.has(e.name)) continue;
      walk(path.join(dir, e.name), d - 1);
    }
  };
  walk(tmp, depth);
  return found;
}

/** Files of a folder, or null when it holds something that is no plain file (a link, a socket): such a folder stays. */
function plainFiles(dir) {
  const out = [];
  const walk = (a) => {
    for (const e of fs.readdirSync(a, { withFileTypes: true })) {
      const p = path.join(a, e.name);
      if (e.isDirectory() && !e.isSymbolicLink()) { if (!walk(p)) return false; continue; }
      if (!e.isFile()) return false;
      const st = fs.statSync(p);
      out.push({ path: p, time: st.mtimeMs, bytes: st.size });
    }
    return true;
  };
  try { return walk(dir) ? out : null; } catch { return null; }
}

/**
 * Remove the work copies of skills in tmp/ that hold nothing to lose: every file is a version the history of the brain
 * holds (git hash of the file among the objects of HEAD) and no file changed for `keepMs`. A copy with one changed or new
 * file stays whole (its tests need the files beside it). Folders the removal left empty go too.
 * Cost (P-079): one walk of the folder names; git runs only when an old copy exists. Returns [{ dir, files, bytes }].
 */
export function clearSkillCopies(brainDir, tmp, { now = Date.now(), keepMs = SKILL_COPY_KEEP_MS, keep = [] } = {}) {
  const old = [];
  for (const dir of skillCopies(tmp)) {
    if (keep.some((f) => lexicallyInside(dir, f))) continue;
    const files = plainFiles(dir);
    if (files?.length && files.every((f) => now - f.time >= keepMs)) old.push({ dir, files });
  }
  if (!old.length) return [];
  const objects = git(['rev-list', '--objects', '--no-object-names', 'HEAD'], { cwd: brainDir, maxBuffer: 512 * 1024 * 1024 });
  if (!objects.ok) return [];
  const known = new Set(objects.stdout.split('\n'));
  const removed = [];
  for (const { dir, files } of old) {
    const hashes = git(['hash-object', '--stdin-paths'], { cwd: brainDir, input: files.map((f) => f.path).join('\n') });
    const ids = hashes.ok ? hashes.stdout.trim().split('\n') : [];
    if (ids.length !== files.length || !ids.every((id) => known.has(id))) continue;
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { continue; }
    removed.push({ dir: path.relative(tmp, dir).split(path.sep).join('/'), files: files.length, bytes: files.reduce((n, f) => n + f.bytes, 0) });
    for (let up = path.dirname(dir); up !== tmp && up.startsWith(tmp + path.sep); up = path.dirname(up)) {
      try { fs.rmdirSync(up); } catch { break; }
    }
  }
  return removed;
}

/** The line for the removed work copies of skills, or null. */
export function skillCopiesLine(id, removed) {
  if (!removed.length) return null;
  const files = removed.reduce((n, r) => n + r.files, 0);
  return `work files of topic ${id}: ${removed.length === 1 ? 'a work copy of a skill' : `${removed.length} work copies of skills`} removed from tmp/ (${removed.slice(0, 4).map((r) => r.dir).join(', ')}${removed.length > 4 ? `, +${removed.length - 4} more` : ''}; ${files} file${files === 1 ? '' : 's'}, ${human(removed.reduce((n, r) => n + r.bytes, 0))}): every file was a version the git of the brain holds and none changed for a day. To edit a skill keep one copy and write over it (not sk2, sk3); an old version: git show <commit>:<path>`;
}

/**
 * Backup folders of a topic's tmp/ whose files the end of a turn rotates (tidyWork of Stop): a size limit does not count
 * them, the flow bounds them by itself (operator 2026-11-20: 936 MB of rotated backups of 4 topics were alone over the
 * limit of the brain, so the finding could never go away by a triage). Topic main is never tidied: it counts in full.
 */
export const rotatedDirs = (id, tmp) => (id === MAIN ? [] : backupFolders(tmp));

/** The work files finding of a repository (leftovers.mjs workFinding) without the backups the flow rotates. */
export const repoWorkFinding = (dir, map, opts = {}) => workFinding(dir, map, { ...opts, keptDirs: rotatedDirs });

/** The line for a work folder over the limit (the rotated backups not counted), else null. */
export function sizeLine(id, tmp, limit) {
  const w = { bytes: tmpFiles(tmp, { keep: rotatedDirs(id, tmp) }).files.reduce((n, f) => n + f.bytes, 0) };
  if (w.bytes <= limit) return null;
  return `work files of topic ${id}: ${human(w.bytes)} in tmp/ (limit ${human(limit)}). Put a helper file (an export to read, a download, a log, a one-run script) in tmp/${HELPER_DIR}/ (work-dir.mjs --helper; the end of the turn removes it) and a backup before a write in tmp/${BACKUP_DIR}/ (work-dir.mjs --backup; the first and the last ${BACKUP_KEEP} of the topic stay); remove what the topic does not need (P-062)`;
}
