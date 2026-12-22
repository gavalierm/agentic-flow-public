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
