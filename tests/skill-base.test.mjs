// keep: guarded
// A whole save of a skill (--replace) never takes another thread's change with it (report 2026-11-20: the second thread's
// save, 18 minutes after the first, replaced the whole skill and the first thread's changes left the brain).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './helpers.mjs';
import { updateThreadState } from '../scripts/config.mjs';

test('skill --replace over a commit of another thread is refused until --base names it; own saves and --sed pass', () => {
  const fx = setup({ thread: 'sb1', remote: false });
  try {
    const other = { env: { WORKFLOW_THREAD_ID: 'sb2' } };
    const save = (extra, opts) => fx.run('save.mjs', ['skill', 'sb-demo', '--origin', 'routine', ...extra], opts);
    const body = (x) => `Urob krok ${x}.\n\nnie ručne, lebo sa zabudne krok`;
    let r = save(['--description', 'Použi, keď skúšaš základ uloženia skillu.', '--content', body('jeden')]);
    assert.equal(r.status, 0, r.out);
    const file = path.join(fx.brain, fs.readdirSync(fx.brain, { recursive: true }).map(String).find((f) => f.endsWith(path.join('sb-demo', 'SKILL.md'))));
    // own whole saves and an own in-place edit follow each other
    assert.equal(save(['--content', body('dva'), '--replace']).status, 0);
    assert.equal(save(['--sed', 's/dva/tri/']).status, 0);
    assert.equal(save(['--content', body('štyri'), '--replace']).status, 0);
    // the other thread knows the skill up to its own save: its whole save passes, then the first thread's does not
    r = save(['--content', body('cudzí'), '--replace', '--base', 'HEAD'], other);
    assert.equal(r.status, 0, r.out);
    r = save(['--content', body('päť'), '--replace']);
    assert.notEqual(r.status, 0, r.out);
    assert.match(r.out, /would be lost[\s\S]*--base ([0-9a-f]{7})/);
    assert.match(fs.readFileSync(file, 'utf8'), /cudzí/, 'nothing saved');
    // an in-place edit works on the current body, so it passes and does not hide the other thread's commit
    assert.equal(save(['--sed', 's/cudzí/cudzí a môj/']).status, 0);
    r = save(['--content', body('päť'), '--replace']);
    assert.notEqual(r.status, 0, r.out);
    const base = /--base ([0-9a-f]{7})/.exec(r.out)[1];
    r = save(['--content', body('zlúčené'), '--replace', '--base', base]);
    assert.equal(r.status, 0, r.out);
    assert.equal(save(['--content', body('šesť'), '--replace']).status, 0, 'the merged save is the new base');
    // report-e282898f: a record that names a commit the brain lost (a merge of brains gave it a new history) is no record
    updateThreadState(fx.brain, 'sb1', (st) => ({ ...st, skill_base: { 'sb-demo': { seen: 'f'.repeat(40), own: [] } } }));
    r = save(['--content', body('sedem'), '--replace']);
    assert.equal(r.status, 0, r.out);
  } finally { fx.cleanup?.(); }
});

/** The brain names an approver of skills; the policy of skills counts only as committed (RIGHTS_SECTIONS). */
function withApprover(fx) {
  fs.writeFileSync(path.join(fx.brain, 'policy.json'), `${JSON.stringify({ skills: { approver: 'Jana', approver_machine: 'jana-pc' } })}\n`);
  fx.git(fx.brain, 'add', 'policy.json');
  fx.git(fx.brain, 'commit', '-qm', 'policy', '--no-verify');
}

