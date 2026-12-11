// Brain board, the pull of the brains: a brain is shared by the machines of several operators, and a clone takes in the
// work of another machine only when a thread of this machine writes or starts a session (brain.mjs brainPull). The board
// read the clone as it was: a topic created on the machine of another operator was not on this board for hours
// (operator 2026-12-11, the clone 42 commits behind). The server runs this script while a page is open
// (server.mjs PULL_MS): the same pull as the session start, under the brain lock, so it never races a thread's write.
// One process at low priority, never in the server's loop (brainPull is synchronous); the brains go one by one,
// because brainPull is synchronous and one more process a brain costs more than the wait of a fetch in the background.
// A clone with an uncommitted change in a tracked file is left alone: a thread may be in the middle of that write, and
// brainPull would set the change aside; the thread's own sync takes the update in. The check is under the brain lock
// with the pull (withBrainLock nests), so no change starts between the check and the pull. Prints { brain dir: { pulled, behind, error } }.
import os from 'node:os';
import { git } from '../util.mjs';
import { isMain } from '../hooks-io.mjs';
import { brainPull, withBrainLock } from '../brain.mjs';

export function pullBrains(dirs) {
  const out = {};
  for (const dir of dirs) {
    try {
      out[dir] = withBrainLock(dir, () => {
        if (git(['diff', '--name-only', 'HEAD'], { cwd: dir }).stdout.trim()) return { pulled: 0, behind: 0, error: 'uncommitted change: left to its thread' };
        const r = brainPull(dir);
        return { pulled: r.pulled, behind: r.behind, error: r.error || r.reason || null };
      });
    } catch (err) { out[dir] = { pulled: 0, behind: 0, error: err.message.split('\n')[0] }; }
  }
  return out;
}

if (isMain(import.meta.url)) {
  try { os.setPriority(os.constants.priority.PRIORITY_LOW); } catch { /* not allowed: runs at the normal priority */ }
  process.stdout.write(JSON.stringify(pullBrains(process.argv.slice(2))));
}
