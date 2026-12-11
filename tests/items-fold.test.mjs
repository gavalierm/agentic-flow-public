// keep: guarded
// Fold of the items for the operator (operator 2026-11-28, the default since 2026-12-03): a reply carries the line
// "Úlohy: (N), Otázky: (N)" instead of the items the operator already saw. The risk it guards: a question added under the fold must still
// reach the operator once in full (else it is never answered), and the Stop check must not refuse a correct folded reply.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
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

test('the fold is the default: an item goes once in full, then the counts line stands for it; "ukáž" shows all once', () => {
  const fx = setup();
  try {
    const stop = (msg) => fx.hook('stop.mjs', { stop_hook_active: false, last_assistant_message: msg, raw: true }).json;
    const prompt = (text) => fx.hook('user-prompt-submit.mjs', { prompt: text }).context;
    assert.equal(fx.run('topic.mjs', ['create', 'alpha', '--subject', 'Alpha', '--class', 'discussion']).status, 0);
    const save = (questions) => assert.equal(fx.run('save.mjs', ['handover', 'alpha', '--task', 'Sieť', '--done', 'porty', '--next', '', '--files', '', '--questions', questions, '--tasks', 'Zapoj LV1']).status, 0);
    save('Prvá?');
    const full = 'Hotovo.\n\n**Otázky na operátora:**\n1. Prvá?\n\n**Úlohy pre operátora:**\n1. Zapoj LV1\n\n**Stav:** otázka';

    // Operator 2026-12-03: no command is needed. The first reply carries every item in full (no line), the next ones the line.
    assert.match(prompt('pokračuj v audite'), /items for the operator are folded .*now 1 question\(s\), 1 task\(s\)/);
    assert.equal(stop(full).decision, undefined);
    assert.match(stop(full).reason, /are folded in this thread/);
    assert.equal(stop('Ďalej.\n\nÚlohy: (1), Otázky: (1)\n\n**Stav:** otázka').decision, undefined);

    // A question added under the fold: the line alone hides it, so it is refused; in full once, then folded.
    save('Prvá?; Druhá?');
    assert.match(prompt('pokračuj v audite'), /Úlohy: \(1\), Otázky: \(2\)/);
    const hidden = stop('Audit.\n\nÚlohy: (1), Otázky: (2)\n\n**Stav:** otázka');
    assert.match(hidden.reason, /1 under \*\*Otázky na operátora:\*\* \("Druhá\?"\)/);
    assert.equal(stop('Audit.\n\n**Otázky na operátora:**\n1. Druhá?\n\nÚlohy: (1), Otázky: (2)\n\n**Stav:** otázka').decision, undefined);
    assert.equal(stop('Ďalej.\n\nÚlohy: (1), Otázky: (2)\n\n**Stav:** otázka').decision, undefined);
    assert.equal(stop('Ďalej.\n\n**Stav:** otázka').decision, undefined, 'a missing line stands only for seen items: no block');

    // "ukáž otázky": every item in full once more, then the fold goes on.
    // The line is first and names every item: a reply read "unfold" as "more detail of the state" (operator 2026-12-06).
    assert.match(prompt('ukáž otázky'), /^the operator asks to see the items .*1\. "Prvá\?" 2\. "Druhá\?".*1\. "Zapoj LV1"\), no line with counts/m);
    assert.match(stop('Ďalej.\n\nÚlohy: (1), Otázky: (2)\n\n**Stav:** otázka').reason, /2 under \*\*Otázky na operátora:\*\*/);
    assert.equal(stop('Tu sú.\n\n**Otázky na operátora:**\n1. Prvá?\n2. Druhá?\n\n**Úlohy pre operátora:**\n1. Zapoj LV1\n\n**Stav:** otázka').decision, undefined);
    assert.equal(stop('Ďalej.\n\nÚlohy: (1), Otázky: (2)\n\n**Stav:** otázka').decision, undefined);

    // Operator 2026-12-06: the reply after a block counts as seen when it has the form. It did not, so the next reply
    // (the line alone) was blocked again, turn after turn.
    // save handover names the end of the reply by the facts, so the agent writes it right the first time.
    const saved = fx.run('save.mjs', ['handover', 'alpha', '--questions', 'Prvá?; Druhá?; Tretia?']);
    assert.match(saved.stdout, /the reply of this turn ends, by the facts now: \*\*Otázky na operátora:\*\* with 1 numbered item\(s\) in full \("Tretia\?"\); then the line "Úlohy: \(1\), Otázky: \(3\)" .*; then "\*\*Stav:\*\* otázka"/);
    prompt('pokračuj');
    assert.match(stop('Audit.\n\nÚlohy: (1), Otázky: (3)\n\n**Stav:** otázka').reason, /"Tretia\?"/);
    fx.hook('stop.mjs', { stop_hook_active: true, last_assistant_message: 'Audit.\n\n**Otázky na operátora:**\n1. Tretia?\n\nÚlohy: (1), Otázky: (3)\n\n**Stav:** otázka', raw: true });
    prompt('ďalej');
    assert.equal(stop('Ďalej.\n\nÚlohy: (1), Otázky: (3)\n\n**Stav:** otázka').decision, undefined);
    // The reply of a bell turn is seen when the operator writes next; until then its items stay in full.
    save('Prvá?; Druhá?; Tretia?; Štvrtá?');
    prompt('undelivered m-9');
    const bell = 'Pošta.\n\n**Otázky na operátora:**\n1. Štvrtá?\n\nÚlohy: (1), Otázky: (4)\n\n**Stav:** otázka';
    assert.equal(stop(bell).decision, undefined);
    assert.equal(stop(bell).decision, undefined, 'a second bell turn still carries it in full');
    assert.equal(stop(bell.replace('Otázky: (4)', 'Otázky: (3)')).decision, undefined, 'the line may count only the folded items');
    prompt('ďalej');
    assert.equal(stop('Ďalej.\n\nÚlohy: (1), Otázky: (4)\n\n**Stav:** otázka').decision, undefined);

    // A brain that turns the default off: "rozbaľ" brings the blocks back for good.
    fs.writeFileSync(path.join(fx.brain, 'policy.json'), JSON.stringify({ prompt: { fold_default: false } }));
    assert.match(prompt('rozbaľ'), /unfolds the items/);
    assert.match(stop('Ďalej.\n\nÚlohy: (1), Otázky: (2)\n\n**Stav:** otázka').reason, /do not match the handover/);
  } finally { fx.cleanup(); }
});
