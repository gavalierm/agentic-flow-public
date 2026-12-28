// keep: guarded
// report-ce10b3b6: a hook of the repo (a check of what gets committed) is never lost in the worktree of a topic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { installPushHook } from '../scripts/push-hook.mjs';

test('the worktree of a topic runs the hooks of the repo, also when they were turned on after the worktree was made', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'push-hook-'));
  const repo = path.join(root, 'repo');
  const tree = path.join(root, 'tree');
  const env = { ...process.env, GIT_CONFIG_GLOBAL: path.join(root, 'none'), GIT_CONFIG_NOSYSTEM: '1' };
  const git = (cwd, ...args) => {
    const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const hook = (dir, word) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'pre-commit'), `#!/bin/sh\necho ${word} > '${root}/ran'\n`, { mode: 0o755 });
  };
  const ran = () => { git(tree, 'commit', '-q', '--allow-empty', '-m', 'x'); return fs.readFileSync(path.join(root, 'ran'), 'utf8').trim(); };
  try {
    fs.mkdirSync(repo);
    git(repo, 'init', '-q', '-b', 'main');
    hook(path.join(repo, 'scripts', 'hooks'), 'own');
    git(repo, 'add', '.');
    git(repo, 'commit', '-q', '-m', 'a');
    hook(path.join(repo, '.git', 'hooks'), 'default');
    git(repo, 'worktree', 'add', '-q', '-b', 'topic/x', tree);
    assert.equal(installPushHook(tree).installed, true);
    assert.equal(ran(), 'default');
    git(tree, 'config', 'core.hooksPath', 'scripts/hooks');
    assert.equal(ran(), 'own');
    assert.equal(installPushHook(tree).already, true);
    // A worktree with the hooks of an older version gets the present ones.
    fs.writeFileSync(path.join(git(tree, 'rev-parse', '--absolute-git-dir'), 'workflow-hooks', 'post-commit'), '#!/bin/sh\n');
    assert.equal(installPushHook(tree).installed, true);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
