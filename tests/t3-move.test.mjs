// keep: guarded
// The move of the threads of a domain takes only the threads of its old projects (2026-12-21): with a project id it does
// not know, `t3 thread list` lists the project of the current folder, and a move would take the threads of that project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { moveDomainThreads, inheritedSettings } from '../scripts/t3-move.mjs';

test('only threads of the old projects inside the domain root move, to the project at the root', async () => {
  const projects = [
    { id: 'dom', title: 'Dom', root: '/x/Dom' },
    { id: 'old-a', title: 'a', root: '/x/Dom/a' },
    { id: 'put-away', title: 'p', root: '/x/Dom/p', archived: true },
    { id: 'near', title: 'near', root: '/x/Domy/b' },
    { id: 'other', title: 'other', root: '/x/Other' },
  ];
  // The CLI answers for old-a with its own thread and two of another project (the fallback to the current folder).
  const listed = [];
  const run = (file, args) => {
    if (args.includes('auth')) return { status: 0, stdout: 'tok\n' };
    const id = args[args.indexOf('--project') + 1];
    listed.push(id);
    return { status: 0, stdout: JSON.stringify([{ threadId: 't1', projectId: id, title: 'one' }, { threadId: 'w1', projectId: 'other', title: 'w' }, { threadId: 'w2', projectId: 'other', title: 'w' }]) };
  };
  const calls = [];
  const call = async (method, payload, { token }) => { calls.push({ method, payload, token }); };
  const res = await moveDomainThreads('/x/Dom', { projects, run, call, home: '/none' });
  assert.deepEqual(listed, ['old-a']);
  assert.deepEqual(calls, [{ method: 'threads.moveWorkspace', payload: { threadId: 't1', target: { type: 'project', projectId: 'dom' } }, token: 'tok' }]);
  assert.equal(res.moved, 1);
  const dry = await moveDomainThreads('/x/Dom', { projects, run, call: () => assert.fail('dry run moved'), dry: true, home: '/none' });
  assert.deepEqual(dry.sources.map((s) => s.threads.map((t) => t.id)), [['t1']]);
});

// The operator reported the loss of the icon and the colour after a move (2026-12-25).
test('the domain project takes over the model and the icon of its old projects, and keeps its own', () => {
  const icon = (text, color) => JSON.stringify({ kind: 'monogram', text, color });
  const model = JSON.stringify({ instanceId: 'acc', model: 'm' });
  const dom = { id: 'dom', title: 'Dom' };
  assert.deepEqual(inheritedSettings(dom, [{ title: 'a', icon: icon('A', 'red'), model }, { title: 'b', model }]).set,
    { defaultModelSelection: { instanceId: 'acc', model: 'm' }, projectIcon: { kind: 'monogram', text: 'A', color: 'red' } });
  assert.deepEqual(inheritedSettings(dom, [{ icon: icon('A', 'red') }, { icon: icon('B', 'red') }]).set, { projectIcon: { kind: 'monogram', text: 'DM', color: 'red' } });
  assert.deepEqual(inheritedSettings({ ...dom, icon: icon('X', 'blue'), model }, [{ icon: icon('A', 'red'), model: '{}' }]).set, {});
  assert.deepEqual(inheritedSettings(dom, [{ title: 'a' }]), { set: {}, notes: [] });
});
