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
//            A settled thread whose topic owes nothing has both words, of the operator and of the handover: it closes after
//            `settled_done_minutes` (10). Operator 2026-12-31: "when we deploy something and confirm that it works, the topic
//            must close"; that day 20 of 28 open topics of one brain were finished and settled, and waited for the day and
//            for a sweep that took 3 topics in 6 hours.
// The close itself is the work of the holder thread (the triage needs its judgment and removes work files outside git):
// the sweep arms a thread timer with the step and rings the thread, as the wake module does for every timer (P-061). A
// timer turn is no bell turn, so done --topic runs in it (P-047 untouched). The ring names the topic and the cause, and the
// turn it starts asks the operator nothing and leaves a settled thread settled (operator 2026-12-06: "who woke the thread
// and why, I settled it": the ring was the plain continuation text, the thread kept the topic open for a later step, asked
// about an old offer in a dialog and stayed unsettled).
// A topic in mode discussion closes only by the settle: the settle is the operator's own word on that thread (operator
// 2026-11-30); idle alone never closes it (a discussion owes nothing by its nature, spec 10.6).
// Not closed here: topic main, a paused topic, a topic with a next step, a topic without a holder or with an archived
// holder thread (the overview).
// Cost (P-079): the prompt hook reads one small file; the sweep runs detached at most once in `sweep_hours` (1) per brain and rings
// at most `max_per_sweep` (3) threads, because every ring is a model turn. T3 only (the CLI rings the thread).
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { loadContext, sameMachine, readThreadState, updateThreadState } from './config.mjs';
import { readTopics } from './records.mjs';
import { dataPath } from './layout.mjs';
import { workEnded, owesNothing, laterRun, SETTLE_OWN_HOW } from './topic.mjs';
import { t3ThreadState } from './thread-title.mjs';
import { runCommand } from './spawn-target.mjs';
import { setTimer, clearTimer } from './waker.mjs';
import { readJson, writeJson, parseArgs, sleepSync } from './util.mjs';
import { isMain } from './hooks-io.mjs';

const SELF = fileURLToPath(import.meta.url);
const DAY = 24 * 3600_000;
const DEFAULTS = { idle_days: 3, settled_days: 1, settled_done_minutes: 10, sweep_hours: 1, max_per_sweep: 3, retry_days: 7 };
const SEND_TIMEOUT_MS = 30_000;

/** Settings of policy `topics.auto_close`; a trigger with 0 days is off. */
export function autoCloseSettings(policy) {
  const p = { ...DEFAULTS, ...(policy?.topics?.auto_close || {}) };
  const n = (v, d) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : d);
  return { idleMs: n(p.idle_days, 3) * DAY, settledMs: n(p.settled_days, 1) * DAY, settledDoneMs: n(p.settled_done_minutes, 10) * 60_000, sweepMs: n(p.sweep_hours, 1) * 3600_000, max: n(p.max_per_sweep, 3), retryMs: n(p.retry_days, 7) * DAY };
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
 * about a thread ({ known, gone, settledAt }); it is asked only for a topic that may close. `skipThread`: the thread whose
 * turn starts the sweep; somebody just wrote into it, so its topic is in use although its files are old.
 */
export function closeCandidates(brainDir, policy, { now = Date.now(), skipThread = null, threadState = (thread) => t3ThreadState(policy, thread, { timeout: 15_000 }) } = {}) {
  const s = autoCloseSettings(policy);
  if (!s.idleMs && !s.settledMs) return [];
  // The settle counts after a day, for a topic that owes nothing after minutes; 0 days: this trigger is off.
  const settledAfter = (t) => (!s.settledMs ? Infinity : owesNothing(t) ? Math.min(s.settledDoneMs, s.settledMs) : s.settledMs);
  const out = [];
  const topics = readTopics(brainDir)
    .filter((t) => t.holder?.thread && t.holder.thread !== skipThread && sameMachine(t.holder.machine) && workEnded(t))
    .map((t) => ({ t, idle: now - lastChange(brainDir, t.id) }))
    .filter((x) => x.idle >= Math.min(s.idleMs || Infinity, settledAfter(x.t)) && x.idle < now)
    .sort((a, b) => b.idle - a.idle);
  for (const { t, idle } of topics) {
    if (out.length >= s.max) break;
    const thread = t.holder.thread;
    const state = readThreadState(brainDir, thread);
    const rung = state.auto_close?.[t.id];
    if (rung && now - Date.parse(rung) < s.retryMs) continue;
    if (laterRun(state, now)) continue;
    const idleHit = s.idleMs && owesNothing(t) && idle >= s.idleMs;
    const st = threadState(thread);
    if (!st?.known || st.gone) continue;
    const settled = s.settledMs && st.settledAt ? now - Date.parse(st.settledAt) : 0;
    if (settled && settled >= settledAfter(t)) out.push({ topic: t.id, thread, why: settled >= DAY ? `the operator settled the thread ${days(settled)} d ago` : 'the operator settled the thread and the topic owes nothing', settled: true });
    else if (idleHit) out.push({ topic: t.id, thread, why: `owes nothing, no change for ${days(idle)} d` });
  }
  return out;
}

