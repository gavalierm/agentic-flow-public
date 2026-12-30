// keep: guarded
// Consent (P-077, operator 2026-12-19: "artifacts local, I open them in the system browser; only on the instruction
// 'zdieľať' the agent makes an artifact of it on claude.ai", and an account that is not theirs must ask): a new page on
// claude.ai is refused until the operator's own words say to share; on another Claude account also after them, until a
// dialog; an update of a shared page passes. Both tool sets of the harness (Artifact, the MCP server claude-artifacts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './helpers.mjs';
import { newCloudPage, sharedInDialog, SHARE_ASK } from '../scripts/artifacts.mjs';

test('the words that share a page', () => {
  for (const t of ['zdielaj to', 'mozes to zdielat?', 'prezdielaj report', 'nasdilej to', 'publikuj', 'opublikuj stranku', 'zverejni to', 'daj to na claude.ai', 'share it']) assert.match(t, SHARE_ASK, t);
  for (const t of ['sprav mi artefakt', 'report pre board', 'zdielany brain', 'nezdielaj to', 'verejny web', 'publikacia', 'shared brain', 'daj to do brainu']) assert.doesNotMatch(t, SHARE_ASK, t);
});

// Operator 2026-12-29: a yes in the dialog that asked to share was no word to share, and the same dialog came twice.
test('a plain yes in a dialog that asked to share on claude.ai is the word; a condition, a choice, another question are none', () => {
  const q = 'Stránku otvoríš iba ty. Aby ju mohla otvoriť ona, treba ju zdieľať cez claude.ai. Mám ju zdieľať?';
  const all = (want, question, answers) => { for (const a of answers) assert.equal(sharedInDialog(question, a), want, `${question} => ${a}`); };
  all(true, q, ['Áno, hneď', 'Áno, zdieľaj (Recommended)', 'Zdieľať (Recommended)', '✅ Áno', 'Súhlasím']);
  for (const x of ['Mám ju dať na claude.ai?', 'Mám ju zdieľať cez claude.ai? Odporúčam áno, inak ju neotvorí.']) all(true, x, ['Áno']);
  all(false, q, ['Nie', 'Nechať v prehliadači', 'Nechaj ju tu', 'Neskôr', 'Teraz nie', 'Nezdieľať', 'Áno, ale ešte nie', 'Áno, zajtra', 'Áno, nezdieľať', 'Áno, len lokálne', 'Áno, Nie', 'Nie, nechcem ju zdieľať']);
  all(null, q, ['Áno, najprv uprav nadpis', 'Áno, po oprave nadpisu', 'Áno, keď bude hotová', 'Hneď', 'No jasné', 'Zdieľať, nie iba lokálne']);
  all(null, 'Mám ju publikovať na claude.ai do existujúcej stránky?', ['Nie, publikuj ju ako novú stránku', 'Nie, ako novú stránku', 'Áno']);
  all(null, 'Publikovať na claude.ai ako novú stránku, alebo ako sekciu?', ['Nová stránka', 'Nová stránka, starú nechať', 'Áno']);
  for (const x of ['Mám prestať zdieľať stránku na claude.ai?', 'Chceš ju zdieľať cez claude.ai, alebo ju nechať lokálne?', 'Zverejniť názvy na webe? Zoznam: https://claude.ai/artifact/abc', 'Mám článok zverejniť na www.example.sk?', 'Mapa na claude.ai je stará. Zmazať ju?',
    'Report je na claude.ai. Mám publikovať produkty v e-shope?', 'Report môžem zdieľať cez claude.ai. Mám publikovať produkty v e-shope?', 'Nebudem ju zdieľať cez claude.ai. Súhlasíš?', 'Netreba ju zdieľať cez claude.ai, ide na web obchodu. Mám ju zverejniť?', 'Nemám ho zdieľať cez claude.ai. Mám ho publikovať?', 'Dať stránku preč z claude.ai?', 'Mám ti dať odkaz na stránku na claude.ai?',
    'Mám zmazať stránku na claude.ai, ktorú si dal zdieľať?', 'Mám zverejniť článok zo stránky na claude.ai na webe obchodu?']) all(null, x, ['Áno']);
  assert.equal(sharedInDialog(q, ''), null, 'a harness without answers');
});

