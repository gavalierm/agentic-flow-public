// keep: guarded
// Operator 2026-11-22: "uprav flow, aby diagramy boli WCAG (kontrast pre čitateľnosť)"; a page with a problem is not
// shown (P-077). The check reads the page's own CSS in the light and the dark form; the status map template is drawn by
// a script, so its colours are measured here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './helpers.mjs';
import { checkPage, contrast, parseColor } from '../scripts/page-check.mjs';

const page = (vars, dark, body) => `<!doctype html><html><head><style>
:root{--bg:#f4f6f9;--surface:#fff;--fg:#18202c;${vars}}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#0f141b;--surface:#171e28;--fg:#e6ebf2;${dark}}}
body{background:var(--bg);color:var(--fg);font-size:15px}
.card{background:var(--surface)} .muted{color:var(--muted)} .chip{background:var(--soft);color:var(--tone);font-size:12px}
.card li::after{content:"detail";font-size:var(--after,12px);color:var(--muted)}
svg .box{fill:var(--surface)} svg .lbl{fill:var(--muted);font-size:var(--lbl,12px)} svg .e{fill:none;stroke:var(--edge);stroke-width:2} svg .grid{stroke:#e3e6ea}
</style></head><body>${body}</body></html>`;
const BODY = `<div class="card"><p class="muted">vedľajší text</p><b class="chip">D</b><ul><li>riadok</li></ul>
<svg viewBox="0 0 720 200"><rect x="10" y="10" width="300" height="80" class="box"/><text x="20" y="40" class="lbl">popis</text><path d="M20 150 L300 150" class="e"/><line x1="0" y1="190" x2="720" y2="190" class="grid"/></svg></div>`;
const GOOD = ['--muted:#5b6678;--soft:#e3ecfb;--tone:#2563c9;--edge:#5b6678', '--muted:#94a0b3;--soft:#1a2a45;--tone:#6b9cf0;--edge:#94a0b3'];

