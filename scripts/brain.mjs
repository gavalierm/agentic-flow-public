// Single writer for the brain repository (P-040, P-037, P-025, P-013).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { git, gitRemote, PUSH_REFUSED, remoteDiagnosis, readJson, toPosix, removeTree, removeTreeExcept, dropStaleGitLocks, gitLockHint, cutShort, PLUGIN_ROOT, escapeRe, SETTLE_CONFLICT } from './util.mjs';
import { BRAIN_COMMIT_TAG, BRAIN_SCRIPT_ENV, brainScriptEnv, inSubagent, machineName, sameMachine, policyOver, approverOf, readThreadState, loadPolicy } from './config.mjs';
import { rightsChanges, rightsRefusal, approverRefusal } from './policy-layers.mjs';
import { turnLifts } from './bypass.mjs';
import { checkBrainFile } from './brain-checks.mjs';
import { withLock as dirLock, stamp, live } from './lock.mjs';
import { dataPath, dataRel, dataLayoutVersion, layoutFor } from './layout.mjs';
import { brainName } from './brain-id.mjs';
import { readHolderRecord, mergeTopicOps, splitTema, listTopicRecords } from './topic-files.mjs';
import { INDEX_FILE, hasDataIndex, refreshIndex, commitIndexAfterMerge, indexWriteError, refreshDeployIgnores, formatDeployIgnores } from './data-index.mjs';

/**
 * Serializes brain mutations of all processes on this machine that share one brain clone (several threads of one
 * project, P-040): git index and HEAD are single-writer. Lock = directory in .git (atomic mkdir), reentrant within a
 * process, stale after LOCK_STALE_MS (crashed holder). Waits up to LOCK_WAIT_MS, then fails with a clear error.
 */
const LOCK_WAIT_MS = 60000;
const LOCK_STALE_MS = 120000;

export function brainLockPath(brainDir) {
  return path.join(brainDir, '.git', 'workflow-write.lock');
}

export function withBrainLock(brainDir, fn) {
  if (!brainDir || !fs.existsSync(path.join(brainDir, '.git'))) return fn();
  // Only the outermost entry settles what a dead process left: a nested one is inside our own write or rebase.
  return withLock(brainLockPath(brainDir), (info) => {
    if (!lockDepth) recoverWrite(brainDir, info?.orphan);
    lockDepth += 1;
    try { return fn(); } finally { lockDepth -= 1; }
  }, 'brain is busy');
}
let lockDepth = 0;

// A write that died between its file changes and its commit (the turn was interrupted, the process was killed) left the
// brain with uncommitted changes: the files of a topic removed by done --topic and never committed blocked every sync,
// the claim of the topic and its own second done (doma-pc 2026-11-22; the operator finished the removal by hand).
// So a removal cannot be half done (operator 2026-11-22): it is committed first (git rm --cached, the files stay), and
// the files leave the disk after the commit. The commit is the truth: before it nothing changed, after it the topic is
// closed whatever happens to the files. The writer notes its paths before it changes anything; the next script that
// takes the brain lock makes the paths of a dead writer what the last commit says (a committed removal is finished, an
// uncommitted change is undone). A file a program still holds after the commit waits in a list and goes at a later lock.
const journalPath = (brainDir) => path.join(brainDir, '.git', 'workflow-write.journal');
const cleanupPath = (brainDir) => path.join(brainDir, '.git', 'workflow-write.cleanup');
const syncNotePath = (brainDir) => path.join(brainDir, '.git', 'workflow-sync.note');
const syncTasksPath = (brainDir) => path.join(brainDir, '.git', 'workflow-sync.tasks');

/**
 * What a sync settled by itself and the agent has to check (keepWhole, setAside): one line per task, kept in the clone
 * until an agent of this machine reads it. A sync runs in hooks whose output no agent sees (Stop, the pull of the session
 * start), so the result of the sync does not carry these lines.
 */
export function leaveSyncTasks(brainDir, lines) {
  if (!lines.length) return;
  try { fs.appendFileSync(syncTasksPath(brainDir), lines.map((l) => `${l}\n`).join('')); } catch { /* a read-only clone had no sync either */ }
}

/**
 * A push left to a background process (pushLater): the mark lives until a sync of this clone pushes, so the end of the
 * turn knows a save waits to go out (pendingPush). The commit is there before the mark: nothing is lost if the process dies.
 */
const pushMarkPath = (brainDir) => path.join(brainDir, '.git', 'workflow-push.pending');
export const pendingPush = (brainDir) => fs.existsSync(pushMarkPath(brainDir));
/** The background process of push-later.mjs writes its pid into the mark when it starts. */
export const markPushing = (brainDir) => { try { fs.writeFileSync(pushMarkPath(brainDir), JSON.stringify({ at: new Date().toISOString(), pid: process.pid })); } catch { /* the mark is a hint */ } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; } };
/**
 * A background push still runs: its process lives, or it has not started yet (a mark without a pid, under 15 s old).
 * The end of the turn does not wait for it under the lock (it would bring back the wait the background push removed).
 */
export function pushInFlight(brainDir) {
  const mark = readJson(pushMarkPath(brainDir), null);
  if (!mark) return false;
  if (mark.pid) return alive(mark.pid);
  return Date.now() - Date.parse(mark.at || 0) < 15000;
}
const pushed = (brainDir) => { try { fs.rmSync(pushMarkPath(brainDir), { force: true }); } catch { /* a read-only clone pushes nothing */ } };

/**
 * The push of a write the caller need not wait for (save of memory, rule or skill: one exchange with GitHub is about 2 s,
 * and a thread that holds a topic made two, operator 2026-12-20). A detached process syncs the clone (brainPush: only its
 * rebase holds the lock, so the next write does not wait for the network); a sync that does not push leaves a task for the agent (leaveSyncTasks), and the
 * end of the turn pushes in the foreground whatever is still marked (hooks/stop.mjs). WORKFLOW_PUSH_FOREGROUND=1: in place.
 */
export function pushLater(brainDir) {
  if (process.env.WORKFLOW_PUSH_FOREGROUND === '1') return false;
  try {
    fs.writeFileSync(pushMarkPath(brainDir), JSON.stringify({ at: new Date().toISOString() }));
    const child = spawn(process.execPath, [path.join(PLUGIN_ROOT, 'scripts', 'push-later.mjs'), brainDir], { detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, ...brainScriptEnv() } });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch { pushed(brainDir); return false; }
}

/** The tasks of leaveSyncTasks, taken once: the caller shows them to the agent (session start, prompt, brain.mjs sync). */
export function takeSyncTasks(brainDir) {
  const file = syncTasksPath(brainDir);
  if (!fs.existsSync(file)) return [];
  const taken = `${file}.${process.pid}`;
  try {
    fs.renameSync(file, taken);
    const lines = fs.readFileSync(taken, 'utf8').split('\n').filter(Boolean);
    fs.rmSync(taken, { force: true });
    return [...new Set(lines)];
  } catch { return []; }
}
// The last fetch or push of this process that passed, per brain. A sync of a write path (`recent`) that has nothing to push
// takes origin as read for SYNC_RECENT_MS: one save verifies the held locks, syncs before the write and after it, and the
// Stop hook writes several handovers in one run. Only inside one process, as ctx.presynced: a mark on the disk let the old
// holder of a topic write over a takeover made on another machine seconds before (tests/topic.test.mjs, takeover).
const exchanges = new Map();
const SYNC_RECENT_MS = 10000;
const exchanged = (brainDir) => { exchanges.set(path.resolve(brainDir), Date.now()); };
const exchangedLately = (brainDir) => Date.now() - (exchanges.get(path.resolve(brainDir)) ?? -Infinity) < SYNC_RECENT_MS;
// A git lock file younger than this may belong to a git child that outlived its killed parent: the recovery waits for it.
const GIT_LOCK_MS = 10000;

/**
 * A file put back gets the time it had before the write: the time says which of a work file and its saved result is
 * newer (scripts/results.mjs). With the time of the put-back the old result looked newer than the work file for good,
 * was never saved, and done --topic then removed the work file: the only copy (audit 2026-11-22).
 */
function keepTime(brainDir, rel, ms) {
  if (!ms) return;
  try { fs.utimesSync(path.join(brainDir, rel), new Date(ms), new Date(ms)); } catch { /* a folder, or gone */ }
}
const timesOf = (brainDir, rels) => Object.fromEntries(rels.map((rel) => { try { const st = fs.statSync(path.join(brainDir, rel)); return st.isFile() ? [rel, st.mtimeMs] : null; } catch { return null; } }).filter(Boolean));

/** A git call that takes paths of a failed write out of the index; throws `indexHeld` when another git still holds it. */
function releaseIndex(brainDir, args) {
  const r = git(args, { cwd: brainDir });
  if (!r.ok && /index\.lock/.test(r.stderr)) throw Object.assign(new Error(`the write is not put back yet (${firstLine(r.stderr)}); the next brain write does it`), { indexHeld: true });
}

/** Puts a failed write back and throws its error; when the index is held, that is told with it and the note stays. */
function putBackAndThrow(err, back) {
  try { back(); } catch (e) { throw e.indexHeld ? Object.assign(e, { message: `${err.message}; ${e.message}` }) : e; }
  throw err;
}

/**
 * Makes paths what HEAD says, the index too: a tracked one is restored (a removed file comes back), one HEAD does not
 * hold goes. Returns the paths whose files a program still holds. When git cannot change the index (another git holds it),
 * it throws (`indexHeld`) and the files stay: a file that went while the index still listed it was committed by the next
 * writer and then missing on disk, one step from being removed for good (2026-12-31).
 */
