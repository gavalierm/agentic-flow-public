// keep: guarded
// A later step promised in a reply (operator 2026-12-04: "po 2 až 3 týždňoch porovnám", the turn ended hotovo and nothing
// would have rung the thread). The risk it guards: a promise the operator relies on is lost, and the word match must not
// stop replies that promise nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { laterPromise, laterWaker, wakerFromTool } from '../scripts/waker.mjs';
import { violationOf, PROMISE_REASON, finalRule, FINAL_REPLY, FINAL_TAIL, STATE_ONLY_REASON } from '../hooks/stop.mjs';

test('laterPromise: a first-person check a day or more ahead; past, present and the operator\'s steps are none', () => {
  for (const s of [
    'Vyhodnotenie title. Pozíciu výrazu „darček pre poľovníka“ porovnám v Search Console po 2 až 3 týždňoch.',
    'In 2 to 3 weeks I will check in Search Console whether the title change brought back the ranking.',
    'O týždeň skontrolujem, či Google stránku zaindexoval.',
    'Zajtra overím stav importu.',
    'Za 14 dní vyhodnotím kliky kategórie.',
    'Next week I\'ll review the numbers.',
  ]) assert.ok(laterPromise(s), s);
  for (const s of [
    'Pred 2 týždňami som overil title a po 3 dňoch som videl pokles.',
    'Kategória mala v novembri 161 kliknutí. Title som vrátil a overil na webe.',
    'O 2 týždne skontrolujte pozíciu v Search Console.',
    'Dodávateľ pošle tovar o 2 týždne.',
    'Kontrolujem teraz 189 kategórií.',
    '```\nO týždeň skontrolujem stav.\n```',
    '> O týždeň skontrolujem stav.',
  ]) assert.equal(laterPromise(s), null, s);
});

// Operator 2026-12-29: the next reel was promised with no time in the sentence, the turn ended hotovo, six days of nothing.
test('laterPromise in a finished reply: the next piece of a running work; a condition or another state is none', () => {
  for (const s of [
    'Rytmus 2 reels týždenne počítam od dnešného dňa. Ďalší reel teda pripravím a naplánujem podľa toho.',
    'Ostatné videá zverejním postupne.',
    'I will prepare the next post.',
  ]) { assert.ok(laterPromise(s, true), s); assert.equal(laterPromise(s), null, s); }
  for (const s of [
    'Ak text schváliš, ďalší reel pripravím.',
    'Ďalší reel pripravím po tvojom schválení.',
    'Ostatné zmeny som nasadil.',
    'Hotové.\n<!-- handover x\ndone: ďalší reel pripravím\n-->',
  ]) assert.equal(laterPromise(s, true), null, s);
});

test('Stop: the promise blocks once without a later waker; a schedule that runs once is a waker until its time', () => {
  const now = Date.parse('2026-12-04T00:00:00Z');
  const base = { reply: { state: 'hotovo', oldForm: [] }, facts: [], alarms: { timers: [], background: [], awaiting: [] }, factsState: 'hotovo', turnSource: 'operator', dialog: false };
  const msg = 'O 2 týždne skontrolujem pozíciu.\n\n**Stav:** hotovo';
  const promise = (state) => (laterWaker(state, now) ? null : laterPromise(msg));
  assert.equal(violationOf({ ...base, msg, promise: promise({}) }), PROMISE_REASON('O 2 týždne skontrolujem pozíciu.'));
  const call = (schedule, extra = {}) => wakerFromTool({ tool_name: 'mcp__t3-code__schedule_task', tool_input: { prompt: 'step', schedule, ...extra }, tool_response: '{"scheduledTaskId":"scheduled-task:1"}' }, now);
  const once = call({ type: 'once', runAt: '2026-12-18T09:00:00+01:00' });
  assert.deepEqual([once.recurring, once.until, once.id], [undefined, '2026-12-18T08:00:00.000Z', 'scheduled-task:1']);
  assert.equal(violationOf({ ...base, msg, promise: promise({ wakers: [once] }) }), null);
  assert.equal(laterWaker({ wakers: [once] }, Date.parse(once.until) + 1), false, 'after its run the task is no waker');
  assert.equal(call({ type: 'fixed_time', timeOfDay: '06:00' }).recurring, true);
  assert.equal(call(undefined, { scheduledTaskId: 'scheduled-task:1', title: 'x' }), null, 'an update of other fields keeps the stored waker');
  assert.equal(laterWaker({ wakers: [{ kind: 'agent', at: new Date(now).toISOString(), until: new Date(now + 7200_000).toISOString(), tasks: ['a'] }] }, now), false, 'a background task is no later waker');
});

// Operator 2026-12-06: T3 0.1.14 shows the blocked reply, so the complete answer written again came twice.
test('after a block: only the corrected end where T3 shows the blocked reply, else the complete answer', () => {
  assert.equal(finalRule('x', '0.1.14'), FINAL_TAIL);
  assert.equal(finalRule('x', '0.2.0'), FINAL_TAIL);
  assert.equal(finalRule('x', '0.1.13'), FINAL_REPLY);
  assert.equal(finalRule('x', null), FINAL_REPLY, 'no T3 version known');
  assert.equal(finalRule(STATE_ONLY_REASON, '0.1.14'), FINAL_REPLY, 'the answer is in an earlier, folded message');
});
