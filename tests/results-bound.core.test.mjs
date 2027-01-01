// keep: core
// P-078 (data protection): a result of a topic is bound to its work file and never goes stale; the work files shown to the
// operator (Artifact, html_preview), cited by the handover or saved earlier under the same name are saved without a
// command at the end of the turn; done --topic saves before the work files end and refuses while a handover cites a
// folder of them; another open topic that cites them gets them saved into its own results, also when it names them by
// a path from `tmp/`, a pattern or a bare name beside a cited file. The results of a topic with a project repo lie in that
// repo (2026-12-08): the close and the end of a turn write them there, and older ones move from the brain without a loss.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { domain3, gitq } from './layout-2-helpers.mjs';
import { syncResults, citedWork, resultsHome } from '../scripts/results.mjs';
import { ownCloneDir } from '../scripts/own-clone.mjs';
import { loadContext } from '../scripts/config.mjs';

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const tmp = (fx, id, rel) => path.join(fx.brain, 'topics', id, 'tmp', ...rel.split('/'));
const inGit = (fx, rel) => gitq(fx.brain, 'show', `HEAD:${rel}`);
// A result of a topic with a project repo: on origin of that repo.
const inRepo = (fx, rel) => fx.showOrigin(fx.projectOrigin, `main:${rel}`).replace(/\n$/, '');
const repoFiles = (fx) => fx.onOrigin(fx.projectOrigin, 'main').filter((f) => f.startsWith('topics/'));
// A released end of the turn (the second attempt passes the protocol checks, spec 10.3): only the writes are tested.
const stop = (fx) => fx.hook('stop.mjs', { stop_hook_active: true, last_assistant_message: 'ok\n\n**Stav:** hotovo' });
const DONE = ['--topic', '--verified', 'observed', '--knowledge', 'nic nové'];