function backToHead(brainDir, rels, mtimes = {}) {
  const all = [...new Set(rels)];
  const held = [];
  // In chunks: a path list of a thousand files is over the limit of a command line (Windows: 32 k characters).
  const chunks = (list) => Array.from({ length: Math.ceil(list.length / 200) }, (_, i) => list.slice(i * 200, i * 200 + 200));
  const inHead = new Set(chunks(all).flatMap((part) => git(['ls-tree', '-r', '--name-only', 'HEAD', '--', ...part], { cwd: brainDir }).stdout.split('\n').filter(Boolean)));
  const tracked = all.filter((rel) => inHead.has(rel) || [...inHead].some((f) => f.startsWith(`${rel}/`)));
  const other = all.filter((rel) => !tracked.includes(rel));
  const index = (args) => releaseIndex(brainDir, args);
  for (const part of chunks(tracked)) index(['checkout', '--quiet', 'HEAD', '--', ...part]);
  for (const rel of tracked) keepTime(brainDir, rel, mtimes[rel]);
  for (const part of chunks(other)) index(['rm', '-r', '--quiet', '--cached', '--ignore-unmatch', '--', ...part]);
  for (const rel of other) if (removeTree(path.join(brainDir, rel))) held.push(rel);
  return held;
}

/**
 * Paths removed in git whose files a program held: tried again at every lock, dropped once gone (or committed anew).
 * `spare`: files outside git that stay (op.spare of the write); a retry at a later lock no longer knows them.
 */
function later(brainDir, rels, spare = []) {
  const file = cleanupPath(brainDir);
  const all = [...new Set([...(readJson(file, []) || []), ...rels])].filter((rel) => !git(['cat-file', '-e', `HEAD:${rel}`], { cwd: brainDir }).ok && removeTreeExcept(path.join(brainDir, rel), spare));
  if (all.length) fs.writeFileSync(file, JSON.stringify(all)); else fs.rmSync(file, { force: true });
  return all;
}

/**
 * Under the lock, before the holder works: what a dead workflow process left is settled, and only that. The lock is
 * also taken on a code checkout (save.mjs of a repo decision, a project repo of data 1 and 2), where a person's own
 * rebase or git lock must stay (audit 2026-11-22: the first version aborted a person's rebase there). So every step
 * needs a note the workflow wrote: the sync note (a rebase left in progress is aborted: the brain stood on a detached
 * HEAD, every write failed and `sync` said "pushed"; the commits are intact, the sync rebases again) or the write
 * journal (its paths become what the last commit says; a path whose file the writer did not change, a document the
 * agent wrote in place, is only taken out of the index, its file is the only copy). With a note of a dead process, or
 * the lock of a holder that died (`orphan`, scripts/lock.mjs tells it), the lock files its git left go too.
 */
function recoverWrite(brainDir, orphan = null) {
  const say = (text) => process.stderr.write(`workflow: ${text}\n`);
  const notes = [syncNotePath(brainDir), journalPath(brainDir)].filter((file) => fs.existsSync(file)).map((file) => ({ file, note: readJson(file, null) }));
  // Our own note (the lock is re-entrant) or a live writer under a lock taken over as stale: left alone.
  if (notes.some((n) => n.note?.pid === process.pid || live(n.note))) return;
  // A note with `held` is of a writer that ended well while another, living git held the index: its lock is not ours.
  if (orphan || notes.some((n) => !n.note?.held)) {
    // The lock files of the dead process's git, not older ones (a person's commit with its editor open in a code checkout).
    const since = Math.min(...[orphan, ...notes.map((n) => n.note)].map((n) => Date.parse(n?.at || '')).filter(Number.isFinite), Date.now()) - 2000;
    const gone = dropStaleGitLocks(brainDir, { staleMs: GIT_LOCK_MS, since, wait: true });
    if (gone.length) say(`the git lock(s) a killed git left were removed: ${gone.join(', ')}`);
  }
  for (const { file, note } of notes) {
    if (file === syncNotePath(brainDir)) {
      if (['rebase-merge', 'rebase-apply'].some((d) => fs.existsSync(path.join(brainDir, '.git', d)))) {
        const abort = git(['rebase', '--abort'], { cwd: brainDir });
        say(abort.ok ? 'a brain update from origin a killed process left half done was reset; the next sync runs it again' : `a rebase is left in the brain and could not be aborted: ${firstLine(abort.stderr)}`);
        // The note stays with the rebase: the next lock holder tries again.
        if (!abort.ok) continue;
      }
      if (note?.forward) undoHalfForward(brainDir, note.forward, say);
    } else if (note && Array.isArray(note.paths) && note.paths.length) {
      const keep = Array.isArray(note.keep) ? note.keep : [];
      if (git(['status', '--porcelain', '--', ...note.paths], { cwd: brainDir }).stdout.trim()) {
        // The index is held: the note stays, the next lock holder tries again.
        try {
          later(brainDir, backToHead(brainDir, note.paths.filter((rel) => !keep.includes(rel)), note.mtimes || {}));
          if (keep.length) releaseIndex(brainDir, ['reset', '--quiet', '--', ...keep]);
        } catch (err) { if (!err.indexHeld) throw err; continue; }
        say(`an interrupted brain write was settled (${String(note.message).slice(0, 120)}; ${note.paths.slice(0, 3).join(', ')}${note.paths.length > 3 ? ', …' : ''}): its paths are as the last commit says${keep.length ? `, the file(s) written in place stay as they are (${keep.slice(0, 3).join(', ')})` : ''}; a step that did not finish runs again`);
      }
    }
    fs.rmSync(file, { force: true });
  }
  if (fs.existsSync(cleanupPath(brainDir))) later(brainDir, []);
}

/**
 * A fast-forward that was killed while git wrote the files (brainPull at the session start): HEAD did not move, some
 * files are of the new commit already and the new ones lie there untracked; every later update failed on them
 * ("untracked working tree files would be overwritten"). The fast-forward started from a tree with no change in the
 * paths of its diff (git refuses it otherwise), so a path of its
 * diff that holds the new commit's content (or the start of it), or is gone, goes back to HEAD, and a new file of that
 * commit goes; the next update runs it again. A path with other content (an edit made since) stays.
 */
function undoHalfForward(brainDir, { from, to }, say) {
  if (!from || !to || git(['rev-parse', 'HEAD'], { cwd: brainDir }).stdout !== from) return;
  const tree = (ref) => new Map(git(['ls-tree', '-r', ref], { cwd: brainDir }).stdout.split('\n').filter(Boolean).map((line) => { const [meta, rel] = line.split('\t'); return [rel, meta.split(' ')[2]]; }));
  const old = tree(from);
  const next = tree(to);
  const paths = [...new Set([...old.keys(), ...next.keys()])].filter((rel) => old.get(rel) !== next.get(rel));
  const there = paths.filter((rel) => fs.existsSync(path.join(brainDir, rel)));
  const hashes = there.length ? git(['hash-object', '--stdin-paths'], { cwd: brainDir, input: `${there.join('\n')}\n` }).stdout.split('\n') : [];
  const now = new Map(there.map((rel, i) => [rel, hashes[i]]));
  const back = paths.filter((rel) => {
    if (!old.has(rel)) return now.has(rel);
    if (!now.has(rel)) return true;
    if (now.get(rel) === old.get(rel)) return false;
    // The file git was writing when it died holds the start of the new content.
    return next.has(rel) && (now.get(rel) === next.get(rel) || cutShort(brainDir, next.get(rel), rel));
  });
  if (!back.length) return;
  backToHead(brainDir, back);
  say(`a brain update from origin a killed process left half written was reset (${back.length} file(s)); the next sync runs it again`);
}

/**
 * A rebase the recovery left: no note of the workflow, so a person (or a workflow before the note) started it. The repo
 * stands on a detached HEAD: a write failed with a git hint and `sync` said "pushed". Returns the way out, or null.
 */
function leftRebase(brainDir) {
  if (!['rebase-merge', 'rebase-apply'].some((d) => fs.existsSync(path.join(brainDir, '.git', d)))) return null;
  const dir = toPosix(brainDir);
  if (fs.existsSync(syncNotePath(brainDir))) return `an update of ${dir} from origin that a killed workflow process left half done could not be reset yet; run the step again. If it stays, the operator drops it: git -C ${dir} rebase --abort (the commits stay)`;
  return `a git rebase is in progress in ${dir} and the workflow did not start it: no write and no sync runs until it ends. The operator finishes it (git -C ${dir} rebase --continue) or drops it (git -C ${dir} rebase --abort; the commits stay)`;
}

/**
 * The same lock on any path (scripts/lock.mjs): the own clone of a repo (spec 4.1, scripts/own-clone.mjs) serializes the
 * writes of the threads of this machine with it. `busy` starts the error after LOCK_WAIT_MS.
 */
export function withLock(lock, fn, busy = 'busy') {
  return dirLock(lock, { waitMs: LOCK_WAIT_MS, staleMs: LOCK_STALE_MS, sleepMs: 50, busy: (dir, age) => `${busy} (another workflow script holds ${dir} for ${Math.round(age / 1000)} s); retry` }, fn);
}

/** Regex source of a literal path part (the map in layout.mjs), for the brain path patterns below. */
/**
 * Brain path patterns of one layout version (memoized). Layout 1: holder.json beside topic.json; layout 2: one .tema.json
 * is the topic file and carries the holder, so there is no separate holder file pattern (holderFile null).
 */
