// keep: guarded
// Fold of the items for the operator (operator 2026-11-28): after „foldni“ a reply carries the line
// "Úlohy: (N), Otázky: (N)" instead of the two blocks. The risk it guards: a question added under the fold must still
// reach the operator once in full (else it is never answered), and the Stop check must not refuse a correct folded reply.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setup } from './helpers.mjs';
import { foldCommand } from '../hooks/user-prompt-submit.mjs';

const policy = JSON.parse(fs.readFileSync(new URL('../policy/policy.json', import.meta.url), 'utf8'));

test('the fold command is the whole message or names the items; a task with the same verb is none', () => {
  assert.deepEqual(foldCommand('Skry', policy), { cmd: 'fold', bare: true });
  assert.deepEqual(foldCommand('schovaj otázky a úlohy', policy), { cmd: 'fold', bare: true });
  assert.deepEqual(foldCommand('Schovaj tie otázky, lebo sa to nedá čítať', policy), { cmd: 'fold', bare: false });
  assert.deepEqual(foldCommand('rozbaľ', policy), { cmd: 'unfold', bare: true });
  assert.equal(foldCommand('skry ten panel v UI', policy), null);
  assert.equal(foldCommand('ukáž mi výsledok', policy), null);
});

test('folded: the counts line replaces the blocks, a new question goes once in full, unfold brings the blocks back', () => {
  const fx = setup();
  try {
    const stop = (msg) => fx.hook('stop.mjs', { stop_hook_active: false, last_assistant_message: msg, raw: true }).json;
    assert.equal(fx.run('topic.mjs', ['create', 'alpha', '--subject', 'Alpha', '--class', 'discussion']).status, 0);
    const save = (questions) => assert.equal(fx.run('save.mjs', ['handover', 'alpha', '--task', 'Sieť', '--done', 'porty', '--next', '', '--files', '', '--questions', questions, '--tasks', 'Zapoj LV1']).status, 0);
    save('Prvá?');

    const on = fx.hook('user-prompt-submit.mjs', { prompt: 'foldni' }).context;
    assert.match(on, /folds the items/);
    assert.match(on, /Úlohy: \(1\), Otázky: \(1\)/);
    assert.match(stop('Hotovo.\n\n**Otázky na operátora:**\n1. Prvá?\n\n**Úlohy pre operátora:**\n1. Zapoj LV1\n\n**Stav:** otázka').reason, /folded the items/);
    assert.equal(stop('Zbalené.\n\nÚlohy: (1), Otázky: (1)\n\n**Stav:** otázka').decision, undefined);

    // A question added under the fold: the line alone hides it, so it is refused; in full once, then folded.
    save('Prvá?; Druhá?');
    assert.match(fx.hook('user-prompt-submit.mjs', { prompt: 'pokračuj v audite' }).context, /Úlohy: \(1\), Otázky: \(2\)/);
    const hidden = stop('Audit.\n\nÚlohy: (1), Otázky: (2)\n\n**Stav:** otázka');
    assert.match(hidden.reason, /1 under \*\*Otázky na operátora:\*\* \("Druhá\?"\)/);
    assert.equal(stop('Audit.\n\n**Otázky na operátora:**\n1. Druhá?\n\nÚlohy: (1), Otázky: (2)\n\n**Stav:** otázka').decision, undefined);
    assert.equal(stop('Ďalej.\n\nÚlohy: (1), Otázky: (2)\n\n**Stav:** otázka').decision, undefined);

    assert.match(fx.hook('user-prompt-submit.mjs', { prompt: 'rozbaľ' }).context, /unfolds the items/);
    assert.match(stop('Ďalej.\n\nÚlohy: (1), Otázky: (2)\n\n**Stav:** otázka').reason, /do not match the handover/);
  } finally { fx.cleanup(); }
});
