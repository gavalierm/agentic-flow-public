// ttl: 2027-01-15
// report-67ff7842 (2026-12-16): save wrote a record to origin/main through the own clone, a commit in the checkout made the
// local main diverge, and done (unit) merged the topic into the local main alone, pushed nothing and said nothing of it.
// done now takes origin into the local main first and pushes it, as done of layout 3 does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { setup } from './helpers.mjs';

const g = (cwd, ...a) => { const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8' }); assert.equal(r.status, 0, r.stderr); return r.stdout.trim(); };
const commit = (dir, file, text) => { fs.writeFileSync(path.join(dir, file), text); g(dir, 'add', file); g(dir, 'commit', '-q', '-m', file); };

test('done (unit) takes a diverged origin into the main branch, merges the topic and pushes; a conflict with origin merges nothing', () => {
  const fx = setup();
  try {
    const remote = path.join(fx.root, 'project-origin.git');
    g(fx.root, 'init', '-q', '--bare', '-b', 'main', remote);
    g(fx.project, 'remote', 'add', 'origin', remote);
    g(fx.project, 'push', '-q', '-u', 'origin', 'main');
    assert.equal(fx.run('topic.mjs', ['create', 'feat', '--subject', 'Feature', '--class', 'code']).status, 0);
    const copy = path.join(fx.root, 'project-topics', 'feat');
    commit(copy, 'feature.txt', 'feature\n');
    // origin moves (a save through the own clone) and the checkout has its own commit: the two diverge
    const other = path.join(fx.root, 'other-clone');
    g(fx.root, 'clone', '-q', remote, other);
    commit(other, 'record.md', 'record\n');
    g(other, 'push', '-q', 'origin', 'main');
    commit(fx.project, 'local.txt', 'local\n');
    let r = fx.run('done.mjs', ['--verified', 'feature.txt present']);
    assert.equal(r.status, 0, r.out);
    assert.match(r.stdout, /merged into main; pushed main to origin/);
    const files = g(remote, 'ls-tree', '-r', '--name-only', 'main').split('\n');
    for (const f of ['feature.txt', 'record.md', 'local.txt']) assert.ok(files.includes(f), `${f} on origin`);
    assert.equal(g(fx.project, 'rev-parse', 'HEAD'), g(remote, 'rev-parse', 'main'));
    // origin conflicts with the checkout: nothing merged, nothing pushed, the next unit stays in the copy
    g(other, 'pull', '-q', '--ff-only', 'origin', 'main');
    commit(other, 'shared.txt', 'origin\n');
    g(other, 'push', '-q', 'origin', 'main');
    commit(fx.project, 'shared.txt', 'local\n');
    commit(copy, 'feature.txt', 'feature 2\n');
    const before = g(fx.project, 'rev-parse', 'HEAD');
    r = fx.run('done.mjs', ['--verified', 'feature 2']);
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /origin\/main does not merge into local main .*conflicts in shared\.txt.*nothing merged, main not pushed/);
    assert.equal(g(fx.project, 'rev-parse', 'HEAD'), before);
    assert.equal(g(fx.project, 'status', '--porcelain', '--untracked-files=no'), '');
  } finally { fx.cleanup(); }
});
