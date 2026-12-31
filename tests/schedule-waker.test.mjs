// keep: guarded
// The waker a harness schedule gives, and what the agent writes after a Stop block.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wakerFromTool } from '../scripts/waker.mjs';
import { finalRule, FINAL_REPLY, FINAL_TAIL, STATE_ONLY_REASON } from '../hooks/stop.mjs';

test('a schedule that runs once is a waker until its time; a recurring one stays', () => {
  const now = Date.parse('2026-12-04T00:00:00Z');
  const call = (schedule, extra = {}) => wakerFromTool({ tool_name: 'mcp__t3-code__schedule_task', tool_input: { prompt: 'step', schedule, ...extra }, tool_response: '{"scheduledTaskId":"scheduled-task:1"}' }, now);
  const once = call({ type: 'once', runAt: '2026-12-18T09:00:00+01:00' });
  assert.deepEqual([once.recurring, once.until, once.id], [undefined, '2026-12-18T08:00:00.000Z', 'scheduled-task:1']);
  assert.equal(call({ type: 'fixed_time', timeOfDay: '06:00' }).recurring, true);
  assert.equal(call(undefined, { scheduledTaskId: 'scheduled-task:1', title: 'x' }), null, 'an update of other fields keeps the stored waker');
});

// Operator 2026-12-06: T3 0.1.14 shows the blocked reply, so the complete answer written again came twice.
test('after a block: only the corrected end where T3 shows the blocked reply, else the complete answer', () => {
  assert.equal(finalRule('x', '0.1.14'), FINAL_TAIL);
  assert.equal(finalRule('x', '0.2.0'), FINAL_TAIL);
  assert.equal(finalRule('x', '0.1.13'), FINAL_REPLY);
  assert.equal(finalRule('x', null), FINAL_REPLY, 'no T3 version known');
  assert.equal(finalRule(STATE_ONLY_REASON, '0.1.14'), FINAL_REPLY, 'the answer is in an earlier, folded message');
});