const PATTERNS = new Map();
export function patternsFor(version = 1) {
  if (PATTERNS.has(version)) return PATTERNS.get(version);
  const L = layoutFor(version);
  const topics = escapeRe(L.topics);
  const logs = escapeRe(L.logs);
  const holderFile = L.holderFile === L.topicFile ? null : new RegExp(`^${topics}/([^/]+)/${escapeRe(L.holderFile)}$`);
  const p = {
    oneFile: !holderFile,
    topics: L.topics,
    archive: L.topicArchive,
    topicPath: new RegExp(`^${topics}/([^/]+)/(.+)$`),
    holderFile,
    handoverFile: new RegExp(`^${topics}/([^/]+)/${escapeRe(L.handover)}$`),
    topicFile: new RegExp(`^${topics}/([^/]+)/${escapeRe(L.topicFile)}$`),
    // Files that may change on both sides without being a disagreement (P-037, P-030).
    syncExceptions: [holderFile, new RegExp(`^${logs}/[^/]+\\.log$`), new RegExp(`^${logs}/[^/]+/[^/]+\\.log$`)].filter(Boolean),
  };
  PATTERNS.set(version, p);
  return p;
}
const patternsOf = (brainDir) => patternsFor(dataLayoutVersion(brainDir));

/** Files that may change on both sides without being a disagreement (P-037, P-030), layout 1; patternsFor(v) per version. */
export const SYNC_EXCEPTIONS = patternsFor(1).syncExceptions;

export function currentBranch(brainDir) {
  const res = git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: brainDir });
  return res.ok && res.stdout !== 'HEAD' ? res.stdout : 'main';
}

export function hasRemote(brainDir) {
  return git(['remote', 'get-url', 'origin'], { cwd: brainDir }).ok;
}

/** Age in ms of the oldest commit not on origin (0 when everything is pushed). */
export function oldestUnpushedAgeMs(brainDir) {
  if (!unpushedCount(brainDir)) return 0;
  const branch = currentBranch(brainDir);
  const range = git(['rev-parse', '--verify', '--quiet', `origin/${branch}`], { cwd: brainDir }).ok ? `origin/${branch}..HEAD` : 'HEAD';
  const times = git(['log', '--format=%ct', range], { cwd: brainDir }).stdout.split('\n').filter(Boolean).map(Number);
  return times.length ? Math.max(0, Date.now() - Math.min(...times) * 1000) : 0;
}

export function unpushedCount(brainDir) {
  const branch = currentBranch(brainDir);
  if (!hasRemote(brainDir)) return 0;
  const remoteRef = git(['rev-parse', '--verify', '--quiet', `origin/${branch}`], { cwd: brainDir });
  if (!remoteRef.ok) {
    const all = git(['rev-list', '--count', 'HEAD'], { cwd: brainDir });
    return all.ok ? Number(all.stdout) : 0;
  }
  const res = git(['rev-list', '--count', `origin/${branch}..HEAD`], { cwd: brainDir });
  return res.ok ? Number(res.stdout) : 0;
}

function isException(file, P) {
  return P.syncExceptions.some((re) => re.test(file));
}

/**
 * topic.json changed on two machines (state, updated, paused_until): field by field against the common base, the side
 * that changed a field wins; a field changed on both sides keeps origin's value, `updated` the later time.
 */
function mergeTopicJson(base, remote, local) {
  const out = {};
  const clash = [];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  for (const k of new Set([...Object.keys(remote), ...Object.keys(local), ...Object.keys(base)])) {
    const v = same(local[k], base[k]) ? remote[k] : same(remote[k], base[k]) ? local[k] : k === 'updated' ? [remote[k], local[k]].sort().at(-1) : remote[k];
    if (!same(local[k], base[k]) && !same(remote[k], base[k]) && !same(local[k], remote[k]) && k !== 'updated') clash.push(k);
    if (v !== undefined) out[k] = v;
  }
  return { merged: out, clash };
}

/** The exact command that settles a disagreement on one file (P-040): this machine's version or origin's. */
export function resolveCommand(file) {
  return `node ${PLUGIN_ROOT}/bin/brain.mjs resolve ${file} --keep local|remote`;
}

const holderLabel = (h) => (h && h.thread ? `thread ${h.thread}${h.machine ? ` on ${h.machine}` : ''}` : 'nobody');
const parseJson = (text) => { try { return JSON.parse(text || '{}'); } catch { return {}; } };

/**
 * One conflicted file during the rebase onto origin. In a rebase stage 2 is origin's side, stage 3 this machine's commit.
 * holder.json: origin wins (a claim pushed first stands), the new holder is reported. handover.md: both versions are
 * kept, origin's first, with a notice for the holder. A file in `resolutions` takes the chosen side. Any other file takes
 * this machine's version and is added to `whole` (keepWhole decides it after the rebase). null: not settled.
 */
function resolveConflict(brainDir, file, how, whole = null) {
  const note = resolveByRule(brainDir, file, how);
  if (note !== null) return note;
  // No rule of its own: this machine's version goes through the rebase (a later commit of this machine applies on it);
  // keepWhole then keeps the newer of the two versions.
  if (!whole || !takeStage(brainDir, file, 3)) return null;
  whole.add(file);
  return '';
}

/**
 * One side of a conflicted file as git holds it, byte for byte (a result of a topic may be an image; a text read back as a
 * string lost its last bytes and changed a binary file). Stage 2 is origin's side, stage 3 this machine's commit.
 */
function takeStage(brainDir, file, n) {
  if (!git(['cat-file', '-e', `:${n}:${file}`], { cwd: brainDir }).ok) return git(['rm', '--quiet', '--', file], { cwd: brainDir }).ok;
  return git(['checkout', n === 2 ? '--ours' : '--theirs', '--', file], { cwd: brainDir }).ok && git(['add', '--', file], { cwd: brainDir }).ok;
}

function resolveByRule(brainDir, file, how) {
  const stage = (n) => git(['show', `:${n}:${file}`], { cwd: brainDir });
  const has = (n) => git(['cat-file', '-e', `:${n}:${file}`], { cwd: brainDir }).ok;
  const take = (n) => takeStage(brainDir, file, n);
  let m;
  const P = patternsOf(brainDir);
  if (how === 'remote' || how === 'local') {
    return take(how === 'remote' ? 2 : 3) ? `${file}: ${how === 'remote' ? "origin's" : "this machine's"} version kept (brain.mjs resolve)` : null;
  }
  const holderNote = (id, local, remote) => `topic ${id}: holder changed on origin, origin's holder kept: ${holderLabel(remote)}${local.thread && local.thread !== remote.thread ? ` (this machine had ${holderLabel(local)})` : ''} (P-037)`;
  if (P.holderFile && (m = P.holderFile.exec(file))) {
    const local = parseJson(stage(3).stdout);
    const remote = parseJson(stage(2).stdout);
    if (!take(2)) return null;
    return holderNote(m[1], local, remote);
  }
  if ((m = P.topicFile.exec(file))) {
    const [base, remote, local] = [1, 2, 3].map((n) => stage(n));
    if (!remote.ok || !local.ok) return null;
    // Layout 2: .tema.json carries the holder; the topic fields merge as topic.json, the holder is origin's (a claim pushed
    // first stands) and a new holder is reported as for holder.json.
    const [b, r, l] = [base, remote, local].map((s) => (P.oneFile ? splitTema(parseJson(s.stdout)) : { topic: parseJson(s.stdout), holder: null }));
    const { merged, clash } = mergeTopicJson(b.topic, r.topic, l.topic);
    fs.writeFileSync(path.join(brainDir, file), JSON.stringify(P.oneFile ? { ...merged, holder: r.holder } : merged, null, 2) + '\n');
    if (!git(['add', '--', file], { cwd: brainDir }).ok) return null;
    const notes = [];
    if (clash.length) notes.push(`topic ${m[1]}: ${path.posix.basename(file)} changed on two machines; merged, origin's value kept for ${clash.join(', ')} (P-040)`);
    if (P.oneFile && JSON.stringify(r.holder) !== JSON.stringify(l.holder) && JSON.stringify(r.holder) !== JSON.stringify(b.holder)) notes.push(holderNote(m[1], l.holder, r.holder));
    return notes.join('\n');
  }
  // Layout 2: INDEX.md is not merged by lines; it is written again from the files of the commit (resolved before it).
  if (file === INDEX_FILE && hasDataIndex(brainDir)) {
    refreshIndex(brainDir, brainScriptEnv());
    return '';
  }
  if ((m = P.handoverFile.exec(file))) {
    const remote = stage(2).stdout;
    const local = stage(3).stdout;
    const merged = `${remote.trimEnd()}\n\n<!-- handover conflict: origin's version above, this machine's version (${machineName()}) below; the holder merges them into one handover (P-026) -->\n\n${local.trimEnd()}\n`;
    fs.writeFileSync(path.join(brainDir, file), merged);
    if (!git(['add', '--', file], { cwd: brainDir }).ok) return null;
    return `topic ${m[1]}: handover changed on two machines, both versions kept in ${file}; the holder merges them into one (save handover, P-026)`;
  }
  // A file of a topic's data removed on one side and changed on the other: the content stays, whichever side holds it.
  const onOrigin = has(2);
  if ((m = P.topicPath.exec(file)) && onOrigin !== has(3)) {
    return take(onOrigin ? 2 : 3) ? `topic ${m[1]}: ${m[2]} was removed on ${onOrigin ? 'this machine' : 'origin'} and changed on ${onOrigin ? 'origin' : 'this machine'}; the changed file is kept (the sync of results moves it to the repo of its project, P-078)` : null;
  }
  return null;
}

/**
 * A file of a topic's data (not its record or handover) that one of the two commits holds and the other does not: one side
 * removed it, the other changed it. No disagreement about content: the results of a topic moved to the repo of its
 * project (results.mjs) while a machine on an older workflow, or one with unpushed commits, changed them in the brain. The
 * sync read it as a conflict and refused the start of every session of that machine (report-f02efebf, 2026-12-09).
 */
