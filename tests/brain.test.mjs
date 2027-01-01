// keep: core
// P-040, P-037, P-025: brain writer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync, spawn } from 'node:child_process';
import { setup, memoryRecord } from './helpers.mjs';
import { setup3 } from './layout-2-helpers.mjs';
import { PLUGIN_ROOT } from '../scripts/util.mjs';

test('write into a topic by a thread that is not the holder is refused', () => {
  const fx = setup({ second: true });
  try {
    assert.equal(fx.run('topic.mjs', ['create', 't1', '--subject', 'Test topic', '--class', 'ops']).status, 0);
    const r = fx.runB('brain.mjs', ['write', 'topics/t1/handover.md', '--message', 'x', '--content', '## Zadanie\nx\n## Hotové\n-\n## Ďalší krok\n-\n## Súbory\n-\n## Otvorené otázky\n-\n## Úlohy pre operátora\n-\n']);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /held by thread a1/);
  } finally { fx.cleanup(); }
});

test('write in a subagent is refused', () => {
  const fx = setup();
  try {
    const r = fx.run('brain.mjs', ['write', 'memory/operator-operator.md', '--message', 'x', '--content', memoryRecord('operator-operator')], { env: { WORKFLOW_AGENT_ID: 'sub1' } });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /subagent/);
  } finally { fx.cleanup(); }
});

