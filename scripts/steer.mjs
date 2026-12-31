// A steer or blocker for a thread whose turn runs (P-042, P-061; operator 2026-12-31: "vlákna posielajú steer, ale agent v
// ťahu tú správu nedostane"). The watch line comes only after a tool ends, so a thread that waited for one long tool (a
// subagent, a build) read the steer after it: 10 of 39 waited over a minute, one 21 minutes. The wake job timer-check rings
// such a thread INTO its running turn (T3 delivery `steer`, as a message the operator types meanwhile): T3 moves the
// waiting tool to the background and the agent reads the mail. It runs at the recipient, so the sender's machine is no matter.
import crypto from 'node:crypto';
import { t3Query } from './t3-projects.mjs';
import { readThreadState, updateThreadState, loadContext } from './config.mjs';
import { mailCountAsync, threadMailBrain, WATCHED_LEVELS } from './comms.mjs';
import { mailboxTopics } from './topic.mjs';
import { turnRunning } from './waker.mjs';

/** No tool of the thread ended for this long: the watch line of PostToolUse (at most every 15 s) does not come soon. */
const QUIET_MS = 20_000;

/** Running runs of T3: [{ thread, startedAt, asks }] (asks: an open dialog or approval, T3 takes a message as its answer); [] when T3 cannot be read. */
export function runningRuns(home = undefined) {
  return t3Query((db) => db.prepare(`select r.thread_id as thread, json_extract(r.payload_json,'$.startedAt') as startedAt,
    (select count(*) from orchestration_v2_projection_runtime_requests q where q.thread_id = r.thread_id and q.status not in ('resolved','cancelled')) as asks
    from orchestration_v2_projection_runs r where r.status = 'running'`).all(), home) || [];
}

/**
 * The prompt came into the turn that already runs: no Stop since its start, and T3 still runs the run that turn began in.
 * A new run (also after an interrupted turn, which has no Stop) started later than that turn. Not proven = false: the
 * prompt is then a turn of its own with its own, closed rights.
 */
export function joinsRunningTurn(thread, state, runs = runningRuns()) {
  const run = turnRunning(state) ? runs.find((r) => r.thread === thread) : null;
  return !!run && Date.parse(run.startedAt) <= Date.parse(state.turn_started_at);
}

/** Threads whose running turn has seen no tool end for QUIET_MS: only these can miss the watch line. */
export function quietThreads(runs, now = Date.now(), brainOf = threadMailBrain) {
  return runs.filter((r) => !r.asks).map((r) => ({ ...r, brain: brainOf(r.thread) })).filter((r) => {
    if (!r.brain) return false;
    const st = readThreadState(r.brain, r.thread);
    return joinsRunningTurn(r.thread, st, runs) && now - Math.max(Date.parse(st.turn_started_at), st.watch_at || 0) >= QUIET_MS;
  });
}

/** Ring every such thread once per waiting steer or blocker; a line per ring. `dispatch(thread, text)` sends it (tests). */
export async function ringRunningTurns({ now = Date.now(), home, dispatch = steerInto, brainOf } = {}) {
  // Threads side by side: each has its own state and mail record, nothing is shared.
  return (await Promise.all(quietThreads(runningRuns(home), now, brainOf).map(async ({ thread, brain }) => {
    try {
      const ctx = { ...loadContext({ project: brain, requireBrain: false }), brainDir: brain, thread };
      const topics = mailboxTopics(ctx);
      const mail = await mailCountAsync(ctx, topics);
      const seen = readThreadState(brain, thread).watch_seen || [];
      const ids = mail.available ? mail.items.filter((it) => WATCHED_LEVELS.includes(it.level) && !seen.includes(it.id)).map((it) => it.id) : [];
      if (!ids.length) return null;
      const sent = await dispatch(thread, `${ctx.policy.prompt.wake_template} ${topics[0]?.id || `thread/${thread}`}`, home);
      if (!sent) return `${thread}: ${ids.join(', ')} waits, the turn ended or asks the operator meanwhile`;
      updateThreadState(brain, thread, (cur) => ({ ...cur, watch_seen: [...new Set([...(cur.watch_seen || []), ...ids])].slice(-200) }));
      return `${thread}: rung into the running turn for ${ids.join(', ')}`;
    } catch (err) { return `${thread}: not rung into the running turn (${err.message})`; }
  }))).filter(Boolean);
}

/** Send `text` into the running turn; false when it does not run any more or a dialog opened meanwhile (the wake module rings it later). */
async function steerInto(threadId, text, home) {
  const { rpcCall, issueToken } = await import('./t3-move.mjs');
  const token = issueToken({ label: 'workflow-steer' });
  // Read again right before the send: the token took about a second, and a message during a dialog would be its answer.
  if (!runningRuns(home).some((r) => r.thread === threadId && !r.asks)) return false;
  await rpcCall('orchestration.dispatchCommand', { type: 'message.dispatch', commandId: crypto.randomUUID(), messageId: `message:${crypto.randomUUID()}`, threadId, text, attachments: [], createdBy: 'agent', creationSource: 'mcp', deliveryIntent: 'steer', dispatchMode: { type: 'queue_after_active' } }, { token, timeoutMs: 10_000 });
  return true;
}
