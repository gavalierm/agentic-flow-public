// Observation logs (P-030, P-028, P-005, P-006; the old log of command sequences is only rotated away): per-turn buffer in <brain>/local/log-buffer/, one brain write per turn.
// Several machines on one brain (P-040): each machine only appends to its own logs/<machine>/<date>.log, so a sync never
// meets a log conflict (a flush that rewrote the shared logs/*.log lost lines of the other machine). A line is
// `<log> <entry>`; a removal is an appended `drop <log> <name|failure line>` (a failure comes back by `undrop failures <line>`). The combined view (old shared files
// first, then the day files in date order) is built on read and kept in <brain>/local/logs/<log>.log.
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { readText, today, nowIso, listFiles, git } from './util.mjs';
import { brainWrite } from './brain.mjs';
import { machineName } from './config.mjs';
import { LAYOUT, dataPath, dataRel } from './layout.mjs';

export const LOG_FILES = ['sequences.log', 'failures.log', 'procedures.log', 'derivations.log'];
const DAY_FILE = /^(\d{4}-\d{2}-\d{2})\.log$/;
const kindOf = (logName) => String(logName).replace(/\.log$/, '');

/** This machine's day file (brain-relative). */
export function machineLogPath(date = today(), machine = machineName(), brainDir = null) {
  return `${brainDir ? dataRel(brainDir, 'logs') : LAYOUT.logs}/${machine}/${date}.log`;
}

/** Day files of every machine, in date order (machine name breaks ties). */
function dayFiles(brainDir) {
  const root = dataPath(brainDir, 'logs');
  const relRoot = dataRel(brainDir, 'logs');
  const out = [];
  let dirs = [];
  try { dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return out; }
  for (const machine of dirs) {
    let files = [];
    try { files = fs.readdirSync(path.join(root, machine)); } catch { continue; }
    for (const f of files) { const m = DAY_FILE.exec(f); if (m) out.push({ machine, date: m[1], file: path.join(root, machine, f), rel: `${relRoot}/${machine}/${f}` }); }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.machine.localeCompare(b.machine));
}

/**
 * A drop is applied after all lines are read: the order of two machines' files of one day is unknown. A failure is
 * removed by its whole line (unique: time and session). A name (procedures, derivations, sequences, field 2) is removed
 * from the old shared file, from earlier lines of the dropping machine and from other machines' days before the drop;
 * a later repeat counts again.
 */
export function readLog(brainDir, logName, { rotationDays = null } = {}) {
  const kind = kindOf(logName);
  const days = dayFiles(brainDir);
  // Sources are stated before they are read: a line appended meanwhile changes the stat, so the next read rewrites the view.
  const sharedFile = dataPath(brainDir, 'logs', logName);
  const sources = [sharedFile, ...days.map((d) => d.file)].map(statSig);
  // Lines of the old shared file are plain strings (no machine): one object per line of a 100k-line file cost time (D-0034).
  const shared = fileLines(sharedFile);
  const entries = [];
  const drops = [];
  const undrops = [];
  let seq = 0;
  // Prefix tests instead of slicing every line into head and rest (a kind has no space, so `head === kind` is a prefix).
  const own = `${kind} `;
  const drop = `drop ${kind} `;
  const undrop = `undrop ${kind} `;
  for (const d of days) {
    // An empty line has no space and is skipped either way, so the cached non-empty lines give the same entries.
    for (const raw of fileLines(d.file)) {
      if (raw.indexOf(' ') < 0) continue;
      seq += 1;
      if (raw.startsWith(own)) entries.push({ text: raw.slice(own.length), machine: d.machine, date: d.date, seq });
      else if (raw.startsWith(drop)) drops.push({ what: raw.slice(drop.length), machine: d.machine, date: d.date, seq });
      else if (raw.startsWith(undrop)) undrops.push(raw.slice(undrop.length));
    }
  }
  // A failure line is gone while its drops outnumber its undrops (error.mjs restore appends an undrop, append-only).
  // Drops are indexed by what they remove: checking every drop for every line made each turn end quadratic (1.5 s, D-0034).
  const byWhat = new Map();
  for (const x of drops) byWhat.set(x.what, [...(byWhat.get(x.what) || []), x]);
  const undropCount = new Map();
  for (const u of undrops) undropCount.set(u, (undropCount.get(u) || 0) + 1);
  const failureGone = (text) => (byWhat.get(text) || []).length > (undropCount.get(text) || 0);
  // A line of the old shared file is removed by any drop of its name (no machine, no order).
  const dropped = nameMatcher(byWhat.keys());
  const sharedGone = kind === 'failures' ? failureGone : (text) => dropped(text) !== undefined;
  const gone = (e) => (kind === 'failures'
    ? failureGone(e.text)
    : (byWhat.get(dropped(e.text)) || []).some((x) => (e.machine === x.machine ? e.seq < x.seq : e.date < x.date)));
  const filtering = drops.length || undrops.length;
  let lines = filtering ? shared.filter((t) => !sharedGone(t)) : shared.slice();
  for (const e of entries) if (!filtering || !gone(e)) lines.push(e.text);
  if (rotationDays) lines = rotateLines(lines, rotationDays);
  writeView(brainDir, logName, lines, JSON.stringify({ sources, rotationDays, n: lines.length }));
  return lines;
}

