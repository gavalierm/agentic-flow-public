// keep: guarded
// What did I miss (operator 2026-12-14, scripts/missed.mjs): seen = listed, one mark a repo. A commit of another machine
// comes with a pull later than its own time; the mark is a commit, so such work is still listed. A mark by time would
// hide it from the operator without a word, so the test holds that it is listed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { repoCommits, repoTip, outputsTopic, verifiedOf } from '../scripts/missed.mjs';

const gitIn = (dir, args, env = {}) => execFileSync('git', args, { cwd: dir, env: { ...process.env, ...env }, encoding: 'utf8' }).trim();
const at = (iso) => ({ GIT_AUTHOR_DATE: iso, GIT_COMMITTER_DATE: iso });

test('a commit that comes after the mark with an older time is listed; the window is from the mark, not from a time', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'missed-'));
  gitIn(dir, ['init', '-q', '-b', 'main']);
  gitIn(dir, ['config', 'user.name', 'a']);
  gitIn(dir, ['config', 'user.email', 'a@x']);
  gitIn(dir, ['commit', '-q', '--allow-empty', '-m', 'seen'], at('2026-12-10T10:00:00Z'));
  const mark = { sha: repoTip(dir), at: '2026-12-12T10:00:00Z' };
  // Written on the other machine on 2026-12-11, pulled after the list of 2026-12-12.
  gitIn(dir, ['commit', '-q', '--allow-empty', '-m', '[brain-script] done --topic t1: closed, topic removed (verified: cut)', '-m', 'verified: whole sentence'], at('2026-12-11T10:00:00Z'));
  const listed = repoCommits(dir, { tip: repoTip(dir), mark });
  assert.deepEqual(listed.map((c) => c.subject.split(':')[0]), ['[brain-script] done --topic t1']);
  assert.equal(verifiedOf(listed[0]), 'whole sentence');
  // A mark the repo does not know (a clone made again): the window falls back to the time of the mark.
  assert.equal(repoCommits(dir, { tip: repoTip(dir), mark: { sha: 'f'.repeat(40), at: '2026-12-10T12:00:00Z' } }).length, 1);
  assert.equal(outputsTopic('[brain-script] done --topic t1: outputs of the topic (vystupy/dokumenty/a.md, vystupy/dokum'), 't1');
  fs.rmSync(dir, { recursive: true, force: true });
});
