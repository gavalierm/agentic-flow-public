// Starts the harvest of people (people-harvest.mjs) from the prompt hook. A file of its own: the hook loads it at every turn and the job
// with its imports is needed four times a day (P-079).
import path from 'node:path';
import { spawn } from 'node:child_process';
import { readJson, writeJson, machineConfigDir, PLUGIN_ROOT } from './util.mjs';

const EVERY_MS = 6 * 3600 * 1000;
export const stampFile = (env) => path.join(machineConfigDir(env), 'people-harvest.json');

/**
 * Called by UserPromptSubmit: starts the harvest detached when the last one is older than EVERY_MS. Inside T3 only. The first call
 * only sets the start: older conversations are read by hand (people.mjs harvest --days). The stamp is written first, so a
 * second prompt sees it; done_until moves only when the job wrote its facts.
 */
export function startHarvest({ now = Date.now(), env = process.env } = {}) {
  if (!env.T3CODE_THREAD_ID || env.WORKFLOW_PEOPLE_HARVEST === 'off') return false;
  try {
    const st = readJson(stampFile(env), null);
    if (st && now - (Date.parse(st.started_at) || 0) < EVERY_MS) return false;
    const at = new Date(now).toISOString();
    writeJson(stampFile(env), { ...(st || {}), started_at: at, done_until: st?.done_until || at });
    if (!st) return false;
    const child = spawn(process.execPath, [path.join(PLUGIN_ROOT, 'scripts', 'people-harvest.mjs')], { detached: true, stdio: 'ignore', windowsHide: true, env: { ...env, WORKFLOW_THREAD_ID: '', T3CODE_THREAD_ID: '' } });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch { return false; }
}