/** The step of the timer the holder thread gets (a timer keeps 300 characters). */
export const closeStep = (c) => `auto close of topic ${c.topic} (${c.why}): close it now by skill workflow:done (done.mjs --topic, triage); name its open questions in the reply. Unfinished work: write the next step in the handover instead`;

/** The text that rings the thread: the template with the topic and the cause, so the thread itself shows who woke it and why.
 * A policy layer without the template rings with the plain continuation text. The prompt hook reads both as a continuation. */
export function ringText(policy, c) {
  const tpl = String(policy?.prompt?.auto_close_template || '').trim();
  return tpl ? `${tpl} ${c.topic}: ${c.why}` : String(policy?.prompt?.continue_template || '').trim();
}

// The turn an auto close rings is marked by the reason of its timer (thread state `turn_auto_close`, the prompt hook).
const REASON = { settled: 'auto-close-settled', idle: 'auto-close' };
/** The trigger of the auto close a timer carries: 'settled', 'idle', or null for any other timer. */
export const closeTrigger = (timer) => Object.keys(REASON).find((k) => REASON[k] === timer?.reason) || null;
/** The rules of an auto close turn (prompt hook): nobody asked for it, so it says why it runs, asks nothing, and a thread
 * the operator settled is settled again, also when its topic stays open with a next step. */
export const closeTurnLine = (trigger) => `auto close turn: the flow woke this thread, not the operator (${trigger === 'settled' ? 'the operator settled it and its topic stayed open' : 'its topic owed nothing for days'}); start the reply with one sentence that says so. Do not ask the operator: AskUserQuestion is refused in this turn, an offer nobody answered is one line in the reply and no new item in Otvorené otázky, the open questions of the handover are named in the reply${trigger === 'settled' ? `. Last step of the turn, also when the topic stays open with a next step: settle this thread again (${SETTLE_OWN_HOW})` : ''}`;
/** Refusal of a dialog in an auto close turn (PreToolUse). */
export const CLOSE_NO_ASK = 'this turn is an auto close the flow started: the operator is not in the thread and did not ask for it, so no dialog (operator 2026-11-29: a topic closes also with open questions, without a question to the operator). Write the question into the reply (**Otázky na operátora:**); a question the work really waits for goes into Otvorené otázky of the handover, an offer nobody answered is one line in the reply';

/** argv of the command that sends a message to a thread (policy `topics.thread_send_command`, tests: WORKFLOW_T3_SEND_COMMAND). */
function sendCommand(policy, env = process.env) {
  return String(env.WORKFLOW_T3_SEND_COMMAND || policy?.topics?.thread_send_command || 't3 thread send').trim().split(/\s+/).filter(Boolean);
}

/**
 * Ring the holder thread of one candidate: the mark and the timer first (one locked write decides between two sweeps),
 * then the ring text. A ring that fails takes its timer back; the mark stays, so the next try is after retry_days.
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
  const timer = setTimer(ctx.brainDir, c.thread, { delayMs: 0, minMs: 0, then, reason: c.settled ? REASON.settled : REASON.idle }, now);
  const error = sendRing(ctx, c, { run, env });
  if (error) {
    clearTimer(ctx.brainDir, c.thread, (t) => t.then === timer.then);
    return { ...c, rung: false, error };
  }
  return { ...c, rung: true };
}

/** Send the ring text of a candidate to its thread; the error text, or null when T3 took it. */
function sendRing(ctx, c, { run = spawnSync, env = process.env } = {}) {
  const cmd = sendCommand(ctx.policy, env);
  const text = ringText(ctx.policy, c);
  const r = cmd.length && text ? runCommand([...cmd, c.thread, text], { run, env, timeout: SEND_TIMEOUT_MS }) : { status: 1, stderr: 'no send command or no ring text' };
  return r.error || r.status !== 0 ? String(r.error?.message || r.stderr || r.stdout || 'send failed').replace(/\s+/g, ' ').trim().slice(0, 200) : null;
}

