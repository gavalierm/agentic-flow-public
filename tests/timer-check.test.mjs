// keep: guarded
// The check of a timer condition before its ring (2026-12-31: the incrementator stood 5 h and 4 h). A check without an
// answer in its time rings instead of "not met", a condition that held is not run again before its ring, and a moved timer
// does not open the discussion of the thread, which held its mail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup, PLUGIN_ROOT } from './helpers.mjs';
import { preRing, setTimer, untilMet } from '../scripts/waker.mjs';

test('timer condition: no answer is not "not met", a met one runs once, a moved timer closes the turn without a discussion', () => {
  assert.equal(untilMet('sleep 5', '.', 100), null);
  assert.equal(untilMet('exit 1', '.'), false);
  const fx = setup();
  const log = path.join(fx.root, 'log.jsonl');
  const index = path.join(fx.root, 'idx.json');
  fs.writeFileSync(path.join(fx.root, 'stub.json'), '{}');
  Object.assign(fx.env, { WORKFLOW_COMMS_CLIENT: path.join(PLUGIN_ROOT, 'tests', 'fixtures', 'comms-stub.mjs'), STUB_COMMS_STATE: path.join(fx.root, 'stub.json'), STUB_COMMS_LOG: log, WORKFLOW_TIMER_INDEX: index });
  const arm = (until) => setTimer(fx.brain, 'a1', { delayMs: 0, minMs: 0, everyMs: 1800_000, then: 'step', until, deadline: new Date(Date.now() + 86400_000).toISOString(), standing: true, patch: { last_end_state: 'otázka', last_end_at: new Date().toISOString() } });
  try {
    arm('check');
    let runs = 0;
    const run = () => { runs += 1; return true; };
    assert.deepEqual([1, 2].map(() => preRing(fx.brain, 'a1', { run }).action), ['ring', 'ring']);
    assert.equal(runs, 1);
    arm('exit 1');
    fs.writeFileSync(index, JSON.stringify({ threads: { a1: { brain: fx.brain, project: fx.project, since: 'x' } } }));
    fs.rmSync(log, { force: true });
    assert.match(fx.run('timer-check.mjs', []).stdout, /condition does not hold/);
    const closed = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).find((a) => a.includes('closed') && a.includes('--discussion'));
    assert.equal(closed[closed.indexOf('--discussion') + 1], 'closed');
  } finally { fx.cleanup(); }
});
