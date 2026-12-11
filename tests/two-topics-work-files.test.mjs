// ttl: 2026-12-24
// report-a5766e3d (doma-pc 2026-12-10): a thread of two topics worked on the second one; delegate.mjs prepare --topic
// <second> named the work files of the first, and a page of the second shown with html_preview went into the results of
// the first. The class came back (agent-alice/D-0094): the first held topic stood for the topic of the work.
// Operator 2026-12-10: a thread holds one topic (P-037); it took the second in place (topic create), so create and claim
// refuse a second work topic now. Threads that hold two from before keep working on the right one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { domain3 } from './layout-2-helpers.mjs';
import { holdAlso } from './helpers.mjs';

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const tmp = (fx, id, rel) => path.join(fx.brain, 'topics', id, 'tmp', ...rel.split('/'));

test('a thread holds one work topic: create and claim of a second one are refused until the first is released', () => {
  const fx = domain3({ web: false });
  try {
    fx.thread();
    assert.equal(fx.run('topic.mjs', ['create', 't1', '--subject', 't1', '--class', 'ops']).status, 0);
    const second = fx.run('topic.mjs', ['create', 't2', '--subject', 't2', '--class', 'ops']);
    assert.equal(second.status, 1);
    assert.match(second.out, /holds topic t1, and one thread holds one topic \(P-037/);
    assert.equal(fx.run('topic.mjs', ['create', 't3', '--subject', 't3', '--class', 'ops', '--no-claim']).status, 0);
    assert.match(fx.run('topic.mjs', ['claim', 't3']).out, /holds topic t1, and one thread holds one topic/);
    assert.equal(fx.run('topic.mjs', ['release', 't1']).status, 0);
    const claim = fx.run('topic.mjs', ['claim', 't3']);
    assert.equal(claim.status, 0, claim.out);
  } finally { fx.cleanup(); }
});

test('a thread of two topics: the brief and a shown page go to the topic of the work, not to the first held one', () => {
  const fx = domain3({ web: false });
  try {
    fx.thread();
    assert.equal(fx.run('topic.mjs', ['create', 't1', '--subject', 't1', '--class', 'ops']).status, 0);
    assert.equal(fx.run('topic.mjs', ['create', 't2', '--subject', 't2', '--class', 'ops', '--no-claim']).status, 0);
    holdAlso(fx.brain, 't2', 't1');
    assert.match(fx.hook('user-prompt-submit.mjs', { prompt: 'pokračuj' }).context, /\| topic t1 \(.*\) \| also held: t2 \(one thread holds one topic, P-037/);
    const brief = fx.run('delegate.mjs', ['prepare', '--topic', 't2', '--task', 'Zhrň export']);
    assert.equal(brief.status, 0, brief.out);
    assert.match(brief.out, /topics\/t2\/tmp\//);
    assert.doesNotMatch(brief.out, /topics\/t1\/tmp\//);
    // report-2b93e1aa: workers run in parallel in one topic got one folder and overwrote each other's scripts
    const own = (out) => /topics\/t2\/tmp\/(pracovnik-[0-9a-f]{6})\//.exec(out)?.[1];
    const again = fx.run('delegate.mjs', ['prepare', '--topic', 't2', '--task', 'Zhrň export']);
    assert.ok(own(brief.out) && own(again.out) && own(brief.out) !== own(again.out), 'each brief names a folder of its own');
    assert.equal(fx.run('delegate.mjs', ['prepare', '--topic', 'tx', '--task', 'x']).status, 1, 'a topic the thread does not hold is refused');
    write(tmp(fx, 't2', 'stranka.html'), '<p>t2</p>\n');
    const shown = fx.hook('post-tool-use.mjs', { hook_event_name: 'PostToolUse', tool_name: 'mcp__t3-code__html_preview', tool_input: { path: tmp(fx, 't2', 'stranka.html') }, tool_response: 'ok' });
    assert.match(shown.context, /results of t2 saved .*stranka\.html <- topics\/t2\/tmp\/stranka\.html \(preview/);
    assert.doesNotMatch(shown.context, /results of t1/);
  } finally { fx.cleanup(); }
});