test('record with a diacritic key or a file in local/ is refused', () => {
  const fx = setup();
  try {
    const r = fx.run('brain.mjs', ['write', 'memory/sluzba-x.md', '--message', 'x', '--content', '---\nkey: služba-x\norigin: operator\n---\nx\n']);
    assert.equal(r.status, 1);
    assert.match(r.stderr, /diacritics/);
    const r2 = fx.run('brain.mjs', ['write', 'local/index/memory.md', '--message', 'x', '--content', 'x']);
    assert.equal(r2.status, 1);
    assert.match(r2.stderr, /local\//);
  } finally { fx.cleanup(); }
});

// Operator 2026-12-09: a file changed on two machines stopped the sync and the start of every session of the machine
// until the operator chose a side. The sync settles it and the agent gets the task.
test('same file changed on two machines: never mixed by lines, the newer version is kept whole, both are in the pushed history and the agent gets the task', () => {
  const fx = setup({ second: true });
  try {
    const record = (line) => memoryRecord('service-x', `first\nsecond\nthird\n${line}`);
    const write = (run, text, env = {}) => run('brain.mjs', ['write', 'memory/service-x.md', '--message', 'x', '--content', text], { env });
    const at = (date, env = {}) => ({ ...env, GIT_COMMITTER_DATE: date });
    assert.equal(write(fx.run, record('base'), at('2026-01-01T00:00:00Z')).status, 0);
    fx.git(fx.brainB, 'pull', '-q', '--rebase', 'origin', 'main');
    // Machine A changes the last line. Machine B changed the first line before that and had not pushed.
    assert.equal(write(fx.run, record('last of A'), at('2026-03-01T00:00:00Z')).status, 0);
    const ofA = fx.git(fx.origin, 'rev-parse', 'main:memory/service-x.md');
    let r = write(fx.runB, record('base').replace('first', 'first of B'), at('2026-02-01T00:00:00Z', fx.envB));
    assert.equal(r.status, 0, r.out);
    assert.doesNotMatch(r.stdout, /conflict|unpushed/);
    assert.equal(fx.git(fx.origin, 'rev-parse', 'main:memory/service-x.md'), ofA, "origin's newer version, not the two changes mixed by lines");
    const ofB = fx.git(fx.origin, 'rev-parse', 'main~1:memory/service-x.md');
    assert.match(fx.git(fx.origin, 'cat-file', '-p', ofB), /first of B\nsecond\nthird\nbase/, 'the version of machine B, whole, is in the history of origin');
    assert.equal(fx.git(fx.brainB, 'status', '--porcelain'), '', 'the clone is clean');
    r = fx.runB('brain.mjs', ['sync']);
    assert.match(r.stdout, new RegExp(`^brain: memory/service-x\\.md was changed on two machines \\(this machine 2026-02-01 00:00 UTC, origin 2026-03-01 00:00 UTC\\)\\. The newer version, origin's, is kept whole and the work goes on\\. Settle it yourself, with no question to the operator: read the other version \\(git -C \\S+ cat-file -p ${ofB}\\)`, 'm'));
    // The newer one is of this machine: it stays. The sync of a hook has no output, so the next prompt carries the task.
    assert.equal(write(fx.run, record('newer of A'), at('2026-04-01T00:00:00Z')).status, 0);
    const older = fx.git(fx.origin, 'rev-parse', 'main:memory/service-x.md');
    r = write(fx.runB, record('newest of B'), at('2026-05-01T00:00:00Z', fx.envB));
    assert.equal(r.status, 0, r.out);
    assert.doesNotMatch(r.stdout, /conflict|unpushed/);
    assert.match(fx.git(fx.origin, 'show', 'main:memory/service-x.md'), /^first\nsecond\nthird\nnewest of B/m);
    const prompt = () => fx.hook('user-prompt-submit.mjs', { prompt: 'x' }, { cwd: fx.projectB, env: fx.envB }).context || '';
    assert.match(prompt(), new RegExp(`brain: memory/service-x\\.md was changed on two machines .*The newer version, this machine's, is kept whole .*cat-file -p ${older}\\)`));
    assert.doesNotMatch(prompt(), /changed on two machines/, 'shown once');
    // A machine that cannot take origin in gives no number to a decision: numbered from its old state, it gave the ID of a
    // decision another machine had saved meanwhile (reproduced 2026-12-09).
    fs.renameSync(fx.origin, `${fx.origin}.off`);
    const d = fx.runB('save.mjs', ['decision', 'Of machine B', '--what', 'x', '--reason', 'y', '--origin', 'agent', '--relates-to', 'service-x']);
    assert.equal(d.status, 1, d.out);
    assert.match(d.stderr, /decision not saved: the brain could not be brought to the state of origin \(fetch failed/);
    assert.equal(fx.git(fx.brainB, 'ls-files', 'decisions/d-*'), '');
  } finally { fx.cleanup(); }
});

test('handover changed on two machines: both versions kept with a notice, pushed', () => {
  const fx = setup({ second: true });
  try {
    assert.equal(fx.run('topic.mjs', ['create', 'ho', '--subject', 'Ho', '--class', 'ops']).status, 0);
    assert.equal(fx.run('save.mjs', ['handover', 'ho', '--task', 'T', '--done', 'x', '--next', 'base']).status, 0);
    fx.git(fx.brainB, 'pull', '-q', '--rebase', 'origin', 'main');
    assert.equal(fx.run('save.mjs', ['handover', 'ho', '--task', 'T', '--done', 'x', '--next', 'next from A']).status, 0);
    fs.writeFileSync(path.join(fx.brainB, 'topics/ho/handover.md'), fx.read('topics/ho/handover.md', fx.brainB).replace('base', 'next from B'));
    fx.git(fx.brainB, 'commit', '-q', '--no-verify', '-am', 'b handover');
    const r = fx.runB('brain.mjs', ['sync']);
    assert.equal(r.status, 0, r.out);
    assert.match(r.stdout, /topic ho: handover changed on two machines, both versions kept/);
    const merged = fx.git(fx.origin, 'show', 'main:topics/ho/handover.md');
    assert.match(merged, /next from A[\s\S]*handover conflict[\s\S]*next from B/);
  } finally { fx.cleanup(); }
});

// report-f02efebf (2026-12-09): the results of topics moved from the brain to the repos of their projects; a machine with
// unpushed changes of two of them read the removal as a conflict, and the start of every session there was refused.
test('a file of a topic removed on origin and changed on this machine is no disagreement: the sync keeps the changed file byte for byte and pushes', () => {
  const fx = setup({ second: true });
  try {
    assert.equal(fx.run('topic.mjs', ['create', 'ho', '--subject', 'Ho', '--class', 'ops']).status, 0);
    const rel = 'topics/ho/obrazok.bin';
    fs.writeFileSync(path.join(fx.brain, rel), Buffer.from([0, 1, 2, 255, 10, 10]));
    fx.git(fx.brain, 'add', '-A'); fx.git(fx.brain, 'commit', '-q', '--no-verify', '-m', 'a result'); fx.git(fx.brain, 'push', '-q', 'origin', 'HEAD');
    fx.git(fx.brainB, 'pull', '-q', '--rebase', 'origin', 'main');
    fx.git(fx.brain, 'rm', '-q', rel); fx.git(fx.brain, 'commit', '-q', '--no-verify', '-m', 'results moved'); fx.git(fx.brain, 'push', '-q', 'origin', 'HEAD');
    fs.writeFileSync(path.join(fx.brainB, rel), Buffer.from([0, 1, 2, 255, 13, 7]));
    fx.git(fx.brainB, 'commit', '-q', '--no-verify', '-am', 'b changes the result');
    const r = fx.runB('brain.mjs', ['sync']);
    assert.equal(r.status, 0, r.out);
    assert.match(r.stdout, /topic ho: obrazok\.bin was removed on origin and changed on this machine; the changed file is kept/);
    assert.match(r.stdout, /^pushed; unpushed: 0/m);
    assert.equal(fx.git(fx.origin, 'rev-parse', `main:${rel}`), fx.git(fx.brainB, 'hash-object', rel), 'the bytes of this machine, unchanged');
    assert.deepEqual([...fs.readFileSync(path.join(fx.brainB, rel))], [0, 1, 2, 255, 13, 7]);
  } finally { fx.cleanup(); }
});

test('layout 3: a write into memory/ of the brain root commits and pushes; a topic in topics/ is written only by its holder', () => {
  const fx = setup3({ thread: 'b3' });
  try {
    let r = fx.run('brain.mjs', ['write', 'memory/project-site.md', '--message', 'test write', '--content', memoryRecord('project-site', 'Web.')]);
    assert.equal(r.status, 0, r.out);
    assert.match(fx.git(fx.brain, 'log', '-1', '--format=%s'), /^\[brain-script\] test write$/);
    assert.match(fx.git(fx.origin, 'log', '-1', '--format=%s'), /^\[brain-script\] test write$/);
    assert.doesNotMatch(r.stdout, /unpushed/);
    assert.ok(fx.exists('memory/project-site.md'));
    assert.equal(fx.run('topic.mjs', ['create', 't3', '--subject', 'Test topic', '--class', 'discussion']).status, 0);
    assert.ok(fx.exists('topics/t3/.tema.json') && fx.exists('topics/t3/handover.md'));
    r = fx.run('brain.mjs', ['write', 'topics/t3/handover.md', '--message', 'x', '--content', '## Zadanie\nx\n## Hotové\n-\n## Ďalší krok\n-\n## Súbory\n-\n## Otvorené otázky\n-\n'], { env: { WORKFLOW_THREAD_ID: 'other' } });
    assert.equal(r.status, 1, r.out);
    assert.match(r.stderr, /held by thread b3/);
  } finally { fx.cleanup(); }
});

// Spec 4.1 last row, plan B8 (O8): the project repo and the operator repo are written through the own clone of the workflow
// with a local lock: pull, write, commit, push; a refused push pulls again and retries; INDEX.md is generated again on a
// conflict, a conflict in another file writes nothing and the agent settles it (operator 2026-12-09).
const gitIn = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} in ${cwd}: ${r.stderr}`);
  return r.stdout.trim();
};

/** <root>/repo.git (bare) and <root>/repo, its checkout on main with notes/ and INDEX.md (the list of notes). */
function cloneFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-clone-'));
  const origin = path.join(root, 'repo.git');
  const repo = path.join(root, 'repo');
  gitIn(root, 'init', '-q', '--bare', '-b', 'main', origin);
  gitIn(root, 'init', '-q', '-b', 'main', repo);
  gitIn(repo, 'config', 'user.name', 't'); gitIn(repo, 'config', 'user.email', 't@t');
  fs.mkdirSync(path.join(repo, 'notes'));
  fs.writeFileSync(path.join(repo, 'notes', 'base.md'), 'base\n');
  fs.writeFileSync(path.join(repo, 'INDEX.md'), '- notes/base.md\n');
  gitIn(repo, 'add', '-A'); gitIn(repo, 'commit', '-q', '-m', 'init');
  gitIn(repo, 'remote', 'add', 'origin', origin); gitIn(repo, 'push', '-q', '-u', 'origin', 'main');
  return { root, origin, repo, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/** A script that writes one note through the own clone (INDEX.md generated from notes/), prints the result as JSON. */
const WRITER = `import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process';
import { cloneWrite } from ${JSON.stringify(path.join(PLUGIN_ROOT, 'scripts', 'own-clone.mjs'))};
const [repo, name, text] = process.argv.slice(2);
const index = (dir) => { fs.writeFileSync(path.join(dir, 'INDEX.md'), fs.readdirSync(path.join(dir, 'notes')).sort().map((f) => '- notes/' + f).join('\\n') + '\\n'); spawnSync('git', ['add', 'INDEX.md'], { cwd: dir }); };
try { const r = cloneWrite(repo, { branch: 'main', message: 'note ' + name, ops: [{ path: 'notes/' + name + '.md', content: text + '\\n' }], index, indexFiles: ['INDEX.md'] }); console.log(JSON.stringify(r)); }
catch (err) { console.error(err.message); process.exit(1); }`;

function writer(fx, name, text = name) {
  const file = path.join(fx.root, 'writer.mjs');
  if (!fs.existsSync(file)) fs.writeFileSync(file, WRITER);
  return [process.execPath, [file, fx.repo, name, text], { env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }, encoding: 'utf8' }];
}
const runWriter = (fx, name, text) => { const r = spawnSync(...writer(fx, name, text)); return { status: r.status, stdout: r.stdout, stderr: r.stderr, out: r.stdout + r.stderr }; };
const runWriterAsync = (fx, name) => new Promise((resolve) => {
  const [cmd, args, opts] = writer(fx, name);
  const child = spawn(cmd, args, { env: opts.env });
  let out = '';
  child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  child.on('close', (status) => resolve({ status, out }));
});

/** A post-commit hook of the repo (the own clone runs the repo's hooks) that, once, pushes a commit of another writer first. */
function competitor(fx, script) {
  const hook = path.join(fx.repo, '.git', 'hooks', 'post-commit');
  const other = path.join(fx.root, 'other');
  fs.writeFileSync(hook, `#!/bin/sh\n[ -e "${fx.root}/raced" ] && exit 0\ncase "$(git rev-parse --show-toplevel)" in */.clone) ;; *) exit 0 ;; esac\ntouch "${fx.root}/raced"\nunset GIT_DIR GIT_INDEX_FILE GIT_WORK_TREE\ngit clone -q "${fx.origin}" "${other}" && cd "${other}" && ${script} && git -c user.name=o -c user.email=o@o commit -qam other && git push -q origin HEAD:main\n`);
  fs.chmodSync(hook, 0o755);
}

