// keep: guarded
// Consent from a dialog fails closed (operator 2026-12-31: the flow decides by no word, in any language): only a chosen
// option the call names in metadata.source is a yes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { approvedOptions, withConsent, consentGaps } from '../scripts/consent.mjs';
import { withLift } from '../scripts/bypass.mjs';
import { renameGate } from '../scripts/thread-title.mjs';

const ask = (labels, source, extra = {}) => withConsent([{ question: 'Delete a.txt?', options: labels.map((label) => ({ label })), ...extra }], source)[0];

test('only a chosen option named as consent approves', () => {
  const q = ask(['Delete (Recommended)', 'Keep'], 'consent: Delete');
  assert.equal(approvedOptions(q, 'Delete (Recommended)').length, 1);
  for (const a of ['Keep', 'yes', 'Nein, nicht löschen', 'Zatiaľ nie', 'Delete, not yet', '']) assert.deepEqual(approvedOptions(q, a), [], a);
  assert.deepEqual(approvedOptions(ask(['Delete', 'Keep'], 'consent: Delete | Keep'), 'Keep'), [], 'every option named');
  for (const source of [undefined, 'Delete', 'consent:', 'consent: Remove']) assert.deepEqual(approvedOptions(ask(['Delete', 'Keep'], source), 'Delete'), [], String(source));
  assert.deepEqual(approvedOptions({ question: 'Delete?' }, 'Delete'), [], 'no options known');
  const multi = ask(['A, B', 'C', 'None'], 'consent: A, B | C', { multiSelect: true });
  assert.equal(approvedOptions(multi, 'A, B, C').length, 2);
  assert.deepEqual(approvedOptions(multi, 'C, None'), [], 'a refusing choice beside it');
  assert.deepEqual(approvedOptions(multi, 'C, but not A'), []);
  assert.equal(approvedOptions(ask(['Always', 'No'], 'consent-always: Always'), 'Always')[0].consent, 'always');
  assert.equal(approvedOptions(q, 'Delete (Recommended)')[0].consent, 'once');
  assert.deepEqual(withLift({}, q, 'Keep'), {});
  assert.equal(withLift({}, q, 'Delete (Recommended)').dialog_lifts.length, 1);
});

test('a dialog whose consent cannot be read is refused before the operator sees it', () => {
  const gaps = (labels, source) => consentGaps({ questions: labels.map((l) => ({ question: 'Q?', options: l.map((label) => ({ label })) })), metadata: { source } }).length;
  assert.deepEqual([gaps([['Yes', 'No']]), gaps([['Yes (Recommended)', 'No']], 'consent: Yes')], [0, 0]);
  assert.deepEqual([gaps([['✔ Yes', 'No']]), gaps([['Yes', 'No']], 'consent: Sure'), gaps([['Yes', 'No'], ['Yes', 'No']], 'consent: Yes'), gaps([['Yes', 'No']], 'consent: Yes | No')], [1, 1, 1, 1]);
});

test('a rename needs an approval that names the title; regenerate_title never passes', () => {
  const gate = (action, kept) => renameGate('mcp__t3-code__t3_thread_update', { action, title: 'New' }, kept);
  const yes = [{ text: 'Rename "Old" to "New"?\nRename' }];
  assert.match(gate('rename', []), /never silent/);
  assert.equal(gate('rename', yes), null);
  assert.match(gate('regenerate_title', yes), /use action rename/);
});