// Brain policy skills.approver (mail 2026-11-30: the operator of a project named one person who approves skills).
test('with policy skills.approver a new skill and every change of the text need --approved; markup and moved lines pass', () => {
  const fx = setup({ thread: 'sa1', remote: false });
  try {
    withApprover(fx);
    const here = { env: { WORKFLOW_MACHINE_ID: 'jana-pc' } };
    const save = (extra) => fx.run('save.mjs', ['skill', 'sa-demo', '--origin', 'routine', ...extra], here);
    const fresh = ['--description', 'Použi, keď skúšaš schválenie skillu.', '--content', 'Urob krok jeden.\n\nnie ručne, lebo sa zabudne krok'];
    let r = save(fresh);
    assert.notEqual(r.status, 0, r.out);
    assert.match(r.out, /approval of Jana[\s\S]*new skill/);
    assert.doesNotMatch(r.out, /--fix/, 'a new skill is no fix');
    assert.ok(!fs.readdirSync(fx.brain, { recursive: true }).map(String).some((f) => f.includes('sa-demo')), 'nothing saved');
    r = save([...fresh, '--approved', 'áno, ulož']);
    assert.equal(r.status, 0, r.out);
    r = save(['--sed', 's/zabudne krok/stratia dáta/']);
    assert.notEqual(r.status, 0, r.out);
    assert.match(r.out, /changes its text[\s\S]*--fix bug --reason/, 'report-b75ba47e: the refusal names the fix way');
    // Operator 2026-12-19: a new rule in a plain sentence passed as a rewording, so every other word needs the yes.
    r = save(['--sed', 's/Urob krok jeden\\./Urob krok jeden. Krok dva sa nespomína./']);
    assert.match(r.out, /added text:krok dva sa nespomína/);
    assert.equal(save(['--sed', 's/Urob krok jeden/**Urob** krok jeden/']).status, 0, 'markup is no change');
    assert.equal(save(['--sed', 's/\\*\\*Urob\\*\\* krok jeden/Sprav krok jeden/', '--approved', 'áno, preformuluj']).status, 0, 'a rewording with the yes');
    // A script is what the skill does (operator 2026-12-07): a new one, a changed one and a removed one need the yes too.
    const script = path.join(fx.root ?? fx.brain, 'print-step.mjs');
    const withScript = (text, extra = []) => { fs.writeFileSync(script, text); return save(['--sed', 's/Sprav krok jeden[^\n]*/Sprav krok jeden: print-step.mjs/', '--script', script, ...extra]); };
    const first = '// Krok jeden skillu sa-demo: vypíše, že krok prebehol.\nconsole.log(1);\n';
    r = withScript(first);
    assert.notEqual(r.status, 0, r.out);
    assert.match(r.out, /approval of Jana[\s\S]*what the skill runs \(print-step\.mjs\)/);
    r = withScript(first, ['--approved', 'áno']);
    assert.equal(r.status, 0, `a new script with the yes: ${r.out}`);
    assert.equal(save(['--script', script]).status, 0, 'the same script again changes nothing');
    fs.writeFileSync(script, first.replace('log(1)', 'log(2)'));
    r = save(['--script', script]);
    assert.notEqual(r.status, 0, r.out);
    assert.match(r.out, /what the skill runs \(print-step\.mjs\)/);
    assert.equal(save(['--script', script, '--approved', 'áno, zmeň']).status, 0, 'a changed script with the yes');
    // Operator 2026-12-13: a bug fix and a supplier change he confirmed go at once and are announced; a new skill never.
    fs.writeFileSync(script, first.replace('log(1)', 'log(3)'));
    r = save(['--script', script, '--fix', 'bug', '--reason', 'krátko']);
    assert.match(r.out, /--fix bug needs --reason/);
    r = save(['--script', script, '--fix', 'bug', '--reason', 'krok vypísal 2 namiesto 3']);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /tell the operator in your reply: skill sa-demo saved without approval as a fix \(bug\)/);
    assert.match(fx.git(fx.brain, 'log', '-1', '--format=%s'), /fix bug without approval \(krok vypísal 2 namiesto 3\)/);
    fs.writeFileSync(script, first.replace('log(1)', 'log(4)'));
    assert.match(save(['--script', script, '--fix', 'supplier', '--reason', 'dodávateľ zmenil formát']).out, /operator <YYYY-MM-DD>/);
    assert.equal(save(['--script', script, '--fix', 'supplier', '--reason', 'dodávateľ zmenil formát; operator 2026-12-13: áno, prispôsob']).status, 0);
    assert.match(save(['--script', script, '--fix', 'feature', '--reason', 'nová možnosť pre operátora']).out, /--fix feature: bug .* \| supplier/);
    r = fx.run('save.mjs', ['skill', 'sa-new', '--origin', 'error', '--fix', 'bug', '--reason', 'nový skill nie je oprava chyby', ...fresh], here);
    assert.match(r.out, /a new skill is no fix/);
  } finally { fx.cleanup?.(); }
});

