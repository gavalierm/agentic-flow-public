// keep: guarded
// The brain a domain marker names decides the rights of every agent in the domain (D-0002, P-052). project.mjs
// domain-brain (alice report-df0677df) writes it: the same brain under a new name at once (a domain rename), another
// brain only after the operator's yes in a dialog that names the marker and the brain.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setDomainBrain } from '../scripts/project.mjs';

const brain = (dir) => { fs.mkdirSync(path.join(dir, 'topics'), { recursive: true }); fs.mkdirSync(path.join(dir, '.git')); };

test('domain-brain: a renamed brain at once, another brain only after the operator dialog', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-domain-brain-'));
  try {
    const marker = path.join(root, '.agentic-domain');
    const named = () => JSON.parse(fs.readFileSync(marker, 'utf8')).brain;
    brain(path.join(root, 'new-brain'));
    brain(path.join(root, 'other-brain'));
    fs.symlinkSync('new-brain', path.join(root, 'old-brain'));
    fs.writeFileSync(marker, JSON.stringify({ brain: 'old-brain' }));
    fs.mkdirSync(path.join(root, 'web'));
    fs.writeFileSync(path.join(root, 'web', '.workflow.json'), JSON.stringify({ brain: '../old-brain' }));

    const renamed = setDomainBrain(root, 'new-brain');
    assert.equal(renamed.same, true);
    assert.equal(named(), 'new-brain');
    assert.deepEqual(renamed.repos, [path.join(root, 'web', '.workflow.json')]);

    assert.throws(() => setDomainBrain(root, 'other-brain'), /Only the operator decides/);
    assert.throws(() => setDomainBrain(root, 'other-brain', { lifts: [{ text: 'Zmeniť brain domény na other-brain?\nZmeniť' }] }), /Only the operator decides/);
    assert.throws(() => setDomainBrain(root, '../other-brain'), /not a path/);
    assert.equal(named(), 'new-brain');
    setDomainBrain(root, 'other-brain', { lifts: [{ text: 'Zmeniť brain domény v .agentic-domain na other-brain?\nZmeniť' }] });
    assert.equal(named(), 'other-brain');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
