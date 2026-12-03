// keep: guarded
// A part of a skill system (operator 2026-12-03): a skill with `part_of: <root>` is deployed with its guide as PART.md,
// so the harness lists and loads only the root. The risk it guards: a part the root does not name is reached by nobody,
// and a part deployed without its root would be gone from the listing with no way to it.
import './tmp-scope.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setup } from './helpers.mjs';
import { syncBrainSkills } from '../scripts/skills-sync.mjs';
import { checkSkill } from '../scripts/skill-check.mjs';

const write = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const skill = (name, body, extra = '') => `---\nname: ${name}\ndescription: "Použi, keď treba ${name}."\norigin: routine\n${extra}---\n${body}\n`;

test('deploy: a part has PART.md and no SKILL.md; without its root, or without part_of, it is a skill again', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spt-'));
  try {
    const [brain, project] = [path.join(root, 'brain'), path.join(root, 'project')];
    fs.mkdirSync(project);
    const src = (name, f = 'SKILL.md') => path.join(brain, 'skills', 'agentic', name, f);
    const files = (name) => fs.readdirSync(path.join(project, '.claude', 'skills', name)).sort();
    write(src('sys'), skill('sys', 'Úloha A: prečítaj sys-a/PART.md.'));
    write(src('sys-a'), skill('sys-a', 'Návod A.', 'part_of: sys\n'));
    write(src('sys-a', 'run.mjs'), '// run\n');
    write(src('lone'), skill('lone', 'Návod.', 'part_of: missing\n'));
    syncBrainSkills({ projectDir: project, brainDir: brain });
    assert.deepEqual(files('sys'), ['SKILL.md']);
    assert.deepEqual(files('sys-a'), ['PART.md', 'run.mjs']);
    assert.deepEqual(files('lone'), ['SKILL.md'], 'a part whose root is not deployed stays a skill');
    syncBrainSkills({ projectDir: project, brainDir: brain });
    assert.deepEqual(files('sys-a'), ['PART.md', 'run.mjs'], 'an unchanged part is left as deployed');
    write(src('sys-a'), skill('sys-a', 'Návod A, zmenený.'));
    syncBrainSkills({ projectDir: project, brainDir: brain });
    assert.deepEqual(files('sys-a'), ['SKILL.md', 'run.mjs']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('check: the root names every part, a part names an existing root, a new <root>-<x> gets the hint', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'spc-'));
  try {
    const dir = (name) => path.join(root, 'skills', 'agentic', name);
    const texts = { sys: skill('sys', 'Úloha A: `<projekt>/.claude/skills/sys-a/PART.md`.'), 'sys-a': skill('sys-a', 'Návod A.', 'part_of: sys\n'), 'sys-b': skill('sys-b', 'Návod B.', 'part_of: sys\n'), 'sys-c': skill('sys-c', 'Návod C.') };
    for (const [name, text] of Object.entries(texts)) write(path.join(dir(name), 'SKILL.md'), text);
    const found = (name, text = texts[name]) => checkSkill({ name, dir: dir(name), text, owner: 'agentic', projectDir: root }).filter((f) => f.code === 'part').map((f) => `${f.level}: ${f.message}`);
    assert.deepEqual(found('sys-a'), []);
    assert.match(found('sys-b')[0], /^error: skill sys does not name its part sys-b/);
    assert.match(found('sys')[0], /^error: this skill is the root of 2 part\(s\) and its text does not name sys-b/);
    assert.match(found('sys-c')[0], /^warn: skill sys keeps its parts out of the skill listing/);
    assert.match(found('sys-a', skill('sys-a', 'Návod A.', 'part_of: nowhere\n'))[0], /^error: part_of: skill nowhere does not exist/);
    assert.match(found('sys-a', skill('sys-a', 'Návod A.', 'part_of: sys-b\n'))[0], /^error: part_of: skill sys-b is itself a part of sys/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('save.mjs skill --part-of: the field is saved, kept by a later edit and removed with ""', () => {
  const fx = setup();
  try {
    const save = (...a) => fx.run('save.mjs', ['skill', ...a]);
    const part = () => fx.read('skills/agentic/sys-a/SKILL.md');
    assert.equal(save('sys', '--description', 'Použi, keď treba sys.', '--origin', 'routine', '--content', 'Úloha A: prečítaj `sys-a/PART.md`.\n\nnie inak, lebo test.').status, 0);
    let r = save('sys-a', '--description', 'Použi, keď treba časť A.', '--origin', 'routine', '--part-of', 'sys', '--content', 'Návod A.\n\nnie inak, lebo test.');
    assert.equal(r.status, 0, r.out);
    assert.match(r.stdout, /part of skill sys: the harness does not list it .*sys-a\/PART\.md/);
    assert.match(part(), /^part_of: sys$/m);
    assert.ok(fs.existsSync(path.join(fx.project, '.claude', 'skills', 'sys-a', 'PART.md')));
    assert.ok(!fs.existsSync(path.join(fx.project, '.claude', 'skills', 'sys-a', 'SKILL.md')));
    r = save('sys-a', '--origin', 'routine', '--sed', 's/Návod A\\./Návod A, presnejší./');
    assert.equal(r.status, 0, r.out);
    assert.match(part(), /^part_of: sys$/m);
    r = save('sys-a', '--origin', 'routine', '--part-of', '');
    assert.equal(r.status, 0, r.out);
    assert.doesNotMatch(part(), /part_of/);
    assert.ok(fs.existsSync(path.join(fx.project, '.claude', 'skills', 'sys-a', 'SKILL.md')));
  } finally { fx.cleanup(); }
});
