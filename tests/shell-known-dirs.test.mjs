// ttl: 2026-12-29
// carol 2026-11-29: `W=$(node … work-dir.mjs); rsync --exclude=.DS_Store src/ "$W/clone/" && cd "$W/clone" && git init` was
// refused as a shell write into the brain (the folder after `cd "$W/…"` was read as the session folder), and the refusal
// locked .DS_Store, the value of --exclude, so the same command with full paths was refused too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './helpers.mjs';
import { analyze } from '../scripts/bypass.mjs';

test('a work folder taken from work-dir.mjs or pwd is a known target; a value of --exclude is no target of the lock', () => {
  const fx = setup({ thread: 'kd1', layout: 2 });
  try {
    assert.equal(fx.run('topic.mjs', ['create', 'alpha', '--subject', 'Alpha', '--class', 'ops']).status, 0);
    assert.equal(fx.run('topic.mjs', ['claim', 'alpha']).status, 0);
    const work = fx.run('work-dir.mjs').stdout.trim();
    assert.ok(work.startsWith(fx.brain), work);
    assert.equal(fx.run('work-dir.mjs', ['--helper']).stdout.trim(), path.join(work, '_pomocne'));
    fs.writeFileSync(path.join(fx.brain, '.DS_Store'), 'x');
    const bash = (command) => fx.hook('pre-tool-use.mjs', { tool_name: 'Bash', tool_input: { command }, cwd: fx.brain }).json.hookSpecificOutput || {};
    const tail = 'rsync -a --exclude=.git --exclude=.DS_Store /nonexistent-src/ "$W/clone/" && cd "$W/clone" && git init -q && git add -A && git commit -q -m init';
    for (const head of ['W="$(node ~/.claude/skills/workflow/bin/work-dir.mjs)"', 'W=`node ~/.claude/skills/workflow/bin/work-dir.mjs --helper`', `W="$(pwd)/${path.relative(fx.brain, work)}"`, `W="$PWD/${path.relative(fx.brain, work)}"`, 'W="$(some-tool --print-dir)"']) {
      const out = bash(`${head}; mkdir -p "$W/clone" && ${tail}`);
      assert.notEqual(out.permissionDecision, 'deny', `${head}: ${out.permissionDecisionReason}`);
    }
    // the brain stays protected: git init in its root, and its policy through a folder that is now known
    assert.equal(bash('git init -q').permissionDecision, 'deny');
    assert.equal(bash('W="$(pwd)"; echo x >> "$W/.brain/policy.json"').permissionDecision, 'deny');
    const lock = analyze('Bash', { command: `rsync -a --exclude=.DS_Store --exclude .git /nonexistent-src/ ${work}/clone/ && find . -name .DS_Store` }, fx.brain, []);
    assert.deepEqual(lock.paths.filter((p) => p.endsWith('.DS_Store') || p.endsWith('.git')), []);
    assert.ok(analyze('Bash', { command: 'rm .DS_Store' }, fx.brain, []).paths.some((p) => p.endsWith('.DS_Store')), 'a real target is still locked');
  } finally { fx.cleanup(); }
});
