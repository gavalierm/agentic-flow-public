// keep: core
// P-077, operator 2026-11-17: a proposal for the operator is one HTML page shown in the thread, not a long .md file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');

test('the rule, the proposal skill, the principle and the save skill say a proposal or report is an ASCII diagram, or a page in the board form that opens in the browser', () => {
  const rule = read('../rules/08-reply.md');
  assert.match(rule, /Návrh a report: ASCII diagram, alebo stránka vo forme board s odkazom do prehliadača, nie `\.md`; na claude\.ai iba na pokyn „zdieľať“ \(P-077, `workflow:proposal`\)/);
  const skill = read('../skills/proposal/SKILL.md');
  assert.match(skill, /^name: proposal$/m);
  assert.match(skill, /html_preview.*html_render/);
  // Operator 2026-12-17: the board form from the template is the form of every page, with the call to action at the foot.
  assert.match(skill, /cp \$\{CLAUDE_PLUGIN_ROOT\}\/templates\/report\.html/);
  assert.match(skill, /Kroky \(`section#dalej`, „Čo ďalej“\) sú call to action\. Kde stoja: keď na rozhodnutie či krok čaká operátor .*hneď pod hlavou; na stránke pre vedenie či klienta na konci/);
  assert.ok(fs.existsSync(new URL('../templates/report.html', import.meta.url)));
  assert.match(skill, /save\.mjs result <súbor> --as navrh-<názov>\.html/);
  assert.ok(skill.match(/^description: (.*)$/m)[1].length <= 300, 'description is a trigger of at most 300 chars (P-022)');
  assert.match(read('../docs/principles/P-077.md'), /musí mať jednu z troch foriem.*Nie súbor `\.md`/);
  assert.match(read('../docs/principles/README.md'), /\[P-077\]\(P-077\.md\)/);
  assert.match(read('../skills/save/SKILL.md'), /návrh pre operátora je stránka `\.html`, nie `\.md` \(P-077\)/);
});