test('a page is measured as the browser shows it: text, drawing text on its shape, lines, sizes, light and dark', () => {
  assert.deepEqual(checkPage(page(...GOOD, BODY)).problems, []);
  const lines = (vars, dark, body = BODY) => checkPage(page(vars, dark, body)).problems.map((p) => p.line);
  // an orange label on its pale ground, a grey line and a grey drawing label: the page of 2026-11-22
  // (one line per pair of colours: the side text, the text a rule adds and the drawing label are the same pair, 3 places)
  const bad = checkPage(page('--muted:#9aa4b2;--soft:#fbeedd;--tone:#c46a0a;--edge:#9aa4b2', GOOD[1], BODY)).problems;
  assert.deepEqual(bad.map((p) => `${p.line} x${p.count}`), [
    'light: text "vedľajší text" #9aa4b2 on #ffffff is 2.5 : 1, needs 4.5 : 1 (p.muted) x3',
    'light: text "D" #c46a0a on #fbeedd is 3.3 : 1, needs 4.5 : 1 (b.chip) x1',
    'light: line "path.e" #9aa4b2 on #ffffff is 2.5 : 1, needs 3 : 1 (drawing, path.e) x1',
  ]);
  // the label of a drawing is measured against the shape under it, not against the page
  let got = lines(GOOD[0], GOOD[1], BODY.replace('class="box"', 'class="box" style="fill:#5b6678"'));
  assert.deepEqual(got.map((l) => l.replace(/ is [\d.]+ : 1/, '')), ['light: text "popis" #5b6678 on #5b6678, needs 4.5 : 1 (drawing, text.lbl)', 'dark: text "popis" #94a0b3 on #5b6678, needs 4.5 : 1 (drawing, text.lbl)']);
  // the dark form alone
  got = lines(GOOD[0], '--muted:#5d6879;--soft:#1a2a45;--tone:#6b9cf0;--edge:#94a0b3');
  assert.ok(got.length && got.every((l) => l.startsWith('dark:')), got.join('\n'));
  // sizes: text of the page, and text of a drawing that shrinks in a page column
  got = lines(`${GOOD[0]};--after:10.5px`, GOOD[1]);
  assert.deepEqual(got, ['text "detail" is 10.5 px, needs 12 px (li::after)']);
  got = lines(GOOD[0], GOOD[1], BODY.replace('0 0 720 200', '0 0 960 200'));
  assert.match(got.join('\n'), /^text "popis" in the drawing is 9\.0 px at a page column of 720 px \(font-size 12 in a viewBox 960 wide\), needs 11 px/);
  // a hairline (the grid above) is decoration; what is hidden is not measured; a colour form that is not known is not judged
  assert.match(checkPage('<style>@media (prefers-color-scheme:dark){h1{color:#e9ede6}}</style><h1>Nadpis</h1>').problems[0].line, /^dark: text "Nadpis" #e9ede6 on #ffffff is 1\.1 : 1, needs 3 : 1/);
  assert.deepEqual(lines(`${GOOD[0]}`, GOOD[1], `${BODY}<p hidden style="color:#eee">skryté</p><p style="color:color-mix(in srgb, red, blue)">x</p>`), []);
  // a result report lists what needs the operator, not a log of done work (report-d0f275e8, 2026-12-14; came back from
  // 2026-11-17): a Stav column with 3 done rows is refused; a fix that waits for data is not done
  const table = (states) => `<table><tr><th>Krok</th><th>Stav</th></tr>${states.map((t, i) => `<tr><td>${i}</td><td><b>${t}</b></td></tr>`).join('')}</table>`;
  assert.match(lines(GOOD[0], GOOD[1], `${BODY}${table(['zapísané, overené exportom', 'hotové', '✓ overené', 'na vedomie'])}`).join('\n'), /^table "Krok \| Stav": 3 of 4 rows are done/);
  assert.deepEqual(lines(GOOD[0], GOOD[1], `${BODY}${table(['opravené 12. 12., čakáme na dáta', 'zapísané, čaká na Google', 'hotové', 'na vedomie'])}`), []);
});

test('a page with a problem is not shown: the refusal names the colours; a readable page passes', () => {
  const fx = setup({ thread: 'a1' });
  try {
    const bad = path.join(fx.project, 'navrh-zly.html');
    const good = path.join(fx.project, 'navrh-dobry.html');
    fs.writeFileSync(bad, page('--muted:#9aa4b2;--soft:#fbeedd;--tone:#c46a0a;--edge:#9aa4b2', GOOD[1], BODY));
    fs.writeFileSync(good, page(...GOOD, BODY));
    const show = (file, tool_name = 'Artifact') => fx.hook('pre-tool-use.mjs', { tool_name, tool_input: tool_name === 'Artifact' ? { file_path: file, icon: 'map' } : { path: file } }).json.hookSpecificOutput;
    for (const tool of ['Artifact', 'mcp__t3-code__html_preview']) {
      const out = show(bad, tool);
      assert.equal(out?.permissionDecision, 'deny', tool);
      assert.match(out.permissionDecisionReason, /not readable for the operator \(P-077[\s\S]*\n- light: text "D" #c46a0a on #fbeedd[\s\S]*page-check\.mjs/);
    }
    assert.doesNotMatch(String(show(good)?.permissionDecisionReason || ''), /not readable/);
    const cli = fx.run('page-check.mjs', [bad, good]);
    assert.equal(cli.status, 1);
    assert.match(cli.out, /navrh-zly\.html: \d+ problem\(s\)[\s\S]*navrh-dobry\.html: readable/);
  } finally { fx.cleanup(); }
});

test('the colours and sizes of the status map template are readable', () => {
  const css = fs.readFileSync(new URL('../templates/status-map.html', import.meta.url), 'utf8');
  const [light, dark] = [css.split('@media (prefers-color-scheme: dark)')[0], css.split('@media (prefers-color-scheme: dark)')[1].split('}')[0]];
  for (const [name, block] of [['light', light], ['dark', dark]]) {
    const v = Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1], parseColor(m[2])]));
    const text = [['done', 'done-bg'], ['work', 'work-bg'], ['wait', 'wait-bg'], ['miss', 'miss-bg'], ['off', 'off-bg'], ['miss', 'panel'], ['muted', 'bg'], ['muted', 'panel'], ['fg', 'panel'], ['fg', 'bg'], ['root-fg', 'root']];
    for (const [fg, bg] of text) assert.ok(contrast(v[fg], v[bg]) >= 4.5, `${name}: ${fg} on ${bg} is ${contrast(v[fg], v[bg]).toFixed(2)}`);
    assert.ok(contrast(v.branch, v.bg) >= 3, `${name}: the wires are ${contrast(v.branch, v.bg).toFixed(2)}`);
  }
  assert.equal([...css.matchAll(/font-size:\s*([\d.]+)px/g)].filter((m) => Number(m[1]) < 12).length, 0, 'no text under 12 px');
});

