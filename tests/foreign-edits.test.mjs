// ttl: 2027-03-14
// operator 2026-12-14 (doma-pc): a thread of a topic the operator cancelled left an uncommitted list in a tracked output;
// the pull of another thread failed on it and that thread asked its operator to commit the obsolete list. Now git's
// refusal names whose change it is and what upstream did; an edit of a topic that ended is dropped without consent,
// the edit of an open topic still needs it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './helpers.mjs';
import { gitq } from './layout-2-helpers.mjs';
import { threadStateFile } from '../scripts/config.mjs';
import { fileHash } from '../scripts/own-files.mjs';

test('an uncommitted edit another thread left: dropped without consent when its topic ended, named in a refused pull', () => {
  const fx = setup();
  try {
    const file = path.join(fx.project, 'zoznam.md');
    fs.writeFileSync(file, 'a\n');
    gitq(fx.project, 'add', 'zoznam.md');
    gitq(fx.project, 'commit', '-q', '-m', 'zoznam');
    fs.writeFileSync(file, 'a\nb\n');
    const other = (topic) => { const f = threadStateFile(fx.brain, 'old'); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify({ thread: 'old', title_topic: topic, own_edits: { [file]: fileHash(file) } })); };
    const restore = () => fx.hook('pre-tool-use.mjs', { tool_name: 'Bash', tool_input: { command: 'git checkout -- zoznam.md' } }, { cwd: fx.project }).json.hookSpecificOutput || {};
    // Nobody recorded the change: the operator decides.
    assert.match(restore().permissionDecisionReason || '', /drops git history/);
    // The thread of an open topic left it: still its work.
    assert.equal(fx.run('topic.mjs', ['create', 'zoznam', '--subject', 'Zoznam', '--class', 'ops'], { env: { WORKFLOW_THREAD_ID: 'third' } }).status, 0);
    other('zoznam');
    assert.match(restore().permissionDecisionReason || '', /drops git history/);
    // Its topic ended (cancelled, gone): no live work, the drop passes.
    other('zrusena');
    assert.notEqual(restore().permissionDecision, 'deny');
    const out = fx.hook('post-tool-use.mjs', { hook_event_name: 'PostToolUseFailure', tool_name: 'Bash', tool_input: { command: 'git pull' }, error: 'error: Your local changes to the following files would be overwritten by merge:\n\tzoznam.md\nPlease commit your changes or stash them before you merge.\nAborting' }, { cwd: fx.project });
    assert.match(out.context, /zoznam\.md holds the uncommitted edit of thread old in topic zrusena, whose work ended .*drop it \(git checkout -- zoznam\.md, no consent needed\)/);
  } finally {
    fx.cleanup();
  }
});
