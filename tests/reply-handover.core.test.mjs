// keep: core
// The handover rides in the final reply (operator 2026-12-06: one model call ends a turn, not save handover and then the
// reply). The risk it guards: the Stop hook writes the handover, so a block it misreads loses or overwrites the topic's
// state; a bad block must be refused with nothing written, and the reply's items must not wipe items the operator saw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.mjs';
import { topicRel } from '../scripts/topic.mjs';
import { handoverQuestions, handoverNextStep } from '../scripts/brain-checks.mjs';
import { parseReply } from '../scripts/protocol.mjs';
import { replyHandovers } from '../hooks/stop.mjs';

test('the Stop hook writes the hidden handover block and the reply items, refuses a bad block with nothing written', () => {
  const fx = setup();
  try {
    const stop = (msg, active = false) => fx.hook('stop.mjs', { stop_hook_active: active, last_assistant_message: msg, raw: true }).json;
    assert.equal(fx.run('topic.mjs', ['create', 'alpha', '--subject', 'Alpha', '--class', 'code']).status, 0);
    const handover = () => fx.read(topicRel(fx.brain, 'alpha', 'handover'));
    assert.equal(fx.run('save.mjs', ['handover', 'alpha', '--task', 'Sieť', '--done', 'porty', '--next', 'krok 1', '--files', '', '--questions', '', '--tasks', '']).status, 0);

    // One call: the block names no topic (the thread holds one), the next step is emptied, Hotové gets an item.
    assert.equal(stop('Hotovo.\n\n<!-- handover\ndone: zmena X\nnext:\n-->\n**Stav:** hotovo').decision, undefined);
    assert.match(handover(), /- porty\n- zmena X/);
    assert.equal((handoverNextStep(handover()) || []).length, 0);

    // A bad key: refused, nothing written (the next step stays empty, Hotové unchanged).
    const before = handover();
    const bad = stop('Ďalej.\n\n<!-- handover alpha\nnxt: krok 2\n-->\n**Stav:** čakám (na pokračovanie)');
    assert.match(bad.reason, /handover of the reply was not written: alpha: unknown key "nxt"/);
    assert.equal(handover(), before);

    // A question in the reply that the handover lacks is written to it (no COUNT refusal); the state check sees it.
    prompt(fx, 'pokračuj');
    assert.equal(stop('Audit.\n\n**Otázky na operátora:**\n1. Mám to nasadiť?\n\n**Stav:** otázka').decision, undefined);
    assert.deepEqual(handoverQuestions(handover()), ['Mám to nasadiť?']);

    // Folded: the line alone keeps the seen question; a reply that drops it without counting it is not taken as content.
    prompt(fx, 'pokračuj');
    assert.equal(stop('Ďalej.\n\nÚlohy: (0), Otázky: (1)\n\n**Stav:** otázka').decision, undefined);
    assert.deepEqual(handoverQuestions(handover()), ['Mám to nasadiť?']);
    // A new question under the fold, counted by the line: added after the seen one.
    prompt(fx, 'pokračuj');
    assert.equal(stop('Ďalej.\n\n**Otázky na operátora:**\n1. A čo DNS?\n\nÚlohy: (0), Otázky: (2)\n\n**Stav:** otázka').decision, undefined);
    assert.deepEqual(handoverQuestions(handover()), ['Mám to nasadiť?', 'A čo DNS?']);
    // The line counts fewer than seen + said: no write, the fold check refuses as before.
    prompt(fx, 'pokračuj');
    assert.match(stop('Ďalej.\n\n**Otázky na operátora:**\n1. Iná?\n\nÚlohy: (0), Otázky: (2)\n\n**Stav:** otázka').reason, /folded in this thread/);
    assert.deepEqual(handoverQuestions(handover()), ['Mám to nasadiť?', 'A čo DNS?']);
    // Nothing seen (the show command, a new thread): a reply without the blocks, or with fewer items, removes nothing.
    // v2.0.135 emptied the questions the operator never saw when the reply had the state line alone.
    prompt(fx, 'unfold');
    assert.equal(stop('Stav je taký.\n\n**Stav:** otázka').decision, 'block');
    assert.equal(stop('Tu.\n\n**Otázky na operátora:**\n1. Mám to nasadiť?\n\n**Stav:** otázka').decision, 'block');
    assert.deepEqual(handoverQuestions(handover()), ['Mám to nasadiť?', 'A čo DNS?']);
  } finally { fx.cleanup(); }
});

// report-f9d14bac: a thread with several topics; the block without a name goes to the topic of the first line, never to a guess.
test('a block without a name takes the topic the first line of the reply names, only when the thread holds it', () => {
  const held = [{ id: 'alpha' }, { id: 'beta' }];
  const block = '\n\n<!-- handover\nnext: žiadne\n-->\n**Stav:** hotovo';
  assert.deepEqual([...replyHandovers(parseReply(`projekt / beta\n\nHotovo.${block}`), held).writes.keys()], ['beta']);
  assert.match(replyHandovers(parseReply(`Hotovo.${block}`), held).error[0], /holds alpha, beta: name the topic/);
  assert.match(replyHandovers(parseReply(`projekt / gama\n\nHotovo.${block}`), held).error[0], /name the topic/);
});

function prompt(fx, text) { return fx.hook('user-prompt-submit.mjs', { prompt: text }).context; }
