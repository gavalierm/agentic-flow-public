// The detached push of brain.mjs pushLater: node push-later.mjs <brain dir>. A sync that does not push leaves the agent a
// task (the next prompt or session start shows it); the mark of the pending push stays, so the end of the turn tries again.
import { brainSync, leaveSyncTasks, conflictText, markPushing } from './brain.mjs';

const brainDir = process.argv[2];
if (brainDir) {
  let why = null;
  markPushing(brainDir);
  try {
    const res = brainSync(brainDir, { recent: false });
    if (res.conflict) why = conflictText(res.conflict);
    else if (!res.pushed && res.error !== 'no remote origin') why = res.error || 'not pushed';
    if (res.notices?.length) leaveSyncTasks(brainDir, res.notices);
  } catch (err) { why = err.message.split('\n')[0]; }
  if (why) leaveSyncTasks(brainDir, [`brain: a save of this machine was not pushed (${why}); it stays committed here and the end of the turn tries again; when it keeps failing: node <plugin>/bin/brain.mjs sync and fix what it says (P-040)`]);
}