test('own clone: two writes at once both land on origin, in a row by the clone lock; the checkout is fast-forwarded', async () => {
  const fx = cloneFixture();
  try {
    const [a, b] = await Promise.all([runWriterAsync(fx, 'alpha'), runWriterAsync(fx, 'beta')]);
    assert.equal(a.status, 0, a.out); assert.equal(b.status, 0, b.out);
    assert.deepEqual(gitIn(fx.origin, 'ls-tree', '--name-only', 'main', 'notes/').split('\n').sort(), ['notes/alpha.md', 'notes/base.md', 'notes/beta.md']);
    assert.equal(gitIn(fx.origin, 'show', 'main:INDEX.md'), '- notes/alpha.md\n- notes/base.md\n- notes/beta.md');
    assert.ok(fs.existsSync(path.join(fx.root, '.worktrees', 'repo', '.clone', '.git')), 'clone beside the repo in .worktrees/<repo>/.clone');
    assert.equal(gitIn(fx.repo, 'rev-parse', 'HEAD'), gitIn(fx.origin, 'rev-parse', 'main'), 'clean checkout on the branch is fast-forwarded');
    assert.equal(gitIn(fx.repo, 'status', '--porcelain'), '');
  } finally { fx.cleanup(); }
});

test('own clone: a push refused by a newer commit pulls again and retries; INDEX.md in conflict is generated again', () => {
  const fx = cloneFixture();
  try {
    competitor(fx, `printf 'gamma\\n' > notes/gamma.md && printf 'hand-made index\\n' > INDEX.md && git add -A`);
    const r = runWriter(fx, 'alpha');
    assert.equal(r.status, 0, r.out);
    const res = JSON.parse(r.stdout);
    assert.equal(res.pushed, true);
    assert.ok(res.notes.some((n) => /INDEX\.md: conflict with origin, generated again/.test(n)), r.stdout);
    assert.deepEqual(gitIn(fx.origin, 'log', '--format=%s', 'main').split('\n'), ['note alpha', 'other', 'init'], 'our commit on top of the other one');
    assert.equal(gitIn(fx.origin, 'show', 'main:INDEX.md'), '- notes/alpha.md\n- notes/base.md\n- notes/gamma.md');
  } finally { fx.cleanup(); }
});

