// keep: guarded
// An item for the operator is not forgotten (operator 2026-12-31): the end of the turn sets the wake of the thread, the
// wake tells the agent to check and to remind, and it ends after the last day. A settled thread is not rung.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup, PLUGIN_ROOT } from './helpers.mjs';
import { remindStep } from '../scripts/remind.mjs';
import { preRing } from '../scripts/waker.mjs';

const DAY = 86400_000;
const stub = path.join(PLUGIN_ROOT, 'tests', 'fixtures', 'comms-stub.mjs');

test('the reminder of an open item: 1, 3, 7 days, then none; the operator starts it again; no item takes it away; a settled thread is not rung', () => {
  const fx = setup();
  const file = path.join(fx.brain, 'local', 'threads', 'a1.json');
  const state = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const timers = () => { const s = state(); return [s.timer, ...(s.timers || [])].filter(Boolean); };
  const say = (text) => fx.hook('stop.mjs', { stop_hook_active: false, last_assistant_message: text, raw: true }).json;
  const daysLeft = () => timers().map((t) => Math.round((Date.parse(t.at) - Date.now()) / DAY));
  const due = () => { const s = state(); fs.writeFileSync(file, JSON.stringify({ ...s, timer: { ...s.timer, at: new Date(Date.now() - 1000).toISOString() } })); };
  const show = (settled) => { const f = path.join(fx.root, 't3.mjs'); fs.writeFileSync(f, `console.log(JSON.stringify({ thread: { settled: ${settled}, settledAt: ${settled ? "'2026-12-31T09:00:00Z'" : 'null'} } }))`); return `${process.execPath} ${f}`; };
  const ASK = 'Nasadené nie je.\n\n**Úlohy pre operátora:**\n1. Nasaď 1.0.11.\n\n**Stav:** otázka';
  const stateFile = path.join(fx.root, 'stub.json');
  fs.writeFileSync(stateFile, '{}');
  Object.assign(fx.env, { WORKFLOW_COMMS_CLIENT: stub, STUB_COMMS_STATE: stateFile, STUB_COMMS_LOG: path.join(fx.root, 'log.jsonl'), WORKFLOW_TIMER_INDEX: path.join(fx.root, 'idx.json'), WORKFLOW_T3_SHOW_COMMAND: show(false) });
  try {
    assert.equal(fx.run('topic.mjs', ['create', 'alpha', '--subject', 'Alpha', '--class', 'ops']).status, 0);
    assert.equal(fx.run('save.mjs', ['handover', 'alpha', '--task', 'T', '--done', 'x', '--next', '-', '--tasks', 'Nasaď 1.0.11.']).status, 0);
    fx.hook('user-prompt-submit.mjs', { prompt: 'pracuj' });
    assert.notEqual(say(ASK).decision, 'block', 'the reminder does not change the state of the turn');
    assert.deepEqual(daysLeft(), [1]);
    assert.equal(state().last_close.resume_at, timers()[0].at, 'the mail gets the time of the ring');
    assert.ok(JSON.parse(fs.readFileSync(fx.env.WORKFLOW_TIMER_INDEX, 'utf8')).threads.a1, 'code checks the condition before the ring');
    for (const next of [[3], [7], []]) {
      due();
      const ctx = fx.hook('user-prompt-submit.mjs', { prompt: 'turn ended with a next step, continue from handover' });
      assert.match(JSON.stringify(ctx.json), /reminder of the items for the operator/);
      say(ASK);
      assert.deepEqual(daysLeft(), next);
    }
    fx.hook('user-prompt-submit.mjs', { prompt: 'ešte som to nestihol' });
    say(ASK);
    assert.deepEqual(daysLeft(), [1], 'the operator starts the days again');
    // Settled in T3: the check before the ring moves the timer, no turn starts.
    due();
    const real = { ...process.env };
    Object.assign(process.env, fx.env, { WORKFLOW_T3_SHOW_COMMAND: show(true) });
    try { assert.equal(preRing(fx.brain, 'a1', { cwd: fx.project }).action, 'rearm'); process.env.WORKFLOW_T3_SHOW_COMMAND = show(false); due(); assert.equal(preRing(fx.brain, 'a1', { cwd: fx.project }).action, 'ring'); }
    finally { for (const k of Object.keys(process.env)) if (!(k in real)) delete process.env[k]; Object.assign(process.env, real); }
    assert.equal(fx.run('save.mjs', ['handover', 'alpha', '--task', 'T', '--done', 'nasadené', '--next', '-', '--tasks', '-']).status, 0);
    fx.hook('user-prompt-submit.mjs', { prompt: 'je to nasadené' });
    say('Overené.\n\n**Stav:** hotovo');
    assert.deepEqual(timers(), [], 'nothing left to remind of');
  } finally { fx.cleanup(); }
  // A turn the mail started keeps the running days; after the last reminder only a new item starts them.
  assert.deepEqual(remindStep({ n: 0, items: 1 }, { items: 2, pending: true, own: false }), { keep: true });
  assert.deepEqual(remindStep({ n: 3, items: 1 }, { items: 1, pending: false, own: false }), { done: 3 });
  assert.deepEqual(remindStep({ n: 3, items: 1 }, { items: 2, pending: false, own: false }), { n: 0 });
  assert.deepEqual(remindStep(null, { items: 1, pending: false, own: true, days: [] }), { clear: true });
});
