// keep: core
// P-035, P-022: layered rules.
import './tmp-scope.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assembleRules } from '../scripts/rules.mjs';
import { loadPolicy } from '../scripts/config.mjs';

process.env.WORKFLOW_INSTALL_CONFIG = '/nonexistent-machine-dir/config.json'; // never the real installation

function tmpBrain() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-rules-'));
  fs.mkdirSync(path.join(dir, 'exceptions'));
  fs.mkdirSync(path.join(dir, 'local'));
  return dir;
}

// Operator 2026-12-10: no exceptions. The one saved exception (a project brain) was a stale copy of P-003 that ordered the
// opposite of the core; a file in exceptions/ must never reach the rules again.
test('exception files are not read: the core principle stays as the workflow wrote it', () => {
  const brain = tmpBrain();
  try {
    fs.writeFileSync(path.join(brain, 'exceptions', 'project.md'), '### P-003: Old\nZnenie: project wording\nDôvod: p\n');
    fs.writeFileSync(path.join(brain, 'local', 'exceptions.md'), '### P-010\nZnenie: local limit 20\nDôvod: test\n');
    const res = assembleRules({ brainDir: brain, policy: loadPolicy(null) });
    assert.doesNotMatch(res.text, /project wording|local limit 20|Výnimk/);
    assert.match(res.text, /### P-003/);
  } finally { fs.rmSync(brain, { recursive: true, force: true }); }
});

test('core rules stay within limits; exceeding a limit is reported, nothing trimmed', () => {
  const policy = loadPolicy(null);
  const res = assembleRules({ brainDir: null, policy });
  assert.deepEqual(res.overLimit, []);
  assert.ok(res.lines <= policy.limits.rules_lines && res.chars <= policy.limits.rules_chars);
  const tight = { ...policy, limits: { ...policy.limits, rules_lines: 10, rules_chars: 100 } };
  const over = assembleRules({ brainDir: null, policy: tight });
  assert.equal(over.overLimit.length, 2);
  assert.equal(over.text, res.text, 'text is not trimmed');
  // report-9f221972: a project has its own budget; the workflow rules do not use it up.
  const brain = tmpBrain();
  try {
    fs.mkdirSync(path.join(brain, 'rules'));
    fs.writeFileSync(path.join(brain, 'rules', 'one.md'), `---\ntitle: one\n---\n${'a'.repeat(700)}\n`);
    assert.deepEqual(assembleRules({ brainDir: brain, policy }).overLimit, []);
    fs.writeFileSync(path.join(brain, 'rules', 'two.md'), `---\ntitle: two\n---\n${'b'.repeat(2400)}\n`);
    assert.match(assembleRules({ brainDir: brain, policy }).overLimit.join(), /^project rules \d+ chars > 3000$/);
  } finally { fs.rmSync(brain, { recursive: true, force: true }); }
});