function removedOnOneSide(brainDir, file, P, a, b) {
  if (!P.topicPath.test(file) || P.topicFile.test(file) || P.handoverFile.test(file) || P.holderFile?.test(file)) return false;
  const on = (rev) => git(['cat-file', '-e', `${rev}:${file}`], { cwd: brainDir }).ok;
  return on(a) !== on(b);
}

const blobOf = (brainDir, rev, file) => { const r = git(['rev-parse', '--verify', '--quiet', `${rev}:${file}`], { cwd: brainDir }); return r.ok ? r.stdout : null; };
const changedAt = (brainDir, range, file) => Number(git(['log', '-1', '--format=%ct', range, '--', file], { cwd: brainDir }).stdout) || 0;
const stampOf = (s) => (s ? `${new Date(s * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC` : 'time unknown');

/**
 * Files changed on two machines, after the rebase (operator 2026-12-09: such a file stopped the sync and the start of
 * every session of the machine until the operator chose a side; the work must not stop and the agent settles it). The
 * two versions are never mixed by lines (P-040): the version changed later is kept whole. Both are in the history that
 * is pushed (this machine's first, then origin's when that is the newer one), so the agent that gets the task reads the
 * other one by its blob on any machine. Returns the tasks, or null when a commit failed.
 */
function keepWhole(brainDir, files, { base, local, remote, env }) {
  const put = (rev, list, message) => {
    const off = list.filter((f) => blobOf(brainDir, 'HEAD', f) !== blobOf(brainDir, rev, f));
    if (!off.length) return true;
    // Past the pre-commit check: each version passed it on the machine that wrote it (the removal of a decision needs the
    // name of its writer there). A step that fails leaves the files as the commit before holds them.
    const done = off.every((f) => (blobOf(brainDir, rev, f) ? git(['checkout', rev, '--', f], { cwd: brainDir, env }).ok : git(['rm', '--quiet', '--', f], { cwd: brainDir, env }).ok))
      && git(['commit', '--quiet', '--no-verify', '-m', `${BRAIN_COMMIT_TAG} ${message}`, '--', ...off], { cwd: brainDir, env }).ok;
    if (!done) { git(['reset', '--quiet', '--', ...off], { cwd: brainDir, env }); git(['checkout', 'HEAD', '--', ...off], { cwd: brainDir, env }); }
    return done;
  };
  const names = (list) => `${list.slice(0, 3).join(', ')}${list.length > 3 ? ', …' : ''}`;
  const sides = files.map((file) => {
    const times = { local: changedAt(brainDir, `${base}..${local}`, file), remote: changedAt(brainDir, `${base}..${remote}`, file) };
    // The same second: origin's version (it was pushed first).
    return { file, times, origin: times.remote >= times.local };
  });
  if (!put(local, files, `sync: ${names(files)} changed on two machines, the version of this machine (${machineName()}) whole`)) return null;
  const origins = sides.filter((s) => s.origin).map((s) => s.file);
  if (!put(remote, origins, `sync: ${names(origins)} changed on two machines, the newer version of origin kept`)) return null;
  return sides.map(({ file, times, origin }) => {
    const other = blobOf(brainDir, origin ? local : remote, file);
    const read = other ? `read the other version (git -C ${toPosix(brainDir)} cat-file -p ${other})` : `the other side removed the file${blobOf(brainDir, 'HEAD', file) ? '' : ' and that is kept'}`;
    return `brain: ${file} was changed on two machines (this machine ${stampOf(times.local)}, origin ${stampOf(times.remote)}). The newer version, ${origin ? "origin's" : "this machine's"}, is kept whole and the work goes on. Settle it yourself, with no question to the operator: ${read}, decide what is right, and when the kept file lacks something that holds, save the full right content with the script that owns the file (workflow:save, brain.mjs write) (P-040)`;
  });
}

/**
 * An uncommitted hand edit in a file the update from origin changes, at the session start: set aside into the stash of
 * the clone, so origin's version comes in and the session starts (it refused every session of the machine). The edit is
 * not committed here: it did not pass the checks of a workflow write. Returns the task for the agent, or null.
 */
function setAside(brainDir, files) {
  const before = git(['rev-parse', '--verify', '--quiet', 'refs/stash'], { cwd: brainDir }).stdout;
  if (!git(['stash', 'push', '--quiet', '-m', 'workflow sync: hand edit set aside', '--', ...files], { cwd: brainDir, env: brainScriptEnv() }).ok) return null;
  const sha = git(['rev-parse', '--verify', '--quiet', 'refs/stash'], { cwd: brainDir }).stdout;
  if (!sha || sha === before) return null;
  return `brain: ${files.slice(0, 3).join(', ')}${files.length > 3 ? ', …' : ''} held an uncommitted hand edit and origin changed the same file(s). Origin's version is in place and the edit is set aside (git -C ${toPosix(brainDir)} stash show -p ${sha.slice(0, 12)}). Settle it yourself, with no question to the operator: save what still holds with the script that owns the file (workflow:save, brain.mjs write) (P-040)`;
}

/**
 * Fetch, detect disagreement, rebase, push (P-040 items 2-4).
 * Returns { pushed, unpushed, conflict: string[] | null, error: string | null, remoteAhead, notices: string[] }.
 * opts.resolutions: { <file>: 'local' | 'remote' } settles a disagreement the operator chose (brain.mjs resolve).
 */
export function brainSync(brainDir, opts = {}) {
  return withBrainLock(brainDir, () => brainSyncUnlocked(brainDir, opts));
}

/**
 * The sync of the background push (push-later.mjs): the exchanges with origin run without the brain lock, only the rebase
 * holds it. Under one lock for the whole sync, a push that origin refused again and again (another machine wrote every
 * 10 to 30 s) kept every writer of this machine waiting for minutes, and the end of a turn ran out of its time before its
 * commit: the handover of the reply was lost (report-da0d5f64, doma-pc 2027-01-01). What goes out is a commit named by
 * its id, so a write made meanwhile changes nothing; it goes out in the next round. Returns what brainSync returns.
 */
export function brainPush(brainDir, { attempts = 6 } = {}) {
  // The first push of a branch sets its upstream too: the whole sync.
  if (!hasRemote(brainDir) || !git(['rev-parse', '--verify', '--quiet', `origin/${currentBranch(brainDir)}`], { cwd: brainDir }).ok) return brainSync(brainDir);
  // Under the lock no rebase is under way: HEAD is a commit to send. The mark goes only when nothing is left to send.
  const look = () => withBrainLock(brainDir, () => {
    const left = leftRebase(brainDir);
    const unpushed = left ? 0 : unpushedCount(brainDir);
    if (!left && !unpushed) pushed(brainDir);
    return { left, unpushed, branch: currentBranch(brainDir), sha: git(['rev-parse', 'HEAD'], { cwd: brainDir }).stdout };
  });
  const notices = [];
  let refused = '';
  const end = (r) => ({ pushed: false, conflict: null, error: null, remoteAhead: false, ...r, notices: [...notices, ...(r.notices || [])] });
  let at = look();
  // Only rounds in a row without progress count: a push that went out while other threads kept writing ended here as "not
  // pushed" and left the agent a false task (2027-01-02). A push that passed and moved nothing (git could not write its
  // origin ref) is no progress.
  for (let inRow = 0; inRow < attempts;) {
    if (at.left) return end({ unpushed: 0, error: at.left });
    if (!at.unpushed) return end({ unpushed: 0, pushed: true });
    const push = gitRemote(['push', '--quiet', 'origin', `${at.sha}:refs/heads/${at.branch}`], { cwd: brainDir });
    if (!push.ok) {
      if (!PUSH_REFUSED.test(push.stderr)) return end({ unpushed: at.unpushed, error: withDiagnosis(`push failed: ${firstLine(push.stderr)}`, push.stderr) });
      refused = push.stderr;
      const fetch = gitRemote(['fetch', '--quiet', 'origin'], { cwd: brainDir });
      if (!fetch.ok) return end({ unpushed: at.unpushed, error: withDiagnosis(`fetch failed: ${firstLine(fetch.stderr)}`, fetch.stderr) });
      const res = brainSync(brainDir, { local: true });
      if (res.conflict || res.error) return end(res);
      notices.push(...res.notices);
    }
    const next = look();
    inRow = push.ok && next.sha !== at.sha ? 0 : inRow + 1;
    at = next;
  }
  return at.unpushed ? end({ unpushed: at.unpushed, error: refused ? refusedText(refused) : 'the push passed, but the clone does not see its commits on origin' }) : end({ unpushed: 0, pushed: true });
}

/**
 * The sync with its note: a rebase found later in this repo is the workflow's own (recoverWrite). Every caller has it
 * (brainPull at the session start had none: a hook killed in its rebase left a detached HEAD that nothing settled,
 * audit 2026-11-22). A rebase that is there before the note is not ours: checked first. A nested sync keeps the outer note.
 */
function brainSyncUnlocked(brainDir, opts = {}) {
  const left = leftRebase(brainDir);
  if (left) return { pushed: false, unpushed: 0, conflict: null, error: left, remoteAhead: false, notices: [] };
  const file = syncNotePath(brainDir);
  const own = !fs.existsSync(file);
  if (own) { try { fs.writeFileSync(file, JSON.stringify(stamp())); } catch { /* a read-only repo: no rebase either */ } }
  // A rebase this sync could not abort keeps the note: the next lock holder settles it once this process is gone.
  try { return syncSteps(brainDir, opts); } finally { if (own && !['rebase-merge', 'rebase-apply'].some((d) => fs.existsSync(path.join(brainDir, '.git', d)))) fs.rmSync(file, { force: true }); }
}

