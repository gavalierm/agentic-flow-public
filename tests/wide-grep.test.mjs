// ttl: 2027-01-31
// 2026-12-13 and 2026-12-15: a thread ran `grep -r` over the whole machine root; the second time it read 13 GB of work data
// git ignores (topics/<id>/tmp, .worktrees) in 35 s and T3 reported the machine overloaded for every thread (P-079). The
// hook refuses a recursive grep over the machine root, above it or over a domain without --include; a grep in a repo, in a
// brain folder or narrowed by --include passes (replay of 3 190 greps of 3 days: only those 2 refused).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { wideGrep } from '../hooks/pre-tool-use.mjs';

test('a recursive grep over the machine or a domain is refused, a narrow one passes', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wide-grep-'));
  const root = path.join(home, 'agentic');
  fs.mkdirSync(path.join(root, 'Shop', 'shop-brain'), { recursive: true });
  fs.writeFileSync(path.join(root, 'Shop', '.agentic-domain'), '{}');
  fs.writeFileSync(path.join(home, 'root'), root);
  const env = { HOME: home, WORKFLOW_ROOT_FILE: path.join(home, 'root') };
  const brain = path.join(root, 'Shop', 'shop-brain');
  const refused = (cmd, cwd = brain) => !!wideGrep(cmd, cwd, env);
  assert.ok(refused('cd ~/agentic; grep -rIoh --exclude-dir=.git -i "tymy\\.sk" . 2>/dev/null | sort'));
  assert.ok(refused('cd .. && nice grep -e x -rl'));
  assert.ok(refused(`grep -d recurse x ${home}`));
  assert.ok(!refused('cd ~/agentic; grep -rIl -i tymy --include=*.md . | head'));
  assert.ok(!refused('grep -rn x .'));
  assert.ok(!refused('grep -n x ~/agentic/a.md'));
  assert.ok(!refused('git grep -n x ~/agentic'));
  fs.rmSync(home, { recursive: true, force: true });
});
