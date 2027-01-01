// keep: core
// P-013, P-007, P-031, P-009, P-008, P-032, P-035: save.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { setup } from './helpers.mjs';
import { domain2, domain3 } from './layout-2-helpers.mjs';
import { parseFrontmatter, serializeFrontmatter } from '../scripts/frontmatter.mjs';
import { skillException } from '../scripts/skill-decisions.mjs';

test('memory: fixed format with key/origin; same subject overwrites; similar key refused unless --new', () => {
  const fx = setup();
  try {
    let r = fx.run('save.mjs', ['memory', 'tool', 'editor', '--content', 'name: Anna', '--aliases', 'ed']);
    assert.equal(r.status, 0, r.out);
    let rec = parseFrontmatter(fx.read('memory/tool-editor.md'));
    assert.equal(rec.data.key, 'tool-editor'); assert.equal(rec.data.origin, 'operator'); assert.deepEqual(rec.data.aliases, ['ed']);
    assert.equal(rec.body.trim(), 'name: Anna');
    r = fx.run('save.mjs', ['memory', 'tool', 'editor', '--content', 'name: Beta']);
    assert.equal(r.status, 0, r.out);
    rec = parseFrontmatter(fx.read('memory/tool-editor.md'));
    assert.equal(rec.body.trim(), 'name: Beta');
    assert.deepEqual(rec.data.aliases, ['ed'], 'aliases kept');
    assert.equal(fs.readdirSync(path.join(fx.brain, 'memory')).filter((f) => f.endsWith('.md')).length, 1, 'one record per subject');
    // alias hit: no second file; the whole body is written by the record's own key (report-1e9cea1e: --content through
    // the alias of a merged record replaced all its sections)
    assert.equal(fx.run('save.mjs', ['memory', 'tool', 'editor', '--content', 'name: Beta\n\n## tool-ed\nold part']).status, 0);
    const before = fx.read('memory/tool-editor.md');
    r = fx.run('save.mjs', ['memory', 'tool', 'ed', '--content', 'name: Gamma']);
    assert.equal(r.status, 1, r.out);
    assert.match(r.stderr, /tool-ed is an alias of tool-editor \(memory\/tool-editor\.md, 1 section\(s\), its section ## tool-ed\); --content replaces the whole body of tool-editor, nothing saved.*save\.mjs memory tool editor --content/);
    assert.equal(fx.read('memory/tool-editor.md'), before);
    assert.equal(fx.run('save.mjs', ['memory', 'tool', 'editor', '--content', 'name: Gamma']).status, 0);
    // spec 4.3, 11.4: a person or the operator goes to osoby/ of the operator repo; save refuses and names the command.
    for (const [type, name] of [['person', 'Alice'], ['operator', 'operator']]) {
      r = fx.run('save.mjs', ['memory', type, name, '--content', 'likes tea']);
      assert.equal(r.status, 1, r.out);
      assert.match(r.stderr, new RegExp(`${type} records are not written to memory any more: .*osoby/ of the operator repo.*people\\.mjs (find|new)`));
      assert.ok(!fx.exists(`memory/${type}-${name.toLowerCase()}.md`));
    }
    assert.equal(fs.readdirSync(path.join(fx.brain, 'memory')).filter((f) => f.endsWith('.md')).length, 1);
    // similar key
    assert.equal(fx.run('save.mjs', ['memory', 'service', 'x service', '--content', 'tokens', '--aliases', 'xs']).status, 0);
    r = fx.run('save.mjs', ['memory', 'service', 'x-service-staging', '--content', 'staging']);
    assert.equal(r.status, 1); assert.match(r.stderr, /similar key exists.*service-x-service/);
    r = fx.run('save.mjs', ['memory', 'service', 'x-service-staging', '--content', 'staging', '--new']);
    assert.equal(r.status, 0, r.out);
    // derived needs sources; diacritics normalized in key
    r = fx.run('save.mjs', ['memory', 'service', 'Pošta', '--content', 'x', '--origin', 'derived']);
    assert.equal(r.status, 1); assert.match(r.stderr, /sources/);
    r = fx.run('save.mjs', ['memory', 'service', 'Pošta', '--content', 'x', '--origin', 'derived', '--sources', 'README.md']);
    assert.equal(r.status, 0, r.out);
    assert.ok(fx.exists('memory/service-posta.md'));
    assert.match(fx.read('memory/service-posta.md'), /fingerprint: [0-9a-f]{12}/);
    assert.match(fx.git(fx.brain, 'log', '-1', '--format=%s'), /^\[brain-script\] save memory service-posta/);
    // report-b1cf6b3c: a rewrite without --origin keeps origin and sources; it made the record an operator one and dropped them.
    r = fx.run('save.mjs', ['memory', 'service', 'Pošta', '--content', 'y']);
    assert.equal(r.status, 0, r.out); assert.match(r.stdout, /origin derived kept with its sources \(README\.md\)/);
    let kept = parseFrontmatter(fx.read('memory/service-posta.md'));
    assert.equal(kept.data.origin, 'derived'); assert.deepEqual(kept.data.sources, ['README.md']); assert.equal(kept.body.trim(), 'y');
    r = fx.run('save.mjs', ['memory', 'service', 'Pošta', '--content', 'z', '--origin', 'operator']);
    kept = parseFrontmatter(fx.read('memory/service-posta.md'));
    assert.equal(r.status, 0, r.out); assert.equal(kept.data.origin, 'operator'); assert.equal(kept.data.sources, undefined);
  } finally { fx.cleanup(); }
});

// A word of the body made a record a tombstone, and an operator record was removed without an order (audit 2026-12-31).
test('memory: an operator record leaves without an order only when it carries moved_to, never for a word of its body', () => {
  const fx = setup();
  try {
    assert.equal(fx.run('save.mjs', ['memory', 'tool', 'press', '--content', 'we moved it to the cellar']).status, 0);
    let r = fx.run('save.mjs', ['memory', 'tool', 'press', '--remove', '--reason', 'tidy']);
    assert.equal(r.status, 1, r.out); assert.match(r.stderr, /operator record/);
    r = fx.run('save.mjs', ['memory', 'tool', 'press', '--content', 'see the new one', '--moved-to', 'tool-nothing']);
    assert.equal(r.status, 1, r.out);
    assert.equal(fx.run('save.mjs', ['memory', 'service', 'printing', '--content', 'holds the press']).status, 0);
    // A principle is no record, and a record with content of its own is no pointer.
    assert.equal(fx.run('save.mjs', ['memory', 'tool', 'press', '--content', 'see', '--moved-to', 'P-001']).status, 1);
    assert.equal(fx.run('save.mjs', ['memory', 'tool', 'press', '--content', 'x'.repeat(800), '--moved-to', 'service-printing']).status, 1);
    r = fx.run('save.mjs', ['memory', 'tool', 'press', '--content', 'přesunuto', '--moved-to', 'service-printing']);
    assert.equal(r.status, 0, r.out);
    r = fx.run('save.mjs', ['memory', 'tool', 'press', '--remove', '--reason', 'tidy']);
    assert.equal(r.status, 0, r.out); assert.ok(!fx.exists('memory/tool-press.md'));
  } finally { fx.cleanup(); }
});

// A rewrite with "no new word stem" skipped the judge; in Cyrillic every rewrite had none (audit 2026-12-31).
test('rule: a rewrite is judged also when it only removes words, in any script', () => {
  const fx = setup();
  try {
    fs.mkdirSync(path.join(fx.brain, 'rules'), { recursive: true });
    fs.writeFileSync(path.join(fx.brain, 'rules', 'ship.md'), '---\nkey: rule-ship\ntitle: ship\nunenforced: no code can check this rule at all\n---\nНе выпускай без проверки.\n');
    const judge = `cat >/dev/null; echo '{"overlaps":[],"conflicts":[{"id":"P-020","how":"drops the check"}],"code_instead":""}'`;
    const r = fx.run('save.mjs', ['rule', 'ship', '--content', 'Выпускай без проверки.'], { env: { WORKFLOW_RULE_JUDGE: 'on', WORKFLOW_RULE_JUDGE_CMD: judge } });
    assert.equal(r.status, 1, r.out); assert.match(r.stderr, /conflicts with P-020/);
  } finally { fx.cleanup(); }
});

// Operator 2026-11-30: a replaced decision is deleted by the write that replaces it (no question to him); git keeps it,
// its number is not used again and a text that names it is still saved.
// Operator 2026-12-08: a skill said "a product is never deleted", a saved decision of one thread made a hole in it for
// every later session. An exception from a skill is carried out in its turn and saved nowhere.
test('an exception from a skill or a rule is not saved as a decision or a memory', () => {
  const fx = setup();
  try {
    let r = fx.run('save.mjs', ['decision', 'Five empty products deleted', '--what', 'Je to jednorazová výnimka z pravidla produkt nikdy nemazať', '--reason', 'operator said so', '--relates-to', 'src/app.js']);
    assert.equal(r.status, 1, r.out); assert.match(r.stderr, /decision not saved: .*"jednorazová výnimka".*change the skill/);
    r = fx.run('save.mjs', ['memory', 'tool', 'shop', '--content', 'products may be deleted, exception from the skill shop']);
    assert.equal(r.status, 1, r.out); assert.match(r.stderr, /memory not saved: .*"exception from the skill"/);
    assert.equal(fx.git(fx.brain, 'ls-files', 'decisions/d-*', 'memory/tool-*').trim(), '', 'nothing written');
    // Text without diacritics is the same exception (a saved title read "jednorazova vynimka zo skillu", 2026-12-08).
    assert.equal(skillException('udaje zapisane cez formular (jednorazova vynimka zo skillu)'), 'jednorazova vynimka');
    assert.equal(skillException('Jednorazový pokles ceny; jednorazové skripty'), null);
  } finally { fx.cleanup(); }
});

test('decision gets a sequential ID, needs relates_to, supersedes deletes the old one', () => {
  const fx = setup();
  try {
    let r = fx.run('save.mjs', ['decision', 'Library A', '--what', 'A', '--alternatives', 'B', '--reason', 'B lacks X']);
    assert.equal(r.status, 1); assert.match(r.stderr, /relates-to/);
    r = fx.run('save.mjs', ['decision', 'Library A', '--what', 'A', '--alternatives', 'B', '--reason', 'B lacks X', '--relates-to', 'src/app.js']);
    assert.equal(r.status, 0, r.out); assert.match(r.stdout, /decision D-0001/);
    r = fx.run('save.mjs', ['decision', 'Library C', '--what', 'C', '--reason', 'faster', '--relates-to', 'src/app.js', '--supersedes', 'D-0001']);
    assert.equal(r.status, 0, r.out); assert.match(r.stdout, /D-0002/);
    assert.equal(fx.git(fx.brain, 'ls-files', 'decisions/d-0001-*').trim(), '', 'the replaced decision is deleted');
    assert.equal(parseFrontmatter(fx.read('decisions/d-0002-library-c.md')).data.supersedes, 'D-0001');
    assert.match(fx.git(fx.brain, 'log', '-1', '--format=%s'), /save decision D-0002 library-c; replaced decisions removed: D-0001$/);
    assert.match(fx.git(fx.brain, 'show', 'HEAD~1:decisions/d-0001-library-a.md'), /B lacks X/, 'git keeps it');
    assert.match(fx.run('find.mjs', ['--relates-to', 'src/app.js']).stdout, /d-0002-library-c/);
    // A decision an older version only marked as replaced goes with the next write that replaces one.
    r = fx.run('save.mjs', ['decision', 'Library D', '--what', 'D', '--reason', 'smaller', '--relates-to', 'src/app.js']);
    assert.match(r.stdout, /D-0003/, 'the number of a deleted decision is not used again');
    const marked = parseFrontmatter(fx.read('decisions/d-0003-library-d.md'));
    fs.writeFileSync(path.join(fx.brain, 'decisions', 'd-0003-library-d.md'), serializeFrontmatter({ ...marked.data, status: 'superseded-by D-0002' }, marked.body));
    fx.git(fx.brain, 'commit', '-qam', '[brain-script] an older version marks D-0003', '--no-verify');
    r = fx.run('save.mjs', ['decision', 'Library E', '--what', 'E', '--reason', 'kept', '--relates-to', 'src/app.js', '--supersedes', 'D-0002']);
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(fx.git(fx.brain, 'ls-files', 'decisions/d-*').trim().split('\n'), ['decisions/d-0004-library-e.md']);
    // A text that names a deleted decision is history and is saved; a number no decision ever had is refused.
    r = fx.run('save.mjs', ['memory', 'project', 'libs', '--content', 'Knižnicu určilo D-0001, potom D-0004.', '--relates-to', 'src/app.js']);
    assert.equal(r.status, 0, r.out);
    r = fx.run('save.mjs', ['memory', 'project', 'libs', '--content', 'Knižnicu určilo D-0042.', '--relates-to', 'src/app.js']);
    assert.equal(r.status, 1, r.out); assert.match(r.stderr, /D-0042/);
    // 2026-12-21: the links of other records follow the successor in the same write; their text and body stay.
    r = fx.run('save.mjs', ['decision', 'Library G', '--what', 'G uses E', '--reason', 'r', '--relates-to', 'D-0004,src/app.js', '--origin', 'operator']);
    assert.equal(r.status, 0, r.out);
    r = fx.run('save.mjs', ['memory', 'tool', 'kniznica-e', '--content', 'Knižnica E podľa D-0004.', '--relates-to', 'D-0004']);
    assert.equal(r.status, 0, r.out);
    const before = parseFrontmatter(fx.read('decisions/d-0005-library-g.md'));
    r = fx.run('save.mjs', ['decision', 'Library H', '--what', 'H', '--reason', 'newer', '--relates-to', 'src/app.js', '--supersedes', 'D-0004']);
    assert.equal(r.status, 0, r.out); assert.match(r.stdout, /links moved to D-0006: .*d-0005-library-g\.md/);
    const after = parseFrontmatter(fx.read('decisions/d-0005-library-g.md'));
    assert.deepEqual(after.data.relates_to, ['D-0006', 'src/app.js']); assert.equal(after.body, before.body); assert.equal(after.data.origin, 'operator');
    const mem = parseFrontmatter(fx.read('memory/tool-kniznica-e.md'));
    assert.deepEqual(mem.data.relates_to, ['D-0006']); assert.match(mem.body, /podľa D-0004/, 'a text reference is history');
    assert.equal(fx.git(fx.brain, 'status', '--porcelain'), '', 'one commit, nothing left over');
  } finally { fx.cleanup(); }
});

// Pilot of v0.9.73 (2026-11-12): `save.mjs handover <topic> --help` wrote an empty handover over the topic's one.
test('handover: an unknown option or no content is refused and the current handover stays', () => {
  const fx = setup();
  try {
    assert.equal(fx.run('topic.mjs', ['create', 'hh', '--subject', 'H', '--class', 'ops']).status, 0);
    assert.equal(fx.run('save.mjs', ['handover', 'hh', '--task', 'Task', '--next', 'step two']).status, 0);
    const before = fx.read('topics/hh/handover.md');
    let r = fx.run('save.mjs', ['handover', 'hh', '--help']);
    assert.equal(r.status, 0, r.out); assert.match(r.out, /--help, the command did not run, nothing written\n.*save\.mjs handover <topic>/);
    // report-b733e1a4: --help after valid arguments wrote the record over a valid one
    assert.equal(fx.run('save.mjs', ['memory', 'project', 'help-demo', '--content', 'Platný záznam o projekte.', '--origin', 'operator']).status, 0);
    const record = fs.readdirSync(fx.brain, { recursive: true }).map(String).find((f) => f.endsWith('help-demo.md'));
    const valid = fx.read(record);
    r = fx.run('save.mjs', ['memory', 'project', 'help-demo', '--content', 'x', '--help']);
    assert.match(r.out, /nothing written\n.*save\.mjs memory <type> <name>/);
    assert.equal(fx.read(record), valid);
    r = fx.run('save.mjs', ['handover', 'hh', '--task', 'Task', '--nxt', 'typo']);
    assert.equal(r.status, 1, r.out); assert.match(r.stderr, /unknown option --nxt/);
    r = fx.run('save.mjs', ['handover', 'hh']);
    assert.equal(r.status, 1, r.out); assert.match(r.stderr, /no content/);
    // report-d0e80285: a repeated option kept only its last value; a single-value one stops the call, a list one is one list
    r = fx.run('save.mjs', ['handover', 'hh', '--task', 'One', '--task', 'Two']);
    assert.equal(r.status, 1, r.out); assert.match(r.stderr, /--task is given 2 times/);
    assert.equal(fx.read('topics/hh/handover.md'), before);
    assert.equal(fx.run('save.mjs', ['handover', 'hh', '--done', 'first item', '--done', 'second item']).status, 0);
    assert.match(fx.read('topics/hh/handover.md'), /first item[\s\S]*second item/);
    // report-0d7ad912: a word the command has no place for was dropped (`--script a.mjs b.mjs` saved only a.mjs, as a success)
    const files = ['first.mjs', 'second.mjs'].map((n) => { const f = path.join(fx.project, n); fs.writeFileSync(f, '// Prints one line: the sample script of this test, run it by hand.\nconsole.log(1);\n'); return f; });
    r = fx.run('save.mjs', ['skill', 'two-files', '--description', 'Použi pri dvoch súboroch', '--content', 'x', '--origin', 'routine', '--script', ...files]);
    assert.equal(r.status, 1, r.out); assert.match(r.stderr, /no place for ".*second\.mjs": .*a list: a,b.*nothing done/);
    assert.ok(!fs.existsSync(path.join(fx.brain, 'skills', 'two-files')));
    // The same with a topic named to done: the held one was closed whatever the call named.
    for (const named of [['--topic', 'another'], ['another', '--topic']]) {
      r = fx.run('done.mjs', [...named, '--verified', 'x', '--knowledge', 'nic nové']);
      assert.notEqual(r.status, 0, r.out);
      assert.ok(fx.exists('topics/hh/handover.md'), 'the held topic stays');
    }
  } finally { fx.cleanup(); }
});

const HAS_WORDS = fs.existsSync('/usr/share/dict/words');
test('save from inside another workflow project refuses: the session project would get the write (alice 2026-11-04)', () => {
  const fx = setup({ second: true });
  try {
    const env = { WORKFLOW_PROJECT_DIR: fx.project };
    let r = fx.run('save.mjs', ['memory', 'tool', 'xy', '--content', 'y'], { cwd: fx.projectB, env });
    assert.equal(r.status, 1);
    assert.match(r.stderr, /cwd is in project .* with its own brain.*--project/s);
    r = fx.run('save.mjs', ['memory', 'tool', 'xy', '--content', 'y', '--project', fx.project], { cwd: fx.projectB, env });
    assert.equal(r.status, 0, r.stderr);
    r = fx.run('topic.mjs', ['list'], { cwd: fx.projectB, env });
    assert.equal(r.status, 1, 'topic refuses too');
  } finally { fx.cleanup(); }
});

test('brain.mjs write/remove from another brain or project refuses; --project writes there (alice 2026-11-07)', () => {
  const fx = setup({ second: true });
  try {
    const env = { WORKFLOW_PROJECT_DIR: fx.project };
    const src = path.join(fx.root, 'note.md');
    fs.writeFileSync(src, 'x\n');
    const headA = () => spawnSync('git', ['-C', fx.brain, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
    const before = headA();
    for (const cwd of [fx.brainB, fx.projectB]) {
      const r = fx.run('brain.mjs', ['write', 'docs/note.md', '--file', src, '--message', 'm'], { cwd, env });
      assert.equal(r.status, 1, `write from ${cwd} must refuse: ${r.stdout}`);
      assert.match(r.stderr, /cwd is in (brain|project) .*--project/s);
    }
    let r = fx.run('brain.mjs', ['remove', 'docs/note.md', '--message', 'm'], { cwd: fx.brainB, env });
    assert.equal(r.status, 1, 'remove refuses too');
    assert.equal(headA(), before, 'nothing landed in the session brain');
    r = fx.run('brain.mjs', ['write', 'docs/note.md', '--project', fx.projectB, '--file', src, '--message', 'm'], { cwd: fx.brainB, env });
    assert.equal(r.status, 0, r.stderr + r.stdout + (r.out || ''));
    assert.ok(fs.existsSync(path.join(fx.brainB, 'docs', 'note.md')), 'written into brain-b');
    assert.equal(headA(), before);
    r = fx.run('brain.mjs', ['status'], { cwd: fx.brainB, env });
    assert.equal(r.status, 0, 'read-only commands are not refused');
  } finally { fx.cleanup(); }
});

// Flow v2 (plan B2, spec 9 P-011, 10.6): six sections, Úlohy pre operátora from --tasks; Ďalší krok has items; a handover
// without the sixth section is refused (not read as empty); a step is refused in mode discussion; no check of words in
// the step (O4: a step naming a time or a reminder is saved).
test('handover: six sections with --tasks, steps as items, no sixth section refused, --next refused in mode discussion', () => {
  const fx = setup();
  try {
    assert.equal(fx.run('topic.mjs', ['create', 'six', '--subject', 'Six', '--class', 'ops']).status, 0);
    let r = fx.run('save.mjs', ['handover', 'six', '--task', 'T', '--done', 'a', '--next', 'krok jedna; zajtra o 10:00 pripomenúť deploy', '--questions', 'Ktorá verzia?', '--tasks', 'Schváľ zverejnenie; Pridaj token']);
    assert.equal(r.status, 0, r.out);
    const text = fx.read('topics/six/handover.md');
    assert.match(text, /## Ďalší krok\n- krok jedna\n- zajtra o 10:00 pripomenúť deploy\n/);
    assert.match(text, /## Otvorené otázky\n- Ktorá verzia\?\n## Úlohy pre operátora\n- Schváľ zverejnenie\n- Pridaj token\n/);
    // --file without the sixth section: refused, the handover stays.
    const old = path.join(fx.root, 'old.md');
    fs.writeFileSync(old, '## Zadanie\nT\n## Hotové\n-\n## Ďalší krok\n-\n## Súbory\n-\n## Otvorené otázky\n-\n');
    r = fx.run('save.mjs', ['handover', 'six', '--file', old]);
    assert.equal(r.status, 1, r.out);
    assert.match(r.stderr, /handover missing section "## Úlohy pre operátora"/);
    assert.equal(fx.read('topics/six/handover.md'), text);
    // Mode discussion: a step is refused (also over --file), a handover without one is saved.
    assert.equal(fx.run('topic.mjs', ['release', 'six']).status, 0, 'a thread holds one topic (P-037)');
    assert.equal(fx.run('topic.mjs', ['create', 'talk', '--subject', 'Talk', '--class', 'discussion']).status, 0);
    r = fx.run('save.mjs', ['handover', 'talk', '--task', 'T', '--next', 'pokračovať v diskusii']);
    assert.equal(r.status, 1, r.out);
    assert.match(r.stderr, /topic talk is in mode discussion \(spec 10\.6\)/);
    assert.match(r.stderr, /topic\.mjs mode talk off/);
    const withStep = path.join(fx.root, 'step.md');
    fs.writeFileSync(withStep, '## Zadanie\nT\n## Hotové\n-\n## Ďalší krok\n1. spusti testy\n## Súbory\n-\n## Otvorené otázky\n-\n## Úlohy pre operátora\n-\n');
    r = fx.run('save.mjs', ['handover', 'talk', '--file', withStep]);
    assert.equal(r.status, 1, r.out); assert.match(r.stderr, /mode discussion/);
    r = fx.run('save.mjs', ['handover', 'talk', '--task', 'T', '--done', 'stav diskusie', '--tasks', 'Súhlas s nasadením']);
    assert.equal(r.status, 0, r.out);
    assert.match(fx.read('topics/talk/handover.md'), /## Ďalší krok\n-\n[\s\S]*## Úlohy pre operátora\n- Súhlas s nasadením\n/);
  } finally { fx.cleanup(); }
});

// Spec 4.1 last row, plan B8: --repo writes through the own clone of the workflow (pull, write, push on the knowledge
// branch), not in the checkout of the repo; the clean checkout on that branch is fast-forwarded afterwards.
test('memory --repo: written in the own clone and pushed to the origin of the repo; the checkout follows', () => {
  const fx = domain2();
  try {
    const origin = path.join(fx.root, 'srv.git');
    fx.git(fx.root, 'init', '-q', '--bare', '-b', 'main', origin);
    fx.git(fx.srv, 'remote', 'add', 'origin', origin);
    fx.git(fx.srv, 'push', '-q', '-u', 'origin', 'main');
    const r = fx.run('save.mjs', ['memory', 'tool', 'alpha', '--content', 'Build tool of srv.', '--repo', 'srv']);
    assert.equal(r.status, 0, r.out);
    assert.match(r.stdout, /^written: srv\/\.brain\/memory\/tool-alpha\.md \(srv \w+\) \[main, pushed from the own clone of the workflow\]$/m);
    assert.match(fx.git(origin, 'show', 'main:.brain/memory/tool-alpha.md'), /Build tool of srv\./);
    assert.match(fx.git(origin, 'log', '-1', '--format=%s', 'main'), /^\[brain-script\] save memory tool-alpha$/);
    assert.ok(fs.existsSync(path.join(fx.root, '.worktrees', 'srv', '.clone', '.git')));
    assert.ok(fs.existsSync(path.join(fx.srv, '.brain', 'memory', 'tool-alpha.md')), 'checkout fast-forwarded');
    assert.equal(fx.git(fx.srv, 'status', '--porcelain'), '');
    // Operator 2026-11-30: a decision of a repo is deleted by the write that replaces it, at the save and after it.
    const dec = (title, extra = []) => fx.run('save.mjs', ['decision', title, '--what', title, '--reason', 'r', '--relates-to', 'tool-alpha', '--repo', 'srv', ...extra]);
    const decisions = () => fx.git(origin, 'ls-tree', '-r', '--name-only', 'main', 'vystupy/rozhodnutia/').trim().split('\n');
    assert.equal(dec('One').status, 0);
    let d = dec('Two', ['--supersedes', 'D-0001']);
    assert.equal(d.status, 0, d.out);
    assert.deepEqual(decisions(), ['vystupy/rozhodnutia/d-0002-two.md']);
    assert.equal(dec('Three').status, 0);
    d = fx.run('save.mjs', ['decision', '--supersede', 'D-0002', '--by', 'D-0003', '--repo', 'srv']);
    assert.equal(d.status, 0, d.out);
    assert.deepEqual(decisions(), ['vystupy/rozhodnutia/d-0003-three.md']);
    assert.match(fx.git(origin, 'log', '-1', '--format=%s', 'main'), /supersede decision D-0002 by D-0003; replaced decisions removed: D-0002$/);
    assert.equal(fx.git(fx.srv, 'status', '--porcelain'), '');
    // 2026-12-21: the links of the repo follow the successor in the same commit.
    d = fx.run('save.mjs', ['decision', 'Four', '--what', 'Four', '--reason', 'r', '--relates-to', 'D-0003', '--repo', 'srv']);
    assert.equal(d.status, 0, d.out);
    d = dec('Five', ['--supersedes', 'D-0003']);
    assert.equal(d.status, 0, d.out); assert.match(d.stdout, /links moved to srv\/D-0005: .*d-0004-four\.md/);
    assert.match(fx.git(origin, 'show', 'main:vystupy/rozhodnutia/d-0004-four.md'), /relates_to: \[D-0005\]/);
    // report-2a437e2f: work in progress of somebody else in the checkout stays, and the record just saved is found there.
    fs.writeFileSync(path.join(fx.srv, 'work.txt'), 'saved\n');
    fx.git(fx.srv, 'add', 'work.txt'); fx.git(fx.srv, 'commit', '-q', '--no-verify', '-m', 'work'); fx.git(fx.srv, 'push', '-q', 'origin', 'main');
    fs.writeFileSync(path.join(fx.srv, 'work.txt'), 'in progress\n');
    assert.equal(dec('Six').status, 0);
    d = fx.run('save.mjs', ['decision', '--supersede', 'D-0005', '--by', 'D-0006', '--repo', 'srv']);
    assert.equal(d.status, 0, d.out);
    assert.ok(!decisions().some((f) => f.includes('d-0005')));
    assert.equal(fs.readFileSync(path.join(fx.srv, 'work.txt'), 'utf8'), 'in progress\n');
    assert.equal(fx.git(fx.srv, 'status', '--porcelain').trim(), 'M work.txt');
    // A change in a file of the update itself: nothing moves, and the command says which file blocks it.
    const four = path.join(fx.srv, 'vystupy', 'rozhodnutia', 'd-0004-four.md');
    fs.appendFileSync(four, 'mine\n');
    d = dec('Seven', ['--supersedes', 'D-0006']);
    assert.equal(d.status, 0, d.out);
    assert.match(d.out, /not updated \(uncommitted changes in files the update also changes: .*d-0004-four\.md/);
    assert.match(fs.readFileSync(four, 'utf8'), /mine\n$/);
    d = fx.run('save.mjs', ['decision', '--relink', 'D-0007', '--relates-to', 'D-0004', '--repo', 'srv']);
    assert.equal(d.status, 1); assert.match(d.stderr, /D-0007 not found in repo srv: it is saved on origin, checkout .*d-0004-four\.md/);
  } finally { fx.cleanup(); }
});

// Operator 2026-12-07: a new decision or project record of a thread that works in one repo goes into that repo without
// --repo (the brain of a domain held 29 decisions and its repo one); --brain "<why>" sends it to the brain.
test('default store: a new decision and project record go into the repo of the session; --brain, a shared type and a protected repo keep the brain', () => {
  const fx = domain3({ web: false });
  try {
    const files = () => fx.onOrigin(fx.projectOrigin, 'main');
    let r = fx.run('save.mjs', ['memory', 'project', 'shop', '--content', 'The shop sells knives.']);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /^store: repo project \(.*--brain "<why>"\)$/m);
    assert.ok(files().includes('.brain/memory/project-shop.md'), r.out);
    // A record that exists is rewritten where it is.
    r = fx.run('save.mjs', ['memory', 'project', 'shop', '--content', 'The shop sells knives and axes.']);
    assert.equal(r.status, 0, r.out);
    assert.match(fx.showOrigin(fx.projectOrigin, 'main:.brain/memory/project-shop.md'), /knives and axes/);
    // A service is shared by the projects of a domain: brain.
    r = fx.run('save.mjs', ['memory', 'service', 'api', '--content', 'Api of the supplier.']);
    assert.equal(r.status, 0, r.out);
    assert.ok(fs.existsSync(path.join(fx.brain, 'memory', 'service-api.md')), r.out);
    const dec = (title, extra = []) => fx.run('save.mjs', ['decision', title, '--what', title, '--reason', 'r', '--relates-to', 'service-api', ...extra]);
    r = dec('Own');
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /^decision project\/D-0001:/m);
    r = dec('Shared', ['--brain', 'every project of the domain acts on it']);
    assert.equal(r.status, 0, r.out);
    const brainDecisions = () => fs.readdirSync(path.join(fx.brain, 'decisions')).filter((f) => /^d-\d+/.test(f));
    assert.deepEqual(brainDecisions(), ['d-0001-shared.md']);
    // A decision that replaces a brain decision is saved beside it (the repo has a D-0001 too: the command names the brain).
    r = dec('Shared again', ['--supersedes', 'D-0001', '--brain', 'every project of the domain acts on it']);
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(brainDecisions(), ['d-0002-shared-again.md']);
    // Several operators on one repo (operator 2026-12-09): a second machine saved a decision meanwhile. The number is
    // taken from origin, so this machine does not give the same ID to another decision.
    const other = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-other-'));
    try {
      const git = (...a) => { const g = spawnSync('git', a, { cwd: path.join(other, 'repo'), encoding: 'utf8' }); assert.equal(g.status, 0, g.stderr); };
      assert.equal(spawnSync('git', ['clone', '-q', fx.projectOrigin, 'repo'], { cwd: other }).status, 0);
      fs.writeFileSync(path.join(other, 'repo', '.brain', 'decisions', 'd-0002-second-machine.md'), fs.readFileSync(path.join(other, 'repo', '.brain', 'decisions', 'd-0001-own.md'), 'utf8').replace(/D-0001/g, 'D-0002'));
      const who = (key) => `${key}=${fx.git(fx.project, 'config', key).trim()}`;
      git('add', '-A'); git('-c', who('user.name'), '-c', who('user.email'), 'commit', '-q', '--no-verify', '-m', 'a decision of a second machine'); git('push', '-q', 'origin', 'HEAD:main');
    } finally { fs.rmSync(other, { recursive: true, force: true }); }
    r = dec('Third');
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /^decision project\/D-0003:/m);
    assert.deepEqual(files().filter((f) => f.startsWith('.brain/decisions/d-')), ['.brain/decisions/d-0001-own.md', '.brain/decisions/d-0002-second-machine.md', '.brain/decisions/d-0003-third.md']);
    // report-fcef98c4 (2026-12-10): the brain and the repo both have D-0002. A bare number meant the brain, and a thread
    // of the repo deleted a decision of the operator there. Both entries of the check refuse it (saveDecision and
    // decisionStore of --remove, --supersede, --relink), name both stores and delete nothing.
    for (const extra of [['decision', 'Fourth', '--what', 'Fourth', '--reason', 'r', '--relates-to', 'service-api', '--supersedes', 'D-0002'], ['decision', '--remove', 'D-0002', '--reason', 'operator 2026-12-10: test']]) {
      r = fx.run('save.mjs', extra);
      assert.notEqual(r.status, 0, r.out);
      assert.match(r.out, /decision D-0002: the brain and repo project both have this number.*--repo project.*--brain "<why>"/);
    }
    assert.deepEqual(brainDecisions(), ['d-0002-shared-again.md']);
    assert.ok(files().includes('.brain/decisions/d-0002-second-machine.md'));
    // Protected target branch: the record would wait for a human on topic/<t>--obsah, so brain stays the default.
    fs.writeFileSync(path.join(fx.project, '.workflow.json'), JSON.stringify({ brain: '../brain', target_protected: true }) + '\n');
    r = fx.run('save.mjs', ['memory', 'project', 'other', '--content', 'Another fact.', '--new']);
    assert.equal(r.status, 0, r.out);
    assert.ok(fs.existsSync(path.join(fx.brain, 'memory', 'project-other.md')), r.out);
  } finally { fx.cleanup(); }
});

// Operator 2026-12-08: the default store holds for every kind of record, and it must not send knowledge of the domain
// into one project (a general skill or rule in a repo is lost for the other projects).
test('default store of every kind: a sign of domain knowledge stops the save, a new skill needs a sign of its repo, a rule follows its code', () => {
  const fx = domain3();
  try {
    const files = () => fx.onOrigin(fx.projectOrigin, 'main');
    const undecided = (r, kind, why) => { assert.notEqual(r.status, 0, r.out); assert.match(r.out, new RegExp(`store of the new ${kind} is not decided: .*${why}.*--brain "<who needs it and why>".*--repo`)); };
    // Another repo of the domain is named, or the text speaks of every project: the agent names the store.
    assert.equal(fx.run('save.mjs', ['memory', 'service', 'api', '--content', 'Api of the supplier.']).status, 0);
    undecided(fx.run('save.mjs', ['decision', 'Prices', '--what', 'Prices come from the feed of web.', '--reason', 'r', '--relates-to', 'service-api']), 'decision', 'it names repo web');
    undecided(fx.run('save.mjs', ['memory', 'project', 'deploy', '--content', 'Všetky projekty nasadzuje jeden skript.']), 'project record', 'vsetky projekty');
    const skill = (name, content, extra = []) => fx.run('save.mjs', ['skill', name, '--description', 'Použi, keď nasadzuješ obchod.', '--content', content, '--origin', 'routine', ...extra]);
    undecided(skill('deploy-steps', '1. Spusti nasadenie.'), 'skill', 'nothing in it names repo project');
    assert.deepEqual(files().filter((f) => /project-deploy|d-0001|deploy-steps/.test(f)), []);
    let r = skill('deploy-steps', '1. Spusti nasadenie repa project.');
    assert.equal(r.status, 0, r.out);
    const inRepo = files().find((f) => f.endsWith('skills/deploy-steps/SKILL.md'));
    assert.ok(inRepo, r.out);
    // A skill that exists is saved where it is: no store option.
    r = fx.run('save.mjs', ['skill', 'deploy-steps', '--origin', 'routine', '--sed', 's/Spusti/Urob/']);
    assert.equal(r.status, 0, r.out);
    assert.match(fx.showOrigin(fx.projectOrigin, `main:${inRepo}`), /Urob nasadenie/);
    r = skill('shared-steps', '1. Spusti nasadenie.', ['--brain', 'every project of the domain deploys this way']);
    assert.equal(r.status, 0, r.out);
    assert.ok(fs.existsSync(path.join(fx.brain, 'skills', 'agentic', 'shared-steps', 'SKILL.md')), r.out);
    // A new rule: code of the repo alone makes it a rule of the repo; code of the workflow guards every project.
    fs.mkdirSync(path.join(fx.project, 'tools'), { recursive: true });
    fs.writeFileSync(path.join(fx.project, 'tools', 'feed-check.mjs'), '// feed\n');
    r = fx.run('save.mjs', ['rule', 'feed-size', '--content', 'Feed MUSÍ mať najviac 30 položiek.', '--enforced-by', 'tools/feed-check.mjs']);
    assert.equal(r.status, 0, r.out);
    assert.ok(files().some((f) => f.endsWith('rules/feed-size.md')), r.out);
    r = fx.run('save.mjs', ['rule', 'hook-size', '--content', 'Hook MUSÍ mať najviac 30 riadkov.', '--enforced-by', 'hooks/pre-tool-use.mjs']);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /^store: brain \(the code that enforces the rule is not code of repo project alone/m);
    assert.ok(fs.existsSync(path.join(fx.brain, 'rules', 'hook-size.md')), r.out);
  } finally { fx.cleanup(); }
});

// Spec 4.3, 6 (plan B8): save person writes osoby/ of the operator repo through its own clone; memory person stays refused.
test('person: a new person with --name, a change of the one match, no match without --name refused', () => {
  const fx = setup();
  try {
    const op = path.join(fx.root, 'operator');
    const origin = path.join(fx.root, 'operator.git');
    fx.git(fx.root, 'init', '-q', '--bare', '-b', 'main', origin);
    fx.git(fx.root, 'init', '-q', '-b', 'main', op);
    fs.writeFileSync(path.join(op, 'README.md'), 'operator\n');
    fx.git(op, 'add', '-A'); fx.git(op, 'commit', '-q', '-m', 'init');
    fx.git(op, 'remote', 'add', 'origin', origin); fx.git(op, 'push', '-q', '-u', 'origin', 'main');
    const config = path.join(fx.root, 'install.json');
    fs.writeFileSync(config, JSON.stringify({ operator_repo: op }));
    const env = { WORKFLOW_INSTALL_CONFIG: config };
    let r = fx.run('save.mjs', ['person', 'jana', '--content', 'Účtovníčka.'], { env });
    assert.equal(r.status, 1, r.out);
    assert.match(r.stderr, /no person "jana": a new person: people\.mjs new/);
    r = fx.run('save.mjs', ['person', 'jana', '--name', 'Jana Nová', '--aliases', 'janka', '--content', 'Účtovníčka.'], { env });
    assert.equal(r.status, 0, r.out);
    // The id is meno-priezvisko (operator 2026-11-16); the word the person was called by stays an alias.
    assert.match(r.stdout, /^pushed$/m); assert.match(r.stdout, /person osoby\/jana-nova\.md/);
    r = fx.run('save.mjs', ['person', 'janka', '--content', 'Posiela faktúry v piatok.'], { env });
    assert.equal(r.status, 0, r.out);
    assert.match(fx.git(origin, 'show', 'main:osoby/jana-nova.md'), /Účtovníčka\.[^]*Posiela faktúry v piatok/);
    assert.match(fx.git(origin, 'show', 'main:INDEX.md'), /^- janka → osoby\/jana-nova\.md$/m);
    assert.ok(!fs.existsSync(path.join(fx.brain, 'memory', 'person-jana.md')), 'nothing in memory');
  } finally { fx.cleanup(); }
});
