// A topic whose work ended closes by itself (operator 2026-11-29: "the thread gets settled and the topic stays open, its
// files are never sorted; do it by your judgment"). Measured that day on two brains: 69 open topics, 13 owed nothing (no
// next step, no question, no task) and stayed open, 38 only waited for an answer of the operator; in one brain 5 of 16
// topics were held by a thread the operator had settled in T3 9 to 13 days before. The rule "run done --topic yourself
// when the task is fulfilled" (skill done) existed, nothing made it happen, and nothing read the settle.
// Two triggers, both for a topic without a next step, held by a thread of this machine:
//   idle:    the handover owes nothing, its Hotové has a line, and nothing in the topic changed for `idle_days` (3);
//   settled: T3 says the operator settled the holder thread `settled_days` (1) ago, also with open questions: the closing
//            thread names them in its reply; the handover goes with the topic (data 2.1: the history of git keeps it).
//            An ask does not help: those topics already wait for an answer nobody gives.
// The close itself is the work of the holder thread (the triage needs its judgment and removes work files outside git):
// the sweep arms a thread timer with the step and rings the thread with the continuation text, as the wake module does
// for every timer (P-061). A timer turn is no bell turn, so done --topic runs in it (P-047 untouched).
// A topic in mode discussion closes only by the settle: the settle is the operator's own word on that thread (operator
// 2026-11-30); idle alone never closes it (a discussion owes nothing by its nature, spec 10.6).
// Not closed here: topic main, a paused topic, a topic with a next step, a topic without a holder or with an archived
// holder thread (the overview).
// Cost (P-079): Stop reads one small file; the sweep runs detached at most once in `sweep_hours` (6) per brain and rings
// at most `max_per_sweep` (3) threads, because every ring is a model turn. T3 only (the CLI rings the thread).
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadContext, sameMachine, readThreadState, updateThreadState } from './config.mjs';
import { readTopics } from './records.mjs';
import { handoverNextStep, handoverQuestions, handoverTasks, sectionItems } from './brain-checks.mjs';
import { dataPath, MAIN } from './layout.mjs';
import { isDiscussionMode } from './topic.mjs';
import { t3ThreadState } from './thread-title.mjs';
import { setTimer, clearTimer } from './waker.mjs';
import { readJson, writeJson, parseArgs } from './util.mjs';
import { isMain } from './hooks-io.mjs';

const SELF = fileURLToPath(import.meta.url);
const DAY = 24 * 3600_000;
const DEFAULTS = { idle_days: 3, settled_days: 1, sweep_hours: 6, max_per_sweep: 3, retry_days: 7 };
const SEND_TIMEOUT_MS = 30_000;

/** Settings of policy `topics.auto_close`; a trigger with 0 days is off. */
export function autoCloseSettings(policy) {
  const p = { ...DEFAULTS, ...(policy?.topics?.auto_close || {}) };
  const n = (v, d) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : d);
  return { idleMs: n(p.idle_days, 3) * DAY, settledMs: n(p.settled_days, 1) * DAY, sweepMs: n(p.sweep_hours, 6) * 3600_000, max: n(p.max_per_sweep, 3), retryMs: n(p.retry_days, 7) * DAY };
}

/** The time of the last write in the folder of a topic (its handover and record; a turn writes its state there). */
function lastChange(brainDir, id) {
  const dir = dataPath(brainDir, 'topics', id);
  let last = 0;
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) if (e.isFile()) last = Math.max(last, fs.statSync(path.join(dir, e.name)).mtimeMs);
  } catch { /* gone */ }
  return last;
}

const days = (ms) => Math.max(1, Math.round(ms / DAY));

/**
 * The topics to close now: [{ topic, thread, why }], the longest idle first. `threadState(thread)` answers what T3 says
 * about a thread ({ known, gone, settledAt }); it is asked only for a topic that may close.
 */
export function closeCandidates(brainDir, policy, { now = Date.now(), threadState = (thread) => t3ThreadState(policy, thread, { timeout: 15_000 }) } = {}) {
  const s = autoCloseSettings(policy);
  if (!s.idleMs && !s.settledMs) return [];
  const least = Math.min(s.idleMs || Infinity, s.settledMs || Infinity);
  const out = [];
  const topics = readTopics(brainDir)
    .filter((t) => t.id !== MAIN && t.kind !== 'main' && t.state !== 'paused' && t.holder?.thread && sameMachine(t.holder.machine))
    .filter((t) => !(handoverNextStep(t.handover) || []).length)
    .map((t) => ({ t, idle: now - lastChange(brainDir, t.id) }))
    .filter((x) => x.idle >= least && x.idle < now)
    .sort((a, b) => b.idle - a.idle);
  for (const { t, idle } of topics) {
    if (out.length >= s.max) break;
    const thread = t.holder.thread;
    const state = readThreadState(brainDir, thread);
    const rung = state.auto_close?.[t.id];
    if (rung && now - Date.parse(rung) < s.retryMs) continue;
    // A schedule that runs once later is work the thread still owes (2026-12-04: an evaluation set 2 weeks ahead).
    if ((state.wakers || []).some((w) => w.kind === 'scheduler' && !w.recurring && w.id && Date.parse(w.until) > now)) continue;
    const owes = (handoverQuestions(t.handover) || []).length + (handoverTasks(t.handover) || []).length;
    const worked = (sectionItems(t.handover, '## Hotové') || []).length > 0;
    const idleHit = s.idleMs && !owes && worked && !isDiscussionMode(t) && idle >= s.idleMs;
    const st = threadState(thread);
    if (!st?.known || st.gone) continue;
    const settled = s.settledMs && st.settledAt ? now - Date.parse(st.settledAt) : 0;
    if (settled >= s.settledMs && s.settledMs) out.push({ topic: t.id, thread, why: `the operator settled the thread ${days(settled)} d ago` });
    else if (idleHit) out.push({ topic: t.id, thread, why: `owes nothing, no change for ${days(idle)} d` });
  }
  return out;
}

