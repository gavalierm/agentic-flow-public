// keep: guarded
// A steer rung into the running turn (operator 2026-12-31). Consent: the bell must not take the turn from the operator, and
// a bell that starts a turn of its own must not get the operator's rights; a message sent during a dialog would answer it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setup, PLUGIN_ROOT } from './helpers.mjs';
import { readThreadState, updateThreadState } from '../scripts/config.mjs';
import { ringRunningTurns } from '../scripts/steer.mjs';

const ago = (s) => new Date(Date.now() - s * 1000).toISOString();

test('steer: the ring joins the running turn, once, never during a dialog; a new run is a bell turn', async () => {
  const fx = setup();
  const home = path.join(fx.root, 't3', 'userdata');
  fs.mkdirSync(home, { recursive: true });
  const db = new DatabaseSync(path.join(home, 'statev2.sqlite'));
  db.exec('create table orchestration_v2_projection_runs (thread_id text, status text, payload_json text); create table orchestration_v2_projection_runtime_requests (thread_id text, status text)');
  const run = (startedAt) => { db.exec('delete from orchestration_v2_projection_runs'); db.prepare('insert into orchestration_v2_projection_runs values (?,?,?)').run('a1', 'running', JSON.stringify({ startedAt })); };
  const stub = path.join(fx.root, 'stub.json');
  fs.writeFileSync(stub, JSON.stringify({ messages: [{ id: 'm1', level: 'steer' }, { id: 'm2', level: 'assist' }] }));
  const env = { WORKFLOW_COMMS_CLIENT: path.join(PLUGIN_ROOT, 'tests', 'fixtures', 'comms-stub.mjs'), STUB_COMMS_STATE: stub, T3CODE_HOME: path.join(fx.root, 't3') };
  Object.assign(fx.env, env);
  const before = { ...process.env };
  const turn = (extra = {}) => updateThreadState(fx.brain, 'a1', (cur) => ({ ...cur, turn_source: 'operator', turn_started_at: ago(60), last_end_at: ago(90), watch_at: 0, ...extra }));
  const bell = { prompt: 'you have mail in topic main' };
  try {
    fx.hook('user-prompt-submit.mjs', { prompt: 'sprav to' });
    Object.assign(process.env, fx.env);
    const sent = [];
    const ring = () => ringRunningTurns({ home, brainOf: () => fx.brain, dispatch: async (t, text) => sent.push([t, text]) });
    run(ago(61));
    turn();
    db.exec("insert into orchestration_v2_projection_runtime_requests values ('a1','pending')");
    await ring();
    assert.equal(sent.length, 0);
    db.exec("update orchestration_v2_projection_runtime_requests set status='resolved'");
    turn({ watch_at: Date.now() - 5000 });
    await ring();
    assert.equal(sent.length, 0, 'a tool ended just now: the watch line tells it');
    turn();
    assert.match((await ring())[0] || '', /m1$/);
    await ring();
    assert.equal(sent.length, 1);
    assert.match(sent[0][1], /^you have mail in topic \S+$/);

    const started = readThreadState(fx.brain, 'a1').turn_started_at;
    const joined = fx.hook('user-prompt-submit.mjs', bell);
    assert.match(joined.json.hookSpecificOutput.additionalContext, /m1 steer/);
    let st = readThreadState(fx.brain, 'a1');
    assert.deepEqual([st.turn_source, st.turn_started_at], ['operator', started]);

    // The operator interrupted that turn (no Stop): the bell runs in a new run.
    run(ago(1));
    fx.hook('user-prompt-submit.mjs', bell);
    st = readThreadState(fx.brain, 'a1');
    assert.equal(st.turn_source, 'wake');
    // No store of T3 to prove it: a bell turn too.
    turn();
    fx.hook('user-prompt-submit.mjs', bell, { env: { T3CODE_HOME: path.join(fx.root, 'none') } });
    assert.equal(readThreadState(fx.brain, 'a1').turn_source, 'wake');
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in before)) delete process.env[k];
    Object.assign(process.env, before);
    db.close();
    fx.cleanup();
  }
});
