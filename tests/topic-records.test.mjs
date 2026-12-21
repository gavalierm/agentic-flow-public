// keep: guarded
// Records of a topic worktree (records.mjs repoRecords, 2026-12-21): only what the topic changed since its fork counts. A
// copy of a record that main removed or changed after the fork is stale: find gave three old copies of a replaced decision
// on consent to write, and the save check reported one as a conflict.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gitq } from './layout-2-helpers.mjs';
import { repoRecords } from '../scripts/records.mjs';
import { withTopicSkills } from '../scripts/repo-knowledge.mjs';
import { repoSkillDirs } from '../scripts/skills-sync.mjs';

const decision = (id, text) => `---\nkey: ${id}\nid: ${id}\ntitle: ${text}\nstatus: valid\norigin: operator\ncreated: 2026-12-21\n---\n**Rozhodnuté:** ${text}\n`;

test('a topic worktree adds the records it changed, not stale copies of records main removed or changed', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'topic-records-'));
  const repo = path.join(root, 'r');
  const put = (dir, name, text) => { fs.mkdirSync(path.join(dir, 'agentic', 'decisions'), { recursive: true }); fs.writeFileSync(path.join(dir, 'agentic', 'decisions', name), text); };
  const commit = (dir, msg) => { gitq(dir, 'add', '-A'); gitq(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--no-verify', '-m', msg); };
  fs.mkdirSync(repo);
  gitq(repo, 'init', '-q', '-b', 'main');
  put(repo, 'd-0001-old.md', decision('D-0001', 'old rule'));
  put(repo, 'd-0002-kept.md', decision('D-0002', 'kept rule'));
  commit(repo, 'base');
  const topic = path.join(root, '.worktrees', 'r', 't1');
  gitq(repo, 'worktree', 'add', '-q', '-b', 'topic/t1', topic);
  put(topic, 'd-0003-new.md', decision('D-0003', 'new rule of the topic'));
  commit(topic, 'topic record');
  fs.rmSync(path.join(repo, 'agentic', 'decisions', 'd-0001-old.md'));
  put(repo, 'd-0002-kept.md', decision('D-0002', 'kept rule, changed on main'));
  commit(repo, 'main replaces and changes');
  const fromTopic = repoRecords({ root }, 'r').filter((r) => r.topic).map((r) => path.basename(r.path));
  assert.deepEqual(fromTopic, ['d-0003-new.md']);
  fs.rmSync(root, { recursive: true, force: true });
});

// report-bc2dbc9b (Skarper 2026-12-21): a code topic forked a minute before save wrote ftp-deploy.sh into main; the
// worktree deployed its old copy and save said "deployed". A topic worktree deploys only the skills it changed.
test('a topic worktree deploys the skills it changed; main gives the skills main changed after the fork', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'topic-skills-'));
  const repo = path.join(root, 'r');
  const put = (dir, rel, text) => { const f = path.join(dir, 'agentic', 'skills', rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  const commit = (dir, msg) => { gitq(dir, 'add', '-A'); gitq(dir, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--no-verify', '-m', msg); };
  fs.mkdirSync(repo);
  gitq(repo, 'init', '-q', '-b', 'main');
  for (const s of ['s1', 's2']) put(repo, `${s}/SKILL.md`, `---\nname: ${s}\ndescription: d\n---\nbody\n`);
  put(repo, 's1/s1.sh', 'echo old\n');
  commit(repo, 'base');
  const topic = path.join(root, '.worktrees', 'r', 't1');
  gitq(repo, 'worktree', 'add', '-q', '-b', 'topic/t1', topic);
  put(topic, 's2/SKILL.md', '---\nname: s2\ndescription: d\n---\nbody of the topic\n');
  commit(topic, 'topic changes s2');
  put(repo, 's1/s1.sh', 'echo new\n');
  commit(repo, 'save writes s1 into main');
  const sources = withTopicSkills(root, [{ repo: 'r', topic: 't1', dir: path.join(topic, 'agentic'), root: topic }, { repo: 'r', topic: null, dir: path.join(repo, 'agentic') }]);
  const dirs = repoSkillDirs(sources);
  const first = (name) => dirs.find((s) => s.name === name).dir;
  assert.equal(first('s1'), path.join(repo, 'agentic', 'skills', 's1'));
  assert.equal(first('s2'), path.join(topic, 'agentic', 'skills', 's2'));
  fs.rmSync(root, { recursive: true, force: true });
});