test('a call that makes a new address on claude.ai, and one that does not', () => {
  const call = (tool_name, tool_input) => newCloudPage({ tool_name, tool_input, cwd: '/w' });
  const srv = 'mcp__claude-artifacts__';
  assert.deepEqual(call('Artifact', { file_path: 'a.html' }), { file: '/w/a.html' });
  assert.deepEqual(call('Artifact', { action: 'publish', type_url: 'x' }), { file: null });
  assert.deepEqual(call(`${srv}publish_files`, { files: [{ as: 'x.css', path: '/w/x.css' }, { as: 'index.html', path: '/w/a.html' }] }), { file: '/w/a.html' });
  for (const t of ['publish_version', 'create_from_type']) assert.deepEqual(call(srv + t, {}), { file: null });
  assert.deepEqual(call('mcp__claude_ai_Claude_Docs__batch', { container: { kind: 'project', create: {} } }), { file: null });
  for (const [t, i] of [['Artifact', { file_path: 'a.html', url: 'u' }], ['Artifact', { action: 'read', url: 'u' }], ['Artifact', { action: 'list' }], [`${srv}publish_files`, { slug: 's', files: [] }], [`${srv}edit_version`, { slug: 's' }],
    ['mcp__claude_ai_Claude_Docs__batch', { container: { kind: 'project', id: 'd' } }], ['mcp__t3-code__html_preview', { path: 'a.html' }]]) assert.equal(call(t, i), null, t);
});

test('claude.ai waits for the word of the operator, another account for the dialog', () => {
  const fx = setup({ layout: 2 });
  try {
    assert.equal(fx.run('topic.mjs', ['create', 'alpha', '--subject', 'Alpha', '--class', 'discussion']).status, 0);
    const dir = path.join(fx.root, 'other');
    const account = (file, id) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ oauthAccount: { accountUuid: id } })); };
    account(path.join(fx.root, '.claude.json'), 'mine'); account(path.join(dir, '.claude.json'), 'theirs');
    const page = path.join(fx.root, 'page.html');
    fs.writeFileSync(page, '<p>x</p>');
    const own = { HOME: fx.root, CLAUDE_CONFIG_DIR: '' }, other = { HOME: fx.root, CLAUDE_CONFIG_DIR: dir };
    const say = (prompt) => fx.hook('user-prompt-submit.mjs', { hook_event_name: 'UserPromptSubmit', session_id: 's', prompt });
    const why = (env, tool_input = { file_path: page }) => fx.hook('pre-tool-use.mjs', { hook_event_name: 'PreToolUse', session_id: 's', tool_name: 'Artifact', tool_input, cwd: fx.project }, { env }).json?.hookSpecificOutput?.permissionDecisionReason || '';
    const STAYS = /a page stays on this machine/, ACCOUNT = /runs on the Claude account "other"/;
    say('sprav mi z toho artefakt');
    assert.match(why(own), STAYS);
    assert.doesNotMatch(why(own, { file_path: page, url: 'https://claude.ai/artifact/abc' }), STAYS, 'an update of a shared page');
    say('zdieľaj to');
    assert.doesNotMatch(why(own), STAYS);
    assert.match(why(other), ACCOUNT);
    assert.match(why(other), ACCOUNT, 'a plain repeat does not pass');
    fx.hook('post-tool-use.mjs', { hook_event_name: 'PostToolUse', session_id: 's', tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'Kam?' }] }, tool_response: { answers: { 'Kam?': 'Publikovať na účte other' } } });
    assert.doesNotMatch(why(other), ACCOUNT);
    say('ďalej uprav nadpis');
    assert.match(why(own, { file_path: `${page}2.html` }), STAYS, 'the word holds until the next message of the operator');
    const ask = (question, answer) => fx.hook('post-tool-use.mjs', { hook_event_name: 'PostToolUse', session_id: 's', tool_name: 'AskUserQuestion', tool_input: { questions: [{ question }] }, tool_response: { answers: { [question]: answer } } });
    ask('Mám ju zdieľať cez claude.ai?', 'Nie');
    assert.match(why(own, { file_path: `${page}2.html` }), STAYS, 'a no lets no refused page through');
    ask('Mám ju zdieľať cez claude.ai?', 'Áno, hneď');
    assert.doesNotMatch(why(own, { file_path: `${page}4.html` }), STAYS);
    assert.match(why(other, { file_path: `${page}4.html` }), ACCOUNT, 'another account still asks');
    ask('Mám ju zdieľať cez claude.ai?', 'Nie, nechaj ju tu');
    assert.match(why(own, { file_path: `${page}5.html` }), STAYS, 'a later no takes the yes back');
  } finally { fx.cleanup(); }
});
