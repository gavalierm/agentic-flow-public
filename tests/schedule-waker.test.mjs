// keep: guarded
// The waker a harness schedule gives, and what the agent writes after a Stop block.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wakerFromTool } from '../scripts/waker.mjs';
import { replyEndLine } from '../scripts/topic-turn.mjs';
import { finalRule, FINAL_REPLY, FINAL_TAIL, STATE_ONLY_REASON } from '../hooks/stop.mjs';

test('a schedule that runs once is a waker until its time; a recurring one stays', () => {
  const now = Date.parse('2026-12-04T00:00:00Z');
  const call = (schedule, extra = {}) => wakerFromTool({ tool_name: 'mcp__t3-code__schedule_task', tool_input: { prompt: 'step', schedule, ...extra }, tool_response: '{"scheduledTaskId":"scheduled-task:1"}' }, now);
  const once = call({ type: 'once', runAt: '2026-12-18T09:00:00+01:00' });
  assert.deepEqual([once.recurring, once.until, once.id], [undefined, '2026-12-18T08:00:00.000Z', 'scheduled-task:1']);
  assert.equal(call({ type: 'fixed_time', timeOfDay: '06:00' }).recurring, true);
  assert.equal(call(undefined, { scheduledTaskId: 'scheduled-task:1', title: 'x' }), null, 'an update of other fields keeps the stored waker');
});

// report-611e238c (2027-01-01): a main thread with a reminder of 7 January ended each reply "čakám" and named old waits.
test('a schedule is no wait of topic main; a work topic waits for it and the line names it', () => {
  const now = Date.parse('2027-01-01T10:14:00Z');
  const waker = wakerFromTool({ tool_name: 'mcp__t3-code__schedule_task', tool_input: { title: 'Obnova tokenu', prompt: 'x', schedule: { type: 'once', runAt: '2027-01-07T09:00:00Z' } }, tool_response: '{"scheduledTaskId":"scheduled-task:1"}' }, now - 1);
  const state = { turn_started_at: new Date(now).toISOString(), turn_own: true, wakers: [waker] };
  const held = (id) => [{ id, handover: '## Ďalší krok\n-\n## Otvorené otázky\n-\n## Úlohy pre operátora\n-\n' }];
  const line = (id, st) => replyEndLine(st, held(id), { now, isMain: (t) => t.id === 'main' });
  assert.match(line('main', state), /Stav:\*\* hotovo/);
  assert.match(line('tema', state), /čakám.*the scheduled task "Obnova tokenu" of 2027-01-07/);
  const task = { kind: 'background', at: new Date(now).toISOString(), until: new Date(now + 3600e3).toISOString(), tasks: ['b1'] };
  assert.match(line('main', { ...state, wakers: [waker, task] }), /čakám.*a task in the background since/);
  assert.match(line('main', { ...state, timer: { at: new Date(now + 600e3).toISOString(), then: 'over import' } }), /čakám.*\("over import"\)/);
});

// Operator 2026-12-06: T3 0.1.14 shows the blocked reply, so the complete answer written again came twice.
test('after a block: only the corrected end where T3 shows the blocked reply, else the complete answer', () => {
  assert.equal(finalRule('x', '0.1.14'), FINAL_TAIL);
  assert.equal(finalRule('x', '0.2.0'), FINAL_TAIL);
  assert.equal(finalRule('x', '0.1.13'), FINAL_REPLY);
  assert.equal(finalRule('x', null), FINAL_REPLY, 'no T3 version known');
  assert.equal(finalRule(STATE_ONLY_REASON, '0.1.14'), FINAL_REPLY, 'the answer is in an earlier, folded message');
});
