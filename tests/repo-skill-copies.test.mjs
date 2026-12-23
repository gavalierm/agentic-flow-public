// ttl: 2027-03-22
// report-547bb76c (Skarper 2026-12-22, after report-bc2dbc9b the day before): in domain mode the session at the domain root
// deploys the skills of every repo, so skarper-web/.claude/skills kept an old ftp-deploy.sh that read a removed file, and an
// agent ran it. A repo-root copy whose marker no sync renewed for a day goes; a fresh one and a hand-written skill stay.
// report-162928c4 (2026-12-23): a cron job ran the dropped copy by a relative path; its line gets a warning.
import './tmp-scope.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dropRepoCopies, crontabDropWarnings, GENERATED_MARKER, REPO_COPY_IDLE_MS } from '../scripts/skills-sync.mjs';

test('a domain-root start drops the old deployed skills of a repo root, keeps a fresh copy and a hand-written skill', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'repo-copies-'));
  try {
    const repo = (name, age) => {
      const dir = path.join(root, name, '.claude', 'skills');
      for (const s of ['ftp-deploy', 'vlastny']) { fs.mkdirSync(path.join(dir, s), { recursive: true }); fs.writeFileSync(path.join(dir, s, 'SKILL.md'), 'x'); }
      const marker = path.join(dir, GENERATED_MARKER);
      fs.writeFileSync(marker, JSON.stringify({ generated: ['ftp-deploy', '../escape'] }));
      const t = new Date(Date.now() - age);
      fs.utimesSync(marker, t, t);
      return path.join(root, name);
    };
    const old = repo('web', REPO_COPY_IDLE_MS + 60_000);
    const fresh = repo('app', 60_000);
    assert.deepEqual(dropRepoCopies([old, fresh, path.join(root, 'none')]), ['web/ftp-deploy']);
    const skills = (dir) => fs.readdirSync(path.join(dir, '.claude', 'skills')).sort();
    assert.deepEqual(skills(old), ['vlastny'], 'the generated copy and its marker went, the hand-written skill stayed');
    assert.deepEqual(skills(fresh), [GENERATED_MARKER, 'ftp-deploy', 'vlastny'].sort(), 'a copy a sync renewed today stays');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a crontab line that ran a dropped repo copy gets the path of the domain root; the root and a comment do not', () => {
  const root = '/d/shop';
  const repo = `${root}/web`;
  const tab = [
    `30 9 * * * cd ${repo} && node .claude/skills/indexacia/guard.mjs run`,
    `30 9 * * * cd ${repo} && node ${root}/.claude/skills/indexacia/guard.mjs run`,
    `30 9 * * * cd ${root} && node .claude/skills/indexacia/guard.mjs run`,
    `# 30 9 * * * node ${repo}/.claude/skills/indexacia/guard.mjs`,
  ].join('\n');
  const out = crontabDropWarnings(tab, { root, repoDirs: [repo], dropped: ['web/indexacia'] });
  assert.equal(out.length, 1);
  assert.match(out[0], /^crontab line 1: \.claude\/skills\/indexacia\/ of web is gone -> /);
});