// Operator 2026-12-01: a skill text has a budget that is hard only against growth, and a part read in one situation is a
// text file of the skill (--doc). A wrong refusal would block the save of a lesson (P-003), so the four cases are held.
test('skill budget: growth over the limit is refused, a shorter or moved text is saved; a text file must be named in SKILL.md', () => {
  const fx = setup();
  try {
    fs.writeFileSync(path.join(fx.brain, 'policy.json'), `${JSON.stringify({ limits: { skill_body_chars: 200, skill_doc_chars: 400 } })}\n`);
    const save = (extra) => fx.run('save.mjs', ['skill', 'bd-demo', '--origin', 'routine', ...extra]);
    const para = (n, w) => `${n}. ${`${w} `.repeat(12).trim()}.`;
    const small = `${para(1, 'krok')}\n\nnie ručne, lebo sa zabudne krok\n`;
    let r = save(['--description', 'Použi, keď skúšaš rozpočet skillu.', '--content', `${small}${para(2, 'dlhy')}\n${para(3, 'dalsi')}\n${para(4, 'tretí')}\n`]);
    assert.match(r.out, /body \d+ chars, budget 200: a body over the budget is saved only when it does not grow/);
    r = save(['--description', 'Použi, keď skúšaš rozpočet skillu.', '--content', small]);
    assert.equal(r.status, 0, r.out);
    const file = path.join(fx.brain, fs.readdirSync(fx.brain, { recursive: true }).map(String).find((f) => f.endsWith(path.join('bd-demo', 'SKILL.md'))));
    // a body that is already over the budget (an old skill): written straight into the brain
    fs.writeFileSync(file, fs.readFileSync(file, 'utf8') + `${para(2, 'stary')}\n${para(3, 'starsi')}\n${para(4, 'najstarsi')}\n`);
    fx.git(fx.brain, 'commit', '-qam', 'old skill over the budget', '--no-verify');
    const base = fx.git(fx.brain, 'rev-parse', '--short', 'HEAD');
    r = save(['--sed', 's/^nie ručne/nie ručne ani poloručne/']);
    assert.match(r.out, /a body over the budget is saved only when it does not grow/);
    r = save(['--sed', 's/^4\\. .*\\n//']);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /skill check warn: body \d+ chars, budget 200/);
    // a part moves into a text file: refused while SKILL.md does not name it, then saved and deployed
    const doc = path.join(fx.root, 'old-steps.md');
    fs.writeFileSync(doc, `${para(2, 'stary')}\n${para(3, 'starsi')}\n`);
    r = save(['--content', small, '--replace', '--base', base, '--doc', doc]);
    assert.match(r.out, /old-steps\.md is not named in SKILL\.md/);
    r = save(['--content', `${small}Staré kroky: čítaj old-steps.md.\n`, '--replace', '--base', base, '--doc', doc]);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /text file read on demand: \S+bd-demo\/old-steps\.md/);
    assert.ok(fs.existsSync(path.join(path.dirname(file), 'old-steps.md')));
    assert.doesNotMatch(r.out, /skill check warn: body/);
    // report-a101a862: a proper name in a script name passes when a text file of the skill names it
    const script = path.join(fx.root, 'sync-zentrada.mjs');
    fs.writeFileSync(script, '// Syncs the stock of the supplier.\n');
    fs.writeFileSync(doc, `${para(2, 'stary')}\nDodávateľ Zentrada.\n`);
    r = save(['--doc', doc, '--script', script]);
    assert.doesNotMatch(r.out, /must be English/);
    fs.writeFileSync(doc, `${para(2, 'stary')}\n`.repeat(8));
    r = save(['--doc', doc]);
    assert.match(r.out, /old-steps\.md \d+ chars, budget 400: a text file over the budget is saved only when it does not grow/);
    r = save(['--remove-doc', 'old-steps.md']);
    assert.match(r.out, /still names it/);
  } finally { fx.cleanup(); }
});

