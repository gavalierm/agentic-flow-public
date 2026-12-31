// keep: core
// The handover rides in the final reply (operator 2026-12-06: one model call ends a turn, not save handover and then the
// reply). The risk it guards: the Stop hook writes the handover, so a block it misreads loses or overwrites the topic's
// state; a line it cannot place is left out with nothing guessed, and the reply's items must not wipe items the operator saw.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './helpers.mjs';
import { topicRel } from '../scripts/topic.mjs';
import { handoverQuestions, handoverNextStep, renderHandover } from '../scripts/brain-checks.mjs';
import { parseReply } from '../scripts/protocol.mjs';
import { replyHandovers, addTurnHandover } from '../hooks/stop.mjs';
import { readThreadState } from '../scripts/config.mjs';

test('the Stop hook writes the hidden handover block and the reply items, leaves out a line it cannot place', () => {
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

    // A bad key: left out, nothing written (the next step stays empty, Hotové unchanged), the turn is not stopped
    // (operator 2026-12-13: the hook is only a safety net); the next turn shows what was not written.
    const before = handover();
    assert.equal(stop('Ďalej.\n\n<!-- handover alpha\nnxt: krok 2\n-->\n**Stav:** čakám (na pokračovanie)').decision, undefined);
    assert.equal(handover(), before);
    assert.match(prompt(fx, 'pokračuj'), /not written in full: alpha: unknown key "nxt"/);

    // A question in the reply that the handover lacks is written to it (no COUNT refusal); the state check sees it.
    prompt(fx, 'pokračuj');
    assert.equal(stop('Audit.\n\n**Otázky na operátora:**\n1. Mám to nasadiť?\n\n**Stav:** otázka').decision, undefined);
    assert.deepEqual(handoverQuestions(handover()), ['Mám to nasadiť?']);

    // The reply names only the item it adds (operator 2026-12-11): it is saved after the saved one. The line of the turn
    // links the section of the questions in the handover file.
    const link = /Otázky: 1, Úlohy: 0 \(\[handover alpha\]\((\/[^)]+handover\.md):(\d+)\)\)/.exec(prompt(fx, 'pokračuj'));
    assert.ok(link, 'the line with the link');
    assert.equal(fx.read(link[1], '/').split('\n')[Number(link[2]) - 1], '## Otvorené otázky');
    assert.equal(stop('Ďalej.\n\n**Otázky na operátora:**\n1. A čo DNS?\n\nOtázky: 2, Úlohy: 0\n\n**Stav:** otázka').decision, undefined);
    assert.deepEqual(handoverQuestions(handover()), ['Mám to nasadiť?', 'A čo DNS?']);
    // A turn of the mail hides the earlier reply: the agent is told to write the open questions again (operator 2026-12-28).
    assert.match(prompt(fx, 'turn interrupted, continue from handover'), /these open questions of the handover again, in full.*1\. Mám to nasadiť\? 2\. A čo DNS\?/);
    assert.doesNotMatch(prompt(fx, 'pokračuj'), /open questions of the handover again/);
    // A reply without the blocks, or with an item saved already, removes and doubles nothing: v2.0.135 emptied the
    // questions the operator never saw when the reply had the state line alone.
    prompt(fx, 'pokračuj');
    // report-445ba694 (2026-12-12): a reply that ends otázka shows the item it waits on; the refusal removes nothing either.
    assert.match(stop('Stav je taký.\n\n**Stav:** otázka').reason, /without the item it waits on/);
    assert.equal(stop('Tu.\n\n**Otázky na operátora:**\n1. Mám to nasadiť?\n\n**Stav:** otázka').decision, undefined);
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

test('a placeholder is no next step: no continuation wakes a thread that has nothing to do (operator 2026-12-13)', () => {
  // A project brain 2026-12-13 16:46: next "(žiadny; čaká na voľbu C/A)" gave two steps and two wakes; 17:54 "(prázdne)".
  for (const next of ['(žiadny; čaká na voľbu C/A)', '(prázdne)', 'žiadny – čaká na operátora', 'Žiadny ďalší krok.', '-'])
    assert.deepEqual(handoverNextStep(renderHandover({ task: 't', next })), [], next);
  for (const next of ['Žiadne zmeny v X, iba overiť Y', 'nasadiť (žiadny refaktor)'])
    assert.equal(handoverNextStep(renderHandover({ task: 't', next })).length, 1, next);
});

// Operator 2026-12-13: "hook je len poistka, nechceme by hook zastavoval a robil re-fire agenta pre jeho zly zapis" (22 blocks
// of 8 days re-ran an agent for its block). The risks: a block read wrong loses the rest of the handover, a wait wakes the
// thread with nothing to do, a filter that drops a real step stalls the work.
test('a block written wrong never stops the turn: section names are keys, a step of mode discussion is left out, a wait never continues', () => {
  const fx = setup();
  try {
    const stop = (msg) => fx.hook('stop.mjs', { last_assistant_message: msg, raw: true }).json;
    const handover = () => fx.read(topicRel(fx.brain, 'alpha', 'handover'));
    const lastNext = () => readThreadState(fx.brain, fx.thread).last_close?.next ?? null;
    assert.equal(fx.run('topic.mjs', ['create', 'alpha', '--subject', 'Alpha', '--class', 'code']).status, 0);
    assert.equal(fx.run('save.mjs', ['handover', 'alpha', '--task', 'Sieť', '--done', 'porty', '--next', 'krok 1']).status, 0);
    // The section names and the topic in brackets (skill save showed `[<topic>]`).
    prompt(fx, 'pokračuj');
    assert.equal(stop('Hotovo.\n\n<!-- handover\n[alpha]\nHotové: zmena X\nĎalší krok:\n-->\n**Stav:** hotovo').decision, undefined);
    assert.match(handover(), /- porty\n- zmena X/);
    assert.deepEqual(handoverNextStep(handover()), []);
    // Mode discussion: the step is left out, the rest is written.
    assert.equal(fx.run('topic.mjs', ['mode', 'alpha', 'discussion']).status, 0);
    prompt(fx, 'pokračuj');
    assert.equal(stop('Bod A.\n\n<!-- handover alpha\ndone: bod A\nnext: nájsť regulátor\n-->\n**Stav:** čakám (na pokračovanie)').decision, undefined);
    assert.match(handover(), /- bod A/);
    assert.deepEqual(handoverNextStep(handover()), []);
    assert.match(prompt(fx, 'pokračuj'), /next "nájsť regulátor" left out: topic alpha is in mode discussion/);
    assert.equal(fx.run('topic.mjs', ['mode', 'alpha', 'off']).status, 0);
    // A wait is written and counts for the state; the continuation skips it. An action continues.
    prompt(fx, 'pokračuj');
    assert.equal(stop('Ďalej.\n\n<!-- handover alpha\nnext: (čaká na komentár operátora k živej stránke)\n-->\n**Stav:** čakám (na komentár)').decision, undefined);
    assert.equal(handoverNextStep(handover()).length, 1);
    assert.equal(lastNext(), null);
    prompt(fx, 'pokračuj');
    assert.equal(stop('Ďalej.\n\n<!-- handover alpha\nnext: nasadiť po builde\n-->\n**Stav:** čakám (na pokračovanie)').decision, undefined);
    assert.equal(lastNext(), 'nasadiť po builde');
  } finally { fx.cleanup(); }
});

// report-1a714533 (2026-12-31): the result of a topic was lost without a word in a thread with one turn: the block stood in
// the message before the last tool call, one wrong decision reference refused the whole write, or there was no block.
test('the result of a turn reaches the handover: a block before the last message, a wrong reference, no block at all', () => {
  const fx = setup();
  try {
    assert.equal(fx.run('topic.mjs', ['create', 'alpha', '--subject', 'Alpha', '--class', 'code']).status, 0);
    const handover = () => fx.read(topicRel(fx.brain, 'alpha', 'handover'));
    const transcript = path.join(fx.root, 'turn.jsonl');
    const stop = (...texts) => {
      fs.writeFileSync(transcript, texts.map((text) => JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } })).join('\n'));
      return fx.hook('stop.mjs', { stop_hook_active: false, last_assistant_message: texts.at(-1), transcript_path: transcript, raw: true }).json;
    };
    assert.equal(stop('Zlúčené.\n\n<!-- handover alpha\ndone: zmena X\n-->\n**Stav:** hotovo', 'Vlákno sa uzavrie.').decision, undefined);
    assert.match(handover(), /## Hotové\n- zmena X\n/);
    stop('Ďalej.\n\n<!-- handover alpha\ndone: zmena Y podľa D-9999\n-->\n**Stav:** hotovo');
    assert.match(handover(), /- zmena X\n- zmena Y podľa D-9999\n/);
    assert.match(prompt(fx, 'pokračuj'), /D-9999/);
  } finally { fx.cleanup(); }

  const added = (holder, handover, texts, alarm = false) => { const c = { writes: new Map() }; addTurnHandover(c, [{ id: 'alpha', holder, handover }], texts, { alarm }); return c.writes.get('alpha'); };
  const empty = renderHandover({});
  const report = 'web / alpha\n\nKalendár je po slovensky a nasadený.\n\n- detail\n\n**Stav:** hotovo';
  assert.deepEqual(added({ assigned_by: 'x' }, empty, [report, 'Koniec.']), { done: ['Kalendár je po slovensky a nasadený.'] });
  // Never over a handover that has something, a topic nobody assigned, a wait or a question.
  assert.equal(added({ assigned_by: 'x' }, renderHandover({ done: 'a' }), [report]), undefined);
  assert.equal(added({}, empty, [report]), undefined);
  assert.equal(added({ assigned_by: 'x' }, empty, [report], true), undefined);
  assert.equal(added({ assigned_by: 'x' }, empty, ['Čo ďalej?\n\n**Stav:** otázka']), undefined);
});