/**
 * The close of a topic removes topics/<id>/ as its last step in the brain (done --topic: after the outputs are written
 * and the branches merged). A close that stopped there left the removal on the disk and not in git. The thread no
 * longer held the topic, so no write of the workflow could commit or restore it (git commit, brain.mjs remove and a
 * claim were all refused) and every update from origin was refused for good (doma-pc 2026-11-22, Windows: a
 * shell stood in the folder). A topic whose every tracked file is gone from the disk, its topic file with them, is such
 * a close: its removal is committed here. A topic with a file left is not touched. Returns one notice per topic.
 */
function finishTopicRemovals(brainDir, dirty) {
  const P = patternsOf(brainDir);
  const notices = [];
  const env = brainScriptEnv();
  for (const file of dirty) {
    const id = P.topicFile.exec(file)?.[1];
    if (!id) continue;
    const dir = path.posix.dirname(file);
    const tracked = git(['ls-tree', '-r', '--name-only', 'HEAD', '--', dir], { cwd: brainDir }).stdout.split('\n').filter(Boolean);
    if (!tracked.length || tracked.some((rel) => fs.existsSync(path.join(brainDir, rel)))) continue;
    if (!git(['rm', '-r', '--quiet', '--cached', '--ignore-unmatch', '--', dir], { cwd: brainDir, env }).ok) continue;
    const paths = [dir];
    try { if (refreshIndex(brainDir, env)) paths.push(INDEX_FILE); } catch { /* the sync writes the index again */ }
    const commit = git(['commit', '--quiet', '-m', `${BRAIN_COMMIT_TAG} topic ${id}: the removal a close that stopped left uncommitted is finished`, '--', ...paths], { cwd: brainDir, env });
    if (!commit.ok) { git(['reset', '--quiet', '--', ...paths], { cwd: brainDir, env }); continue; }
    // No sha: the sync rebases this commit onto origin right after.
    notices.push(`topic ${id}: its removal, left uncommitted by a close that stopped, is committed; its history keeps it (the commit to revert: git log -1 --grep "topic ${id}: the removal")`);
  }
  return notices;
}

// `local`: only the rebase onto origin as the last fetch left it, no exchange with origin (brainPush makes it outside the lock).
function syncSteps(brainDir, { attempts = 3, resolutions = {}, recent = false, aside = false, local = false } = {}) {
  const branch = currentBranch(brainDir);
  const result = { pushed: false, unpushed: 0, conflict: null, error: null, remoteAhead: false, notices: [] };
  // Notices of this function's own repairs: they stay when a later step of the sync clears the others.
  const finished = [];
  const done = () => { result.notices = [...finished, ...result.notices]; if (result.pushed) pushed(brainDir); return result; };
  if (!hasRemote(brainDir)) {
    result.error = 'no remote origin';
    return done();
  }
  // One exchange with origin, not three (report-f9d14bac, 2026-12-07: a save cost 2 fetches and 1 push, 1.5 s each, and a
  // chain of 25 saves 110 s). Origin refuses a push when it moved on, so a push that passes proves the state a fetch would
  // have shown; a refused one goes on to the fetch and the rebase below.
  if (!local && git(['rev-parse', '--verify', '--quiet', `origin/${branch}`], { cwd: brainDir }).ok) {
    if (unpushedCount(brainDir) > 0) {
      const push = gitRemote(['push', '--quiet', '-u', 'origin', `HEAD:${branch}`], { cwd: brainDir });
      if (push.ok) { exchanged(brainDir); result.pushed = true; return done(); }
      if (!PUSH_REFUSED.test(push.stderr)) {
        result.error = withDiagnosis(`push failed: ${firstLine(push.stderr)}`, push.stderr);
        result.unpushed = unpushedCount(brainDir);
        return done();
      }
    } else if (recent && exchangedLately(brainDir)) {
      result.pushed = true;
      return done();
    }
  }
  let refused = '';
  for (let attempt = 0; attempt < attempts; attempt++) {
    const fetch = local ? { ok: true } : gitRemote(['fetch', '--quiet', 'origin'], { cwd: brainDir });
    if (!fetch.ok) {
      result.error = withDiagnosis(`fetch failed: ${firstLine(fetch.stderr)}`, fetch.stderr);
      result.unpushed = unpushedCount(brainDir);
      return done();
    }
    exchanged(brainDir);
    const remoteRef = git(['rev-parse', '--verify', '--quiet', `origin/${branch}`], { cwd: brainDir });
    if (remoteRef.ok) {
      const base = git(['merge-base', 'HEAD', `origin/${branch}`], { cwd: brainDir }).stdout;
      const remoteHead = remoteRef.stdout;
      if (base !== remoteHead) {
        result.remoteAhead = true;
        const localChanged = git(['diff', '--name-only', base, 'HEAD'], { cwd: brainDir }).stdout.split('\n').filter(Boolean);
        const remoteChanged = git(['diff', '--name-only', base, remoteHead], { cwd: brainDir }).stdout.split('\n').filter(Boolean);
        // The same change made on two machines (e.g. one template migration) is no disagreement; a handover and a file
        // with a chosen side are settled in the rebase.
        const P = patternsOf(brainDir);
        const settled = (f) => isException(f, P) || P.handoverFile.test(f) || P.topicFile.test(f) || resolutions[f] || (f === INDEX_FILE && hasDataIndex(brainDir)) || removedOnOneSide(brainDir, f, P, 'HEAD', remoteHead);
        // A file with no rule of its own: the newer version is kept whole after the rebase (keepWhole).
        const whole = new Set(localChanged.filter((f) => remoteChanged.includes(f) && !settled(f) && !git(['diff', '--quiet', 'HEAD', remoteHead, '--', f], { cwd: brainDir }).ok));
        const localHead = git(['rev-parse', 'HEAD'], { cwd: brainDir }).stdout;
        const tasks = [];
        // Uncommitted changes make the rebase refuse; that is not a disagreement with origin (it read as "disagreement: ").
        let dirty = git(['diff', '--name-only', 'HEAD'], { cwd: brainDir }).stdout.split('\n').filter(Boolean);
        if (dirty.length) {
          // The removal of a closed topic is finished; the checks above run again on the new commit.
          const removals = finishTopicRemovals(brainDir, dirty);
          if (removals.length) { finished.push(...removals); continue; }
          // Only a change in a file this update touches blocks it. A change elsewhere (a file of another topic a thread
          // removed by hand) stays as it is, set aside for the rebase (--autostash): it blocked the sync and the start of
          // every session of the machine, and no thread but its maker could settle it (report-dd808277, 2026-12-08).
          const touched = dirty.filter((f) => remoteChanged.includes(f) || localChanged.includes(f));
          // At the session start it is set aside (setAside). In a turn it stays: a result the holder writes now is
          // committed by the end of its turn, and the next sync takes it as a commit.
          const set = aside && touched.length ? setAside(brainDir, touched) : null;
          if (set) { leaveSyncTasks(brainDir, [set]); dirty = dirty.filter((f) => !touched.includes(f)); }
          else if (touched.length) {
            result.error = `uncommitted changes in brain block the update from origin: ${touched.slice(0, 3).join(', ')}${touched.length > 3 ? ', …' : ''}; a hand edit, not a workflow write (an interrupted one is rolled back by itself): save it through the workflow (brain.mjs write) or the operator restores it (git -C <brain> checkout HEAD -- <file>) (P-040)`;
            result.unpushed = unpushedCount(brainDir);
            return done();
          }
        }
        const env = { ...brainScriptEnv(), GIT_EDITOR: 'true' };
        let rebase = git(['rebase', '--quiet', ...(dirty.length ? ['--autostash'] : []), `origin/${branch}`], { cwd: brainDir, env });
        for (let step = 0; !rebase.ok && step < 100; step++) {
          // INDEX.md last: it is generated from the other files of the commit once they are resolved.
          const unmerged = git(['diff', '--name-only', '--diff-filter=U'], { cwd: brainDir }).stdout.split('\n').filter(Boolean)
            .sort((a, b) => (a === INDEX_FILE) - (b === INDEX_FILE));
          const notes = unmerged.map((f) => resolveConflict(brainDir, f, resolutions[f], whole));
          if (!unmerged.length || notes.some((n) => n === null)) {
            git(['rebase', '--abort'], { cwd: brainDir });
            const open = unmerged.filter((_, i) => notes[i] === null);
            const overlap = open.length ? open : localChanged.filter((f) => remoteChanged.includes(f) && !settled(f));
            if (overlap.length) result.conflict = overlap;
            else result.error = `rebase onto origin failed: ${firstLine(rebase.stderr)}`;
            result.notices = [];
            result.unpushed = unpushedCount(brainDir);
            return done();
          }
          result.notices.push(...notes.filter(Boolean));
          // A commit that became empty (our claim replaced by origin's holder) is dropped, not committed empty.
          const empty = git(['diff', '--cached', '--quiet'], { cwd: brainDir }).ok;
          rebase = git(['rebase', empty ? '--skip' : '--continue'], { cwd: brainDir, env });
        }
        if (!rebase.ok) {
          git(['rebase', '--abort'], { cwd: brainDir });
          result.error = `rebase onto origin failed: ${firstLine(rebase.stderr)}`;
          result.notices = [];
          result.unpushed = unpushedCount(brainDir);
          return done();
        }
        if (whole.size) {
          const kept = keepWhole(brainDir, [...whole], { base, local: localHead, remote: remoteHead, env });
          // Not kept whole (a commit failed): the files hold this machine's version and are named, as before.
          if (kept) tasks.push(...kept);
          else result.notices.push(conflictText([...whole]));
        }
        leaveSyncTasks(brainDir, tasks);
        // The changes set aside are back in the files; one git could not put back (a file written meanwhile) is in the stash.
        if (dirty.length) {
          const back = new Set(git(['diff', '--name-only', 'HEAD'], { cwd: brainDir }).stdout.split('\n'));
          const kept = dirty.filter((f) => !back.has(f));
          if (kept.length) result.notices.push(`the uncommitted change of ${kept.slice(0, 3).join(', ')}${kept.length > 3 ? ', …' : ''} was not put back after the update from origin: it is in the stash of the brain (git -C <brain> stash list); the operator decides it`);
        }
        // A rebase that merged INDEX.md by lines without a conflict: written again from the merged files.
        try { commitIndexAfterMerge(brainDir, { env, message: `${BRAIN_COMMIT_TAG} regenerate ${INDEX_FILE} after sync` }); }
        catch (err) { result.notices.push(`${INDEX_FILE} not regenerated after the sync: ${err.message}`); }
      }
    }
    if (unpushedCount(brainDir) === 0 && remoteRef.ok) {
      result.pushed = true;
      return done();
    }
    if (local) { result.unpushed = unpushedCount(brainDir); return done(); }
    const push = gitRemote(['push', '--quiet', '-u', 'origin', `HEAD:${branch}`], { cwd: brainDir });
    if (push.ok) {
      exchanged(brainDir);
      result.pushed = true;
      result.unpushed = 0;
      return done();
    }
    refused = push.stderr;
    if (!PUSH_REFUSED.test(push.stderr)) {
      result.error = withDiagnosis(`push failed: ${firstLine(push.stderr)}`, push.stderr);
      result.unpushed = unpushedCount(brainDir);
      return done();
    }
  }
  result.error = refusedText(refused);
  result.unpushed = unpushedCount(brainDir);
  return done();
}