test('own clone: the same file changed on origin meanwhile is not merged: nothing written, the agent settles it', () => {
  const fx = cloneFixture();
  try {
    competitor(fx, `printf 'from the other writer\\n' > notes/alpha.md && git add -A`);
    const r = runWriter(fx, 'alpha', 'from us');
    assert.equal(r.status, 1, r.out);
    assert.match(r.stderr, /notes\/alpha\.md changed on origin meanwhile as well; save does not merge another file by lines \(spec 4\.1\)\. Origin's version: git -C \S+ show origin\/main:<file> after a fetch\. settle it yourself, with no question to the operator/);
    assert.equal(gitIn(fx.origin, 'show', 'main:notes/alpha.md'), 'from the other writer');
    assert.equal(gitIn(fx.origin, 'log', '-1', '--format=%s', 'main'), 'other');
    const clone = path.join(fx.root, '.worktrees', 'repo', '.clone');
    assert.equal(gitIn(clone, 'status', '--porcelain'), '', 'the clone is left clean');
    assert.equal(gitIn(clone, 'rev-parse', 'HEAD'), gitIn(fx.origin, 'rev-parse', 'main'));
  } finally { fx.cleanup(); }
});

test('own clone: a repo without origin is refused with the command, nothing written', () => {
  const fx = cloneFixture();
  try {
    gitIn(fx.repo, 'remote', 'remove', 'origin');
    const r = runWriter(fx, 'alpha');
    assert.equal(r.status, 1, r.out);
    assert.match(r.stderr, /repo: no remote origin; save writes into a repo through the own clone of the workflow .*remote add origin <url>\); nothing written/);
  } finally { fx.cleanup(); }
});