// 2026-12-15: the approver's yes came as a message with the stamp of the operator and save refused it as a turn started by
// a message; a stamp read in the turn (stamp_at) or a dialog answered in it is the operator's answer (D-0011).
test('--approved in a turn started by a message: refused, accepted after a stamped message read in the turn', async () => {
  const { threadStateFile } = await import('../scripts/config.mjs');
  const fx = setup({ thread: 'sa2', remote: false });
  try {
    withApprover(fx);
    const state = (extra) => { const f = threadStateFile(fx.brain, 'sa2'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ thread: 'sa2', turn_source: 'wake', turn_started_at: '2026-12-15T18:00:00.000Z', ...extra })); };
    const save = () => fx.run('save.mjs', ['skill', 'sa-wake', '--origin', 'routine', '--description', 'Použi, keď skúšaš schválenie pečiatkou.', '--content', 'Urob krok.\n\nnie ručne, lebo sa zabudne krok', '--approved', 'Jana 2026-12-15: schvaľujem'], { env: { WORKFLOW_MACHINE_ID: 'jana-pc' } });
    state({});
    let r = save();
    assert.notEqual(r.status, 0, r.out);
    assert.match(r.out, /turn started by a message/);
    state({ stamp_at: '2026-12-15T18:01:00.000Z' });
    r = save();
    assert.equal(r.status, 0, r.out);
  } finally { fx.cleanup?.(); }
});