/**
 * SessionStart on one of several machines sharing a brain (P-040): bring the clone up to date before boot reads rules,
 * indexes and holders. Fast-forward only, and only when the clone has no unpushed commit of its own; otherwise it reports
 * how far behind it is and leaves the clone as it is. Uncommitted changes to tracked files do not stop it (report-94d1ca69:
 * one changed file kept a second machine on old skills, also when the update touched other files): git refuses the
 * fast-forward, before it writes anything, only when the update changes one of those files; they are then named.
 * Fetch is not retried: a session start must not wait on the network.
 * Returns { pulled, behind, reason, error }.
 */
export function brainPull(brainDir) {
  return withBrainLock(brainDir, () => {
    const result = { pulled: 0, behind: 0, reason: null, error: null };
    if (!hasRemote(brainDir)) return result;
    const branch = currentBranch(brainDir);
    const fetch = gitRemote(['fetch', '--quiet', 'origin'], { cwd: brainDir }, []);
    if (!fetch.ok) {
      result.error = withDiagnosis(`fetch failed: ${firstLine(fetch.stderr)}`, fetch.stderr);
      return result;
    }
    if (!git(['rev-parse', '--verify', '--quiet', `origin/${branch}`], { cwd: brainDir }).ok) return result;
    const behind = git(['rev-list', '--count', `HEAD..origin/${branch}`], { cwd: brainDir });
    result.behind = behind.ok ? Number(behind.stdout) : 0;
    if (!result.behind) return result;
    const changed = () => git(['diff', '--name-only', 'HEAD'], { cwd: brainDir }).stdout.split('\n').filter(Boolean);
    let dirty = changed();
    // The removal of a closed topic that a stopped close left uncommitted is committed (finishTopicRemovals); the clone
    // then goes on as one with a local commit.
    if (dirty.length && finishTopicRemovals(brainDir, dirty).length) dirty = changed();
    const unpushed = unpushedCount(brainDir);
    // Local commits (the log commit Stop leaves local, audit 2.3a) go out first: rebase onto origin and push, so the
    // session does not start behind origin.
    if (unpushed > 0) {
      // The sync sets aside an uncommitted change in a file the update does not touch, and names one it does.
      const sync = brainSyncUnlocked(brainDir, { aside: true });
      if (sync.pushed) { result.pulled = result.behind; result.behind = 0; return result; }
      // A sync that rebased and only could not push left the clone with all of origin: it is not behind.
      const left = git(['rev-list', '--count', `HEAD..origin/${branch}`], { cwd: brainDir });
      if (left.ok) result.behind = Number(left.stdout);
      if (result.behind) result.reason = `${unpushed} unpushed commit(s)${sync.conflict ? ` (conflict: ${[].concat(sync.conflict).join(', ')})` : sync.error ? ` (${sync.error})` : ''}`;
      return result;
    }
    // The note says what a killed fast-forward left (undoHalfForward).
    const note = syncNotePath(brainDir);
    try { fs.writeFileSync(note, JSON.stringify({ ...stamp(), forward: { from: git(['rev-parse', 'HEAD'], { cwd: brainDir }).stdout, to: git(['rev-parse', `origin/${branch}`], { cwd: brainDir }).stdout } })); } catch { /* a read-only repo: no fast-forward either */ }
    const incoming = new Set(dirty.length ? git(['diff', '--name-only', 'HEAD', `origin/${branch}`], { cwd: brainDir }).stdout.split('\n') : []);
    let overlap = dirty.filter((rel) => incoming.has(rel));
    // A hand edit in a file the update changes is set aside; the fast-forward then passes.
    const set = overlap.length ? setAside(brainDir, overlap) : null;
    if (set) { leaveSyncTasks(brainDir, [set]); overlap = []; }
    const ff = git(['merge', '--ff-only', '--quiet', `origin/${branch}`], { cwd: brainDir, env: brainScriptEnv() });
    fs.rmSync(note, { force: true });
    if (!ff.ok) {
      if (overlap.length) result.reason = `uncommitted changes in files the update also changes: ${overlap.slice(0, 3).join(', ')}${overlap.length > 3 ? ', …' : ''}`;
      else result.error = `fast-forward failed: ${firstLine(ff.stderr)}${gitLockHint(ff.stderr)}`;
      return result;
    }
    result.pulled = result.behind;
    result.behind = 0;
    return result;
  });
}

/** One status line for the boot (P-040), or null when the clone is up to date. */
export function brainPullNote(res) {
  if (!res) return null;
  if (res.error && !res.behind) return `brain: not updated from origin (${res.error}); this machine may not see the latest holders and handovers`;
  if (res.pulled) return `brain: updated from origin (${res.pulled} commit(s) from another machine or thread)`;
  return null;
}

/**
 * The session start stops work in a clone that is known to be behind origin and could not be updated (operator
 * 2026-12-07, report-4777e411: a line in the boot let the agent work on with old rules and skills). Returns the refusal,
 * or null: also when origin was not reached, since then nobody knows how far behind the clone is and work without a
 * network goes on with the note of brainPullNote.
 */
export function brainPullRefusal(res, brainDir) {
  if (!res?.behind) return null;
  return `the brain ${toPosix(brainDir)} is ${res.behind} commit(s) behind origin and was not updated (${res.reason || res.error}), so the rules, skills and holders here are of an old state. The only work allowed is to bring it up to date: save or commit the named changes with the script that owns them (a conflict in content: ${SETTLE_CONFLICT}), run node ${toPosix(PLUGIN_ROOT)}/bin/brain.mjs sync, then start the session again (P-040)`;
}

/** Git says "failed to push" for every refusal: its own line with the reason (a newer commit, a hook or a fault of origin) goes along. */
function refusedText(stderr) {
  const why = String(stderr || '').split('\n').find((l) => /rejected/.test(l)) || firstLine(stderr);
  return `push rejected repeatedly${why ? `: ${why.trim()}` : ''}`;
}

function withDiagnosis(msg, stderr) {
  const d = remoteDiagnosis(stderr);
  return d ? `${msg}; ${d}` : msg;
}

function firstLine(s) {
  return String(s || '').split('\n')[0];
}

export function readHolder(brainDir, topicId) {
  return readHolderRecord(brainDir, topicId);
}

/** Topic a brain-relative path lies in (topics/<id>/...; not the archive of layout 1), by the layout of brainDir. */
export function topicOfPath(rel, brainDir = null) {
  const P = patternsOf(brainDir);
  const m = P.topicPath.exec(rel);
  if (!m || (P.archive && `${P.topics}/${m[1]}` === P.archive)) return null;
  return m[1];
}

/** Holder check for writes into topics/<id>/ (P-037, P-040 item 5). */
export function checkHolder(brainDir, rel, thread) {
  const topic = topicOfPath(rel, brainDir);
  if (!topic) return null;
  if (!thread) return `write into ${dataRel(brainDir, 'topics', topic)}/ requires a stable thread id (P-038)`;
  const holder = readHolder(brainDir, topic);
  if (!holder.thread) return `topic ${topic} has no holder; claim it first (P-037)`;
  if (holder.thread !== thread) return `topic ${topic} held by thread ${holder.thread}; this thread (${thread}) is not the holder (P-037)`;
  if (!sameMachine(holder.machine)) return `topic ${topic} held by thread ${holder.thread} on machine ${holder.machine}, not on this machine (${machineName()}); hand it off there (topic.mjs handoff) and claim it here (P-037)`;
  return null;
}

/** The thread holds the topic on this machine: one thread id on two machines is two holders (P-037, P-040). */
export function isHolderOf(holder, thread) {
  return !!holder?.thread && holder.thread === thread && sameMachine(holder.machine);
}

/** Holder decisions need the latest remote state (P-037): fetch first, then read holder.json. */
export function syncAndCheckHolder(brainDir, rel, thread) {
  // An exchange of this process under SYNC_RECENT_MS old has shown origin already, also when a commit waits to go out: the
  // end of a turn writes the handover, checks the lock and writes the state, and each push cost it about 1.5 s.
  if (topicOfPath(rel, brainDir) && !exchangedLately(brainDir) && hasRemote(brainDir)) brainSync(brainDir, { recent: true });
  return checkHolder(brainDir, rel, thread);
}

