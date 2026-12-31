// keep: guarded
// A topic whose work ended closes by itself (operator 2026-11-29): the sweep picks only a topic without a next step that
// owes nothing for idle_days, or whose holder thread the operator settled; it rings each topic once. A wrong pick closes
// a topic with work in it, so the test holds what must never be picked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './helpers.mjs';
import { closeCandidates, ringClose, ringAgain, closeStep, ringText, closeTrigger } from '../scripts/auto-close.mjs';
import { parsePrompt } from '../hooks/user-prompt-submit.mjs';
import { loadContext, readThreadState } from '../scripts/config.mjs';
import { threadTimers, recordWaker } from '../scripts/waker.mjs';
import { dataPath } from '../scripts/layout.mjs';
import { renameGate, t3ThreadState } from '../scripts/thread-title.mjs';

test('auto close: picks an idle topic that owes nothing or a settled thread, never work in progress; one ring per topic', () => {
  const fx = setup({ layout: 2 });
  try {
    // A thread holds one topic (P-037): each topic in a thread of its own.
    const topic = (id, ...handover) => {
      const env = { env: { WORKFLOW_THREAD_ID: `th-${id}` } };
      assert.equal(fx.run('topic.mjs', ['create', id, '--subject', `Predmet ${id}`, '--class', 'ops'], env).status, 0);
      assert.equal(fx.run('save.mjs', ['handover', id, '--task', 'Úloha', '--files', '', ...handover], env).status, 0);
    };
    topic('finished', '--done', 'hotová práca', '--next', '', '--questions', '');
    topic('asks', '--done', 'hotová práca', '--next', '', '--questions', 'Schváliť zmenu ceny produktu v obchode?');
    topic('works', '--done', 'prvá časť', '--next', 'Dokončiť druhú časť');
    // A discussion closes only by the settle of its thread (operator 2026-11-30), never by idle time.
    const th = { env: { WORKFLOW_THREAD_ID: 'th-talk' } };
    assert.equal(fx.run('topic.mjs', ['create', 'talk', '--subject', 'Predmet talk', '--class', 'discussion'], th).status, 0);
    assert.equal(fx.run('save.mjs', ['handover', 'talk', '--task', 'Úloha', '--files', '', '--done', 'rozhovor', '--next', '', '--questions', ''], th).status, 0);
    const ctx = loadContext({ project: fx.project });
    const age = (id, days) => {
      const dir = dataPath(ctx.brainDir, 'topics', id);
      const t = (Date.now() - days * 86400000) / 1000;
      for (const f of fs.readdirSync(dir)) if (fs.statSync(path.join(dir, f)).isFile()) fs.utimesSync(path.join(dir, f), t, t);
    };
    for (const id of ['finished', 'asks', 'works', 'talk']) age(id, 5);
    const active = () => ({ known: true, gone: false, settledAt: null });
    const settled = () => ({ known: true, gone: false, settledAt: new Date(Date.now() - 2 * 86400000).toISOString() });
    const ids = (threadState) => closeCandidates(ctx.brainDir, ctx.policy, { threadState }).map((c) => c.topic).sort();

    assert.deepEqual(ids(active), ['finished'], 'a question for the operator and a next step keep a topic open');
    assert.deepEqual(ids(settled), ['asks', 'finished', 'talk'], 'a settled thread closes also a topic that waits for an answer and a discussion, never one with a next step');
    assert.deepEqual(ids(() => ({ known: false, gone: false })), [], 'T3 does not answer: nothing closes');
    assert.deepEqual(ids(() => ({ known: true, gone: true })), [], 'an archived holder thread is the work of the overview');
    { const r = fx.run('topic.mjs', ['standing', 'finished', 'on'], th); assert.equal(r.status, 0, r.stderr + r.stdout); }
    age('finished', 5);
    assert.deepEqual(ids(settled), ['asks', 'talk'], 'a standing topic has no end (operator 2026-12-31)');
    assert.notEqual(fx.run('done.mjs', ['--topic', '--topic-id', 'finished'], { env: { WORKFLOW_THREAD_ID: 'th-finished' } }).status, 0);
    assert.notEqual(fx.run('topic.mjs', ['standing', 'finished', 'off'], th).status, 0, 'off needs the order of the operator');
    assert.equal(fx.run('topic.mjs', ['standing', 'finished', 'off', '--operator-approved'], th).status, 0);
    age('finished', 1);
    assert.deepEqual(ids(active), [], 'a topic changed a day ago waits');
    // Operator 2026-12-31: settled and nothing owed closes after minutes; settled with an open question waits its day.
    age('finished', 0.05); age('asks', 0.05); age('talk', 0.05);
    const justSettled = (min) => () => ({ known: true, gone: false, settledAt: new Date(Date.now() - min * 60000).toISOString() });
    assert.deepEqual([ids(justSettled(30)), ids(justSettled(2))], [['finished'], []]);
    age('asks', 5); age('talk', 5);
    age('finished', 5);
    const holder = closeCandidates(ctx.brainDir, ctx.policy, { threadState: active })[0].thread;
    recordWaker(ctx.brainDir, holder, { kind: 'scheduler', id: 'scheduled-task:1', at: new Date().toISOString(), until: new Date(Date.now() + 14 * 86400000).toISOString() });
    assert.deepEqual(ids(settled), ['asks', 'talk'], 'a schedule that runs once later keeps the topic of its thread open');
    recordWaker(ctx.brainDir, holder, { kind: 'scheduler', id: 'scheduled-task:1', remove: true, at: new Date().toISOString() });
    assert.deepEqual(ids(active), ['finished'], 'the deleted schedule is no waker');

    assert.deepEqual(closeCandidates(ctx.brainDir, ctx.policy, { threadState: active, skipThread: holder }), [], 'the thread somebody just wrote into keeps its topic');
    const [c] = closeCandidates(ctx.brainDir, ctx.policy, { threadState: active });
    const sent = [];
    const ok = (cmd, args) => { sent.push([cmd, ...args]); return { status: 0, stdout: '', stderr: '' }; };
    assert.equal(ringClose(ctx, c, { run: ok }).rung, true);
    // Operator 2026-12-06 ("who woke the thread and why"): the ring names the topic and the cause; the hook must still read it
    // as a continuation, else the timer never fires and the topic stays open.
    assert.deepEqual(sent[0].slice(-2), [c.thread, ringText(ctx.policy, c)], 'the ring names the topic and the cause, the step is in the timer');
    assert.ok(sent[0].at(-1).includes(c.topic) && sent[0].at(-1).includes(c.why));
    assert.equal(parsePrompt(sent[0].at(-1), ctx.policy)?.kind, 'continue', 'the prompt hook reads the ring as a continuation');
    const armed = threadTimers(readThreadState(ctx.brainDir, c.thread)).find((t) => t.then === closeStep(c));
    assert.ok(armed, 'the holder thread has the timer with the step');
    assert.equal(closeTrigger(armed), 'idle', 'the timer marks its turn as an auto close');
    assert.ok(closeStep(c).length <= 300, 'a timer keeps 300 characters');
    assert.equal(ringClose(ctx, c, { run: ok }).rung, false, 'a second sweep does not ring again');
    // Report 2026-12-08: T3 took the ring and the provider failed its run; the alarm was lost. Such a ring goes once more.
    assert.equal(ringAgain(ctx, { ...c, rung: true }, { run: ok, threadState: () => ({ known: true, failed: true }) }).again, true);
    assert.deepEqual([sent.length, sent[1].at(-1)], [2, sent[0].at(-1)], 'the same ring, once more');
    assert.equal(ringAgain(ctx, { ...c, rung: true }, { run: ok, threadState: active }).again, undefined, 'a run that did not fail gets no second ring');
    assert.deepEqual(ids(active), [], 'a rung topic is not picked again before retry_days');

    const [q] = closeCandidates(ctx.brainDir, ctx.policy, { threadState: settled });
    assert.equal(q.topic, 'asks');
    assert.equal(ringClose(ctx, q, { run: () => ({ status: 1, stderr: 'no running T3 Code server' }) }).rung, false);
    assert.ok(!threadTimers(readThreadState(ctx.brainDir, q.thread)).some((t) => t.then === closeStep(q)), 'a ring that failed leaves no timer');
  } finally { fx.cleanup(); }
});

