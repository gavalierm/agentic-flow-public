// keep: guarded
// A reply names the brain (operator 2026-12-22: "Tvoje odpovede som uložil do brainu." -> "chcem aby brain bol menovaný
// konkrétne"): a sentence with a bare "brain" gives the next turn a line; a named brain, code, a link target and the plural pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { vagueBrain } from '../hooks/stop.mjs';
import { formatWriteResult } from '../scripts/brain.mjs';

const names = () => ['acme-brain', 'Acme'];

test('Stop: a sentence with a bare "brain" is found; a named brain passes', () => {
  for (const s of ['Tvoje odpovede som uložil do brainu.', 'V braine o tom nie je nič.', 'Zapísal som to do brainu domény ([D-0001.md](/x/acme-brain/decisions/D-0001.md)).', 'Brain ani repo nemajú záznam.']) {
    assert.ok(vagueBrain(`Výsledok.\n\n${s}\n\n**Stav:** hotovo`, names), s);
  }
  for (const s of ['Odpovede som uložil do brainu acme-brain.', 'V braine Alice nie je nič.', 'Uložil som to do brainu domény Acme.', 'Spusti `save.mjs --brain "dôvod"`.', 'Pravidlo platí pre všetky brainy.', 'Second brain je pilot.', 'Pozri `.brain/` repa.', '> uložil som do brainu']) {
    assert.equal(vagueBrain(`Výsledok.\n\n${s}\n\n**Stav:** hotovo\n<!-- handover t\nnext: uložiť do brainu\n-->`, names), null, s);
  }
});

test('the write line of a brain names the brain', () => {
  assert.equal(formatWriteResult({ committed: true, sha: 'abc1234', brain: 'acme-brain', warnings: [] }, ['decisions/D-0001.md']), 'written: decisions/D-0001.md (acme-brain abc1234)');
});