/** Ids of the open topics the thread holds on this machine by the brain as it is now (no fetch). */
export function topicsHeldBy(brainDir, thread) {
  if (!brainDir || !thread) return [];
  return listTopicRecords(brainDir).filter((t) => isHolderOf(t.holder, thread)).map((t) => t.id);
}

/**
 * Spec 4.2.4 (plan B5): before any write of a thread that holds a topic, pull and verify the lock in the topic record. A
 * thread whose topic another thread took over (or closed) meanwhile writes nothing and says so in its reply. Returns
 * { lost: [{ id, holder }], checked: [ids], sync } (lost empty = every lock holds). A pull that fails leaves the local record
 * to decide (sync.error tells why); the push of the write then fails as well when origin moved on.
 */
export function verifyHeldLocks(brainDir, thread) {
  const checked = topicsHeldBy(brainDir, thread);
  if (!checked.length) return { lost: [], checked, sync: null };
  const sync = hasRemote(brainDir) ? brainSync(brainDir, { recent: true }) : null;
  const lost = checked.map((id) => ({ id, holder: readHolder(brainDir, id) })).filter((x) => !isHolderOf(x.holder, thread));
  return { lost, checked, sync };
}

/** The refusal of a write after a lost lock (spec 4.2.4): who holds each topic now; nothing written. */
export function lockLostText(lost) {
  return lost.map(({ id, holder }) => `lock lost: topic ${id} is ${holder?.thread ? `now held by thread ${holder.thread}${holder.machine ? ` on ${holder.machine}` : ''}${holder.took_over_from ? ' (taken over)' : ''}` : 'no longer held by this thread (released or closed)'}; this thread does not hold it any more, nothing written (spec 4.2.4). Say in the reply that the lock of ${id} was lost; its work goes on with its holder, not here`).join('\n');
}

/**
 * Write files into brain and commit with the script tag; then sync.
 * ops: [{ path, content }, { path, remove: true }, { from, to }]
 * Returns { committed, sha, sync, unpushed, warnings }.
 */
/**
 * Git refuses a repo owned by another user than the process (dubious ownership): no brain write can commit. Returns the
 * fix with the exact command, or null when git works (agentic-flow-public#23: topic create left half a topic on Windows).
 * `r`: the result of a git call already made in `dir` (session start: the record author log), so the check costs no call.
 */
export function gitAccessProblem(dir, r = git(['rev-parse', '--git-dir'], { cwd: dir })) {
  if (r.ok || !/dubious ownership|safe\.directory/i.test(r.stderr)) return null;
  const home = process.env.HOME || process.env.USERPROFILE || '?';
  // git names both users (Windows: DOMAIN/user; elsewhere the uid): the operator sees whose repo it is.
  const owner = /is owned by:\s*\n?\s*'?([^'\n]+?)'?\s*(?:\(|\n|$)/i.exec(r.stderr)?.[1]?.trim();
  const me = /current user is:\s*\n?\s*'?([^'\n]+?)'?\s*(?:\(|\n|$)/i.exec(r.stderr)?.[1]?.trim();
  const who = owner || me ? ` (owner ${owner || '?'}, this process runs as ${me || '?'})` : '';
  const chown = process.platform === 'win32'
    ? `as administrator: icacls "${path.resolve(dir)}" /setowner "${me || '<this user>'}" /T /C`
    : `sudo chown -R ${me || '<this user>'} ${toPosix(dir)}`;
  return `git refuses ${toPosix(dir)} (dubious ownership: the repo belongs to another user than this process${who}); every git command there fails. Fix one way: make this user the owner (${chown}), or trust it: git config --global --add safe.directory ${toPosix(dir)} (global config of this process: HOME=${toPosix(home)}; a hook that still fails runs with another HOME, add it there too)`;
}

/** Files and new folders a write touches, as they were before it: a failed write restores them (nothing half written). */
function snapshot(brainDir, ops) {
  const files = new Map();
  const dirs = new Set();
  for (const op of ops) {
    if (op.from || op.remove || files.has(op.path)) continue;
    const file = path.join(brainDir, op.path);
    files.set(op.path, fs.existsSync(file) ? { data: fs.readFileSync(file), ms: fs.statSync(file).mtimeMs } : null);
    let top = null;
    for (let d = path.dirname(file); d.length > brainDir.length && !fs.existsSync(d); d = path.dirname(d)) top = d;
    if (top) dirs.add(top);
  }
  return () => {
    for (const [rel, was] of files) {
      const file = path.join(brainDir, rel);
      if (was === null) fs.rmSync(file, { force: true });
      else { fs.writeFileSync(file, was.data); keepTime(brainDir, rel, was.ms); }
    }
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true });
  };
}

/**
 * The policy file sets the agent's rights: every write of it goes through here (the generic write, pin and the other
 * setters of brain.mjs), so this is the one gate. The change is measured against HEAD, not against the file on disk: a
 * file edited by hand first would hide it. `ctx.lifts`: the dialogs of the session when the write goes into another
 * brain (pin --all), whose thread state does not hold them. Returns the refusal or null. The operator's own way is the
 * same command in a terminal.
 */