// Operator 2026-12-19: on another machine a dialog "approved by <approver>" was answered by that machine's operator and the
// save named the approver. There only a stamped message of the approver's machine that names the skill is their yes.
test('off the machine of the approver: their dialog is no yes, a stamped message of their machine is; a fix is checked; the policy stays', async () => {
  const { threadStateFile } = await import('../scripts/config.mjs');
  const fx = setup({ thread: 'sa3', remote: false });
  try {
    withApprover(fx);
    const now = new Date().toISOString();
    const state = (stamped = []) => { const f = threadStateFile(fx.brain, 'sa3'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ thread: 'sa3', turn_source: 'operator', turn_started_at: '2026-12-15T18:00:00.000Z', dialog_approved_at: now, dialog_lifts: [{ at: now, text: 'Zmeniť skills.approver „Jana“ „Peter“ skills.approver_machine „jana-pc“ „other-pc“ skills.free_edits „sa-far“?\nZmeniť' }], stamped })); };
    const at = (machine, judge) => ({ env: { WORKFLOW_MACHINE_ID: machine, ...(judge ? { WORKFLOW_OVERLAP_JUDGE: 'on', WORKFLOW_OVERLAP_JUDGE_CMD: `cat > ${path.join(fx.root, 'asked.txt')}; echo '${JSON.stringify({ overlaps: [], ...judge })}'` } : {}) } });
    const save = (extra, opts = at('other-pc')) => fx.run('save.mjs', ['skill', 'sa-far', '--origin', 'routine', ...extra], opts);
    const fresh = ['--description', 'Použi, keď skúšaš schválenie na inom stroji.', '--content', 'Urob krok jeden.\n\nnie ručne, lebo sa zabudne krok'];
    state();
    let r = save([...fresh, '--approved', 'Jana to schválila']);
    assert.notEqual(r.status, 0, r.out);
    assert.match(r.out, /approval of Jana[\s\S]*a dialog or a word of the operator of this machine \(other-pc\) is not their yes[\s\S]*--maintainer/);
    // a stamp of the own machine, one that names another skill and one of yesterday prove nothing
    const msg = (extra) => ({ id: 'm1', by: 'jana-pc', at: now, text: 'Súhlasím so skillom sa-far v tomto znení.', ...extra });
    for (const bad of [{ by: 'other-pc' }, { text: 'Súhlasím so skillom sa-far-two.' }, { at: new Date(Date.now() - 25 * 3600000).toISOString() }]) {
      state([msg(bad)]);
      assert.notEqual(save([...fresh, '--approved', 'súhlasím']).status, 0, JSON.stringify(bad));
    }
    state([msg({})]);
    r = save([...fresh, '--approved', 'súhlasím']);
    assert.equal(r.status, 0, r.out);
    assert.match(fx.git(fx.brain, 'log', '-1', '--format=%s'), /approved by Jana \(message m1\): súhlasím/);
    // a fix: the judge holds what is more than a fix; a decision this account has just saved is a new request, not a bug
    state();
    const fix = (reason, opts) => save(['--sed', 's/krok jeden/krok jeden aj s kódom/', '--fix', 'bug', '--reason', reason], opts);
    r = fix('krok jeden zahodil kód výrobku', at('other-pc', { allowed: false, why: 'B: zahodený údaj' }));
    assert.match(r.out, /this is more than a fix: B: zahodený údaj[\s\S]*not their yes/);
    assert.match(fs.readFileSync(path.join(fx.root, 'asked.txt'), 'utf8'), /\n-Urob krok jeden\.\n\+Urob krok jeden aj s kódom\./);
    fs.mkdirSync(path.join(fx.brain, 'decisions'), { recursive: true });
    fs.writeFileSync(path.join(fx.brain, 'decisions', 'd-0007-kod.md'), `---\nkey: D-0007\nid: D-0007\ntitle: "Kód"\nstatus: valid\norigin: operator\ncreated: ${now.slice(0, 10)}\n---\n**Rozhodnuté:** kód\n`);
    const passes = at('other-pc', { allowed: true, why: 'oprava' });
    assert.match(fix('krok jeden nezapísal kód podľa D-0007', passes).out, /D-0007 was saved on this machine in the last 14 days/);
    assert.match(fix('krok jeden zahodil kód výrobku').out, /did not run \(judge off/, 'no check, no save');
    r = fix('krok jeden zahodil kód výrobku', passes);
    assert.equal(r.status, 0, r.out);
    // Operator 2026-12-19: the approver approves what the skill does, its input (a supplier, a price) its user. The files the
    // skill leaves open are saved without the yes (and with a name the skill text does not hold); the list itself and every other file are not.
    const supplier = path.join(fx.root, 'lib-supplier-kozap.mjs');
    fs.writeFileSync(supplier, '// Číta stránku dodávateľa kozap.\nexport const kozap = 1;\n');
    const list = ['--open-files', 'lib-supplier-*.mjs'];
    assert.match(save(['--script', supplier]).out, /what the skill runs \(lib-supplier-kozap\.mjs\)/);
    assert.match(save(list).out, /added open file:lib-supplier-\*\.mjs/, 'the user of the skill does not open it');
    assert.equal(save([...list, '--approved', 'áno'], at('jana-pc')).status, 0);
    r = save(['--script', supplier]);
    assert.equal(r.status, 0, r.out);
    assert.match(fx.git(fx.brain, 'log', '-1', '--format=%s'), /open files of the skill, no approval: lib-supplier-kozap\.mjs/);
    const other = path.join(fx.root, 'send-price.mjs');
    fs.writeFileSync(other, '// Pošle cenu do obchodu.\nexport const send = 1;\n');
    assert.match(save(['--script', `${supplier},${other}`]).out, /what the skill runs \(send-price\.mjs\)/);
    // the other ways to the same file and to the policy
    assert.match(fx.run('save.mjs', ['skill', 'sa-far', '--remove', '--reason', 'netreba'], at('other-pc')).out, /its removal needs the approval of Jana/);
    assert.match(fx.run('brain.mjs', ['write', 'skills/agentic/sa-far/SKILL.md', '--message', 'x', '--content', 'x'], at('other-pc')).out, /only by save\.mjs skill/);
    // Operator 2027-01-01: the approver leaves the edits of one skill to the agent; only on their machine, only a saved skill.
    const edit = (machine, n) => fx.run('save.mjs', ['skill', 'sa-far', '--origin', 'routine', '--content', `Urob krok ${n} a skontroluj výsledok.\n\nnie naslepo, lebo sa stratia dáta`, '--replace'], at(machine));
    assert.match(edit('jana-pc', 1).out, /only with the approval of Jana[\s\S]*approver --free sa-far/);
    assert.match(fx.run('brain.mjs', ['approver', '--free', 'sa-far'], at('other-pc')).out, /only a thread on jana-pc changes it/);
    assert.match(fx.run('brain.mjs', ['approver', '--free', 'sa-none'], at('jana-pc')).out, /no saved skill sa-none/);
    assert.match(fx.run('brain.mjs', ['approver', '--free', 'sa-far'], { env: { ...at('jana-pc').env, WORKFLOW_THREAD_ID: 'agent' } }).out, /skills\.free_edits/, 'an agent does not free a skill by itself');
    r = fx.run('brain.mjs', ['approver', '--free', 'sa-far'], at('jana-pc'));
    assert.match(r.out, /edits without approval there: sa-far/, r.out);
    r = edit('jana-pc', 2);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /tell the operator in your reply, in one sentence, what changed in skill sa-far/);
    assert.match(edit('other-pc', 3).out, /only with the approval of Jana/, 'another machine still asks');
    const approver = (machine) => fx.run('brain.mjs', ['approver', 'Peter', '--machine', 'other-pc'], at(machine));
    assert.match(approver('other-pc').out, /only a thread on jana-pc changes it/, 'a yes in a dialog of the other machine does not hand the approval over');
    r = approver('jana-pc');
    assert.equal(r.status, 0, r.out);
    assert.match(fx.run('brain.mjs', ['approver'], at('jana-pc')).out, /approver of skills: Peter on other-pc/);
  } finally { fx.cleanup?.(); }
});