test('a saved result follows its work file; shown, cited and older same-name work files are saved at the end of the turn', () => {
  const fx = domain3({ web: false });
  try {
    fx.thread();
    // Only a human writes into the target branch of this project: the results of its topics stay in the brain, as those
    // of a topic without a project repo do.
    const cfg = path.join(fx.project, '.workflow.json');
    fs.writeFileSync(cfg, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfg, 'utf8')), target_protected: true }));
    assert.equal(fx.run('topic.mjs', ['create', 't1', '--subject', 'Parametre', '--class', 'ops']).status, 0);
    // save.mjs result from the work files binds the result to its source.
    write(tmp(fx, 't1', 'register.json'), '{"types":1}\n');
    let r = fx.run('save.mjs', ['result', tmp(fx, 't1', 'register.json')]);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /bound to topics\/t1\/tmp\/register\.json/);
    assert.equal(fx.json('topics/t1/.tema.json').results['register.json'].from, 'topics/t1/tmp/register.json');
    // The work copy changes later (a decision adds a type): the end of the turn copies it over the saved result.
    write(tmp(fx, 't1', 'register.json'), '{"types":2}\n');
    // A page published from the work files, a generator the handover names, and an older result saved before binding.
    write(tmp(fx, 't1', 'stranka.html'), '<p>v1</p>\n');
    fx.hook('post-tool-use.mjs', { hook_event_name: 'PostToolUse', tool_name: 'Artifact', tool_input: { file_path: tmp(fx, 't1', 'stranka.html') }, tool_response: 'published https://claude.ai/artifact/AbC123' });
    assert.equal(inGit(fx, 'topics/t1/stranka.html'), '<p>v1</p>', 'the shown page is saved at once');
    assert.equal(fx.json('topics/t1/.tema.json').results['stranka.html'].url, 'https://claude.ai/artifact/AbC123');
    write(tmp(fx, 't1', 'gen/gen-page.mjs'), 'console.log(1)\n');
    assert.equal(fx.run('save.mjs', ['handover', 't1', '--task', 'T', '--done', 'stránka z tmp/gen/gen-page.mjs; heslo v tmp/gen/pw.txt; záloha v tmp/zalohy/export-1.csv; objednávky v tmp/objednavky.jsonl, surové v tmp/raw/notes.json', '--next', '']).status, 0);
    write(tmp(fx, 't1', 'zalohy/export-1.csv'), 'a;b\n');
    // report-3bb6d49e: cited raw orders with the account numbers of customers went into git, twice (the second time from
    // tmp/raw/). Documentation IBANs of five banks.
    const ibans = ['SK3112000000198742637541', 'CZ6508000000192000145399', 'DE89370400440532013000', 'GB82WEST12345698765432', 'NL91ABNA0417164300'];
    write(tmp(fx, 't1', 'objednavky.jsonl'), ibans.map((x, i) => JSON.stringify({ id: i, note: `vrátiť na ${x}` })).join('\n'));
    write(tmp(fx, 't1', 'raw/notes.json'), '{}\n');
    write(tmp(fx, 't1', 'gen/pw.txt'), 'q7Lw-example\n');
    fs.chmodSync(tmp(fx, 't1', 'gen/pw.txt'), 0o600);
    write(path.join(fx.brain, 'topics', 't1', 'velkosti.html'), 'old\n');
    gitq(fx.brain, 'add', '-A'); gitq(fx.brain, 'commit', '-q', '--no-verify', '-m', 'older result');
    write(tmp(fx, 't1', 'velkosti.html'), 'new, marked invalid\n');
    write(tmp(fx, 't1', 'stranka.html'), '<p>v2</p>\n');
    write(tmp(fx, 't1', 'pomocny.txt'), 'intermediate\n');
    // report-ccf81a90: screenshots named as evidence, of this topic and of another one, went into git with names of customers.
    for (const t of ['t1', 'ina']) write(tmp(fx, t, `snimky/${t}-1.png`), 'PNG\0\0');
    write(tmp(fx, 'ina', 'zistenia.md'), 'x\n');
    assert.equal(fx.run('save.mjs', ['handover', 't1', '--done', 'snímky tmp/snimky/*.png, topics/ina/tmp/snimky/*.png a topics/ina/tmp/zistenia.md']).status, 0);
    stop(fx);
    for (const f of ['t1-1.png', 'ina-1.png', 'zistenia.md']) assert.ok(!fx.exists(`topics/t1/${f}`), `${f} is not put into git`);
    assert.equal(inGit(fx, 'topics/t1/register.json'), '{"types":2}');
    assert.equal(inGit(fx, 'topics/t1/stranka.html'), '<p>v2</p>', 'a republished page follows its source');
    assert.equal(inGit(fx, 'topics/t1/gen-page.mjs'), 'console.log(1)', 'a work file the handover cites is saved');
    assert.equal(inGit(fx, 'topics/t1/velkosti.html'), 'new, marked invalid', 'an older result follows the one work file of its name');
    assert.ok(!fx.exists('topics/t1/pomocny.txt'), 'an intermediate file nobody named stays in the work files');
    assert.ok(!fx.exists('topics/t1/export-1.csv'), 'a cited backup or export is no result (2026-11-18)');
    assert.ok(!fx.exists('topics/t1/objednavky.jsonl'), 'a list of personal data is not put into git');
    assert.ok(!fx.exists('topics/t1/raw-notes.json'), 'cited raw data is no result');
    if (process.platform !== 'win32') assert.ok(!fx.exists('topics/t1/pw.txt'), 'a work file closed to its owner (600) is not put into git (report-8ea2b716)');
    const bound = fx.json('topics/t1/.tema.json').results;
    assert.match(bound['objednavky.jsonl'].refused.why, /personal data \(IBAN 5\)/);
    assert.equal(bound['gen-page.mjs'].via, 'handover');
    assert.equal(bound['velkosti.html'].via, 'inferred');
    // Saving the same source again needs no --replace.
    write(tmp(fx, 't1', 'register.json'), '{"types":3}\n');
    r = fx.run('save.mjs', ['result', tmp(fx, 't1', 'register.json')]);
    assert.equal(r.status, 0, r.out);
    assert.equal(inGit(fx, 'topics/t1/register.json'), '{"types":3}');
    // report-dd808277: the holder removed a saved page and its work file with rm and wrote over another result by hand.
    // Left uncommitted, that blocked the update of the brain for every thread: the end of the turn commits it as it is.
    fs.rmSync(tmp(fx, 't1', 'stranka.html'));
    fs.rmSync(path.join(fx.brain, 'topics', 't1', 'stranka.html'));
    write(path.join(fx.brain, 'topics', 't1', 'gen-page.mjs'), 'console.log(2)\n');
    stop(fx);
    assert.equal(gitq(fx.brain, 'status', '--porcelain', '--untracked-files=no'), '', 'the brain has no uncommitted change');
    assert.ok(!gitq(fx.brain, 'ls-tree', '-r', '--name-only', 'HEAD').includes('topics/t1/stranka.html'), 'the removal is in git');
    assert.equal(inGit(fx, 'topics/t1/gen-page.mjs'), 'console.log(2)', 'the hand change is in git');
    // The work file without the personal data is saved; its binding forgets the refusal.
    write(tmp(fx, 't1', 'objednavky.jsonl'), '{"id":0}\n');
    stop(fx);
    assert.equal(inGit(fx, 'topics/t1/objednavky.jsonl'), '{"id":0}');
    assert.equal(fx.json('topics/t1/.tema.json').results['objednavky.jsonl'].refused, undefined);
    assert.equal(fx.json('topics/t1/.tema.json').results['stranka.html'], undefined, 'a removed result has no binding');
  } finally { fx.cleanup(); }
});

