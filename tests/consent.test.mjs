// keep: guarded
// Consent from a dialog fails closed (operator 2026-12-31: the flow decides by no word, in any language): only a chosen
// option marked "✔" is a yes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approvedOptions, standingMarked } from '../scripts/consent.mjs';
import { withLift } from '../scripts/bypass.mjs';
import { renameGate } from '../scripts/thread-title.mjs';

const ask = (labels, extra = {}) => ({ question: 'Delete a.txt?', options: labels.map((label) => ({ label })), ...extra });

test('only a chosen marked option approves', () => {
  const q = ask(['✔ Delete', 'Keep']);
  assert.equal(approvedOptions(q, '✔ Delete').length, 1);
  for (const a of ['Keep', 'Delete', 'yes', 'Nein, nicht löschen', 'Zatiaľ nie', '✔ Delete, not yet', '']) assert.deepEqual(approvedOptions(q, a), [], a);
  assert.deepEqual(approvedOptions(ask(['✔ Delete', '✔ Keep']), '✔ Keep'), [], 'every option marked');
  assert.deepEqual(approvedOptions({ question: 'Delete?' }, '✔ Delete'), [], 'no options known');
  const multi = ask(['✔ A, B', '✔ C', 'None'], { multiSelect: true });
  assert.equal(approvedOptions(multi, '✔ A, B, ✔ C').length, 2);
  assert.deepEqual(approvedOptions(multi, '✔ C, None'), [], 'a refusing choice beside it');
  assert.deepEqual(approvedOptions(multi, '✔ C, but not A'), []);
  assert.equal(standingMarked('✔✔ Always'), true);
  assert.equal(standingMarked('✔ Once'), false);
  assert.deepEqual(withLift({}, q, 'Keep'), {});
  assert.equal(withLift({}, q, '✔ Delete').dialog_lifts.length, 1);
});

test('a rename needs an approval that names the title; regenerate_title never passes', () => {
  const gate = (action, kept) => renameGate('mcp__t3-code__t3_thread_update', { action, title: 'New' }, kept);
  const yes = [{ text: 'Rename "Old" to "New"?\n✔ Rename' }];
  assert.match(gate('rename', []), /never silent/);
  assert.equal(gate('rename', yes), null);
  assert.match(gate('regenerate_title', yes), /use action rename/);
});