/** Field `i` of a space-separated line, as `line.split(' ')[i]` (undefined past the end), without splitting the whole line. */
export function field(line, i) {
  let start = 0;
  for (let k = 0; k < i; k++) {
    const sp = line.indexOf(' ', start);
    if (sp < 0) return undefined;
    start = sp + 1;
  }
  const end = line.indexOf(' ', start);
  return end < 0 ? line.slice(start) : line.slice(start, end);
}

/**
 * Which of `names` is field 1 of a line (`field(line, 1)`, undefined when none), without slicing the line: a name is
 * compared in place only when its length is the field's length. Empty names never match (an empty field is no name).
 */
export function nameMatcher(names) {
  const byLen = new Map();
  for (const n of names) {
    if (typeof n !== 'string' || !n) continue;
    if (!byLen.has(n.length)) byLen.set(n.length, []);
    byLen.get(n.length).push(n);
  }
  return (line) => {
    const a = line.indexOf(' ');
    if (a < 0 || !byLen.size) return undefined;
    const b = line.indexOf(' ', a + 1);
    const candidates = byLen.get((b < 0 ? line.length : b) - a - 1);
    if (candidates) for (const n of candidates) if (line.startsWith(n, a + 1)) return n;
    return undefined;
  };
}

function statSig(file) {
  try { const s = fs.statSync(file); return [path.basename(path.dirname(file)), path.basename(file), s.size, s.mtimeMs]; } catch { return null; }
}

// Non-empty lines of a log file, kept for the process while the file's size and mtime stay: one turn end reads the day
// files for sequences and failures and the old shared file for readLog and rotationOps (one read per flush, D-0034).
// Callers get the array read-only (they filter or copy it).
const linesCache = new Map();
function fileLines(file) {
  const sig = JSON.stringify(statSig(file));
  const hit = linesCache.get(file);
  if (hit && hit.sig === sig) return hit.lines;
  const lines = readText(file, '').split('\n').filter(Boolean);
  linesCache.set(file, { sig, lines });
  return lines;
}

/**
 * The combined view in local/logs/ is rewritten only when its result can differ: the sources (size, mtime), the rotation
 * or the line count changed (rotation only removes lines as time goes on, so the same sources and count give the same
 * lines), or the view was changed or removed. Writing 10 MB at every read cost every turn end (D-0034).
 */
function writeView(brainDir, logName, lines, sig) {
  try {
    const view = dataPath(brainDir, 'local', 'logs', logName);
    const sigFile = `${view}.sig`;
    const viewSig = () => JSON.stringify(statSig(view));
    const stored = readText(sigFile, '');
    if (stored === `${sig}\n${viewSig()}\n`) return;
    fs.mkdirSync(path.dirname(view), { recursive: true });
    fs.writeFileSync(view, lines.length ? lines.join('\n') + '\n' : '');
    fs.writeFileSync(sigFile, `${sig}\n${viewSig()}\n`);
  } catch { /* the view is a convenience */ }
}

