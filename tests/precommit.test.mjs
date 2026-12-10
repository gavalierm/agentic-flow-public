// keep: core
// P-040: brain pre-commit / commit-msg shims reject manual commits and invalid content.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { setup } from './helpers.mjs';
import { setup3 } from './layout-2-helpers.mjs';

function commit(fx, message, { script = false } = {}) {
  const env = { ...fx.env };
  if (script) env.WORKFLOW_BRAIN_SCRIPT = '1';
  const r = spawnSync('git', ['commit', '-q', '-m', message], { cwd: fx.brain, env, encoding: 'utf8' });
  return { status: r.status, out: r.stdout + r.stderr };
}

function stage(fx, rel, content) {
  const file = path.join(fx.brain, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  spawnSync('git', ['add', '-f', rel], { cwd: fx.brain });
}

test('manual commit without the script marker is rejected', () => {
  const fx = setup();
  try {
    stage(fx, 'memory/operator-operator.md', '---\nkey: operator-operator\norigin: operator\n---\nx\n');
    const r = commit(fx, '[brain-script] manual');
    assert.equal(r.status, 1);
    assert.match(r.out, /not made by the brain script/);
  } finally { fx.cleanup(); }
});

test('file in local/, handover without a section, a file in exceptions/, agentic skill without origin are rejected', () => {
  const fx = setup();
  try {
    stage(fx, 'local/index/x.md', 'x');
    let r = commit(fx, '[brain-script] x', { script: true });
    assert.equal(r.status, 1); assert.match(r.out, /local\//);
    spawnSync('git', ['reset', '-q'], { cwd: fx.brain });

    // no line limit (agent-alice/D-0094): the sections are checked, not the count of lines
    stage(fx, 'topics/t/handover.md', ['## Zadanie', 'a', '## Hotové', '-', '## Ďalší krok', '-', '## Otvorené otázky', '-', '1', '2', '3', '4', '5', '6', '7', '8'].join('\n') + '\n');
    r = commit(fx, '[brain-script] x', { script: true });
    assert.equal(r.status, 1); assert.match(r.out, /handover missing section "## Súbory"/); assert.doesNotMatch(r.out, /lines, limit/);
    spawnSync('git', ['reset', '-q'], { cwd: fx.brain });

    // operator 2026-12-10: exceptions are not read; a file there would be a rule nobody loads
    stage(fx, 'exceptions/project.md', '### P-034\nZnenie: x\nDôvod: y\n');
    r = commit(fx, '[brain-script] x', { script: true });
    assert.equal(r.status, 1); assert.match(r.out, /exceptions are not read \(P-035\)/);
    spawnSync('git', ['reset', '-q'], { cwd: fx.brain });

    stage(fx, 'skills/agentic/foo/SKILL.md', '---\nname: foo\ndescription: Použi, keď foo\n---\nx\n');
    r = commit(fx, '[brain-script] x', { script: true });
    assert.equal(r.status, 1); assert.match(r.out, /origin/);
    spawnSync('git', ['reset', '-q'], { cwd: fx.brain });

    stage(fx, 'skills/agentic/foo/SKILL.md', '---\nname: foo\ndescription: Použi, keď foo\norigin: error\n---\nx\n');
    r = commit(fx, '[brain-script] ok', { script: true });
    assert.equal(r.status, 0, r.out);
  } finally { fx.cleanup(); }
});

test('layout 3: the same checks on the records in the brain root and the handover in topics/; INDEX.md is a valid name', () => {
  const fx = setup3({ thread: 'pc3' });
  try {
    stage(fx, 'memory/x.md', '---\norigin: operator\n---\nx\n');
    let r = commit(fx, '[brain-script] x', { script: true });
    assert.equal(r.status, 1); assert.match(r.out, /record needs frontmatter key/);
    spawnSync('git', ['reset', '-q'], { cwd: fx.brain });
    stage(fx, 'topics/t/handover.md', '## Zadanie\na\n');
    r = commit(fx, '[brain-script] x', { script: true });
    assert.equal(r.status, 1); assert.match(r.out, /handover missing section/);
    spawnSync('git', ['reset', '-q'], { cwd: fx.brain });
    stage(fx, 'INDEX.md', '# INDEX\n');
    r = commit(fx, '[brain-script] x', { script: true });
    assert.doesNotMatch(r.out, /INDEX\.md: path must be english/, r.out);
    spawnSync('git', ['reset', '-q'], { cwd: fx.brain });
    stage(fx, 'skills/agentic/foo/SKILL.md', '---\nname: foo\ndescription: Použi, keď foo\norigin: error\n---\nx\n');
    r = commit(fx, '[brain-script] ok', { script: true });
    assert.equal(r.status, 0, r.out);
    r = commit(fx, 'manual');
    assert.notEqual(r.status, 0);
  } finally { fx.cleanup(); }
});