test('a board page keeps its screens light (operator 2026-12-17): the sample, a wall of text, rows or tables are refused, the appendix and a mock-up are not judged', () => {
  const tpl = fs.readFileSync(new URL('../templates/report.html', import.meta.url), 'utf8');
  // the template: its colours and sizes pass in both forms; only the sample left is refused
  assert.deepEqual(checkPage(tpl).problems.map((p) => p.kind), ['sample']);
  const page = tpl.replace(/ data-sample/g, '');
  assert.deepEqual(checkPage(page).problems, []);
  const screen = (html, base = page) => base.replace('<section class="part" id="dalej">', `<section class="part">${html}</section>\n<section class="part" id="dalej">`);
  const lines = (html) => checkPage(html).problems.map((p) => p.line).join('\n');
  const long = 'Čo sa stalo, prečo a čo s tým urobiť ďalej. '.repeat(9);
  const rows = (n) => `<table><tr><th>Diel</th><th>Cena</th></tr>${'<tr><td>diel</td><td>10 €</td></tr>'.repeat(n)}</table>`;
  assert.match(lines(screen(`<p>${long}</p>`)), /^text "Čo sa stalo.*" has \d+ characters on a screen, a board screen holds at most 350/);
  assert.match(lines(screen(rows(9))), /^table "Diel Cena" has 9 rows on a screen, a board screen holds at most 8/);
  assert.equal(lines(screen(rows(8))), '');
  assert.match(lines(screen(rows(2) + rows(2))), /^3 tables on the screens, a board page holds at most 2/);
  // the folded appendix holds the detail; a page without the board mark (a mock-up of a web page or an e-mail) is not judged
  assert.equal(lines(screen(`<details class="app"><summary>Zoznam</summary><p>${long}</p>${rows(40)}</details>`)), '');
  assert.equal(lines(screen(`<p>${long}</p>${rows(40)}`).replace('<meta name="workflow:page" content="board-2">', '')), '');
  // light-dark() is measured in both forms, and the body rule holds on a page with no <body> tag (both passed unmeasured).
  const both = checkPage('<style>:root{color-scheme:light dark}body{background:light-dark(#fff,rgb(18, 20, 23));color:light-dark(#16191d,#33383f)}</style><p>Text</p>');
  assert.deepEqual([both.skipped, both.problems.map((p) => p.theme)], [0, ['dark']]);
  // Operator 2026-12-29: a sentence carries the message; a number alone in large type, capitals and a pill are refused.
  const slop = (html, base) => checkPage(screen(html, base)).problems.filter((p) => p.kind === 'slop').map((p) => p.line.slice(0, 25));
  assert.deepEqual(slop('<b style="font-size:40px">7 mesiacov</b><span>správy webu za jeden článok</span>'), ['"7 mesiacov" stands alone']);
  assert.deepEqual(slop('<span style="text-transform:uppercase">stav</span><a href="#x" style="border-radius:999px">Ďalej</a>').length, 2);
  assert.deepEqual(slop('<h2>Rok správy stojí 180 €, menej ako dva články.</h2><p>Od 1. 1. platíš 15 €.</p>'), []);
  assert.deepEqual(slop('<b style="font-size:40px">7 mesiacov</b>', page.replace('board-2', 'board')), [], 'a page of the first form is not judged by its look');
});

// The operator refused both twice although the lesson was in the context (review 2026-12-24): the page is measured.
test('a coloured left border and an underlined word are refused; a link, a grey line and a full border pass', () => {
  const kinds = (body, css = '') => checkPage(`<html><head><style>${css}</style></head><body>${body}</body></html>`).problems.filter((p) => p.kind === 'accent').map((p) => p.line.split(' ')[0]);
  const css = ':root{--c:#c0392b}.a{border-left:4px solid var(--c)}.b{border:1px solid #ccc;border-left-width:5px;border-left-color:#06c}.c{border:2px solid #06c}.d{border-left:3px solid #999}.e{border-width:0 0 0 4px;border-style:solid;border-color:#080}.f{box-shadow:inset 4px 0 0 #06c}.g{border-left:4px solid var(--c);border-left:0}';
  assert.deepEqual(kinds('<div class="a">x</div><div class="b">x</div><div class="c">x</div><p class="d">x</p><p class="e">x</p><p class="f">x</p><p class="g">x</p>', css), ['div.a', 'div.b', 'p.e', 'p.f']);
  assert.deepEqual(kinds('<h1>A <span class="u">word</span></h1><a href="#"><span class="u">link</span></a><a class="u" href="#">x</a><em class="l">x</em>', '.u{text-decoration:underline}.l{border-bottom:3px solid #06c}'), ['span.u', 'em.l']);
});
