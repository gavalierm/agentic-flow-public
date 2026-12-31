// keep: guarded
// Operator stamp (operator 2026-12-09): a message whose whole text the sender's operator approved in a dialog is an
// instruction of an operator for the recipient (P-047). comms send --stamp sends it only after such a dialog of the
// session transcript (the text in the preview of the chosen option, an approving option chosen); the recipient of the
// same brain sees it as an instruction, and the stamp counts as the operator's answer of its turn (locks, P-018 lifts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup, startComms, commsClient, cleanEnv } from './helpers.mjs';
import { machineName } from '../scripts/config.mjs';
import { dialogApproval, handStamp } from '../scripts/bypass.mjs';
import { trustedStamp } from '../scripts/comms.mjs';

const skipMail = commsClient() ? false : 'agentic-comms not found next to the plugin (AGENTIC_COMMS_DIR)';
const TEXT = 'Vyrieš konflikt v braine sám a pokračuj v práci.';
// The call of the dialog names the consent (metadata.source); its result, a line later, does not hold it.
const dialog = (answer, preview = TEXT, question = 'Poslať správu s pečiatkou?') => `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'AskUserQuestion', input: { metadata: { source: answer === 'Vždy' ? 'consent-always: Vždy' : 'consent: Áno, pošli' } } }] } })}\n${JSON.stringify({
  type: 'user', timestamp: '2026-12-09T09:00:00.000Z',
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'answered' }] },
  toolUseResult: { questions: [{ question, header: 'Pečiatka', multiSelect: false, options: [{ label: 'Áno, pošli', description: 'pošle text', preview }, { label: 'Vždy', description: 'pošle vždy', preview }, { label: 'Nie', description: 'nepošle', preview }] }], answers: { [question]: answer } },
})}`;

