// ttl: 2027-01-17
// doma-pc 2026-12-17/18: the overview job of each wake instance (5) started in the same second and all wrote the one state
// file directly; a run that read it between two writes got no keys and mailed 16 known findings as new (again after the
// fix of 2026-12-16). One run of the machine at a time: a run while another holds the lock skips and writes nothing; a run
// releases the lock and leaves a whole state file.
import './tmp-scope.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { cleanEnv, PLUGIN_ROOT } from './helpers.mjs';
import { lockOverviewRun } from '../scripts/overview.mjs';

test('a wake run while another holds the state skips; a run releases the lock', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ov-lock-'));
  const project = path.join(dir, 'project');
  fs.mkdirSync(project);
  const state = path.join(dir, 'overview-state.json');
  const env = cleanEnv({ HOME: dir, WORKFLOW_OVERVIEW_STATE: state });
  const wake = () => spawnSync(process.execPath, [path.join(PLUGIN_ROOT, 'bin', 'overview.mjs'), 'wake', '--project', project], { env, encoding: 'utf8' });

  const release = lockOverviewRun(env);
  assert.ok(release, 'the test takes the lock');
  const held = wake();
  assert.equal(held.status, 0, held.stderr);
  assert.match(held.stdout, /another run of this machine holds the state; skipped/);
  assert.equal(fs.existsSync(state), false, 'a skipped run writes no state');
  release();

  const free = wake();
  assert.equal(free.status, 0, free.stderr);
  assert.match(free.stdout, /nothing waits/);
  assert.deepEqual(JSON.parse(fs.readFileSync(state, 'utf8')).keys, []);
  assert.equal(fs.existsSync(`${state}.lock.d`), false, 'the run released the lock');
});
