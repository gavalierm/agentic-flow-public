// ttl: 2027-04-02
// Audit 2027-01-01. 1: a session at the root of a persona domain works in the brain, and its skills were deployed there,
// while the harness reads the root: two personas ran copies of 2026-12-21 for 12 days. 2: the assignment of a topic to a new
// thread overwrote the holder who claimed the topic while the thread started. 3: done of a unit wrote back the record it
// had read before its merge and removed `standing` another thread had set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './helpers.mjs';
import { domain3, gitq } from './layout-2-helpers.mjs';
import { loadContext, updateThreadState } from '../scripts/config.mjs';
import { startThreadForTopic } from '../scripts/topic.mjs';
import { readHolderRecord } from '../scripts/topic-files.mjs';

test('the skills of a persona go where its session reads them: the domain root, or the brain of a session that runs there', () => {
  const fx = setup({ brainName: 'agent-bob', layout: 3 });
  try {
    fs.writeFileSync(path.join(fx.root, '.agentic-domain'), '{"brain":"agent-bob"}\n');
    fs.writeFileSync(path.join(fx.brain, '.workflow.json'), '{"brain":"."}\n');
    const skill = path.join(fx.brain, 'skills', 'agentic', 'firewall');
    fs.mkdirSync(skill, { recursive: true });
    fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: firewall\ndescription: Použi, keď x.\norigin: routine\n---\nnode <projekt>/.claude/skills/firewall/a.mjs\n');
    fx.git(fx.brain, 'add', '-A'); fx.git(fx.brain, 'commit', '-q', '--no-verify', '-m', 'persona'); fx.git(fx.brain, 'push', '-q', 'origin', 'HEAD');
    const has = (dir, name) => fs.existsSync(path.join(dir, '.claude', 'skills', name, 'SKILL.md'));
    const write = (rel) => fx.hook('pre-tool-use.mjs', { tool_name: 'Write', tool_input: { file_path: path.join(fx.root, rel), content: 'x' } }, { cwd: fx.root, env: { WORKFLOW_PROJECT_DIR: fx.root } }).json?.hookSpecificOutput?.permissionDecision;
    const envFile = path.join(fx.root, 'env');
    const start = fx.hook('session-start.mjs', { source: 'startup' }, { cwd: fx.root, env: { CLAUDE_ENV_FILE: envFile } });
    assert.equal(start.status, 0, start.stderr);
    assert.deepEqual([has(fx.root, 'firewall'), has(fx.brain, 'bob-firewall')], [true, false]);
    assert.match(fs.readFileSync(envFile, 'utf8'), new RegExp(`WORKFLOW_PROJECT_DIR="${fx.root}"`), 'the commands of the session know the root');
    assert.equal(write('.claude/skills/firewall/SKILL.md'), 'deny', 'the copy is edited only in the brain');
    assert.ok(['deny', 'ask'].includes(write('.claude/settings.json')), 'the settings the harness reads need the operator');
    const edit = fx.run('save.mjs', ['skill', 'firewall', '--sed', 's/a\\.mjs/b.mjs/', '--origin', 'routine'], { cwd: fx.root, env: { WORKFLOW_PROJECT_DIR: fx.root } });
    assert.equal(edit.status, 0, edit.out);
    assert.match(fs.readFileSync(path.join(fx.root, '.claude', 'skills', 'firewall', 'SKILL.md'), 'utf8'), /b\.mjs/, 'a save reaches the copy the session reads');
    fx.hook('session-start.mjs', { source: 'startup' }, { cwd: fx.brain });
    assert.ok(has(fx.brain, 'bob-firewall'), 'a session in the brain itself keeps its own copy');
  } finally { fx.cleanup(); }
});