test('done --topic saves before the work files end: a cited folder refuses the close, another topic citing a work file gets it saved', () => {
  const fx = domain3({ defaultRepo: 'project', web: false });
  try {
    fx.thread();
    assert.equal(fx.run('topic.mjs', ['create', 'a1', '--subject', 'Skill', '--class', 'ops']).status, 0);
    write(tmp(fx, 'a1', 'nazvoslovie/podklady.md'), '# Podklady\n');
    write(tmp(fx, 'a1', 'nazvoslovie/raw.json'), '{}\n');
    for (const [rel, text] of [['data-web.json', '{"web":1}'], ['skripty/crops.mjs', '// crops'], ['skripty/tint.mjs', '// tint'], ['merania/m1.png', 'png'], ['merania/poznamka.txt', 'txt']]) write(tmp(fx, 'a1', rel), `${text}\n`);
    assert.equal(fx.run('save.mjs', ['handover', 'a1', '--task', 'T', '--done', 'podklady v tmp/nazvoslovie/', '--next', '']).status, 0);
    // Another open topic (another thread) reads a work file of a1: its handover cites it by the brain path.
    const other = { env: { WORKFLOW_THREAD_ID: 'b-thread' } };
    let r0 = fx.run('topic.mjs', ['create', 'b1', '--subject', 'Názvy', '--class', 'ops'], other);
    assert.equal(r0.status, 0, r0.out);
    // b1 cites its own work file too, named against P-049 (a project 2026-11-18: it refused the close of a1).
    write(tmp(fx, 'b1', 'SKILL-navrh.md'), '# Návrh\n');
    write(tmp(fx, 'a1', 'merania/m2.png'), 'PNG\0\0');
    r0 = fx.run('save.mjs', ['handover', 'b1', '--task', 'T', '--done', `podklady: ${path.basename(fx.brain)}/topics/a1/tmp/nazvoslovie/podklady.md; návrh tmp/SKILL-navrh.md; dáta tmp/data-web.json, skripty tmp/skripty/crops.mjs a tint.mjs, merania tmp/merania/*.png, pomocné tmp/_pomocne/ a tmp/prazdny/`, '--next', ''], other);
    assert.equal(r0.status, 0, r0.out);
    // report-3223e224, report-acf4fde1: b1 names folders of its own that are gone (the helper folder goes with every
    // turn); a1 has an empty folder and a helper folder with a file of those names: no refusal for them.
    fs.mkdirSync(tmp(fx, 'a1', 'prazdny'), { recursive: true });
    write(tmp(fx, 'a1', '_pomocne/pokus.mjs'), '// pokus\n');
    let r = fx.run('done.mjs', [...DONE, '--topic-id', 'a1']);
    assert.equal(r.status, 1, r.out);
    assert.doesNotMatch(r.stderr, /_pomocne|prazdny/, 'an empty cited folder and the helper folder end nothing');
    assert.match(r.stderr, /the handover of a1 cites the folder topics\/a1\/tmp\/nazvoslovie\/ \(2 file\(s\)\)/);
    assert.ok(fs.existsSync(tmp(fx, 'a1', 'nazvoslovie/raw.json')), 'nothing of the work files is removed');
    assert.equal(inRepo(fx, 'topics/b1/podklady.md'), '# Podklady', 'the work file b1 cites is saved into b1 before a1 ends');
    // A report 2026-12-08 (a cancelled topic took them with it): b1 cites work files of a1 the way a1 named them: a path
    // from `tmp/`, a bare name beside a cited file and a pattern. A pattern of a whole folder is the folder.
    for (const [name, text] of [['data-web.json', '{"web":1}'], ['crops.mjs', '// crops'], ['tint.mjs', '// tint'], ['m1.png', 'png']]) assert.equal(inRepo(fx, `topics/b1/${name}`), text, `${name} is saved into b1`);
    assert.ok(!repoFiles(fx).includes('topics/b1/poznamka.txt'), 'a file the pattern does not match is not saved');
    assert.deepEqual(citedWork(fx.brain, 'b1', 'merania z a1: tmp/merania/*', { or: 'a1' }), { files: [], dirs: [tmp(fx, 'a1', 'merania')] });
    // report-4396e0aa: a handover that does not name a1 cites a work file of its own (gone), not one of a1.
    assert.deepEqual(citedWork(fx.brain, 'b1', 'venv tmp/merania/*', { or: 'a1' }), { files: [], dirs: [] });
    assert.ok(!repoFiles(fx).some((f) => /skill-navrh/i.test(f)), 'nothing else of b1 is synced by the close of a1');
    assert.deepEqual(gitq(fx.brain, 'ls-tree', '-r', '--name-only', 'HEAD', '--', 'topics/b1').split('\n'), ['topics/b1/.tema.json', 'topics/b1/handover.md'], 'the brain holds the record and the handover, no result');
    // b1's own sync saves it under a name by P-049.
    const b1 = syncResults(fx.brain, 'b1', { ctx: loadContext({ project: fx.project }) });
    assert.deepEqual(b1.saved.map((x) => x.name), ['skill-navrh.md']);
    // The manager saves what is needed and rewrites the handover: the close goes on.
    assert.equal(fx.run('save.mjs', ['result', tmp(fx, 'a1', 'nazvoslovie/podklady.md'), '--topic', 'a1']).status, 0);
    assert.equal(fx.run('save.mjs', ['handover', 'a1', '--task', 'T', '--done-replace', 'podklady v podklady.md', '--next', '']).status, 0);
    r = fx.run('done.mjs', [...DONE, '--topic-id', 'a1']);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /\? podklady\.md/, 'the saved result goes to the triage');
    assert.ok(!repoFiles(fx).includes('topics/b1/m2.png') && !repoFiles(fx).includes('topics/a1/m2.png'), 'a cited image is not put into git');
    const triage = path.join(fx.project, 'triage.txt');
    fs.writeFileSync(triage, 'zanikne podklady.md\n');
    r = fx.run('done.mjs', [...DONE, '--topic-id', 'a1', '--triage', triage]);
    assert.equal(r.status, 0, r.out);
    assert.ok(fs.existsSync(tmp(fx, 'a1', 'merania/m2.png')), 'it stays on the machine');
    assert.ok(!fs.existsSync(tmp(fx, 'a1', 'merania/poznamka.txt')), 'the other work files end');
  } finally { fx.cleanup(); }
});

