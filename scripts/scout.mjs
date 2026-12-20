// The scout (policy recall.scout, off by default; operator 2026-12-20: "agent nevie, že niečo nevie"): at the operator's
// message a job of its own finds the sentences of the valid records that decide it (recall.mjs scout) while the agent
// starts; the first tool call of the main agent after the job ends gets them, verbatim and with their paths (PostToolUse).
// It never waits and never blocks: a slow or failed scout gives nothing, find stays the agent's own search (P-031).
// Once per sentence in a context: the thread state `scout_given` holds what was given, session start clears it.
// "half": every other message by a hash of its time gets nothing, for the trial of the scout (the log says which).
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { readThreadState, updateThreadState } from './config.mjs';
import { recallLog } from './recall-log.mjs';
import { dataPath } from './layout.mjs';
import { readJson, PLUGIN_ROOT } from './util.mjs';

// The hooks load this file at every tool call: the job and its imports are in scout-job.mjs (P-079).
const JOB_SCRIPT = path.join(PLUGIN_ROOT, 'scripts', 'scout-job.mjs');
export const JOB_ENV = 'WORKFLOW_SCOUT_JOB';
const GIVEN_MAX = 400;
// An answer or a go-ahead holds nothing to look up: "áno", "ok, pokračuj", "súhlasím".
const ACK = /^(?:a|ano|ok|okay|jo|hej|dobre|super|vyborne|suhlas\w*|pokracuj\w*|dalej|go|yes|no|nie|daj|sprav to|urob to|chod na to)[\s.!,]*(?:pokracuj\w*|dalej)?[\s.!]*$/;

export const scoutMode = (policy) => (['on', 'half'].includes(policy?.recall?.scout) ? policy.recall.scout : 'off');
export const readyFile = (brainDir, thread) => dataPath(brainDir, 'local', 'scout', `${encodeURIComponent(String(thread)).replace(/\*/g, '%2A')}.ready.json`);
export const keyOf = (rel, text) => `${rel}|${createHash('sha1').update(text).digest('hex').slice(0, 12)}`;

/**
 * UserPromptSubmit: starts the job for an operator's message. `plainText`: the message without notices and pasted
 * material, lower case without accents (user-prompt-submit.mjs ownPlain). Returns the arm ('on' | 'off') or null.
 */
export function startScout(ctx, { prompt, plainText, transcript, startedAt }) {
  const mode = scoutMode(ctx.policy);
  if (mode === 'off' || !ctx.brainDir || !ctx.thread || plainText.length < 12 || ACK.test(plainText)) return null;
  const arm = mode === 'on' || createHash('sha1').update(`${ctx.thread}|${startedAt}`).digest()[0] % 2 === 0 ? 'on' : 'off';
  // The arm of the trial: the job logs the 'on' ones; an 'off' one is logged here (one line, local/recall.jsonl).
  if (arm === 'off') { try { recallLog(ctx.brainDir, { ev: 'scout', arm, thread: ctx.thread, started_at: startedAt }); } catch { /* the log never fails the hook */ } return arm; }
  try {
    const job = { project: ctx.projectDir, brainDir: ctx.brainDir, thread: ctx.thread, prompt: String(prompt).slice(0, 6000), transcript: transcript || null, startedAt };
    const child = spawn(process.execPath, [JOB_SCRIPT], { detached: true, stdio: 'ignore', windowsHide: true, env: { ...process.env, [JOB_ENV]: JSON.stringify(job) } });
    child.on('error', () => {});
    child.unref();
  } catch { return null; }
  return arm;
}

/**
 * PostToolUse of the main agent: the scout of this turn, once. The rename is the claim: of two hooks at once (parallel
 * tool calls) one gets the file. A scout of an older turn is dropped. Returns the text or null.
 */
export function takeScout(ctx, input) {
  if (input.agent_id || input.agent_type || !ctx.brainDir || !ctx.thread || scoutMode(ctx.policy) === 'off') return null;
  const file = readyFile(ctx.brainDir, ctx.thread);
  const taken = `${file}.${process.pid}.taken`;
  try { fs.renameSync(file, taken); } catch { return null; }
  const found = readJson(taken, null);
  try { fs.unlinkSync(taken); } catch { /* gone */ }
  const state = readThreadState(ctx.brainDir, ctx.thread);
  if (!found?.text || found.started_at !== state.turn_started_at) return null;
  updateThreadState(ctx.brainDir, ctx.thread, (cur) => ({ ...cur, scout_given: [...(cur.scout_given || []), ...found.keys].slice(-GIVEN_MAX) }));
  return found.text;
}

