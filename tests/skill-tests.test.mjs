// keep: guarded
// A save of a skill runs the core tests of its skill system and the tests it saves (report-4870fa9d, operator
// 2026-12-14). The risk it guards: a script that breaks a core test of the system (a test that guards writes to a live
// shop) is saved; and a test that fails for the environment (it fails before the save too) blocks every save.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './helpers.mjs';

const GUARD = `// keep: core
// Guard of the test system: no script of gt-sys* calls the forbidden helper.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const bad = 'FORBIDDEN' + '_CALL';
test('no script of the system calls the forbidden helper', () => {
  const store = path.dirname(import.meta.dirname);
  const hits = fs.readdirSync(store).filter((d) => d.startsWith('gt-sys')).flatMap((d) => fs.readdirSync(path.join(store, d))
    .filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs') && fs.readFileSync(path.join(store, d, f), 'utf8').includes(bad)).map((f) => d + '/' + f));
  assert.deepEqual(hits, []);
});
`;
const ENV = `// keep: core
// Needs a module only the project has.
import { test } from 'node:test';
test('needs the project', () => { if (!process.env.GT_SYS_PROJECT) throw new Error('missing module of the project'); });
`;

test('skill save: a regression of a core test of the system refuses the save; a failure before the save is a warning', () => {
  const fx = setup({ thread: 'gt1', remote: false });
  try {
    const src = (name, text) => { const f = path.join(fx.root, name); fs.writeFileSync(f, text); return f; };
    let r = fx.run('save.mjs', ['skill', 'gt-sys', '--description', 'Použi, keď skúšaš testy sústavy.', '--origin', 'routine', '--content', 'Úloha A: prečítaj gt-sys-a/PART.md a spusti `node run.mjs`.',
      '--script', `${src('guard.test.mjs', GUARD)},${src('env.test.mjs', ENV)}`]);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /skill tests warn: new test\(s\) fail: .*env\.test\.mjs \(needs the project: missing module of the project\)/);
    const save = (script) => fx.run('save.mjs', ['skill', 'gt-sys-a', '--description', 'Použi, keď skúšaš časť sústavy.', '--origin', 'routine', '--part-of', 'gt-sys', '--content', 'Spusti `node run.mjs`.', '--script', src('run.mjs', script)]);
    const HEAD = '// Spustenie časti testovacej sústavy: vráti jedno číslo.\n';
    r = save(`${HEAD}export const run = () => 1;\n`);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /skill tests warn: fail before this save too .*env\.test\.mjs/);
    assert.doesNotMatch(r.out, /guard\.test\.mjs/);
    const run = fs.readdirSync(fx.brain, { recursive: true }).map(String).find((f) => f.endsWith(path.join('gt-sys-a', 'run.mjs')));
    r = fx.run('save.mjs', ['skill', 'gt-sys-a', '--origin', 'routine', '--script', src('run.mjs', `${HEAD}export const run = () => FORBIDDEN_CALL();\n`)]);
    assert.notEqual(r.status, 0, r.out);
    assert.match(r.out, /this save breaks .*gt-sys\/guard\.test\.mjs .*nothing saved/);
    assert.equal(fs.readFileSync(path.join(fx.brain, run), 'utf8'), `${HEAD}export const run = () => 1;\n`);
  } finally { fx.cleanup?.(); }
});
