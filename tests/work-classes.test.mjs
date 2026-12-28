// keep: guarded
// Classes of work files (operator 2026-11-19, 13 GB in one domain): the end of a turn empties tmp/_pomocne/ and keeps in a
// the backup folders of a topic only the first backup and the last three (hardlinked names are one backup; the limit
// counts the folders together, operator 2026-12-07); nothing else is deleted.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { domain3 } from './layout-2-helpers.mjs';
import { patchThreadState } from '../scripts/config.mjs';
import { clearHelpers, backupFolders, pruneBackups, pruneSeries, SERIES_MIN_BYTES, sizeLine, repoWorkFinding, clearSkillCopies, SKILL_COPY_KEEP_MS } from '../scripts/work-classes.mjs';
import { layoutFor } from '../scripts/layout.mjs';

test('helpers go, backups keep the first and the last 3, the rest of tmp/ stays', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-wc-'));
  try {
    fs.mkdirSync(path.join(tmp, '_pomocne', 'sub'), { recursive: true });
    fs.writeFileSync(path.join(tmp, '_pomocne', 'export.csv'), 'x'.repeat(10));
    fs.writeFileSync(path.join(tmp, '_pomocne', 'sub', 'a.log'), 'y');
    fs.writeFileSync(path.join(tmp, 'navrh.md'), 'keep');
    const z = path.join(tmp, 'pilot', 'zaloha');
    fs.mkdirSync(path.join(z, 'kontrola'), { recursive: true });
    fs.writeFileSync(path.join(z, 'kontrola', 'in-sub.csv'), 'sub');
    for (let i = 0; i < 6; i += 1) {
      const f = path.join(z, `b${i}.csv`);
      fs.writeFileSync(f, `state ${i}`);
      fs.utimesSync(f, 1000 + i, 1000 + i);
    }
    fs.linkSync(path.join(z, 'b5.csv'), path.join(z, 'b5-copy.csv'));
    fs.linkSync(path.join(z, 'b2.csv'), path.join(z, 'b2-copy.csv'));

    assert.deepEqual(clearHelpers(tmp), { files: 2, bytes: 11 });
    assert.deepEqual(fs.readdirSync(path.join(tmp, '_pomocne')), []);
    assert.deepEqual(backupFolders(tmp), [z]);
    assert.deepEqual(pruneBackups(z).map((r) => r.name).sort(), ['b1.csv', 'b2-copy.csv', 'b2.csv']);
    assert.deepEqual(fs.readdirSync(z).sort(), ['b0.csv', 'b3.csv', 'b4.csv', 'b5-copy.csv', 'b5.csv', 'kontrola']);
    assert.deepEqual(pruneBackups(z), []);
    // A second backup folder of the same topic: the limit is one for the topic, not one for each folder.
    const z2 = path.join(tmp, '_zalohy');
    fs.mkdirSync(z2);
    for (let i = 6; i < 8; i += 1) { const f = path.join(z2, `b${i}.csv`); fs.writeFileSync(f, `state ${i}`); fs.utimesSync(f, 1000 + i, 1000 + i); }
    assert.deepEqual(pruneBackups(backupFolders(tmp)).map((r) => r.name).sort(), ['b3.csv', 'b4.csv']);
    assert.deepEqual(fs.readdirSync(z).sort(), ['b0.csv', 'b5-copy.csv', 'b5.csv', 'kontrola']);
    assert.deepEqual(fs.readdirSync(z2).sort(), ['b6.csv', 'b7.csv']);
    assert.equal(fs.readFileSync(path.join(tmp, 'navrh.md'), 'utf8'), 'keep');
    assert.equal(sizeLine('t', tmp, 1e6), null);
    assert.match(sizeLine('t', tmp, 1), /work files of topic t: .* in tmp\/ .*_pomocne.*_zalohy/);
    // The rotated backups (files directly in a backup folder) are not counted: navrh.md 4 B + zaloha/kontrola/in-sub.csv 3 B.
    assert.equal(sizeLine('t', tmp, 7), null);
    assert.match(sizeLine('main', tmp, 7), /work files of topic main/, 'topic main is never tidied: its backups count');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// operator 2026-11-20: 936 MB of rotated backups of 4 topics were alone over the 500 MB limit of the brain.
test('the work files finding of a brain does not count the backups the flow rotates, topic main counts in full', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-wc-'));
  const write = (rel, n) => { const p = path.join(dir, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, 'x'.repeat(n)); };
  try {
    write('topics/alpha/tmp/_zalohy/export-1.csv', 3000);
    write('topics/alpha/tmp/work.csv', 500);
    const map = layoutFor(3);
    assert.equal(repoWorkFinding(dir, map, { limit: 1024 }), null);
    write('topics/alpha/tmp/copy.csv', 600);
    const f = repoWorkFinding(dir, map, { limit: 1024 });
    assert.equal(f.files, 2);
    assert.match(f.text, /2 file\(s\), 1\.1 kB of work files outside git .*largest: topics\/alpha\/tmp\/copy\.csv 600 B, topics\/alpha\/tmp\/work\.csv 500 B; not counted: 2\.9 kB of backups the flow rotates\. Triage/);
    fs.rmSync(path.join(dir, 'topics/alpha/tmp/copy.csv'));
    write('topics/main/tmp/_zalohy/export-1.csv', 3000);
    assert.equal(repoWorkFinding(dir, map, { limit: 1024 }).files, 2, 'main: backup counted');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// Operator 2026-11-29 (audit: 3 305 of 4 511 scripts in work files were versions of skill scripts): a removal of files,
// so the test holds what must stay.
test('a work copy of a skill goes only when git holds every file and nobody changed it for a day', () => {
  const brain = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-sc-'));
  const g = (...a) => execFileSync('git', a, { cwd: brain, stdio: 'pipe' });
  const put = (rel, text, old = true) => {
    const p = path.join(brain, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
    if (old) { const t = (Date.now() - SKILL_COPY_KEEP_MS - 60000) / 1000; fs.utimesSync(p, t, t); }
  };
  try {
    g('init', '-q');
    put('skills/alpha/SKILL.md', 'v1\n', false); put('skills/alpha/run-alpha.mjs', '// one\n', false);
    g('add', '.'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'one');
    put('skills/alpha/run-alpha.mjs', '// the second\n', false);
    g('add', '.'); g('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'two');
    fs.writeFileSync(path.join(brain, '.gitignore'), 'tmp/\n');
    const tmp = path.join(brain, 'topics', 't', 'tmp');
    const copy = (dir, script, opts = {}) => { put(`topics/t/tmp/${dir}/SKILL.md`, 'v1\n', opts.old ?? true); put(`topics/t/tmp/${dir}/run-alpha.mjs`, script, opts.old ?? true); };
    copy('sk/alpha', '// one\n');                 // an older version of the script: in git
    copy('sk2/alpha', '// the second\n');                // the current version
    copy('edit/alpha', '// three\n');             // a change nobody saved
    copy('fresh/alpha', '// the second\n', { old: false }); // copied in this hour
    copy('more/alpha', '// the second\n'); put('topics/t/tmp/more/alpha/notes.txt', 'new\n'); // a new file beside
    put('topics/t/tmp/sk2/keep.txt', 'beside the copy\n');
    const removed = clearSkillCopies(brain, tmp).map((r) => r.dir).sort();
    assert.deepEqual(removed, ['sk/alpha', 'sk2/alpha']);
    assert.ok(!fs.existsSync(path.join(tmp, 'sk')), 'a folder the removal left empty goes');
    assert.ok(fs.existsSync(path.join(tmp, 'sk2', 'keep.txt')), 'a file beside the copy stays');
    for (const d of ['edit', 'fresh', 'more']) assert.ok(fs.existsSync(path.join(tmp, d, 'alpha', 'run-alpha.mjs')), `${d} stays`);
    assert.ok(fs.existsSync(path.join(tmp, 'more', 'alpha', 'SKILL.md')), 'a copy with one new file stays whole');
  } finally { fs.rmSync(brain, { recursive: true, force: true }); }
});

// Operator 2026-12-15 ("how can the skill still make tens of GB"): a skill saved the whole shop export (75 MB) at each read;
// the work folders of one brain held 41 of them. The newest snapshot of a series and the one before it stay in its folder
// ("keep always one previous, so it can go back to it"), an older large one goes; a backup, a small series (a history) and a file the thread showed stay. A helper folder deeper in tmp/ is emptied too.
test('the older large snapshots of a series go, backups, small series and shown files stay; nested helpers are emptied', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-series-'));
  try {
    const big = 'x'.repeat(SERIES_MIN_BYTES);
    const put = (rel, body = big) => { fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true }); fs.writeFileSync(path.join(tmp, rel), body); };
    put('export-20261201T100000Z.csv');
    put('export-20261210T100000Z.csv');
    put('export-20261214T081822Z.csv');
    put('kat/export-20261202T100000Z.csv');
    put('kat/export-20261203T100000Z.csv');
    put('kat/export-20261205T100000Z.csv');
    put('kat/shown-20261201T100000Z.png');
    put('kat/shown-20261202T100000Z.png');
    put('kat/visibility-20261201T100000Z.csv', 'small');
    put('kat/visibility-20261202T100000Z.csv', 'small');
    put('_zalohy/export-20261201T100000Z.csv');
    put('_zalohy/export-20261202T100000Z.csv');
    put('kat/_pomocne/export-20261204T100000Z.csv', 'h');
    put('export.csv');
    const shown = [path.join(tmp, 'kat', 'shown-20261201T100000Z.png')];
    const removed = pruneSeries(tmp, { keep: shown }).map((r) => path.relative(tmp, r.file)).sort();
    assert.deepEqual(removed, ['export-20261201T100000Z.csv', path.join('kat', 'export-20261202T100000Z.csv')]);
    assert.deepEqual(fs.readdirSync(path.join(tmp, 'kat')).sort(), ['_pomocne', 'export-20261203T100000Z.csv', 'export-20261205T100000Z.csv', 'shown-20261201T100000Z.png', 'shown-20261202T100000Z.png', 'visibility-20261201T100000Z.csv', 'visibility-20261202T100000Z.csv']);
    assert.equal(fs.readdirSync(path.join(tmp, '_zalohy')).length, 2);
    assert.ok(fs.existsSync(path.join(tmp, 'export.csv')));
    assert.deepEqual(clearHelpers(tmp), { files: 1, bytes: 1 });
    assert.deepEqual(fs.readdirSync(path.join(tmp, 'kat', '_pomocne')), []);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

// report-4b089e82 (2026-12-28): five workers ran in the background, the thread ended its turn without "čakám" and the end of
// the turn removed the scripts of a running worker from tmp/_pomocne/.
test('the helper folder stays while a background worker of the thread runs, also when the reply does not wait', () => {
  const fx = domain3({ web: false });
  try {
    fx.thread();
    assert.equal(fx.run('topic.mjs', ['create', 't1', '--subject', 'Prieskum', '--class', 'ops']).status, 0);
    const file = path.join(fx.brain, 'topics', 't1', 'tmp', '_pomocne', 'pracovnik-1', 'a.mjs');
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '1\n');
    const stop = () => fx.hook('stop.mjs', { stop_hook_active: true, last_assistant_message: 'ok\n\n**Stav:** hotovo' });
    fx.hook('post-tool-use.mjs', { hook_event_name: 'PostToolUse', tool_name: 'Agent', tool_input: { prompt: 'x', run_in_background: true }, tool_response: { isAsync: true, status: 'async_launched', agentId: 'a1b2c3' } });
    stop();
    assert.ok(fs.existsSync(file), 'the worker still runs');
    patchThreadState(fx.brain, 'a1', { wakers: [] });
    stop();
    assert.ok(!fs.existsSync(file), 'no worker runs: the end of the turn empties the folder');
  } finally { fx.cleanup(); }
});
