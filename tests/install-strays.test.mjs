// keep: guarded
// An agent wrote into the installed workflow (7 empty folders named by a stderr note, a machine with Windows 2026-12-22):
// git status was empty, so session start said nothing. The start now names such paths and asks for a report (P-014),
// and the hook refuses the cd into the install that let `mkdir -p "$W"` write there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pluginVersionLine, installStrays } from '../scripts/boot.mjs';
import { installCd } from '../hooks/pre-tool-use.mjs';

const g = (cwd, ...a) => execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', ...a], { cwd, stdio: 'pipe' });

test('an empty folder in a release install is reported, a branch clone is left alone', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'strays-'));
  try {
    g(root, 'init', '-q'); fs.writeFileSync(path.join(root, 'a'), 'a'); g(root, 'add', 'a'); g(root, 'commit', '-qm', 'a');
    fs.mkdirSync(path.join(root, 'the end of this turn empties D', 'x'), { recursive: true });
    assert.deepEqual(installStrays(root), [], 'a branch: new files are work');
    g(root, 'checkout', '-q', '--detach');
    assert.deepEqual(installStrays(root), ['the end of this turn empties D/']);
    assert.match(pluginVersionLine(root), /local changes in plugin clone.*1 path\(s\) no release brought .*error\.mjs report --title "write into the installed workflow"/);
    fs.rmSync(path.join(root, 'the end of this turn empties D'), { recursive: true });
    assert.doesNotMatch(pluginVersionLine(root), /local changes|no release brought/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a cd into a release install is refused, its scripts by the full path and a branch clone pass', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'install-cd-'));
  const cwd = path.join(root, 'project');
  const inst = path.join(root, 'workflow');
  try {
    fs.mkdirSync(cwd); fs.mkdirSync(path.join(inst, 'bin'), { recursive: true });
    g(inst, 'init', '-q'); fs.writeFileSync(path.join(inst, 'bin', 'a'), 'a'); g(inst, 'add', '.'); g(inst, 'commit', '-qm', 'a');
    const vector = `cd "${inst}" && W=$(node bin/work-dir.mjs --helper 2>&1 | tail -1); mkdir -p "$W"`;
    assert.equal(installCd(vector, cwd, inst, path.join(root, 'services')), null, 'a branch clone is the maintainer\'s work');
    g(inst, 'checkout', '-q', '--detach');
    assert.deepEqual(installCd(vector, cwd, inst), { dir: inst, root: inst });
    assert.deepEqual(installCd(`Set-Location -Path "${inst}/bin"; mkdir x`, cwd, inst), { dir: path.join(inst, 'bin'), root: inst });
    // A repo of ~/services is a release install too; ~/services itself is no repo.
    const svc = path.join(root, 'services'); fs.mkdirSync(svc); fs.renameSync(inst, path.join(svc, 'comms'));
    assert.deepEqual(installCd(`cd ${svc}/comms && mkdir -p "$W"`, cwd, path.join(root, 'none'), svc), { dir: path.join(svc, 'comms'), root: path.join(svc, 'comms') });
    assert.equal(installCd(`cd ${svc} && ls`, cwd, path.join(root, 'none'), svc), null);
    fs.renameSync(path.join(svc, 'comms'), inst);
    for (const ok of [`node ${inst}/bin/work-dir.mjs --helper`, `git -C ${inst} log -1`, `echo cd ${inst}`, `cd "$W" && ls`]) assert.equal(installCd(ok, cwd, inst, svc), null, ok);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
