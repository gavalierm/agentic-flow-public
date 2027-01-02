// The write of a topic's handover, one implementation for `save.mjs handover` and for the Stop hook, which writes the handover
// from the hidden block of the final reply (scripts/protocol.mjs handoverBlock; operator 2026-12-06: one model call at the end
// of a turn, not `save handover` and then the reply).
import fs from 'node:fs';
import path from 'node:path';
import { readText, nowIso } from './util.mjs';
import { mergeHandover, checkHandover, handoverNextStep, handoverItems, withReports } from './brain-checks.mjs';
import { openReportLines, baseOf } from './issue-watch.mjs';
import { readTopic, topicRel, isDiscussionMode, DISCUSSION_NEXT_REFUSAL } from './topic.mjs';
import { brainWrite, syncAndCheckHolder, checkHolder } from './brain.mjs';
import { fieldsOp } from './topic-files.mjs';
import { checkDecisionRefs, targetStore } from './stores.mjs';

export const HANDOVER_FIELDS = ['task', 'done', 'next', 'files', 'questions', 'tasks'];

/**
 * Writes the handover of `topic`: `fields` (strings "a; b" or arrays; a field not given keeps its section, `replaceDone`
 * rewrites Hotové) merged with the current one, or the whole `file` text. Checks before the write: decision references, the
 * six sections (P-011), no next step in mode discussion (spec 10.6), the holder (after the fetch). Returns { error } with
 * nothing written, or { res, content, merged, oldHandover, lastHandover, handoverRel, notes }. `lenient` (the block of a
 * reply, hooks/stop.mjs): a next step of a topic in mode discussion is left out with a note and the rest is written, and a
 * decision reference that does not resolve is a note, since the hook never re-runs the agent for its write (operator
 * 2026-12-13) and a thread with one turn never reads the note: one wrong reference lost the whole result of a topic
 * (report-1a714533). save.mjs refuses both in the call that gave them. Only what this write adds is checked for references.
 * `sync: false`: only the commit, the caller pushes.
 */
export function writeHandover(ctx, topic, { fields = null, file = null, lenient = false, sync = true } = {}) {
  const handoverRel = topicRel(ctx.brainDir, topic, 'handover');
  const abs = path.join(ctx.brainDir, handoverRel);
  const notes = [];
  if (lenient && fields && handoverItems(fields.next).length && isDiscussionMode(readTopic(ctx.brainDir, topic))) {
    notes.push(`next "${handoverItems(fields.next).join('; ').slice(0, 80)}" left out: topic ${topic} is in mode discussion, its handover has no next step (spec 10.6)`);
    fields = { ...fields, next: '' };
  }
  // The structure check and the mode need no remote state: refuse before the first fetch.
  const merged = file !== null ? null : mergeHandover(readText(abs, ''), fields);
  const written = file !== null ? file : merged.text;
  const added = file !== null ? [file] : HANDOVER_FIELDS.flatMap((k) => fields[k] ?? []).map(String);
  const refs = checkDecisionRefs(ctx, targetStore(ctx), added, lenient ? 'written as given, correct the reference' : undefined);
  if (refs && !lenient) return { error: refs };
  if (refs) notes.push(refs);
  // The open issues of this topic (3c.3) come from the local records, also over a whole file: the agent neither writes nor drops them.
  const content = withReports(written, openReportLines(baseOf(ctx), topic));
  // P-011: the six sections; no line limit (agent-alice/D-0094): brevity is led by skill save, not by a refusal.
  const errors = checkHandover(content);
  if (errors.length) return { error: [...errors, 'nothing written, the current handover stays'].join('\n') };
  // Spec 10.6: in mode discussion the handover has no next step; only the field `mode` decides, never class or kind.
  const steps = handoverNextStep(content) || [];
  if (steps.length && isDiscussionMode(readTopic(ctx.brainDir, topic))) return { error: DISCUSSION_NEXT_REFUSAL(topic, steps) };
  const holderError = ctx.presynced ? checkHolder(ctx.brainDir, handoverRel, ctx.thread) : syncAndCheckHolder(ctx.brainDir, handoverRel, ctx.thread);
  if (holderError) return { error: holderError };
  if (!readTopic(ctx.brainDir, topic)) return { error: `topic ${topic} does not exist or is closed; nothing written` };
  const ops = [{ path: handoverRel, content }, fieldsOp(ctx.brainDir, topic, { updated: nowIso() })];
  let lastHandover = 0;
  try { lastHandover = fs.statSync(abs).mtimeMs; } catch { /* first handover */ }
  const oldHandover = readText(abs, '');
  const res = brainWrite(ctx, { ops, message: `handover ${topic}`, presynced: true, sync });
  return { res, content, merged, oldHandover, lastHandover, handoverRel, notes };
}