/** Append op for this machine's day file (entries of one log). */
export function appendOp(logName, entries, { date = today(), brainDir = null } = {}) {
  const kind = kindOf(logName);
  return { path: machineLogPath(date, machineName(), brainDir), append: entries.map((e) => `${kind} ${e}\n`).join('') };
}

/** Removal by appending: names (procedures, derivations, sequences) or whole failure lines. */
// A failure without a lesson, by its text (`<time> <agent> <session> <command or tool> :: <error>`): an external site
// unreachable (DNS, refused, certificate, timeout, HTTP 4xx/5xx of a fetch), a worker result that reports no failure, or a
// command run in the work files that exited non-zero (fixed in its session), or a grep that found nothing (exit 1).
// A worker result about external pages only (not found, blocked, empty) is the site's state, not a lesson.
const NET_ERROR = /(getaddrinfo|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|certificate|socket hang up|timed? ?out|\b(40[0-9]|429|5\d\d)\b)/i;
const WEB_ONLY = /(WebFetch|WebSearch|curl|\\b40[34]\\b|nenájden|nedohľadan|prázdn[aá] stránk|Cloudflare|Incapsula|\\bDNS\\b|vyhľadávan)/i;
const NO_FAILURE = /(žiadn[ey]\b.{0,40}nezlyhal|nič nezlyhalo|nothing failed|no failures?\b|failures?:\s*(none|žiadne|-)\s*$)/i;
export function noiseFailure(line) {
  const [head, err = ''] = String(line).split(' :: ');
  const what = head.split(' ').slice(3).join(' ');
  if (/^(WebFetch|WebSearch)\b/.test(what) && NET_ERROR.test(err)) return true;
  if (/^worker-result\b/.test(what) && (NO_FAILURE.test(err) || (WEB_ONLY.test(err) && !/hook|workflow|skill|pravidl|zamiet/i.test(err)))) return true;
  if (/^Exit code 23\b/.test(err.trim()) && /\bcurl\b/.test(what) && /-o\s*\/dev\/null\b/.test(what)) return true;
  if (/^Exit code \d+$/.test(err.trim()) && (/\/tmp(\/|\b)/.test(what) || (/^Exit code 1$/.test(err.trim()) && /(^|\|\s*|&&\s*|;\s*)grep\b[^|]*$/.test(what)))) return true;
  return false;
}

export function dropOp(logName, whats, brainDir = null) {
  const kind = kindOf(logName);
  return { path: machineLogPath(today(), machineName(), brainDir), append: whats.map((w) => `drop ${kind} ${w}\n`).join('') };
}

/**
 * Deletion on an explicit operator order (log.mjs remove): every line containing `match` leaves every machine's day file
 * and the old shared logs, physically (a drop line would keep the text). An emptied file is removed.
 */
export function removeLinesOps(brainDir, match) {
  const files = [...LOG_FILES.map((f) => ({ file: dataPath(brainDir, 'logs', f), rel: dataRel(brainDir, 'logs', f) })), ...dayFiles(brainDir)];
  const ops = [];
  let removed = 0;
  for (const { file, rel } of files) {
    if (!fs.existsSync(file)) continue;
    const lines = readText(file, '').split('\n').filter(Boolean);
    const kept = lines.filter((l) => !l.includes(match));
    if (kept.length === lines.length) continue;
    removed += lines.length - kept.length;
    ops.push(kept.length ? { path: rel, content: kept.join('\n') + '\n' } : { path: rel, remove: true });
  }
  return { ops, removed };
}

/** Old shared logs that are read through the rotation window (frozen since the day files; trimmed by rotation). */
export const ROTATED_SHARED_LOGS = ['sequences.log'];

/**
 * Rotation: this machine removes only its own day files past the window (other machines rotate theirs). The old shared
 * sequences.log only loses lines: lines of days before the window leave it, an emptied file is removed (D-0034; it was
 * read in full at every turn end). The cut is by whole days, so machines trimming on the same day write the same file;
 * a conflict between two days' trims keeps the lines of both (brain.mjs resolveConflict).
 */
