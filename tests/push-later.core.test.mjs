// keep: core
// A save of memory, a rule or a skill pushes in the background (P-040, operator 2026-12-20): origin gets the commit
// without the save waiting for GitHub; a push that fails leaves the agent a task and the mark, and the end of the turn
// pushes what the mark holds. The risk: a save that never reaches the other machines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './helpers.mjs';
import { pendingPush } from '../scripts/brain.mjs';
import { topicRel } from '../scripts/topic.mjs';

const BG = { WORKFLOW_PUSH_FOREGROUND: '' };
async function waitFor(fn, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 50)); }
  return false;
}

test('background push: origin gets the save; a failed push leaves a task and the end of the turn pushes it', async () => {
  const fx = setup();
  try {
    const head = () => fx.git(fx.brain, 'rev-parse', 'HEAD');
    const originHead = () => fx.git(fx.origin, 'rev-parse', 'main');
    let r = fx.run('save.mjs', ['memory', 'tool', 'editor', '--content', 'name: Anna'], { env: BG });
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /pushed in the background/);
    assert.ok(await waitFor(() => originHead() === head() && !pendingPush(fx.brain)), 'origin has the save and the mark is gone');
    // Origin refuses the push (a hook of origin; an unreachable one costs the waits of gitRemote, 5 s): the save is
    // committed, the agent gets a task, the mark stays.
    const refuse = path.join(fx.origin, 'hooks', 'pre-receive');
    fs.writeFileSync(refuse, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    r = fx.run('save.mjs', ['memory', 'tool', 'editor', '--content', 'name: Beta'], { env: BG });
    assert.equal(r.status, 0, r.out);
    const tasks = path.join(fx.brain, '.git', 'workflow-sync.tasks');
    assert.ok(await waitFor(() => fs.existsSync(tasks) && /was not pushed \(push rejected repeatedly: .*rejected.*pre-receive/.test(fs.readFileSync(tasks, 'utf8'))), 'the agent gets a task');
    assert.ok(pendingPush(fx.brain), 'the mark stays for the end of the turn');
    fs.rmSync(refuse);
    fx.hook('stop.mjs', {});
    assert.equal(originHead(), head(), 'the end of the turn pushed it');
    assert.ok(!pendingPush(fx.brain));
  } finally { fx.cleanup(); }
});

// Operator 2026-12-25: the end of a turn waited for GitHub 4 s. The handover and the state are committed and go out after it.
test('the end of a turn leaves the push of the handover and the state to the background; origin gets both', async () => {
  const fx = setup();
  try {
    assert.equal(fx.run('topic.mjs', ['create', 'alpha', '--subject', 'Alpha', '--class', 'code']).status, 0);
    const before = fx.git(fx.origin, 'rev-parse', 'main');
    fx.hook('stop.mjs', { stop_hook_active: false, last_assistant_message: 'Hotovo.\n\n<!-- handover alpha\ndone: zmena X\nnext:\n-->\n**Stav:** hotovo', raw: true }, { env: BG });
    const head = fx.git(fx.brain, 'rev-parse', 'HEAD');
    assert.notEqual(head, before);
    assert.ok(await waitFor(() => fx.git(fx.origin, 'rev-parse', 'main') === head && !pendingPush(fx.brain)), 'origin has the handover and the state');
    assert.match(fx.git(fx.origin, 'show', `main:${topicRel(fx.brain, 'alpha', 'handover')}`), /zmena X/);
  } finally { fx.cleanup(); }
});

// report-da0d5f64 (doma-pc 2027-01-01): origin refused the background push for minutes, it held the brain lock all the
// time, and the end of a turn ran out of its time before its commit: the handover was lost.
test('a background push that waits for origin keeps no writer waiting; origin gets every save, also over a newer commit', async () => {
  const fx = setup({ second: true });
  try {
    const save = (name) => fx.run('save.mjs', ['memory', 'tool', name, '--content', `name: ${name}`], { env: BG });
    const hook = path.join(fx.origin, 'hooks', 'pre-receive');
    const [started, go, late] = ['started', 'go', 'late'].map((n) => path.join(fx.root, n));
    fs.writeFileSync(hook, `#!/bin/sh\ntouch '${started}'\nn=0\nwhile [ ! -f '${go}' ] && [ $n -lt 120 ]; do sleep 0.1; n=$((n+1)); done\n[ -f '${go}' ] || touch '${late}'\nexit 0\n`, { mode: 0o755 });
    assert.equal(save('first').status, 0);
    assert.ok(await waitFor(() => fs.existsSync(started)), 'the push is at origin');
    const r = save('other');
    assert.equal(r.status, 0, r.out);
    assert.ok(!fs.existsSync(late), 'the save did not wait for the push of the first one');
    fs.writeFileSync(go, '');
    const has = (name) => { try { return !!fx.git(fx.origin, 'show', `main:${fx.git(fx.brain, 'ls-files', `*tool-${name}.md`)}`); } catch { return false; } };
    assert.ok(await waitFor(() => has('first') && has('other') && !pendingPush(fx.brain)), 'origin has both, the mark is gone');
    // Another machine pushed meanwhile: the save goes on top of it.
    fx.git(fx.brainB, 'pull', '-q'); fs.writeFileSync(path.join(fx.brainB, 'there.txt'), 'x');
    fx.git(fx.brainB, 'add', 'there.txt'); fx.git(fx.brainB, 'commit', '-q', '--no-verify', '-m', 'there'); fx.git(fx.brainB, 'push', '-q');
    assert.equal(save('third').status, 0);
    assert.ok(await waitFor(() => has('third') && !pendingPush(fx.brain)), 'origin has the third save');
    assert.equal(fx.git(fx.origin, 'show', 'main:there.txt'), 'x');
  } finally { fx.cleanup(); }
});