test('the stamp: only a dialog whose chosen option shows the whole text; the recipient takes it as the operator\'s answer', { skip: skipMail }, async () => {
  const fx = setup({ second: true });
  const cfg = path.join(fx.root, 'claude');
  const transcript = path.join(cfg, 'projects', 'p', 'sid-1.jsonl');
  fs.mkdirSync(path.dirname(transcript), { recursive: true });
  const env = { CLAUDE_CONFIG_DIR: cfg, CLAUDE_CODE_SESSION_ID: 'sid-1' };
  const comms = await startComms(fx, { senders: ['alice', 'bob'], brains: [[fx.project, fx.brain, 'alice'], [fx.projectB, fx.brainB, 'bob']] });
  try {
    // The sender's dialog: "no" chosen, the text only in the question, or no dialog at all: nothing is stamped.
    fs.writeFileSync(transcript, `${dialog('Nie')}\n${dialog('Áno, pošli', 'iný text', `Poslať? ${TEXT}`)}\n`);
    assert.equal(dialogApproval(transcript, TEXT), null);
    // Fail closed: a "no" that itself shows the text, in any language, and a typed answer approve nothing.
    for (const no of ['Nie', 'Nein, nicht senden', 'Áno']) { fs.writeFileSync(transcript, `${dialog('Áno, pošli')}\n${dialog(no)}\n`); assert.equal(dialogApproval(transcript, TEXT), null, no); }
    const tc = fx.run('topic.mjs', ['create', 'alpha', '--subject', 'Alpha', '--class', 'discussion']);
    assert.equal(tc.status, 0, tc.out);
    const send = () => fx.runB('comms.mjs', ['send', '--level', 'steer', '--to', 'project/alpha', '--text', TEXT, '--stamp'], { env });
    const refused = send();
    assert.notEqual(refused.status, 0);
    assert.match(refused.out, /--stamp refused: no answered dialog/);
    fs.appendFileSync(transcript, `${dialog('Áno, pošli')}\n`);
    const s = send();
    assert.equal(s.status, 0, s.out);
    const id = /sent (\S+) \(steer\)/.exec(s.stdout)[1];
    // The recipient (the same brain on another machine): the bell line and the body say instruction of an operator.
    const ctx = fx.hook('user-prompt-submit.mjs', { prompt: 'you have mail in topic alpha' }).context;
    assert.match(ctx, new RegExp(`${id} steer \\(operator-approved: instruction\\)`), ctx);
    const got = fx.run('comms.mjs', ['receive', '--id', id]);
    assert.equal(got.status, 0, got.out);
    assert.match(got.stdout, /--- body \(instruction of an operator: the operator of .+ approved this whole text in a dialog/);
    const st = JSON.parse(fs.readFileSync(path.join(fx.brain, 'local', 'threads', `${fx.thread}.json`), 'utf8'));
    assert.equal(st.turn_source, 'wake');
    assert.ok(st.stamp_at >= st.turn_started_at, JSON.stringify(st));
    assert.ok(st.dialog_lifts.some((l) => l.text.includes(TEXT)), 'the targets the text names are open (P-018)');
    assert.deepEqual(st.stamped.map((m) => [m.id, m.by, m.text]), [[id, machineName(cleanEnv()), TEXT]], 'the proof of a yes of the approver of skills (skill-approval.mjs)');
    // A stamp of another brain stays data; a stamp written by hand never reaches the client.
    assert.equal(trustedStamp({ stamp: { maintainer: false }, from_brain: 'other' }, 'mine'), false);
    assert.equal(trustedStamp({ stamp: { maintainer: true }, from_brain: 'other' }, 'mine'), true);
    assert.match(handStamp(`node comms/bin/comms.mjs send --to-thread x --stamp '{"by":"x"}'`), /written by hand is refused/);
    assert.equal(handStamp('node bin/comms.mjs send --stamp --text "a"'), null);
  } finally { await comms.stop(); fx.cleanup(); }
});

test('a standing approval (operator 2026-12-22): a dialog with a consent-always option stamps every later send of this exact text to this recipient', { skip: skipMail }, async () => {
  const fx = setup({ second: true });
  const cfg = path.join(fx.root, 'claude');
  const transcript = path.join(cfg, 'projects', 'p', 'sid-2.jsonl');
  fs.mkdirSync(path.dirname(transcript), { recursive: true });
  // The approval lives in ~/.config/agentic-flow: a home of the fixture, never the machine's own (it got one in the first run).
  const home = path.join(fx.root, 'home-b');
  fs.mkdirSync(home, { recursive: true });
  const env = { CLAUDE_CONFIG_DIR: cfg, CLAUDE_CODE_SESSION_ID: 'sid-2', HOME: home };
  const later = { CLAUDE_CONFIG_DIR: cfg, CLAUDE_CODE_SESSION_ID: 'sid-3', HOME: home };
  const comms = await startComms(fx, { senders: ['alice', 'bob'], brains: [[fx.project, fx.brain, 'alice'], [fx.projectB, fx.brainB, 'bob']] });
  try {
    assert.equal(fx.run('topic.mjs', ['create', 'alpha', '--subject', 'Alpha', '--class', 'discussion']).status, 0);
    const stand = () => fx.runB('comms.mjs', ['standing', '--to', 'project/alpha', '--text', TEXT], { env });
    const send = (text, e = later) => fx.runB('comms.mjs', ['send', '--level', 'steer', '--to', 'project/alpha', '--text', text, '--stamp'], { env: e });
    // A yes for one send is no standing approval.
    fs.writeFileSync(transcript, `${dialog('Áno, pošli', TEXT, 'Posielať tento pokyn trvalo, pri každom vydaní, bez otázky?')}\n`);
    assert.match(stand().out, /standing refused/);
    fs.appendFileSync(transcript, `${dialog('Vždy')}\n`);
    const kept = stand();
    assert.equal(kept.status, 0, kept.out);
    // A later session without a dialog: this text to this recipient goes stamped; another text or recipient does not.
    const s = send(TEXT);
    assert.equal(s.status, 0, s.out);
    const id = /sent (\S+) \(steer\)/.exec(s.stdout)[1];
    assert.match(fx.run('comms.mjs', ['receive', '--id', id]).stdout, /--- body \(instruction of an operator/);
    assert.match(send(`${TEXT} Aj toto.`).out, /--stamp refused/);
    assert.match(fx.runB('comms.mjs', ['send', '--level', 'steer', '--to', 'project/beta', '--text', TEXT, '--stamp'], { env: later }).out, /--stamp refused/);
    assert.match(fx.runB('comms.mjs', ['standing', '--revoke', '--to', 'project/alpha'], { env: later }).stdout, /removed: 1/);
    assert.match(send(TEXT).out, /--stamp refused/);
    assert.ok(fs.existsSync(path.join(home, '.config', 'agentic-flow', 'standing-stamps.json')), 'the approval was kept in the home of the fixture');
  } finally { await comms.stop(); fx.cleanup(); }
});