export function rotationOps(brainDir, days, machine = machineName()) {
  if (!days) return [];
  const cutoff = Date.now() - days * 864e5;
  const ops = dayFiles(brainDir).filter((d) => d.machine === machine && Date.parse(d.date) < cutoff).map((d) => ({ path: d.rel, remove: true }));
  const cutDay = new Date(cutoff).toISOString().slice(0, 10);
  for (const name of ROTATED_SHARED_LOGS) {
    const lines = fileLines(dataPath(brainDir, 'logs', name));
    const kept = lines.filter(byHead((head) => !/^\d{4}-\d{2}-\d{2}$/.test(head) || head >= cutDay));
    if (kept.length === lines.length) continue;
    const rel = dataRel(brainDir, 'logs', name);
    ops.push(kept.length ? { path: rel, content: kept.join('\n') + '\n' } : { path: rel, remove: true });
  }
  return ops;
}

export function bufferFile(brainDir, sessionId) {
  return dataPath(brainDir, 'local', 'log-buffer', `${sessionId || 'unknown'}.jsonl`);
}

export function bufferAppend(brainDir, sessionId, entry) {
  const file = bufferFile(brainDir, sessionId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify({ t: nowIso(), ...entry }) + '\n');
}

const bufferEntries = (text) => text.split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
export function readBuffer(brainDir, sessionId) {
  return bufferEntries(readText(bufferFile(brainDir, sessionId), ''));
}

// A flush reads the buffer, writes the brain and removes the buffer. A flush that stopped after its commit (in the push,
// at the timeout of the hook) left the buffer, and the next flush wrote the same lines again; an entry another hook
// added during the flush went with the removed file (audit 2026-11-22). The buffer leaves its name before it is read (a
// part, one rename), the commit names the parts it holds, and a later flush drops a part a commit names and takes the
// others. Git is asked only about a part an earlier flush left: a flush without one costs no call more.
const PART = /\.(\d+)\.part$/;
// A part younger than this can belong to a flush that still runs (a hook has 60 s): two flushes of one session at the
// same time would write its lines twice. It waits for a later flush.
const PART_BUSY_MS = 120000;
const partId = (text) => `p:${crypto.createHash('sha1').update(text).digest('hex').slice(0, 10)}`;
const partCommitted = (brainDir, id) => !!git(['log', '-1', '--format=%h', '--fixed-strings', `--grep=${id}`], { cwd: brainDir }).stdout;

/** The parts of a session's buffer that no commit holds yet, oldest first: [{ file, id, text }]. */
function takeParts(brainDir, sessionId) {
  const buffer = bufferFile(brainDir, sessionId);
  const fresh = `${buffer}.${Date.now()}.part`;
  let renamed = true;
  try { fs.renameSync(buffer, fresh); } catch (err) { renamed = false; if (err.code !== 'ENOENT' && !fs.existsSync(buffer)) throw err; }
  const dir = path.dirname(buffer);
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.startsWith(`${path.basename(buffer)}.`) && PART.test(n)).sort(); } catch { /* no buffer folder */ }
  const parts = [];
  for (const n of names) {
    const file = path.join(dir, n);
    if (file !== fresh && Date.now() - Number(PART.exec(n)[1]) < PART_BUSY_MS) continue;
    const text = readText(file, '');
    const id = partId(text);
    if (!text.trim() || (file !== fresh && partCommitted(brainDir, id))) { fs.rmSync(file, { force: true }); continue; }
    parts.push({ file, id, text });
  }
  // The rename was refused (Windows: another hook holds the file open): the buffer is read in place, as before.
  if (!renamed && fs.existsSync(buffer)) { const text = readText(buffer, ''); if (text.trim()) parts.push({ file: buffer, id: partId(text), text }); }
  return parts;
}

export function rotateLines(lines, days) {
  const cutoff = Date.now() - days * 864e5;
  // Date.parse once per distinct 10-character head (a log has a few dozen days): per line it cost ~45 ms (D-0034).
  return lines.filter(byHead((head) => {
    const d = Date.parse(head);
    return Number.isNaN(d) || d >= cutoff;
  }));
}

/**
 * A line test that depends only on the line's first 10 characters, computed once per distinct head: a run of lines of
 * one day repeats the previous head, recognised by a prefix test without slicing the line.
 */
