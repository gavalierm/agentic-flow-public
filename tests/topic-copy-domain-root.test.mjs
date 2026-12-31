// ttl: 2027-03-22
// report-fd1e83f4 (a domain 2026-12-22): topic.mjs copy of a discussion created at the domain root made its worktree at
// <domain>/.worktrees/<domain>/<id> of the root, no repo, and failed; topic.mjs repos did not help. The copy goes to the
// topic's target repo; without one it is refused before any folder is made.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './helpers.mjs';

test('copy of a discussion at the domain root: refused without a repo, made in repos.main and recorded', () => {
  const fx = setup();
  try {
    fs.writeFileSync(path.join(fx.root, '.agentic-domain'), '{"brain":"brain"}');
    fs.writeFileSync(path.join(fx.root, '.workflow.json'), '{"brain":"brain","domain":"."}');
    const at = { cwd: fx.root, env: { CLAUDE_PROJECT_DIR: fx.root } };
    let r = fx.run('topic.mjs', ['create', 'plan', '--subject', 'Plan', '--class', 'discussion'], at);
    assert.equal(r.status, 0, r.out);
    r = fx.run('topic.mjs', ['copy', 'plan', '--operator-approved'], at);
    assert.match(r.out, /code copy of topic plan: .* is not a git repository; the topic names no repo: topic\.mjs repos plan <repo>, or pass --project <repo dir> \(repos here: project\); nothing written/);
    assert.equal(fs.existsSync(path.join(fx.root, '.worktrees')), false, 'no folder of the failed copy');
    r = fx.run('topic.mjs', ['repos', 'plan', 'project'], at);
    assert.equal(r.status, 0, r.out);
    r = fx.run('topic.mjs', ['copy', 'plan', '--operator-approved'], at);
    assert.equal(r.status, 0, r.out);
    assert.equal(fx.git(path.join(fx.root, '.worktrees', 'project', 'plan'), 'branch', '--show-current'), 'topic/plan');
    assert.equal(JSON.parse(fx.read('topics/plan/topic.json')).repo, 'project');
  } finally {
    fx.cleanup();
  }
});

// report-94840536 (a domain 2026-12-31): a topic created in one repo and moved with repos --main to another gave its worker the
// copy of the first repo, and no option reached the copy of a repo beside the main one, so code would go to the wrong repo.
test('a topic of two repos: the worker gets the copy of the main repo, --repo the other; a task merges in its own repo', () => {
  const fx = setup();
  try {
    fs.writeFileSync(path.join(fx.root, '.agentic-domain'), '{"brain":"brain"}');
    fs.writeFileSync(path.join(fx.root, '.workflow.json'), '{"brain":"brain","domain":"."}');
    fx.git(fx.root, 'clone', '-q', 'project', 'appka');
    const at = { cwd: fx.root, env: { CLAUDE_PROJECT_DIR: fx.root } };
    const ok = (...a) => { const r = fx.run(...a, at); assert.equal(r.status, 0, r.out); return r.out; };
    ok('topic.mjs', ['create', 'beta', '--subject', 'Beta', '--class', 'code', '--project', 'project']);
    const copy = (repo, name = 'beta') => path.join(fx.root, '.worktrees', repo, name);
    // The repo of the first copy stays a target: its branch is merged at the end of the topic.
    assert.match(ok('topic.mjs', ['repos', 'beta', 'appka', '--main', 'appka']), /target repos: appka, project \(main appka\)/);
    const record = JSON.parse(fx.read('topics/beta/topic.json'));
    assert.equal(record.repo, 'appka');
    assert.match(record.copy, /\.worktrees\/appka\/beta$/);
    const prepare = (...a) => ok('delegate.mjs', ['prepare', '--implement', '--topic', 'beta', '--task', 'uprav hlavičku', ...a]);
    assert.ok(prepare().includes(`code copy ${copy('appka')} `));
    assert.ok(prepare('--repo', 'project').includes(`code copy ${copy('project')} `));
    const bad = fx.run('delegate.mjs', ['prepare', '--implement', '--topic', 'beta', '--task', 'x', '--repo', 'brain'], at);
    assert.notEqual(bad.status, 0);
    assert.match(bad.out, /no target repo of topic beta \(appka, project\)/);
    // The hook asks for the marker also for the copy beside the main one.
    const call = fx.hook('pre-tool-use.mjs', { tool_name: 'Agent', tool_input: { prompt: `Uprav ${copy('project')}/README.md; pracovné súbory: ${path.join(fx.brain, 'scratch')}/`, subagent_type: 'workflow:worker' } }, at);
    assert.match(JSON.stringify(call.json), /names the code copy of topic beta/);
    ok('topic.mjs', ['task-copy', 'uloha', '--repo', 'project']);
    fs.writeFileSync(path.join(copy('project', 'beta--uloha'), 'novy.txt'), 'x\n');
    fx.git(copy('project', 'beta--uloha'), 'add', '-A');
    fx.git(copy('project', 'beta--uloha'), 'commit', '-q', '-m', 'novy');
    ok('topic.mjs', ['task-merge', 'uloha']);
    assert.ok(fs.existsSync(path.join(copy('project'), 'novy.txt')));
    assert.equal(fs.existsSync(path.join(copy('appka'), 'novy.txt')), false);
  } finally {
    fx.cleanup();
  }
});

// A domain 2026-12-31: a repo without .workflow.json had no brain, and create dropped --repo: the copy came from another repo.
test('create --repo: the copy is of that repo, also one without its own config; an unknown option creates nothing', () => {
  const fx = setup();
  try {
    fs.writeFileSync(path.join(fx.root, '.agentic-domain'), '{"brain":"brain"}');
    fx.git(fx.root, 'clone', '-q', 'project', 'appka');
    fs.rmSync(path.join(fx.root, 'appka', '.workflow.json'), { force: true });
    const at = { cwd: fx.root, env: { CLAUDE_PROJECT_DIR: fx.root } };
    const create = (...a) => fx.run('topic.mjs', ['create', 'gama', '--subject', 'Gama', '--class', 'code', ...a], at);
    const typo = create('--repo', 'appka', '--repoo', 'x');
    assert.notEqual(typo.status, 0);
    assert.match(typo.out, /unknown option --repoo; nothing done/);
    const r = create('--project', 'project', '--repo', 'appka');
    assert.equal(r.status, 0, r.out);
    assert.equal(JSON.parse(fx.read('topics/gama/topic.json')).repo, 'appka');
    assert.equal(fx.git(path.join(fx.root, '.worktrees', 'appka', 'gama'), 'branch', '--show-current'), 'topic/gama');
  } finally {
    fx.cleanup();
  }
});