// Operator 2026-12-19: without an approver in the policy the author of a skill approves its changes.
test('without a policy approver an edit of a skill of another operator needs their yes; own skills and a brain of one machine do not', () => {
  const fx = setup({ thread: 'sa4', remote: false });
  try {
    const save = (extra, opts) => fx.run('save.mjs', ['skill', 'sa-author', '--origin', 'routine', ...extra], opts);
    const other = { env: { GIT_AUTHOR_NAME: 'Jana', GIT_AUTHOR_EMAIL: 'jana@t' } };
    let r = save(['--description', 'Použi, keď skúšaš autora skillu.', '--content', 'Urob krok jeden.\n\nnie ručne, lebo sa zabudne krok'], other);
    assert.equal(r.status, 0, r.out);
    for (const m of ['a-pc', 'b-pc']) fs.rmSync(path.join(fx.brain, 'logs', m), { recursive: true, force: true });
    assert.equal(save(['--sed', 's/krok jeden/krok prvý/']).status, 0, 'one machine: another git name is the same person');
    for (const m of ['a-pc', 'b-pc']) fs.mkdirSync(path.join(fx.brain, 'logs', m), { recursive: true });
    r = save(['--sed', 's/krok prvý/krok druhý/']);
    assert.notEqual(r.status, 0, r.out);
    assert.match(r.out, /approval of Jana \(the author of the skill\)/);
  } finally { fx.cleanup?.(); }
});