/** The step of the timer the holder thread gets (a timer keeps 300 characters). */
export const closeStep = (c) => `auto close of topic ${c.topic} (${c.why}): close it now by skill workflow:done (done.mjs --topic, triage); name its open questions in the reply. Unfinished work: write the next step in the handover instead`;

/** argv of the command that sends a message to a thread (policy `topics.thread_send_command`, tests: WORKFLOW_T3_SEND_COMMAND). */
function sendCommand(policy, env = process.env) {
  return String(env.WORKFLOW_T3_SEND_COMMAND || policy?.topics?.thread_send_command || 't3 thread send').trim().split(/\s+/).filter(Boolean);
}

/**
 * Ring the holder thread of one candidate: the mark and the timer first (one locked write decides between two sweeps),
 * then the continuation text. A ring that fails takes its timer back; the mark stays, so the next try is after retry_days.
 */
export function ringClose(ctx, c, { now = Date.now(), run = spawnSync, env = process.env } = {}) {
  let mine = false;
  const retryMs = autoCloseSettings(ctx.policy).retryMs;
  updateThreadState(ctx.brainDir, c.thread, (state) => {
    const rung = state.auto_close?.[c.topic];
    if (rung && now - Date.parse(rung) < retryMs) return state;
    mine = true;
    return { ...state, auto_close: { ...(state.auto_close || {}), [c.topic]: new Date(now).toISOString() } };
  });
  if (!mine) return { ...c, rung: false, error: 'another sweep rang it' };
  const then = closeStep(c);
  const timer = setTimer(ctx.brainDir, c.thread, { delayMs: 0, minMs: 0, then, reason: 'auto-close' }, now);
  const cmd = sendCommand(ctx.policy, env);
  const text = String(ctx.policy?.prompt?.continue_template || '').trim();
  const r = cmd.length && text ? run(cmd[0], [...cmd.slice(1), c.thread, text], { encoding: 'utf8', timeout: SEND_TIMEOUT_MS, env }) : { status: 1, stderr: 'no send command or no continue_template' };
  if (r.error || r.status !== 0) {
    clearTimer(ctx.brainDir, c.thread, (t) => t.then === timer.then);
    return { ...c, rung: false, error: String(r.error?.message || r.stderr || r.stdout || 'send failed').replace(/\s+/g, ' ').trim().slice(0, 200) };
  }
  return { ...c, rung: true };
}

const stampFile = (brainDir) => dataPath(brainDir, 'local', 'auto-close.json');

/** One sweep of the brain: ring the holder threads of the topics to close. Returns the result of every ring. */
export function sweep(ctx, opts = {}) {
  const results = closeCandidates(ctx.brainDir, ctx.policy, opts).map((c) => (opts.dryRun ? { ...c, rung: false, dry: true } : ringClose(ctx, c, opts)));
  if (!opts.dryRun) writeJson(stampFile(ctx.brainDir), { swept_at: new Date(opts.now || Date.now()).toISOString(), results });
  return results;
}

/**
 * Called by Stop: start the sweep detached when the last one is older than sweep_hours. Inside T3 only (the thread id
 * of T3 is set), so no test and no other harness starts it. The stamp is written first: a second Stop sees it.
 */
export function startSweep(ctx, { now = Date.now(), env = process.env } = {}) {
  if (!env.T3CODE_THREAD_ID || env.WORKFLOW_AUTO_CLOSE === 'off' || !ctx?.brainDir || !ctx.projectDir) return false;
  const s = autoCloseSettings(ctx.policy);
  if (!s.idleMs && !s.settledMs) return false;
  const last = Date.parse(readJson(stampFile(ctx.brainDir), null)?.swept_at || '') || 0;
  if (now - last < s.sweepMs) return false;
  try {
    writeJson(stampFile(ctx.brainDir), { swept_at: new Date(now).toISOString(), results: [] });
    const child = spawn(process.execPath, [SELF, '--project', ctx.projectDir], { detached: true, stdio: 'ignore', windowsHide: true, env: { ...env, WORKFLOW_THREAD_ID: '', T3CODE_THREAD_ID: '' } });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch { return false; }
}

//   node scripts/auto-close.mjs --project <dir> [--dry-run]    one sweep; --dry-run names the topics and rings nothing
if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  try {
    const ctx = loadContext({ project: typeof args.project === 'string' ? args.project : undefined });
    if (!ctx.brainDir) throw new Error('no brain');
    for (const r of sweep(ctx, { dryRun: !!args['dry-run'] })) process.stdout.write(`${r.topic}\t${r.thread}\t${r.why}\t${r.dry ? 'dry run' : r.rung ? 'rung' : `not rung: ${r.error}`}\n`);
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  }
}
