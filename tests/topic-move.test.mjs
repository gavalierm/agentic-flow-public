// keep: guarded
// A topic moves to the brain of another project (alice report-e7fd5f9a: a repo moved to another domain, its open topics
// stayed in the old brain). The move must lose nothing (record, holder, files in git, tmp/ outside git) and must not
// strand mail: it is refused while the old brain has a message of the topic open, and the mail registration goes to the
// new brain while the old one is closed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { setup3, makeLayout3Repo, gitq } from './layout-2-helpers.mjs';
import { initProject, PLUGIN_ROOT } from './helpers.mjs';

const STUB = path.resolve(import.meta.dirname, 'fixtures', 'comms-stub.mjs');

test('topic move: data, tmp/ and holder go to the other brain; open mail refuses it; the mail follows', () => {
  const fx = setup3({ thread: 'a1' });
  try {
    const stateFile = path.join(fx.root, 'stub-state.json');
    const setState = (s) => fs.writeFileSync(stateFile, JSON.stringify(s));
    const readState = () => JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    const env = { WORKFLOW_COMMS_CLIENT: STUB, STUB_COMMS_STATE: stateFile };
    setState({ registers: [] });
    const project2 = path.join(fx.root, 'project2');
    const brain2 = path.join(fx.root, 'brain2');
    initProject(project2, { brainRel: '../brain2' });
    makeLayout3Repo(project2);
    const init = spawnSync(process.execPath, [path.join(PLUGIN_ROOT, 'bin', 'brain-init.mjs'), brain2, '--project', project2, '--layout', '3'], { env: fx.env, encoding: 'utf8' });
    assert.equal(init.status, 0, init.stderr);
    gitq(brain2, 'config', 'user.name', 't'); gitq(brain2, 'config', 'user.email', 't@t');

    const made = fx.run('topic.mjs', ['create', 't1', '--class', 'code', '--subject', 'work on the site', '--here', '--no-copy'], { env });
    assert.equal(made.status, 0, made.out);
    fs.writeFileSync(path.join(fx.brain, 'topics', 't1', 'notes.md'), 'a result\n');
    gitq(fx.brain, 'add', 'topics/t1/notes.md'); gitq(fx.brain, 'commit', '-qm', 'result', '--no-verify');
    fs.mkdirSync(path.join(fx.brain, 'topics', 't1', 'tmp'), { recursive: true });
    fs.writeFileSync(path.join(fx.brain, 'topics', 't1', 'tmp', 'export.csv'), 'data\n');
    const srcId = fx.json('policy.json').brain_id;
    const dstId = JSON.parse(fs.readFileSync(path.join(brain2, 'policy.json'), 'utf8')).brain_id;
    const move = (extra = []) => fx.run('topic.mjs', ['move', 't1', '--to', project2, ...extra], { env });
    const untouched = () => {
      assert.ok(fx.exists('topics/t1/.tema.json') && fx.exists('topics/t1/tmp/export.csv'));
      assert.ok(!fs.existsSync(path.join(brain2, 'topics', 't1')));
    };

    // Only on the operator's instruction (P-037).
    const noYes = move(['--repo', 'project2']);
    assert.notEqual(noYes.status, 0, noYes.out);
    assert.match(noYes.out, /--operator-approved/);
    // A message of the topic open in the old brain: the mail cannot carry it to another brain, nothing moves.
    setState({ registers: [], by_topic: true, messages: [{ id: 'm1', level: 'assist', topic: 't1' }], topics: { 'project/t1': { state: 'open' } } });
    const mail = move(['--repo', 'project2', '--operator-approved']);
    assert.notEqual(mail.status, 0, mail.out);
    assert.match(mail.out, /m1 assist waiting/);
    untouched();
    // A repo the target does not have is named, nothing moves.
    setState({ registers: [], topics: { 'project/t1': { state: 'open' } } });
    const repo = move(['--operator-approved']);
    assert.notEqual(repo.status, 0, repo.out);
    assert.match(repo.out, /--repo <name>/);
    untouched();

    // report-dd239288: a session thread (T3CODE_THREAD_ID) holding another topic adds nothing to close.
    setState({ registers: [], topics: { 'project/t1': { state: 'open' } }, held: [{ project: 'alice', topic: 'main' }] });
    const ok = fx.run('topic.mjs', ['move', 't1', '--to', project2, '--repo', 'project2', '--operator-approved'], { env: { ...env, T3CODE_THREAD_ID: 'a1' } });
    assert.equal(ok.status, 0, ok.out);
    const rec = JSON.parse(fs.readFileSync(path.join(brain2, 'topics', 't1', '.tema.json'), 'utf8'));
    assert.equal(rec.holder.thread, 'a1');
    assert.equal(rec.repo, 'project2');
    assert.deepEqual(rec.repos, { main: 'project2', list: ['project2'] });
    assert.equal(rec.project, 'project2');
    assert.equal(rec.moved_from.brain, srcId);
    assert.equal(fs.readFileSync(path.join(brain2, 'topics', 't1', 'notes.md'), 'utf8'), 'a result\n');
    assert.equal(fs.readFileSync(path.join(brain2, 'topics', 't1', 'tmp', 'export.csv'), 'utf8'), 'data\n');
    assert.match(gitq(brain2, 'ls-files', 'topics/t1'), /notes\.md/);
    assert.equal(gitq(brain2, 'status', '--porcelain', '--', 'topics'), '');
    assert.ok(!fx.exists('topics/t1'));
    assert.equal(gitq(fx.brain, 'ls-files', 'topics/t1'), '');
    const regs = readState().registers;
    assert.ok(regs.some((r) => r.who.brain === dstId && r.argv.includes('--takeover') && r.argv[r.argv.indexOf('--project') + 1] === 'project2' && r.argv.includes('a1')), JSON.stringify(regs));
    assert.deepEqual(regs.filter((r) => r.argv.includes('--close')).map((r) => [r.who.brain, r.argv[r.argv.indexOf('--project') + 1]]), [[srcId, 'project']]);
    assert.doesNotMatch(ok.out, /not closed/);

    // A repeat (a mail step that failed) does only the mail part.
    const again = move(['--repo', 'project2', '--operator-approved']);
    assert.equal(again.status, 0, again.out);
    assert.match(again.out, /already moved/);
  } finally { fx.cleanup(); }
});
