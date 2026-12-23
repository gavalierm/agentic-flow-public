// ttl: 2027-03-22
// report-9ee67dd8 (Alice 2026-12-22): the agent admitted that its earlier question "bola chybná", fixed it only in the handover
// and ended the turn without workflow:error. Stop blocks once a reply that admits an error of its own in a turn that saved no
// lesson (P-003); code, quotes and the handover block are no admission. Operator 2026-12-23: „máš pravdu“ and „som sa pomýlil“ too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownErrorAdmission, savedLesson } from '../hooks/stop.mjs';

test('Stop: an admitted error of its own is found; a turn that saved a lesson passes', () => {
  for (const s of ['Moja otázka na hodiny pre STERIO bola chybná a odporovala našej metóde.', 'Prepáč, zle som to opísal.', 'Mýlil som sa: cache funguje.', 'To bola moja chyba.', 'Pri zápise som omylom prepísal zoznam súborov.', 'Moja skúška browser.mjs bola nesprávny postup.', 'I was wrong about the cache.', 'Máš pravdu, nemal som sa pýtať.', 'NTP určuje DHCP aj na routri a ja som sa pomýlil.', 'To beriem späť.']) {
    assert.ok(ownErrorAdmission(`Výsledok.\n\n${s}\n\n**Stav:** hotovo`), s);
  }
  for (const s of ['Overil som to, výsledok platí.', 'Spusti `moja chyba` v teste.', 'Operátor napísal „moja chyba“.', 'Chyba workflow je nahlásená.', 'Napísal si „máš pravdu“ a ja tiež.']) {
    assert.equal(ownErrorAdmission(`${s}\n\n**Stav:** hotovo\n<!-- handover t\ndone: zle som zapísal záver\n-->`), null, s);
  }
  assert.equal(savedLesson([{ name: 'Skill', input: { skill: 'workflow:error' } }]), true);
  assert.equal(savedLesson([{ name: 'Bash', input: { command: 'node ~/w/bin/save.mjs skill lifeos-mentoring --content x' } }]), true);
  assert.equal(savedLesson([{ name: 'Bash', input: { command: 'node ~/w/bin/error.mjs report --title t --text x' } }]), true);
  assert.equal(savedLesson([{ name: 'Bash', input: { command: 'node ~/w/bin/save.mjs handover t --done x' } }]), false);
});