/**
 * The delay of the one check after the rings of a sweep. T3 answers a send with exit 0 and starts a run; the provider can
 * fail that run at once ("could not find this conversation to resume", 1.5 to 2 s) and nobody learns it: the timer
 * stays, the mark blocks the next try for retry_days, and the next message to the thread starts a fresh session and
 * runs (report 2026-12-08: the alarms of 2026-11-29 and 2026-12-08 lost this way). The mail repeats its own rings
 * longer (agentic-comms src/wake/index.mjs recheckRings; another repo, no shared import).
 */
export const RING_RECHECK_MS = 6000;

/**
 * A ring T3 took, looked at once: when the run of its thread failed and none is active, the same ring goes once more
 * (`again: true`). A second send T3 refuses takes the timer back, as a first one does.
 */
export function ringAgain(ctx, r, { threadState = (thread) => t3ThreadState(ctx.policy, thread, { timeout: 15_000 }), run, env } = {}) {
  if (!threadState(r.thread).failed) return r;
  const error = sendRing(ctx, r, { run, env });
  if (!error) return { ...r, again: true };
  clearTimer(ctx.brainDir, r.thread, (t) => t.then === closeStep(r));
  return { ...r, rung: false, error };
}

const stampFile = (brainDir) => dataPath(brainDir, 'local', 'auto-close.json');

/** One sweep of the brain: ring the holder threads of the topics to close. Returns the result of every ring. */
export function sweep(ctx, opts = {}) {
  let results = closeCandidates(ctx.brainDir, ctx.policy, opts).map((c) => (opts.dryRun ? { ...c, rung: false, dry: true } : ringClose(ctx, c, opts)));
  // One wait for all the rings of the sweep (the sweep runs detached, nothing waits for it), then one look at each.
  if (opts.recheckMs > 0 && results.some((r) => r.rung)) {
    sleepSync(opts.recheckMs);
    results = results.map((r) => (r.rung ? ringAgain(ctx, r, opts) : r));
  }
  if (!opts.dryRun) writeJson(stampFile(ctx.brainDir), { swept_at: new Date(opts.now || Date.now()).toISOString(), results });
  return results;
}

/**
 * Called by UserPromptSubmit: start the sweep detached when the last one is older than sweep_hours. Inside T3 only (the thread id
 * of T3 is set), so no test and no other harness starts it. The stamp is written first: a second prompt sees it.
 */
export function startSweep(ctx, { now = Date.now(), env = process.env, skipThread = null } = {}) {
  if (!env.T3CODE_THREAD_ID || env.WORKFLOW_AUTO_CLOSE === 'off' || !ctx?.brainDir || !ctx.projectDir) return false;
  const s = autoCloseSettings(ctx.policy);
  if (!s.idleMs && !s.settledMs) return false;
  const last = Date.parse(readJson(stampFile(ctx.brainDir), null)?.swept_at || '') || 0;
  if (now - last < s.sweepMs) return false;
  try {
    writeJson(stampFile(ctx.brainDir), { swept_at: new Date(now).toISOString(), results: [] });
    const child = spawn(process.execPath, [SELF, '--project', ctx.projectDir, ...(skipThread ? ['--skip-thread', skipThread] : [])], { detached: true, stdio: 'ignore', windowsHide: true, env: { ...env, WORKFLOW_THREAD_ID: '', T3CODE_THREAD_ID: '' } });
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
    for (const r of sweep(ctx, { dryRun: !!args['dry-run'], skipThread: typeof args['skip-thread'] === 'string' ? args['skip-thread'] : null, recheckMs: RING_RECHECK_MS })) process.stdout.write(`${r.topic}\t${r.thread}\t${r.why}\t${r.dry ? 'dry run' : r.rung ? `rung${r.again ? ' (twice: the first run failed)' : ''}` : `not rung: ${r.error}`}\n`);
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  }
}
