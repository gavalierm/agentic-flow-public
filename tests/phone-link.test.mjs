// keep: guarded
// A phone number of a reply is a link (operator 2026-12-30).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseReply, barePhones } from '../scripts/protocol.mjs';
import { violationOf, BARE_PHONE_REASON } from '../hooks/stop.mjs';

const end = (item) => `Výsledok.\n\n**Otázky na operátora:**\n1. ${item}\n\n**Stav:** otázka`;
const check = (item) => { const msg = end(item); return violationOf({ msg, reply: parseReply(msg), facts: [], alarms: { timers: [], background: [], awaiting: [] }, factsState: 'otázka', turnSource: 'operator' }); };

test('Stop: a phone number outside a link blocks with the ready link (operator 2026-12-30); a text to copy and other numbers pass', () => {
  const n = ['+421', '900', '000', '000'].join(' ');
  assert.equal(check(`Zavoláš do servisu na ${n}?`), BARE_PHONE_REASON([n]));
  assert.ok(BARE_PHONE_REASON([n]).includes(`[${n}](tel:+${n.replace(/\D/g, '')})`));
  assert.deepEqual(barePhones(`Servis ${n}. Domov ${['0900', '000', '000'].join(' ')}.`).length, 2);
  for (const text of [`[${n}](tel:+${n.replace(/\D/g, '')})`, `Text:\n\`\`\`\nS pozdravom\n${n}\n\`\`\``, `> ${n}`, `\`${n}\``, 'Položky 0911 00031–00033, EAN 0900000000, 12 500 000 €, 2026-12-30 08:10']) assert.deepEqual(barePhones(text), [], text);
});