// Operator 2026-12-06: a thread whose one topic is finished is reused: the new topic replaces it here, the rename needs no
// dialog. A wrong pick tells the agent to close a topic with work in it, so a topic with a next step is never replaced.
// doma-pc 2026-12-31: `t3` is t3.cmd outside PATH there, a plain spawn gave ENOENT and no topic ever closed by itself.
test('on Windows the state of a thread is read through t3.cmd', () => {
  const fx = setup({ layout: 2 });
  try {
    const cmd = path.join(fx.project, 't3.cmd');
    fs.writeFileSync(cmd, '');
    const run = (file, args, o) => (o.shell && file.startsWith(`"${cmd}" "thread"`) ? { status: 0, stdout: '{"thread":{"settled":true,"settledAt":"2026-12-31T10:00:00Z"}}' } : { error: new Error('ENOENT') });
    const policy = { thread_title: { command: 't3 thread show --json' } };
    assert.equal(t3ThreadState(policy, 'th', { run, platform: 'win32', env: { PATH: '', T3CODE_CLI_PATH: cmd } }).settledAt, '2026-12-31T10:00:00Z');
  } finally { fx.cleanup(); }
});

test('topic create in a thread with one finished topic replaces it; a topic with a next step is never replaced', () => {
  const fx = setup({ layout: 2 });
  try {
    const create = (id, ...more) => fx.run('topic.mjs', ['create', id, '--subject', `Predmet ${id}`, '--class', 'ops', ...more]);
    assert.equal(create('old').status, 0);
    assert.equal(fx.run('save.mjs', ['handover', 'old', '--task', 'Úloha', '--files', '', '--done', 'prvá časť', '--next', 'Dokončiť druhú časť']).status, 0);
    const second = create('side');
    assert.equal(second.status, 1, 'work in progress: nothing is replaced, and one thread holds one topic (P-037)');
    assert.match(second.out, /holds topic old, and one thread holds one topic/);
    assert.equal(fx.run('save.mjs', ['handover', 'old', '--task', 'Úloha', '--files', '', '--done', 'hotová práca', '--next', '', '--questions', '']).status, 0);
    const third = create('fresh', '--title', 'Nový názov');
    assert.equal(third.status, 0);
    assert.match(third.stdout, /replace: topic old is finished[^\n]*done\.mjs --topic --topic-id old/);
    const ctx = loadContext({ project: fx.project });
    const st = readThreadState(ctx.brainDir, fx.thread);
    assert.equal(st.title_replace, 'Nový názov');
    const call = { action: 'rename', title: 'Nový názov' };
    assert.equal(renameGate('mcp__t3-code__t3_thread_update', call, [], st.title_replace), null, 'the rename to the title of the new topic needs no dialog');
    assert.match(renameGate('mcp__t3-code__t3_thread_update', { ...call, title: 'Iný' }, [], st.title_replace), /never silent/);
  } finally { fx.cleanup(); }
});
