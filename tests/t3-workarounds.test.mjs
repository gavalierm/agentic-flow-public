// keep: core
// `t3 thread start` still has no --effort (t3code#29863 closed as not planned), checked from --help; a workaround with
// fixed_in turns itself off from that T3 version.
import './tmp-scope.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { versionAtLeast } from '../scripts/t3-clear.mjs';
import { checkCliEffort, checkCliGone, checkFixedIn } from '../scripts/t3-workarounds.mjs';

test('versionAtLeast compares dotted versions numerically; unknown is false', () => {
  assert.equal(versionAtLeast('0.1.10', '0.1.9'), true);
  assert.equal(versionAtLeast('0.1.9', '0.1.10'), false);
  assert.equal(versionAtLeast('v0.1.10', '0.1.10'), true);
  assert.equal(versionAtLeast('0.2.0', '0.1.10'), true);
  assert.equal(versionAtLeast(null, '0.1.10'), false);
});

test('automatic checks: --effort from help, a missing thread named gone, the fixed version', () => {
  const help = (extra) => () => ({ status: 0, stdout: `FLAGS\n  --title string\n  --provider string\n  --model string\n${extra}`, stderr: '' });
  assert.equal(checkCliEffort('t3', help(''))[0], 'OK');
  assert.equal(checkCliEffort('t3', help('  --effort string\n'))[0], 'REMOVE');
  assert.equal(checkCliEffort('t3', () => ({ status: 0, stdout: '--title', stderr: '' }))[0], 'FAIL');
  assert.equal(checkCliGone('t3', () => ({ status: 1, stdout: 'Thread x is no longer available.\n', stderr: '' }))[0], 'OK');
  assert.equal(checkCliGone('t3', () => ({ status: 0, stdout: '{"thread":{}}', stderr: '' }))[0], 'FAIL');
  const w = { id: 'x', fixed_in: '0.1.10' };
  assert.match(checkFixedIn(w, '0.1.10')[1], /workaround is off here/);
  assert.match(checkFixedIn(w, '0.1.9')[1], /stays active/);
  assert.equal(checkFixedIn(w, null)[0], 'PENDING');
});