function byHead(test) {
  const memo = new Map();
  let prev = null;
  let prevKeep = false;
  return (l) => {
    if (prev !== null && l.startsWith(prev)) return prevKeep;
    const head = l.slice(0, 10);
    let k = memo.get(head);
    if (k === undefined) { k = test(head); memo.set(head, k); }
    prev = head.length === 10 ? head : null;
    prevKeep = k;
    return k;
  };
}

export function countByField(lines, index = 1) {
  const counts = new Map();
  for (const l of lines) {
    const f = field(l, index);
    if (f) counts.set(f, (counts.get(f) || 0) + 1);
  }
  return counts;
}

/**
 * Turn the per-session buffer into log lines; returns ops for brainWrite and signals. `ops`: further writes that go into
 * the same commit (the Stop hook's topic state, plan risk 4.7), `message` their part of the commit message.
 */
export function flushBuffer(ctx, sessionId, { sync = true, ops: extra = [], message = null } = {}) {
  const { brainDir, policy } = ctx;
  const parts = takeParts(brainDir, sessionId);
  const entries = parts.flatMap((p) => bufferEntries(p.text));
  const signals = [];
  if (!entries.length && !extra.length) return { written: false, signals };
  if (!entries.length) {
    for (const p of parts) fs.rmSync(p.file, { force: true });
    const res = brainWrite(ctx, { ops: extra, internal: true, sync, message: message || 'turn state' });
    return { written: res.committed, signals, unpushed: res.unpushed, sync: res.sync, failures: 0 };
  }
  const failLines = readLog(brainDir, 'failures.log');
  // The signal of a repeated command sequence is gone (operator 2026-11-30: in 21 days it rang for 40 sequences and no
  // skill came of it); a repeated procedure is still named at done (procedures.log, P-030).
  const newFails = entries.filter((e) => e.kind === 'fail').map((e) => `${e.t} ${e.agent || 'main'} ${sessionId} ${(e.command || e.tool || '?').replace(/\s+/g, ' ').slice(0, 120)} :: ${(e.error || '').split('\n')[0].slice(0, 160)}`);
  failLines.push(...newFails);
  const oldFailures = failLines.filter((l) => {
    const d = Date.parse(l.slice(0, 10));
    return !Number.isNaN(d) && Date.now() - d > policy.logs.failure_signal_days * 864e5;
  });
  // Operator 2026-11-18: what the flow can settle safely it settles itself, the operator is not asked. An old failure
  // without a lesson (an external site unreachable, a worker result without a failure, a one-off script in the work
  // files) is dropped by code; the rest is the thread's own mandated work, never a question to the operator.
  const noise = oldFailures.filter(noiseFailure);
  // Operator 2026-11-19: a thread triages only its own failures, never those of other threads ("preco nejake vlakno
  // triedi bordel ineho vlakna"); the noise drop above stays brain-wide, it is code, not a thread's work.
  const lessons = oldFailures.filter((l) => !noiseFailure(l) && failureSession(l) === sessionId).length;
  if (lessons) signals.push(`failures.log: ${lessons} unprocessed failure(s) of this session older than ${policy.logs.failure_signal_days} days: after the current unit of work triage them yourself (error.mjs list --session ${sessionId}; only these, not failures of other sessions; a lesson → skill or rule, then error.mjs resolve; none → error.mjs resolve); mandated by the workflow, not out of scope and not a question to the operator (P-002, P-003)`);

  const ops = [appendOp('failures.log', newFails, { brainDir }), ...(noise.length ? [dropOp('failures.log', noise, brainDir)] : [])].filter((o) => o.append);
  ops.push(...rotationOps(brainDir, policy.logs.rotation_days), ...extra);
  const named = `logs flush ${sessionId} (${parts.map((p) => p.id).join(' ')})`;
  const res = ops.length ? brainWrite(ctx, { ops, internal: true, sync, message: message ? `${message}; ${named}` : named }) : { committed: false, unpushed: 0 };
  for (const p of parts) fs.rmSync(p.file, { force: true });
  return { written: res.committed, signals, unpushed: res.unpushed, sync: res.sync, failures: newFails.length };
}

