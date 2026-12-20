// The log of the recall of this machine (<brain>/local/recall.jsonl): what a check, a scout or labels cost and gave.
// The trial of the scout and the bill read it. A file of its own: the hooks write to it without loading the recall.
import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from './layout.mjs';

const LOG_BYTES = 512 * 1024;

/** One line of what a check or a scout cost and gave (<brain>/local/recall.jsonl, this machine): the trial and the bill read it. */
export function recallLog(brainDir, entry) {
  if (!brainDir) return;
  const file = dataPath(brainDir, 'local', 'recall.jsonl');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
  // The newer half stays once the log is over its size.
  if (fs.statSync(file).size > LOG_BYTES) { const lines = fs.readFileSync(file, 'utf8').trim().split('\n'); fs.writeFileSync(file, `${lines.slice(lines.length >> 1).join('\n')}\n`); }
}
