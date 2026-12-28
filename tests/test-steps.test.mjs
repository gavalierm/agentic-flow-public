// ttl: 2027-01-27
// Operator 2026-12-28 (report-cd164941): a task to test carries a file with short steps; the Stop hook refuses it once without.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReply } from '../scripts/protocol.mjs';
import { testWithoutSteps } from '../hooks/stop.mjs';

const hit = (item, more = '') => {
  const msg = `Hotové.\n\n**Úlohy pre operátora:**\n1. ${item}\n${more}\nOtázky: 0, Úlohy: 1 ([handover web](/srv/web-brain/topics/web/handover.md:9))\n**Stav:** otázka`;
  return testWithoutSteps(parseReply(msg), msg);
};

test('a task to test needs a link to a file with the steps', () => {
  assert.ok(hit('Otestovať web na [dev](https://dev.example.com) a napísať „nasaď“'));
  assert.ok(hit('**Vyskúšaj** nový formulár.'));
  assert.equal(hit('Otestovať web podľa [krokov](/srv/web-brain/topics/web/tmp/test.md).'), null);
  assert.equal(hit('Otestovať web.', '\nPostup: [test.md](<D:/Moje projekty/web/test.md>)\n'), null);
  assert.equal(hit('Overiť heslo k routeru.'), null);
  assert.equal(hit('Prihlásiť sa do administrácie a potvrdiť test.'), null);
});