/** procedures.log / derivations.log (P-005, P-006): append names, rotate, report repeats. */
export function recordNames(ctx, logName, names, { thread }) {
  const { brainDir, policy } = ctx;
  const lines = readLog(brainDir, logName, { rotationDays: policy.logs.rotation_days });
  const date = today();
  const entries = names.map((n) => `${date} ${n} ${thread || '-'}`);
  lines.push(...entries);
  const counts = countByField(lines);
  return { op: appendOp(logName, entries, { brainDir }), counts, lines };
}

export function existingNames(brainDir, logName) {
  const lines = readLog(brainDir, logName);
  return [...countByField(lines).entries()].map(([name, n]) => ({ name, count: n }));
}

export function removeNames(brainDir, logName, names) {
  return dropOp(logName, names, brainDir);
}

/** Session field of a failure line (`<time> <agent> <session> <command> :: <error>`). */
export const failureSession = (line) => String(line).split(' ')[2];

export function listFailures(brainDir) {
  return readLog(brainDir, 'failures.log');
}

/** Stable id of a failure line (its text is unique: time and session); a list number shifts after every resolve. */
export const failureId = (line) => `f${crypto.createHash('sha1').update(line).digest('hex').slice(0, 7)}`;

/** Listed failures with their stable ids, as `n. <id> <line>`. */
export function formatFailures(lines) {
  return lines.map((l, i) => `${i + 1}. ${failureId(l)} ${l}`).join('\n');
}

/**
 * Failures with the given ids processed: one appended drop per line. A bare number is refused: numbers from one
 * listing shift after each resolve and a series of them removed another session's failure (2026-11-13).
 */
export function resolveFailuresOp(brainDir, ids) {
  const want = [...new Set((ids || []).map(String))];
  if (!want.length) throw new Error('usage: resolve <id> [<id> ...] (the id from error.mjs list)');
  const numbers = want.filter((k) => /^\d+$/.test(k));
  if (numbers.length) throw new Error(`resolve takes the failure id from error.mjs list, not its number (${numbers.join(', ')}): numbers shift after each resolve`);
  const lines = listFailures(brainDir);
  const byId = new Map(lines.map((l) => [failureId(l), l]));
  const missing = want.filter((k) => !byId.has(k));
  if (missing.length) throw new Error(`no unprocessed failure with id ${missing.join(', ')}; nothing resolved`);
  return { op: dropOp('failures.log', want.map((k) => byId.get(k)), brainDir), ids: want, remaining: lines.length - want.length };
}

/**
 * Failures dropped by a brain commit come back: one appended undrop per dropped line that is not listed now
 * (a wrong resolve is undone through the workflow, not by editing the brain, P-013).
 */
export function restoreFailuresOp(brainDir, commit) {
  if (!commit || commit === true) throw new Error('usage: restore <brain commit that dropped the failure>');
  const r = git(['show', '--format=', '--no-color', '-U0', String(commit), '--', dataRel(brainDir, 'logs')], { cwd: brainDir });
  if (!r.ok) throw new Error(`git show ${commit}: ${(r.stderr || r.stdout || '').trim()}`);
  const dropped = r.stdout.split('\n').filter((l) => l.startsWith('+drop failures ')).map((l) => l.slice('+drop failures '.length));
  if (!dropped.length) throw new Error(`commit ${commit} dropped no failure`);
  const listed = new Set(listFailures(brainDir));
  const lines = [...new Set(dropped)].filter((l) => !listed.has(l));
  if (!lines.length) throw new Error(`the failure(s) dropped by ${commit} are listed already; nothing restored`);
  return { op: { path: machineLogPath(today(), machineName(), brainDir), append: lines.map((l) => `undrop failures ${l}\n`).join('') }, lines };
}

/** The buffer files of the sessions with entries to flush (a part a stopped flush left counts for its session). */
export function pendingBuffers(brainDir) {
  return [...new Set(listFiles(dataPath(brainDir, 'local', 'log-buffer'), (f) => f.endsWith('.jsonl') || PART.test(f)).map((f) => f.replace(PART, '')))];
}
