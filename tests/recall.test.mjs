// keep: guarded
// The check of a save and the scout (policy recall, operator 2026-12-20). The risks: a check that fails must never stop a
// save (the knowledge is lost); a conflict found names its record and stays open in find until one of the records changes;
// the scout reaches only the main agent, in its own turn, once (content in the context, P-023 f).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './helpers.mjs';
import { patchThreadState, readThreadState } from '../scripts/config.mjs';
import { writeJson } from '../scripts/util.mjs';
import { takeScout, readyFile } from '../scripts/scout.mjs';

/** The recall policy of the brain, committed as brain.mjs policy would. */
function recallPolicy(fx, recall) {
  const file = path.join(fx.brain, 'policy.json');
  const cur = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  fs.writeFileSync(file, `${JSON.stringify({ ...cur, recall })}\n`);
  fx.git(fx.brain, 'add', 'policy.json');
  fx.git(fx.brain, 'commit', '-q', '--no-verify', '-m', 'test: recall policy');
}

// The model of the test: the list step names every record, the reading step finds the first part of the record "editor".
const MODEL = `const j = JSON.parse(require('fs').readFileSync(0, 'utf8'));
if (/Give the new record/.test(j.system)) console.log(JSON.stringify({ records: Array.from({ length: 30 }, (_, i) => i + 1), queries: [], labels: ['editor', 'meno'] }));
else { const m = /## (\\d+) \\|[^\\n]*\\| editor\\n/.exec(j.input); console.log(JSON.stringify({ findings: m ? [{ part: m[1] + '.1', relation: 'conflict', why: 'iné meno editora' }] : [] })); }`;

test('check: a failing model never stops the save; a conflict is printed and stays open until a record changes', () => {
  const fx = setup();
  try {
    assert.equal(fx.run('save.mjs', ['memory', 'tool', 'editor', '--content', 'Editor sa volá Anna.']).status, 0);
    recallPolicy(fx, { check: true });
    let r = fx.run('save.mjs', ['memory', 'tool', 'writer', '--content', 'Editor sa volá Beta.'], { env: { WORKFLOW_RECALL_CMD: 'echo broken; exit 3' } });
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /saved without the comparison/);
    assert.match(fx.read('memory/tool-writer.md'), /Beta/);
    const model = path.join(fx.root, 'model.cjs');
    fs.writeFileSync(model, MODEL);
    r = fx.run('save.mjs', ['memory', 'tool', 'writer', '--content', 'Editor sa volá Cyril.'], { env: { WORKFLOW_RECALL_CMD: `node ${model}` } });
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /check: the new memory against the valid records \(1\):\n- conflict: tool-editor \(memory.*memory\/tool-editor\.md\): "Editor sa volá Anna\.": iné meno editora/);
    assert.match(fx.run('find.mjs', ['editor']).out, /open conflict \(conflict\): memory\/tool-writer\.md <> memory\/tool-editor\.md/);
    assert.ok(JSON.parse(fx.read('local/labels.json')) && Object.values(JSON.parse(fx.read('local/labels.json'))).some((l) => l.includes('meno')), 'the labels of the new record');
    // The other record changes: the conflict is no longer known.
    recallPolicy(fx, { check: false });
    assert.equal(fx.run('save.mjs', ['memory', 'tool', 'editor', '--content', 'Editor sa volá Cyril.']).status, 0);
    assert.doesNotMatch(fx.run('find.mjs', ['editor']).out, /open conflict/);
  } finally { fx.cleanup(); }
});

test('scout: given once, only to the main agent, only in its own turn', () => {
  const fx = setup();
  try {
    const ctx = { brainDir: fx.brain, thread: 'a1', policy: { recall: { scout: 'on' } } };
    patchThreadState(fx.brain, 'a1', { turn_started_at: 'T2' });
    const ready = (at) => writeJson(readyFile(fx.brain, 'a1'), { started_at: at, text: 'scout: x', keys: ['k1'] });
    ready('T1');
    assert.equal(takeScout(ctx, {}), null, 'a scout of an older turn is dropped');
    assert.ok(!fs.existsSync(readyFile(fx.brain, 'a1')));
    ready('T2');
    assert.equal(takeScout(ctx, { agent_id: 'w1', agent_type: 'Explore' }), null, 'a worker never gets it');
    assert.equal(takeScout(ctx, {}), 'scout: x');
    assert.equal(takeScout(ctx, {}), null, 'once');
    assert.deepEqual(readThreadState(fx.brain, 'a1').scout_given, ['k1']);
    assert.equal(takeScout({ ...ctx, policy: {} }, {}), null, 'off by default');
  } finally { fx.cleanup(); }
});
