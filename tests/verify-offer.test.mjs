// keep: guarded
// An offer to verify is no answer (operator 2026-12-22: "Samozrejme over to, veď som sa ťa na to pýtal… tvoja odpoveď mala
// byť: overil som to a áno/nie, zdroje"): Stop blocks a question item that offers the check; a question for input passes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseReply, barePhones } from '../scripts/protocol.mjs';
import { violationOf, VERIFY_OFFER_REASON, PUBLIC_FACT_REASON, BARE_PHONE_REASON } from '../hooks/stop.mjs';

const end = (item) => `Výsledok.\n\n**Otázky na operátora:**\n1. ${item}\n\n**Stav:** otázka`;
const check = (item) => { const msg = end(item); return violationOf({ msg, reply: parseReply(msg), facts: [], alarms: { timers: [], background: [], awaiting: [] }, factsState: 'otázka', turnSource: 'operator' }); };

test('Stop: a question item that offers to verify or find out blocks; a question for input passes', () => {
  for (const item of ['Mám zistiť, či sa podpis dá vypnúť oficiálne v admine?', 'Mám to overiť skúškou na routri?', 'Chceš, aby som overil, či musíme uvádzať VOP?', 'Mám pozrieť vzhľady e-mailov a navrhnúť opravu?', 'Mám cez router prečítať SSID a zabezpečenie AP (iba čítanie)?']) {
    assert.equal(check(item), VERIFY_OFFER_REASON(item), item);
  }
  for (const item of ['Ako mám opravu overiť?', 'Kedy prejde účtovníčka na WG?', 'Mám v pätičke nahradiť telefón pevným číslom?']) {
    assert.notEqual(check(item)?.startsWith('the item'), true, item);
  }
});

test('Stop: a question for a fact with a public source blocks (operator 2026-12-29: "To som musel hľadať za teba?"); after a named attempt it passes', () => {
  for (const item of ['Aké je IČO a sídlo firmy Acme s.r.o.? Doplním ich na web.', 'Aký je web výrobcu značky Acme?', 'Kde je acme.sk hostovaný?']) assert.equal(check(item), PUBLIC_FACT_REASON(item), item);
  for (const item of ['Aké je IČO Jána Nováka? Register sa nedal prečítať, má overenie proti robotom.', 'Mám IČO dať aj do pätičky?', 'Aké sú otváracie hodiny cez sviatky?']) assert.notEqual(check(item)?.startsWith('the item'), true, item);
});

test('Stop: a phone number outside a link blocks with the ready link (operator 2026-12-30); a text to copy and other numbers pass', () => {
  const n = ['+421', '900', '000', '000'].join(' ');
  assert.equal(check(`Zavoláš do servisu na ${n}?`), BARE_PHONE_REASON([n]));
  assert.ok(BARE_PHONE_REASON([n]).includes(`[${n}](tel:+${n.replace(/\D/g, '')})`));
  assert.deepEqual(barePhones(`Servis ${n}. Domov ${['0900', '000', '000'].join(' ')}.`).length, 2);
  for (const text of [`[${n}](tel:+${n.replace(/\D/g, '')})`, `Text:\n\`\`\`\nS pozdravom\n${n}\n\`\`\``, `> ${n}`, `\`${n}\``, 'Položky 0911 00031–00033, EAN 0900000000, 12 500 000 €, 2026-12-30 08:10']) assert.deepEqual(barePhones(text), [], text);
});