test('results of a topic with a project repo: the end of a turn writes them into the repo, older ones move from the brain in two syncs, a failed write loses nothing', () => {
  const fx = domain3({ defaultRepo: 'project', web: false });
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-other-'));
  try {
    fx.thread();
    assert.equal(fx.run('topic.mjs', ['create', 't1', '--subject', 'Parametre', '--class', 'ops']).status, 0);
    // Results saved before 2026-12-08 lie in the topic folder of the brain, in git; one is bound to its work file.
    write(path.join(fx.brain, 'topics', 't1', 'stary.md'), '# starý\n');
    write(path.join(fx.brain, 'topics', 't1', 'data', 'vnorene.json'), '{"a":1}\n');
    gitq(fx.brain, 'add', '-A'); gitq(fx.brain, 'commit', '-q', '--no-verify', '-m', 'older results'); gitq(fx.brain, 'push', '-q', 'origin', 'HEAD');
    write(tmp(fx, 't1', 'stranka.html'), '<p>v1</p>\n');
    fx.hook('post-tool-use.mjs', { hook_event_name: 'PostToolUse', tool_name: 'Artifact', tool_input: { file_path: tmp(fx, 't1', 'stranka.html') }, tool_response: 'published https://claude.ai/artifact/AbC123' });
    assert.equal(inRepo(fx, 'topics/t1/stranka.html'), '<p>v1</p>', 'the shown page is saved at once, into the project repo');
    assert.equal(fx.json('topics/t1/.tema.json').results['stranka.html'].from, 'topics/t1/tmp/stranka.html', 'the binding stays in the brain');
    assert.ok(!fx.exists('topics/t1/stranka.html'), 'no copy of the result in the brain');
    // First sync: the older results are copied into the repo and stay in the brain until the repo is read back.
    assert.equal(inRepo(fx, 'topics/t1/stary.md'), '# starý');
    assert.equal(inRepo(fx, 'topics/t1/data/vnorene.json'), '{"a":1}');
    assert.ok(fx.exists('topics/t1/stary.md'), 'the brain copy stays until origin of the repo holds the result');
    // A write the repo refuses (a hook of origin) loses nothing and removes nothing from the brain.
    write(tmp(fx, 't1', 'stranka.html'), '<p>v2</p>\n');
    const refuse = path.join(fx.projectOrigin, 'hooks', 'pre-receive');
    fs.writeFileSync(refuse, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    stop(fx);
    assert.ok(fx.exists('topics/t1/tmp/stranka.html'));
    fs.rmSync(refuse);
    assert.equal(inRepo(fx, 'topics/t1/stranka.html'), '<p>v1</p>');
    // Next end of a turn: the changed source goes into the repo, the moved results leave the brain (their history stays).
    stop(fx);
    assert.equal(inRepo(fx, 'topics/t1/stranka.html'), '<p>v2</p>', 'the result follows its work file in the repo');
    assert.deepEqual(gitq(fx.brain, 'ls-tree', '-r', '--name-only', 'HEAD', '--', 'topics/t1').split('\n'), ['topics/t1/.tema.json', 'topics/t1/handover.md'].filter((f) => fx.exists(f)), 'the brain keeps the index of the topic only');
    assert.deepEqual(repoFiles(fx), ['topics/t1/data/vnorene.json', 'topics/t1/stary.md', 'topics/t1/stranka.html']);
    assert.equal(gitq(fx.brain, 'status', '--porcelain', '--untracked-files=no'), '');
    assert.ok(fs.existsSync(path.join(fx.project, 'topics', 't1', 'stranka.html')), 'the checkout of the project shows the result');
    assert.equal(gitq(ownCloneDir(fx.project), 'status', '--porcelain'), '', 'the own clone holds nothing of its own');
    // An unchanged turn writes nothing into the repo.
    const head = gitq(fx.projectOrigin, 'rev-parse', 'main');
    stop(fx);
    assert.equal(gitq(fx.projectOrigin, 'rev-parse', 'main'), head);
    // report-f02efebf: a machine on an older workflow changed a moved result in the brain again. The copy in the repo is an
    // earlier version of that file, so the brain file goes into the repo, also when its commit is the older one by time.
    write(path.join(fx.brain, 'topics', 't1', 'stary.md'), '# starý, doplnený\n');
    gitq(fx.brain, 'add', '-A');
    const old = spawnSync('git', ['commit', '-q', '--no-verify', '-m', 'a result saved by an older workflow'], { cwd: fx.brain, env: { ...process.env, GIT_AUTHOR_DATE: '2020-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2020-01-01T00:00:00Z' } });
    assert.equal(old.status, 0);
    stop(fx);
    assert.equal(inRepo(fx, 'topics/t1/stary.md'), '# starý, doplnený', 'the newer content of the brain file is not dropped');
    // Another machine saved a result of the topic: the session start pulls the brain and brings the repo of the project too.
    gitq(other, 'clone', '-q', fx.projectOrigin, 'repo');
    write(path.join(other, 'repo', 'topics', 't1', 'iny-stroj.md'), 'x\n');
    gitq(path.join(other, 'repo'), 'add', '-A');
    const who = (key) => `${key}=${gitq(fx.project, 'config', key)}`;
    gitq(path.join(other, 'repo'), '-c', who('user.name'), '-c', who('user.email'), 'commit', '-q', '--no-verify', '-m', 'a result of another machine');
    gitq(path.join(other, 'repo'), 'push', '-q', 'origin', 'HEAD:main');
    fx.hook('session-start.mjs', { source: 'resume' });
    assert.ok(fs.existsSync(path.join(fx.project, 'topics', 't1', 'iny-stroj.md')), 'the checkout shows the result of the other machine');
    assert.ok(resultsHome(loadContext({ project: fx.project }), 't1').has('iny-stroj.md'), 'and the planner reads it');
  } finally { fx.cleanup(); fs.rmSync(other, { recursive: true, force: true }); }
});

// Bob 2026-12-21 (report-ace83b81): a topic created for a repo (`project`, no repos of its own) saved its result into the
// default repo of the domain and pushed it to main there; its project goes first.
test('a topic whose project is a repo of the domain targets that repo, not the default repo of the domain', async () => {
  const { targetRepos } = await import('../scripts/target.mjs');
  const fx = domain3({ defaultRepo: 'web' });
  try {
    const ctx = loadContext({ project: fx.project });
    assert.deepEqual(targetRepos(ctx, { id: 'a', project: 'project', repos: { main: null, list: [] } }), { main: 'project', list: ['project'], from: 'project' });
    // A project that is no repo of the domain (a persona's mail project, the brain) keeps the default.
    assert.equal(targetRepos(ctx, { id: 'b', project: 'bob', repos: { main: null, list: [] } }).main, 'web');
    assert.equal(targetRepos(ctx, { id: 'c', project: 'brain', repos: { main: null, list: [] } }).main, 'web');
  } finally { fx.cleanup(); }
});