test('an edit that widens a skill (a new description or a new text file) is judged against the workflow skills as a new one is; another edit asks no judge (operator 2026-12-17)', () => {
  const fx = setup();
  try {
    // The judge of the test finds workflow:proposal in every prompt that lists it (WORKFLOW_OVERLAP_JUDGE_CMD, scripts/overlap.mjs).
    const env = { WORKFLOW_OVERLAP_JUDGE: 'on', WORKFLOW_OVERLAP_JUDGE_CMD: `node -e "let s='';process.stdin.on('data',(d)=>s+=d).on('end',()=>console.log(JSON.stringify({overlaps:/## id: workflow:proposal/.test(s)?[{id:'workflow:proposal',how:'forma stránky'}]:[]})))"` };
    const save = (extra) => fx.run('save.mjs', ['skill', 'wr-demo', '--origin', 'routine', ...extra], { env });
    const judged = /skill wr-demo against the existing skills \(1\): workflow:proposal: forma stránky; a rule of the workflow has no second copy/;
    let r = save(['--description', 'Použi, keď počítaš tržby e-shopu za mesiac.', '--content', '1. Sčítaj tržby z exportu objednávok.\n']);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, judged, 'a new skill');
    r = save(['--sed', 's/Sčítaj/Spočítaj/']);
    assert.equal(r.status, 0, r.out);
    assert.doesNotMatch(r.out, /against the existing skills/, 'an edit that does not widen the skill asks no judge');
    r = save(['--description', 'Použi, keď píšeš report alebo prehľad tržieb pre operátora.']);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, judged, 'a new description');
    const doc = path.join(fx.project, 'layout.md');
    fs.writeFileSync(doc, '# Vzhľad stránky\n\nHlava je tmavý pás.\n');
    r = save(['--content', '1. Spočítaj tržby z exportu objednávok.\n2. Stránku stav podľa layout.md.\n', '--replace', '--doc', doc]);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, judged, 'a new text file');
  } finally { fx.cleanup(); }
});

test('a new skill too narrow for its craft is refused before the write and before an approval is asked; --recurring and a part of a set pass (operator 2026-12-31)', () => {
  const fx = setup();
  try {
    const policy = path.join(fx.brain, 'policy.json');
    fs.writeFileSync(policy, `${JSON.stringify({ ...JSON.parse(fs.readFileSync(policy, 'utf8')), skills: { approver: 'Jana', approver_machine: ['jana-pc'] } }, null, 2)}\n`);
    fx.git(fx.brain, 'commit', '-qam', 'approver', '--no-verify');
    const env = { WORKFLOW_MACHINE_ID: 'other-pc', WORKFLOW_OVERLAP_JUDGE: 'on', WORKFLOW_OVERLAP_JUDGE_CMD: `node -e "let s='';process.stdin.on('data',(d)=>s+=d).on('end',()=>console.log(JSON.stringify({overlaps:[],...(/scope: a skill/.test(s)?{scope:'slice',scope_why:'jeden sviatok',wider:'grafika'}:{})})))"` };
    const save = (...extra) => fx.run('save.mjs', ['skill', 'prianie-novy-rok', '--origin', 'error', '--description', 'Použi, keď robíš novoročné prianie.', '--content', '1. Krátke zadanie.\n', ...extra], { env });
    const narrow = save();
    assert.notEqual(narrow.status, 0);
    assert.match(narrow.out, /too narrow \(jeden sviatok\).*here grafika/);
    assert.doesNotMatch(narrow.out, /approval of Jana/);
    assert.match(save('--recurring', 'vlani aj tento rok, iný postup ako grafika').out, /approval of Jana/);
  } finally { fx.cleanup(); }
});