function policyRightsRefusal({ brainDir, thread, lifts }, ops) {
  const rel = dataRel(brainDir, 'policy');
  const is = (p) => !!p && toPosix(p).replace(/^\.\//, '') === rel;
  const op = ops.find((o) => is(o.path) || is(o.from) || is(o.to));
  if (!op) return null;
  const parse = (text) => { const v = JSON.parse(text); if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not an object'); return v; };
  let before = null;
  let after = null;
  try { const head = git(['show', `HEAD:${rel}`], { cwd: brainDir }); before = head.ok ? parse(head.stdout) : null; } catch { before = null; }
  try {
    if (is(op.to)) after = parse(fs.readFileSync(path.join(brainDir, op.from), 'utf8'));
    else if (!op.remove && !op.from) after = parse(String(op.content ?? ''));
  } catch (err) { return `${rel}: the policy is written whole, as one valid JSON object (${err.message}); nothing written`; }
  const changes = rightsChanges(policyOver(before), policyOver(after));
  const approver = approverRefusal(changes, approverOf(policyOver(before)));
  // A person at a terminal is the operator: a tool call of an agent has no terminal on its input and output.
  if (approver || (process.stdin.isTTY && process.stdout.isTTY)) return approver;
  return rightsRefusal(changes, lifts ?? (thread ? turnLifts(readThreadState(brainDir, thread)) : []));
}

export function brainWrite(ctx, opts) {
  return withBrainLock(ctx.brainDir, () => brainWriteUnlocked(ctx, opts));
}

// presynced: the caller fetched just before (syncAndCheckHolder), the pre-write sync is skipped.
function brainWriteUnlocked(ctx, { ops, message, internal = false, sync = true, presynced = false, agentId = null, env: extraEnv = {} }) {
  const { brainDir, thread, policy } = ctx;
  if (!brainDir) throw new Error('brain unavailable');
  if (agentId || inSubagent()) throw new Error('brain write refused in subagent; return the result to the main agent (P-025)');
  if (!message || !String(message).trim()) throw new Error('commit message required');
  const errors = [];
  const touched = [];
  const rels = ops.flatMap((op) => (op.from ? [op.from, op.to] : [op.path])).map((t) => toPosix(t).replace(/^\.\//, ''));
  // ctx.presynced: save pulled at its start to verify the held locks (verifyHeldLocks, spec 4.2.4).
  if (!internal && !presynced && !ctx.presynced && rels.some((r) => topicOfPath(r, brainDir)) && hasRemote(brainDir)) brainSync(brainDir, { recent: true });
  // Layout 2: a topic op and a holder op of one .tema.json become one write, merged with the file as it is now (after the sync).
  ops = mergeTopicOps(brainDir, ops);
  for (const op of ops) {
    const targets = op.from ? [op.from, op.to] : [op.path];
    for (const t of targets) {
      const rel = toPosix(t).replace(/^\.\//, '');
      if (rel.split('/').includes('..') || path.isAbsolute(rel)) errors.push(`${rel}: path must be relative inside brain`);
      const indexError = indexWriteError(brainDir, rel);
      if (indexError) errors.push(indexError);
      if (!internal) {
        const holderError = checkHolder(brainDir, rel, thread);
        if (holderError) errors.push(holderError);
      }
      // Removing or moving away a file that breaks the path rules (an older setup) fixes it; check only what stays.
      const leaving = op.remove || op.from === t;
      errors.push(...checkBrainFile(rel, leaving ? null : op.content ?? op.append ?? null, { policy, version: dataLayoutVersion(brainDir) }).filter((e) => !leaving || !e.includes('(P-049)')));
    }
  }
  const rights = policyRightsRefusal(ctx, ops);
  if (rights) errors.push(rights);
  if (errors.length) throw new Error(errors.join('\n'));
  const access = gitAccessProblem(brainDir) || leftRebase(brainDir);
  if (access) throw new Error(access);

  const restore = snapshot(brainDir, ops);
  // A failed write leaves nothing behind: removed and moved paths come back from HEAD, written files from the snapshot.
  // `staged`: the paths are in the index already, so they leave it first (backToHead tells why).
  const undo = (staged = false) => {
    if (staged) {
      for (let i = 0; i < rels.length; i += 200) releaseIndex(brainDir, ['reset', '--quiet', '--', ...rels.slice(i, i + 200)]);
      if (hasDataIndex(brainDir)) backToHead(brainDir, [INDEX_FILE]);
    }
    backToHead(brainDir, ops.filter((op) => op.remove || op.from).flatMap((op) => (op.from ? [op.from, op.to] : [op.path])));
    restore();
  };
  const journal = journalPath(brainDir);
  // A path whose file already holds the content (save.mjs docs, a result in place: the agent wrote it by hand and the op
  // only commits it) is the only copy of that content: no failure and no recovery removes it or puts it back to HEAD.
  const inPlace = (op) => { try { return !op.remove && !op.from && op.content !== undefined && fs.readFileSync(path.join(brainDir, op.path)).equals(Buffer.from(op.content)); } catch { return false; } };
  const keep = ops.filter(inPlace).map((op) => toPosix(op.path).replace(/^\.\//, ''));
  const mtimes = timesOf(brainDir, rels);
  const note = (paths) => fs.writeFileSync(journal, JSON.stringify({ ...stamp(), message, paths: [...new Set(paths)], keep, mtimes }));
  // A note the recovery left belongs to a writer that still runs (this lock was taken over as stale): its staged
  // changes must not go into this commit and its note must not be lost.
  const other = readJson(journal, null);
  if (other?.held) throw new Error(`an earlier failed write still waits to be put back: git cannot change the index${gitLockHint(`Unable to create '${path.join(brainDir, '.git', 'index.lock')}'`)}`);
  if (other && other.pid !== process.pid) throw new Error(`another brain write is in progress (pid ${other.pid}, since ${other.at}: ${String(other.message).slice(0, 80)}); run the step again in a moment`);
  note([...rels, ...(hasDataIndex(brainDir) ? [INDEX_FILE] : [])]);
  try {
    return applyWrite(ctx, { ops, message, sync, extraEnv, touched, undo, note, keep, journal, mtimes });
  } catch (err) {
    // The index could not be released: the note stays for the next lock holder, without the pid of this process, which
    // may live on (a server) and would look like a writer at work.
    if (err.indexHeld) fs.writeFileSync(journal, JSON.stringify({ ...readJson(journal, {}), pid: null, held: true }));
    else fs.rmSync(journal, { force: true });
    throw err;
  }
}

function applyWrite(ctx, { ops, message, sync, extraEnv, touched, undo, note, keep, journal, mtimes }) {
  const { brainDir } = ctx;
  // A removal no other op writes into is committed first and its files go after the commit (see journalPath).
  const inside = (rel, dir) => rel === dir || rel.startsWith(`${dir}/`);
  const deferred = ops.filter((op) => op.remove && !ops.some((o) => o !== op && [o.path, o.from, o.to].some((p) => p && inside(toPosix(p), toPosix(op.path))))).map((op) => op.path);
  try { applyOps(brainDir, ops, touched, deferred); } catch (err) { undo(); throw err; }
  const env = { ...brainScriptEnv(), ...extraEnv };
  const now = touched.filter((rel) => !deferred.includes(rel));
  const add = now.length ? git(['add', '-A', '--', ...now], { cwd: brainDir, env }) : { ok: true };
  const drop = add.ok && deferred.length ? git(['rm', '-r', '--quiet', '--cached', '--ignore-unmatch', '--', ...deferred], { cwd: brainDir, env }) : { ok: true };
  if (!add.ok || !drop.ok) {
    putBackAndThrow(new Error(`git add failed: ${firstLine((add.ok ? drop : add).stderr)}${gitLockHint((add.ok ? drop : add).stderr)}`), () => undo(add.ok));
  }
  // Layout 2: INDEX.md of the staged files goes into the same commit.
  // Deploy ignore files of the repository (.assetsignore ...) get the internal folders and INDEX.md in the same commit.
  let deployIgnores = [];
  try {
    if (refreshIndex(brainDir, env)) touched.push(INDEX_FILE);
    deployIgnores = refreshDeployIgnores(brainDir, env);
    if (deployIgnores.length) { touched.push(...deployIgnores.map((x) => x.file)); note(touched); }
  } catch (err) { putBackAndThrow(err, () => undo(true)); }
  return commitWrite(ctx, { message, sync, env, touched, deployIgnores, deferred, spare: ops.flatMap((op) => (op.remove && op.spare) || []), keep, journal, mtimes });
}

function applyOps(brainDir, ops, touched, deferred) {
  for (const op of ops) {
    if (op.from) {
      const from = path.join(brainDir, op.from);
      const to = path.join(brainDir, op.to);
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.renameSync(from, to);
      touched.push(op.from, op.to);
    } else if (op.remove) {
      touched.push(op.path);
      if (deferred.includes(op.path)) continue;
      const abs = path.join(brainDir, op.path);
      // Windows refuses to remove a file or a folder a program holds (the shell stands in it, a viewer shows it): a moment
      // later it often goes. A folder that stays without a file is no change for git: the removal is complete.
      // `spare`: files outside git that stay (images a thread showed in T3, scripts/shown-images.mjs).
      if (op.spare?.length) { if (removeTreeExcept(abs, op.spare)) throw new Error(`${op.path}: could not be removed (a program holds a file of it open); nothing changed, close it and run the step again`); continue; }
      try { fs.rmSync(abs, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); }
      catch (err) { if (removeTree(abs)) throw new Error(`${op.path}: could not be removed (${err.code || err.message}: a program holds a file of it open); nothing changed, close it and run the step again`); }
    } else if (op.append !== undefined) {
      // Append-only files (logs/<machine>/<date>.log): only this machine writes them, so a sync never conflicts.
      const file = path.join(brainDir, op.path);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, op.append);
      touched.push(op.path);
    } else {
      const file = path.join(brainDir, op.path);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, op.content);
      touched.push(op.path);
    }
  }
}

function commitWrite(ctx, { message, sync, env, touched, deployIgnores, deferred, spare, keep, journal, mtimes }) {
  const { brainDir } = ctx;
  const staged = git(['diff', '--cached', '--quiet'], { cwd: brainDir });
  const result = { committed: false, sha: null, brain: brainName(brainDir), sync: null, unpushed: unpushedCount(brainDir), warnings: [], deployIgnores };
  if (deployIgnores.length) result.warnings.push(formatDeployIgnores(deployIgnores));
  if (!staged.ok) {
    const commit = git(['commit', '--quiet', '-m', `${BRAIN_COMMIT_TAG} ${message}`], { cwd: brainDir, env });
    if (!commit.ok) {
      // A refused commit (pre-commit check) leaves nothing behind: the touched paths go back to HEAD; a file written in
      // place only leaves the index.
      putBackAndThrow(new Error(`commit failed: ${String(commit.stderr || commit.stdout).trim().split('\n').slice(0, 6).join('\n')}${gitLockHint(commit.stderr)}`), () => {
        backToHead(brainDir, touched.filter((rel) => !keep.includes(rel)), mtimes);
        if (keep.length) releaseIndex(brainDir, ['reset', '--quiet', '--', ...keep]);
      });
    }
    result.committed = true;
    result.sha = git(['rev-parse', '--short', 'HEAD'], { cwd: brainDir }).stdout;
  }
  // The removal is in git (or the path never was): its files leave the disk now. What a program holds goes later.
  const held = deferred.length ? later(brainDir, deferred, spare) : [];
  // The write is through before the network: a slow push must not look like an interrupted write to a later lock holder.
  fs.rmSync(journal, { force: true });
  if (held.length) result.warnings.push(`removed in git, but a program holds file(s) of ${held.join(', ')} open on this machine: they go at a later brain write, nothing to do`);
  if (sync === 'background' && result.committed && hasRemote(brainDir) && pushLater(brainDir)) {
    result.background = true;
  } else if (sync) {
    result.sync = brainSync(brainDir, { recent: true });
    result.unpushed = result.sync.unpushed ?? unpushedCount(brainDir);
    result.warnings.push(...(result.sync.notices || []));
    if (result.sync.conflict) result.warnings.push(conflictText(result.sync.conflict));
    else if (result.sync.error && result.sync.error !== 'no remote origin') result.warnings.push(`unpushed: ${result.unpushed} (${result.sync.error})`);
  } else {
    result.unpushed = unpushedCount(brainDir);
  }
  return result;
}

/** Disagreement report with the exact command per file (P-040). */
export function conflictText(files) {
  return `conflict: ${files.join(', ')} (changed on both sides; not merged, P-040); ${SETTLE_CONFLICT}; per file: ${files.map(resolveCommand).join('; ')}`;
}

/** The policy of a brain as its file holds it ({} without the file); throws on a file that is not JSON. */
export function readPolicyFile(brainDir) {
  const file = dataPath(brainDir, 'policy');
  try { return (fs.existsSync(file) && JSON.parse(fs.readFileSync(file, 'utf8'))) || {}; } catch (err) { throw new Error(`${dataRel(brainDir, 'policy')} is not valid JSON (${err.message}); fix it first`); }
}

/**
 * The one writer of a brain's policy.json (a hand edit is refused by the brain pre-commit, P-040): brain.mjs setters and
 * recall.mjs set --brain. `lifts`: the operator's dialogs for a rights section (P-052). Returns the formatted result.
 */
export function writePolicyFile(brainDir, thread, next, message, { lifts } = {}) {
  const rel = dataRel(brainDir, 'policy');
  return formatWriteResult(brainWrite({ brainDir, thread, policy: loadPolicy(brainDir), ...(lifts ? { lifts } : {}) }, { ops: [{ path: rel, content: `${JSON.stringify(next, null, 2)}\n` }], message }), [rel]);
}

/** The result of a brain write; the line names the brain (operator 2026-12-22: the reply names it, not only "do brainu"). */
export function formatWriteResult(res, paths) {
  const lines = [];
  const where = [res.brain, res.sha].filter(Boolean).join(' ');
  lines.push(`${res.committed ? 'written' : 'unchanged'}: ${paths.join(', ')}${where ? ` (${where})` : ''}`);
  if (res.background) lines.push('pushed in the background: a push that fails comes back as a task (P-040)');
  else if (res.unpushed > 0) lines.push(`unpushed: ${res.unpushed}`);
  lines.push(...res.warnings);
  return lines.join('\n');
}