// report-b06e5017 (2026-12-22, twice): the lazy write of results that the repo's pre-commit refused was written again on a
// fetched clone, so the 22 s hook ran twice and the end of the turn ran out of its time.
test('results: a commit the repo hook refused is not written a second time', async () => {
  const fx = cloneFixture();
  try {
    const hook = path.join(fx.repo, '.git', 'hooks', 'pre-commit');
    fs.writeFileSync(hook, `#!/bin/sh\necho run >> "${fx.root}/runs"\necho "hook refuses" >&2\nexit 1\n`);
    fs.chmodSync(hook, 0o755);
    const { startRepoResults } = await import('../scripts/results.mjs');
    const repo = startRepoResults({}, [{ id: 't1', res: { repo: { dir: fx.repo, name: 'repo', ops: [{ path: 'topics/t1/a.sh', content: 'x\n' }] } } }], { message: 'results t1' });
    await repo.done;
    assert.match(repo.failed.get('t1') || '', /commit into repo \(main\) failed, nothing written: hook refuses/);
    assert.equal(fs.readFileSync(path.join(fx.root, 'runs'), 'utf8'), 'run\n', 'the hook ran once');
  } finally { fx.cleanup(); }
});

test('the removal of a closed topic that a stopped close left uncommitted is committed by the sync; a topic with a file left is not touched', () => {
  // doma-pc 2026-11-22: the thread held no topic any more, so no write of the workflow could commit or restore
  // the removal, and every update from origin was refused for good.
  const fx = setup3({ thread: 'b4' });
  try {
    // A thread holds one topic (P-037): t2 in a thread of its own.
    for (const [id, thread] of [['t1', 'b4'], ['t2', 'b5']]) assert.equal(fx.run('topic.mjs', ['create', id, '--subject', `Topic ${id}`, '--class', 'discussion'], { env: { WORKFLOW_THREAD_ID: thread } }).status, 0);
    // Another machine pushed: the sync must rebase, and a rebase refuses uncommitted changes.
    const other = path.join(fx.root, 'other');
    fx.git(fx.root, 'clone', '-q', fx.origin, other);
    fs.writeFileSync(path.join(other, 'other.txt'), 'x\n');
    fx.git(other, 'add', '-A');
    fx.git(other, '-c', 'user.name=o', '-c', 'user.email=o@example.com', 'commit', '-q', '--no-verify', '-m', 'other machine');
    fx.git(other, 'push', '-q', 'origin', 'HEAD');
    fs.rmSync(path.join(fx.brain, 'topics', 't1'), { recursive: true });
    fs.rmSync(path.join(fx.brain, 'topics', 't2', 'handover.md'));
    const r = fx.run('brain.mjs', ['sync']);
    assert.match(r.stdout, /topic t1: its removal, left uncommitted by a close that stopped, is committed/, r.out);
    // report-dd808277: an uncommitted change in a file the update does not touch (a file of another topic removed by
    // hand) no longer blocks the sync of every thread: it is set aside for the rebase and stays as it was.
    assert.match(r.stdout, /^pushed; unpushed: 0/m, r.out);
    assert.ok(!fx.git(fx.brain, 'ls-tree', '-r', '--name-only', 'HEAD').includes('topics/t1/'), 't1 is removed in git');
    assert.ok(fx.git(fx.brain, 'ls-tree', '-r', '--name-only', 'HEAD').includes('topics/t2/handover.md'), 't2 is as it was');
    assert.equal(fx.git(fx.brain, 'status', '--porcelain', '--untracked-files=no').trim(), 'D topics/t2/handover.md', 'the change by hand is still in the files, not in git and not in a stash');
    assert.equal(fx.git(fx.brain, 'stash', 'list').trim(), '');
    const origin = fx.git(fx.origin, 'ls-tree', '-r', '--name-only', 'main');
    assert.ok(!origin.includes('topics/t1/') && origin.includes('other.txt') && origin.includes('topics/t2/handover.md'), origin);
    // A change by hand in a file the update brings blocks it, as before.
    fx.git(other, 'pull', '-q', 'origin', 'HEAD');
    fs.writeFileSync(path.join(other, 'other.txt'), 'y\n');
    fx.git(other, '-c', 'user.name=o', '-c', 'user.email=o@example.com', 'commit', '-q', '--no-verify', '-am', 'other machine again');
    fx.git(other, 'push', '-q', 'origin', 'HEAD');
    fs.writeFileSync(path.join(fx.brain, 'other.txt'), 'by hand\n');
    assert.match(fx.run('topic.mjs', ['create', 't3', '--subject', 'Topic t3', '--class', 'discussion'], { env: { WORKFLOW_THREAD_ID: 'b6' } }).out, /not pushed \(uncommitted changes in brain block the update from origin: other\.txt;/);
    assert.equal(fs.readFileSync(path.join(fx.brain, 'other.txt'), 'utf8'), 'by hand\n', 'the file by hand is not touched');
  } finally { fx.cleanup(); }
});

test('the git index held by another git: the write waits; one that fails leaves disk and index alike, and what it could not put back the next write settles', () => {
  const fx = setup3({ thread: 'b3' });
  try {
    const lock = path.join(fx.brain, '.git', 'index.lock');
    const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim();
    const bin = path.join(fx.root || path.dirname(fx.brain), 'shim');
    fs.mkdirSync(bin);
    // HELD_MODE: `once` = the add of INDEX.md finds the lock and it is gone right after; `on` = the lock stays.
    fs.writeFileSync(path.join(bin, 'git'), `#!/bin/sh\ncase "$HELD_MODE $*" in\n  once*"add -- INDEX.md") echo "fatal: Unable to create '${lock}': File exists." >&2; exit 128;;\n  on*"add -- INDEX.md") : > '${lock}';;\nesac\nexec '${real}' "$@"\n`);
    fs.chmodSync(path.join(bin, 'git'), 0o755);
    const write = (n, mode = '') => fx.run('brain.mjs', ['write', `decisions/d-000${n}.md`, '--message', `D-000${n}`, '--content', `---\nkey: d-000${n}\nrelates_to: [d-0001]\n---\n# Rozhodnutie ${n}\n`], { env: { PATH: `${bin}:${process.env.PATH}`, HELD_MODE: mode } });
    const status = () => fx.git(fx.brain, 'status', '--porcelain');

    spawn('sh', ['-c', `: > '${lock}'; sleep 0.5; rm -f '${lock}'`], { stdio: 'ignore' });
    let r = write(1);
    assert.equal(r.status, 0, r.out);

    r = write(2, 'once');
    assert.equal(r.status, 1, r.out);
    assert.equal(status(), '', 'nothing left, neither on disk nor in the index');

    r = write(3, 'on');
    assert.equal(r.status, 1, r.out);
    assert.match(r.stderr, /not put back yet/);
    assert.ok(fx.exists('decisions/d-0003.md'), 'the file stays while the index lists it');
    fs.rmSync(lock);
    r = write(4);
    assert.equal(r.status, 0, r.out);
    assert.equal(status(), '');
    assert.doesNotMatch(fx.git(fx.brain, 'show', '--name-only', '--format=', 'HEAD'), /d-0003/);
  } finally { fx.cleanup(); }
});
