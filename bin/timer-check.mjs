#!/usr/bin/env node
// Check of the thread timers with a condition before their ring (P-061): job `timer-check` of the wake module (wake.json,
// written with issue-watch by adapter.mjs claude-code / project.mjs t3). For every thread of the timer index (timer.mjs
// --until registers it) whose closed turn has a conditional timer due soon, preRing (scripts/waker.mjs) runs the
// check: not met -> the timer moves and the turn record is closed again with the new resume_at, so no prompt reaches the
// thread (a prompt the hook blocks is an error in T3 and starts a fresh session). The prompt hook keeps its check as a backup.
// The same run rings a waiting steer or blocker into a running turn that waits for one long tool (scripts/steer.mjs).
//   timer-check.mjs [--now <iso>]
import { parseArgs, fail } from '../scripts/util.mjs';
import { loadContext, readThreadState, patchThreadState } from '../scripts/config.mjs';
import { recordTurn } from '../scripts/comms.mjs';
import { heldTopics } from '../scripts/topic.mjs';
import { ringRunningTurns } from '../scripts/steer.mjs';
import { preRing, readTimerIndex, updateTimerIndex, threadTimers, resumeAtFor, sameTimer, turnRunning } from '../scripts/waker.mjs';

// Code without a thread id of its own: each turn record names its thread (ctx.thread), never an inherited one.
delete process.env.WORKFLOW_THREAD_ID;
delete process.env.T3CODE_THREAD_ID;

const args = parseArgs(process.argv.slice(2));
const now = typeof args.now === 'string' ? Date.parse(args.now) : Date.now();
// A run has 60 s and one check up to 40 s (UNTIL_TIMEOUT_MS): after this time no new thread starts, the next run takes the
// rest (the lead of the check is 150 s, a moved or met timer is not checked again).
const START_MS = 12_000;
const startedAt = Date.now();
// First, and in this process: a steer for a thread in one long tool waits for nothing else (scripts/steer.mjs).
try { for (const line of await ringRunningTurns()) process.stdout.write(`${line}\n`); } catch (e) { process.stdout.write(`steer: ${e.message}\n`); }
try {
  const idx = readTimerIndex();
  const gone = [];
  for (const [thread, entry] of Object.entries(idx.threads)) {
    if (Date.now() - startedAt > START_MS) break;
    const state = readThreadState(entry.brain, thread);
    // No condition left: the thread leaves the index (timer.mjs registers it again).
    if (!threadTimers(state).some((t) => t.until)) { gone.push([thread, entry.since]); continue; }
    let ctx;
    try { ctx = { ...loadContext({ project: entry.project || entry.brain, requireBrain: false }), brainDir: entry.brain, thread }; } catch (e) { process.stdout.write(`${thread}: no context (${e.message})\n`); continue; }
    // The check runs as in the thread's prompt hook: with its project (an inherited WORKFLOW_PROJECT_DIR of another
    // project made `topic.mjs closed` fail, pilot 2026-11-14, so a closed topic counted as open).
    if (entry.project) process.env.WORKFLOW_PROJECT_DIR = entry.project;
    else delete process.env.WORKFLOW_PROJECT_DIR;
    // Every due timer of the thread: one moved timer must not hand resume_at to the next one, unchecked (pilot 2026-11-14:
    // two timers due together, the second rang 1 s after the first was moved).
    const done = [];
    let r;
    for (let i = 0; i < 20 && (!i || Date.now() - startedAt <= START_MS); i++) {
      r = preRing(entry.brain, thread, { now, cwd: entry.project || entry.brain, skip: (t) => done.some((d) => sameTimer(d.timer, t)) });
      if (r.action !== 'rearm') break;
      done.push(r);
    }
    // The move of a timer, the new resume_at in the state and the turn record in the mail are three steps. A run that
    // stopped after the first left resume_at on the old time: the bell rang, the prompt hook found no due timer and the
    // model got a turn for nothing (audit 2026-11-22). The move marks the state in its own write (resume_behind); a
    // later run that finds the mark does the other two steps.
    const cur = readThreadState(entry.brain, thread);
    const behind = !done.length && !!cur.resume_behind;
    if (!done.length && !behind) continue;
    // An open turn sends the time itself when it ends (its Stop).
    if (behind && turnRunning(cur)) { patchThreadState(entry.brain, thread, { resume_behind: null }); continue; }
    const left = threadTimers(cur);
    r = { ...(done[done.length - 1] || { timer: left[0] || null }), resume: { next: left.length ? readThreadState(entry.brain, thread).last_close?.next || left[0].then : null, at: left.length ? resumeAtFor(left[0], now) : null } };
    const st = patchThreadState(entry.brain, thread, { last_close: { next: r.resume.next, resume_at: r.resume.at } });
    // The same close the Stop hook sent, with the new time: the end of a turn closes the discussion (hooks/stop.mjs). With
    // `Stav: otázka` this one opened it again and the mail of the thread waited for the operator for hours (2026-12-31).
    const res = await recordTurn(ctx, 'closed', heldTopics(entry.brain, thread), { openedAt: st.turn_opened_at || null, next: r.resume.next, resumeAt: r.resume.at, discussion: false });
    const mail = res.ok ? (res.stale ? 'turn record newer, left' : 'turn record moved') : `turn record not moved (${res.error || 'mail off'}): the prompt hook checks it`;
    patchThreadState(entry.brain, thread, { resume_behind: null });
    if (behind) { process.stdout.write(`${thread}: a timer moved by a run that stopped: resume time set to ${r.resume.at || 'none'}; ${mail}\n`); continue; }
    for (const d of done.slice(0, -1)) process.stdout.write(`${thread}: condition does not hold (${d.timer.until}), timer moved to ${d.timer.at}\n`);
    process.stdout.write(`${thread}: condition does not hold (${r.timer.until}), timer moved to ${r.timer.at}; ${mail}\n`);
  }
  // Only the entries this run saw leave: a thread that registered (again) while the checks ran stays.
  if (gone.length) updateTimerIndex((cur) => gone.filter(([thread, since]) => cur.threads[thread] && cur.threads[thread].since === since && delete cur.threads[thread]).length > 0);
} catch (err) {
  fail(`timer-check: ${err.message}`);
}