test('a topic claimed while the new thread starts stays with its holder', () => {
  const fx = setup({ layout: 3 });
  const env = { ...process.env };
  try {
    assert.equal(fx.run('topic.mjs', ['create', 'volna', '--subject', 'S', '--class', 'ops', '--no-claim']).status, 0);
    Object.assign(process.env, fx.env);
    const ctx = loadContext({ project: fx.project });
    const run = () => {
      const r = fx.run('topic.mjs', ['claim', 'volna'], { env: { WORKFLOW_THREAD_ID: 'b2' } });
      assert.equal(r.status, 0, r.out);
      return { status: 0, stdout: '{"threadId":"nove"}', stderr: '' };
    };
    const res = startThreadForTopic(ctx, 'volna', { requestedBy: 'operator', run });
    assert.equal(res.ok, false);
    assert.match(res.reason, /b2.*nove/s, 'the caller learns who holds the topic and which thread runs without one');
    assert.equal(readHolderRecord(fx.brain, 'volna').thread, 'b2');
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in env)) delete process.env[k];
    Object.assign(process.env, env);
    fx.cleanup();
  }
});

test('a command on an open topic changes only its own fields of the record', () => {
  for (const f of ['bin/done.mjs', 'scripts/handover-write.mjs']) assert.doesNotMatch(fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /\btopicOp\(/, f);
});

// 4 (2027-01-02): done --topic looked at the holder only at its start and removed the topic and its copy after the merge.
test('a topic taken over while done merges it stays open with its code copy; the close ends the timers of the thread', () => {
  const fx = domain3();
  try {
    fx.thread();
    assert.equal(fx.run('topic.mjs', ['create', 'feat', '--subject', 'Feature', '--class', 'code']).status, 0);
    const copy = path.join(fx.root, '.worktrees', 'project', 'feat');
    fs.writeFileSync(path.join(copy, 'f.txt'), 'x\n'); gitq(copy, 'add', '-A'); gitq(copy, 'commit', '-q', '-m', 'f');
    const record = path.join(fx.brain, 'topics', 'feat', '.tema.json');
    const mine = fs.readFileSync(record, 'utf8');
    // The push of the merge runs this hook of origin: meanwhile thread b2 on another machine takes the topic.
    const taken = JSON.stringify({ ...JSON.parse(mine), holder: { ...JSON.parse(mine).holder, thread: 'b2' } }, null, 2);
    fs.writeFileSync(path.join(fx.root, 'taken.json'), taken);
    const other = path.join(fx.root, 'other');
    gitq(fx.root, 'clone', '-q', gitq(fx.brain, 'remote', 'get-url', 'origin').trim(), other);
    gitq(other, 'config', 'user.name', 't'); gitq(other, 'config', 'user.email', 't@t');
    const hook = path.join(fx.projectOrigin, 'hooks', 'post-receive');
    fs.writeFileSync(hook, `#!/bin/sh\nunset GIT_DIR GIT_QUARANTINE_PATH\ncd "${other}" && git pull -q && cp "${path.join(fx.root, 'taken.json')}" topics/feat/.tema.json && git commit -q --no-verify -am taken && git push -q\n`, { mode: 0o755 });
    const DONE = ['--topic', '--verified', 'observed', '--knowledge', 'nic nové'];
    let r = fx.run('done.mjs', DONE);
    assert.equal(r.status, 1, r.out);
    assert.match(r.stderr, /lock lost, b2 holds the topic/);
    assert.ok(fs.existsSync(record) && fs.existsSync(path.join(copy, 'f.txt')), 'topic and copy stay');
    fs.rmSync(hook);
    fs.writeFileSync(record, mine); gitq(fx.brain, 'commit', '-q', '--no-verify', '-am', 'back');
    updateThreadState(fx.brain, fx.env.WORKFLOW_THREAD_ID, (st) => ({ ...st, timer: { at: new Date(Date.now() + 1800000).toISOString(), then: 'pozrieť build' } }));
    r = fx.run('done.mjs', DONE);
    assert.equal(r.status, 0, r.out + r.stderr);
    assert.match(r.out, /timers: 1 timer\(s\).*pozrieť build/);
    assert.ok(!fs.existsSync(record) && !fs.existsSync(copy), 'closed: both go');
  } finally { fx.cleanup(); }
});
