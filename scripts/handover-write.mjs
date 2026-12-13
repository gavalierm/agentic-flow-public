// The write of a topic's handover, one implementation for `save.mjs handover` and for the Stop hook, which writes the handover
// from the hidden block of the final reply (scripts/protocol.mjs handoverBlock; operator 2026-12-06: one model call at the end
// of a turn, not `save handover` and then the reply).
import fs from 'node:fs';
import path from 'node:path';
import { readText } from './util.mjs';
import { mergeHandover, checkHandover, handoverNextStep, withReports } from './brain-checks.mjs';
import { openReportLines, baseOf } from './issue-watch.mjs';
import { setTopicState, readTopic, topicRel, isDiscussionMode, DISCUSSION_NEXT_REFUSAL } from './topic.mjs';
import { brainWrite, syncAndCheckHolder, checkHolder } from './brain.mjs';
import { checkDecisionRefs, targetStore } from './stores.mjs';

export const HANDOVER_FIELDS = ['task', 'done', 'next', 'files', 'questions', 'tasks'];

/**
 * A wait is no step: "(čaká na komentár operátora k živej stránke)" as Ďalší krok (a project brain 2026-12-13 17:12) made
 * the continuation wake the thread, and it answered "Ďalší krok nemám" (operator 2026-12-13: "Viac krat napisal agent
 * 'nemam co robit'"). Refused when the write gives the step, so the agent writes the question or the action instead.
 */
const WAIT_STEP_RE = /^[\s([{„"“']*(?:čak|cak|počk|pock)\p{L}*\s+na\s/iu;
export const WAIT_STEP_REFUSAL = (waits) => `Ďalší krok ${waits.map((s) => `"${s.slice(0, 80)}"`).join(', ')} is a wait, no step: the continuation would wake the thread with nothing to do (operator 2026-12-13). What the operator must answer goes into questions: (state otázka); the reply of a thread or of the mail rings you by itself, so it needs no step; a step is an action you do now (e.g. "nasadiť po builde"). Nothing written, the current handover stays`;

/**
 * Writes the handover of `topic`: `fields` (strings "a; b" or arrays; a field not given keeps its section, `replaceDone`
 * rewrites Hotové) merged with the current one, or the whole `file` text. Checks before the write: decision references, the
 * six sections (P-011), no next step in mode discussion (spec 10.6), the holder (after the fetch). Returns { error } with
 * nothing written, or { res, content, merged, oldHandover, lastHandover, handoverRel }.
 */
export function writeHandover(ctx, topic, { fields = null, file = null } = {}) {
  const handoverRel = topicRel(ctx.brainDir, topic, 'handover');
  const abs = path.join(ctx.brainDir, handoverRel);
  // The structure check and the mode need no remote state: refuse before the first fetch.
  const merged = file !== null ? null : mergeHandover(readText(abs, ''), fields);
  const written = file !== null ? file : merged.text;
  const refs = checkDecisionRefs(ctx, targetStore(ctx), [written]);
  if (refs) return { error: refs };
  // The open issues of this topic (3c.3) come from the local records, also over a whole file: the agent neither writes nor drops them.
  const content = withReports(written, openReportLines(baseOf(ctx), topic));
  // P-011: the six sections; no line limit (agent-alice/D-0094): brevity is led by skill save, not by a refusal.
  const errors = checkHandover(content);
  if (errors.length) return { error: [...errors, 'nothing written, the current handover stays'].join('\n') };
  // Spec 10.6: in mode discussion the handover has no next step; only the field `mode` decides, never class or kind.
  const steps = handoverNextStep(content) || [];
  const waits = file !== null || typeof fields?.next === 'string' || Array.isArray(fields?.next) ? steps.filter((s) => WAIT_STEP_RE.test(s)) : [];
  if (waits.length) return { error: WAIT_STEP_REFUSAL(waits) };
  if (steps.length && isDiscussionMode(readTopic(ctx.brainDir, topic))) return { error: DISCUSSION_NEXT_REFUSAL(topic, steps) };
  const holderError = ctx.presynced ? checkHolder(ctx.brainDir, handoverRel, ctx.thread) : syncAndCheckHolder(ctx.brainDir, handoverRel, ctx.thread);
  if (holderError) return { error: holderError };
  const ops = [{ path: handoverRel, content }, setTopicState(ctx, topic, readTopic(ctx.brainDir, topic)?.state === 'paused' ? 'paused' : 'working')];
  let lastHandover = 0;
  try { lastHandover = fs.statSync(abs).mtimeMs; } catch { /* first handover */ }
  const oldHandover = readText(abs, '');
  const res = brainWrite(ctx, { ops, message: `handover ${topic}`, presynced: true });
  return { res, content, merged, oldHandover, lastHandover, handoverRel };
}
