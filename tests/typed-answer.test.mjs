// ttl: 2027-04-01
// P-061 (operator 2027-01-01): "I do not understand, explain" typed into a dialog got the explanation as the next dialog, so the
// operator had no room to read it. After a typed answer the turn goes on in text; the check reads no word of the answer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup } from './helpers.mjs';
import { typedAnswer } from '../scripts/consent.mjs';

const question = 'The test site keeps one file for four hours. Should the server rule win, only on the test site?';
const options = [{ label: 'Change it (Recommended)', description: 'One rule for the test site, it can be removed.' }, { label: 'Leave it', description: 'Nothing changes on any site.' }];
const dialog = (source) => ({ questions: [{ question, header: 'Cache', multiSelect: false, options }], ...(source ? { metadata: { source } } : {}) });
const ask = (fx, input) => fx.hook('pre-tool-use.mjs', { tool_name: 'AskUserQuestion', tool_input: input, tool_use_id: 't1' }, { env: { WORKFLOW_DRIFT_JUDGE: 'off' } }).json?.hookSpecificOutput || {};
const answer = (fx, text) => fx.hook('post-tool-use.mjs', { tool_name: 'AskUserQuestion', tool_input: dialog(), tool_use_id: 't1', tool_response: { answers: { [question]: text } } });

test('a typed answer ends the dialogs of the turn, a chosen option and the next turn do not; a consent passes at the second call', () => {
  const fx = setup();
  try {
    fx.hook('user-prompt-submit.mjs', { prompt: 'go on' });
    assert.notEqual(ask(fx, dialog()).permissionDecision, 'deny');
    answer(fx, 'Leave it');
    assert.notEqual(ask(fx, dialog()).permissionDecision, 'deny', 'a chosen option');
    answer(fx, 'Nerozumiem, vysvetli');
    for (const n of [1, 2]) assert.match(ask(fx, dialog()).permissionDecisionReason || '', /in their own words/, `call ${n}`);
    const consent = dialog('consent: Change it');
    assert.match(ask(fx, consent).permissionDecisionReason || '', /in their own words/);
    assert.notEqual(ask(fx, consent).permissionDecision, 'deny', 'a consent for another step');
    fx.hook('user-prompt-submit.mjs', { prompt: 'ok' });
    assert.notEqual(ask(fx, dialog()).permissionDecision, 'deny', 'the next turn');
  } finally { fx.cleanup(); }
});

test('typed next to a choice is typed; several chosen options are not', () => {
  const q = { question, multiSelect: true, options: [{ label: 'A, b' }, { label: 'C' }] };
  assert.equal(typedAnswer(q, 'A, b, C'), false);
  assert.equal(typedAnswer(q, 'C, and why?'), true);
  assert.equal(typedAnswer(q, ''), false);
});
