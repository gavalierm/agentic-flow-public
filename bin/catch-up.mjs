#!/usr/bin/env node
// Catch-up of this thread (skill workflow:catch-up): the handover of each held work topic, what changed in the brain and
// in the flow since its last work, the code copy and the timer, in one call. Read only.
//   catch-up.mjs [--project <dir>]
import { parseArgs, fail } from '../scripts/util.mjs';
import { loadContext } from '../scripts/config.mjs';
import { catchUp, catchUpLines } from '../scripts/catch-up.mjs';

const args = parseArgs(process.argv.slice(2));
try {
  const ctx = loadContext({ project: args.project, requireBrain: false });
  for (const l of catchUpLines(catchUp(ctx))) process.stdout.write(`${l}\n`);
} catch (err) {
  fail(`catch-up: ${err.message}`);
}
