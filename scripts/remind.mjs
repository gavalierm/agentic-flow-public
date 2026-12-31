// Reminder of the items for the operator (operator 2026-12-31: "a task was mine, I did not notice it and it would have stayed
// there; the agent should wake after some time, check whether it is done, and remind me when it is not"). That task lay two
// days in a silent thread and was done all the time; 72 open topics of that day held such items, the oldest 52 days.
//   - a turn that ends with an open question or a task for the operator arms one standing timer (scripts/waker.mjs): it
//     gives no `čakám`, holds no continuation back and an operator's turn does not spend it. It rings 1, then 3, then 7
//     days after the last turn (policy `topics.remind_days`, [] = off), then never: the board keeps showing the item;
//   - the operator's own turn starts the days again (they saw the items at its end); no item left takes the timer away;
//   - a thread the operator settled in T3 is not rung: the timer has a condition (`timer.mjs unsettled`) that code checks
//     before the ring, and the auto close ends such a topic (scripts/auto-close.mjs);
//   - cost (P-079): one state write at the end of a turn, and at most three model turns for items nobody answered.
import path from 'node:path';
import { PLUGIN_ROOT, toPosix } from './util.mjs';
import { handoverQuestions, handoverTasks } from './brain-checks.mjs';
import { commsSettings } from './comms.mjs';
import { updateThreadState } from './config.mjs';
import { setTimer, clearTimer, threadTimers, registerTimerThread, TIMER_MAX_MS } from './waker.mjs';

const REASON = 'remind';
const DAY_MS = 24 * 3600_000;
const REMIND_DAYS = [1, 3, 7];
/** The condition of a settled thread never holds; its auto close comes long before this end. */
const DEADLINE_MS = 365 * DAY_MS;

export const isReminder = (timer) => timer?.reason === REASON;
const remindDays = (policy) => (Array.isArray(policy?.topics?.remind_days) ? policy.topics.remind_days.map(Number).filter((n) => n > 0) : REMIND_DAYS);

/** The items for the operator at the end of a turn: of the held topics that are not paused, else (no topic) of the reply. */
export const operatorItems = (held, reply) => (held.length
  ? held.filter((t) => t.state !== 'paused').reduce((n, t) => n + (handoverQuestions(t.handover) || []).length + (handoverTasks(t.handover) || []).length, 0)
  : (reply?.questions?.length || 0) + (reply?.tasks?.length || 0));

/**
 * What the end of a turn does with the reminder, from its record in the thread state `rec` ({ n: reminders given, items }).
 * `pending`: its timer waits; `own`: the operator wrote in this turn. { clear } | { keep } | { n } (arm the reminder n).
 * Counts, not texts: an agent words an item anew, and that is no new item.
 */
export function remindStep(rec, { items, pending, own, days = REMIND_DAYS }) {
  if (!items || !days.length) return { clear: true };
  if (own || !rec) return { n: 0 };
  if (pending) return { keep: true };
  const n = rec.n < days.length ? rec.n + 1 : items > rec.items ? 0 : rec.n;
  return n < days.length ? { n } : { done: n };
}

/** Stop: arms, keeps or takes away the reminder of the thread. */
export function armReminder(ctx, state, { items, own }, now = Date.now()) {
  if (!ctx.brainDir || !ctx.thread || !commsSettings(ctx).enabled) return;
  const days = remindDays(ctx.policy);
  const pending = threadTimers(state).some(isReminder);
  const step = remindStep(state.remind, { items, pending, own, days });
  if (step.keep) return;
  if (step.clear || step.done !== undefined) {
    if (pending) clearTimer(ctx.brainDir, ctx.thread, isReminder);
    const remind = step.clear ? undefined : { n: step.done, items };
    if (state.remind?.n !== remind?.n || state.remind?.items !== remind?.items) updateThreadState(ctx.brainDir, ctx.thread, (cur) => ({ ...cur, remind }));
    return;
  }
  // setTimer replaces the entry with the same step, so the thread has one reminder.
  setTimer(ctx.brainDir, ctx.thread, {
    delayMs: days[step.n] * DAY_MS, maxMs: Infinity, then: 'check and repeat the items for the operator', reason: REASON, standing: true,
    until: `node "${toPosix(path.join(PLUGIN_ROOT, 'bin', 'timer.mjs'))}" unsettled ${ctx.thread}`, everyMs: TIMER_MAX_MS, deadline: new Date(now + DEADLINE_MS).toISOString(),
    patch: { remind: { n: step.n, items } },
  }, now);
  registerTimerThread(ctx);
}

/** The first line of the turn a reminder rings (prompt hook). */
export const REMIND_LINE = 'reminder of the items for the operator: the flow woke this thread, not the operator, who has not answered them. Take each open question and task for the operator (handover, your last reply) and first find out yourself whether it is done or no longer needed: read the service, the file, the repo, later records. Done: go on with the work that waited for it and drop the item. Not done: the reply starts with one sentence that says it is a reminder and how long the item waits, then gives the item in full with what the operator has to do. No report of anything else and no dialog (operator 2026-12-31)';
