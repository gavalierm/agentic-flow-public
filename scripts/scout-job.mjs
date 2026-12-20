// The job of the scout (scripts/scout.mjs starts it at the operator's message): the parts of the records, the block the
// main agent gets at its next tool call, then labels for the records that have none.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadContext, readThreadState } from './config.mjs';
import { recallDocs, scout } from './recall.mjs';
import { recallLog } from './recall-log.mjs';
import { makeLabels } from './record-labels.mjs';
import { conflictsOf } from './conflicts.mjs';
import { fingerprint } from './fingerprint.mjs';
import { turnsAfter } from './t3-stale-session.mjs';
import { writeJson } from './util.mjs';
import { JOB_ENV, readyFile, keyOf } from './scout.mjs';

const SELF = fileURLToPath(import.meta.url);
const SCOUT_MS = 40000;
const TEXT_MAX = 9000;
const CONVERSATION_CHARS = 4000;
const LABELS_AFTER = 30; // records without labels the job labels after the scout

/** The end of the conversation before the message: the operator's and the agent's text, newest last. */
function conversationOf(transcript, prompt) {
  if (!transcript) return '';
  const turns = turnsAfter(transcript, 0);
  if (turns.length && turns[turns.length - 1].text.trim() === String(prompt).trim()) turns.pop();
  const text = turns.map((t) => `${t.who === 'operator' ? 'OPERATOR' : 'AGENT'}: ${t.text}`).join('\n\n');
  // Long tokens (keys, hashes) are no words to search by and must not leave the machine more than needed.
  return text.slice(-CONVERSATION_CHARS).replace(/[A-Za-z0-9_-]{30,}/g, '…');
}

// A derived record whose sources changed since it was written (P-009): the sources are relative to its project or repo.
const stale = (doc, ctx) => {
  const d = doc.rec?.data;
  if (doc.rec?.origin !== 'derived' || !d?.fingerprint) return false;
  const st = doc.rec.storeOf;
  const base = !st ? ctx.projectDir : st.kind === 'repo' ? st.dir : st.project;
  try { return !!base && fingerprint(base, d.sources || []) !== d.fingerprint; } catch { return false; }
};

/** The block the agent gets: each part verbatim, with what marks it. */
function scoutText(ctx, items, given) {
  const lines = [];
  const keys = [];
  let size = 0;
  for (const it of items) {
    const key = keyOf(it.doc.path, it.text);
    if (given.has(key)) continue;
    const open = conflictsOf(ctx.brainDir, it.doc.path).map((c) => (c.a === it.doc.path ? c.b : c.a));
    const marks = [it.conflict ? 'the message may change it' : null, open.length ? `open conflict with ${open.slice(0, 2).join(', ')}` : null, stale(it.doc, ctx) ? 'its source changed since, check it (P-009)' : null].filter(Boolean);
    const line = `- ${it.doc.date ? `[${it.doc.date}] ` : ''}${it.doc.kind} ${it.doc.key}${it.doc.own ? '' : ` (store ${it.doc.store?.name || 'other'})`}${marks.length ? ` [${marks.join('; ')}]` : ''}: ${it.text} (${it.doc.path})`;
    if (size + line.length > TEXT_MAX) break;
    lines.push(line);
    keys.push(key);
    size += line.length + 1;
  }
  if (!lines.length) return null;
  return { keys, text: [`scout (recall.scout): parts of the valid records that may decide this message, verbatim; read the record before you go against it, find searches further (P-031); where a skill and a decision or memory differ, the skill holds and the conflict goes to the operator (P-008):`, ...lines].join('\n') };
}

async function main() {
  const t0 = Date.now();
  const job = JSON.parse(process.env[JOB_ENV] || '{}');
  if (!job.brainDir || !job.thread || !job.startedAt) return;
  const ctx = loadContext({ project: job.project || undefined });
  const docs = recallDocs(ctx);
  if (!docs.some((d) => d.own)) return;
  let res;
  try {
    res = await scout(ctx, { prompt: job.prompt, conversation: conversationOf(job.transcript, job.prompt) }, { deadline: t0 + SCOUT_MS, docs });
  } catch (err) {
    recallLog(ctx.brainDir, { ev: 'scout', arm: 'on', thread: job.thread, started_at: job.startedAt, ms: Date.now() - t0, error: String(err.message || err).split('\n')[0].slice(0, 200) });
    return;
  }
  const given = new Set(readThreadState(ctx.brainDir, job.thread).scout_given || []);
  const block = scoutText(ctx, res.items, given);
  // Only the scout of the turn that runs now: a newer message started its own.
  if (block && readThreadState(ctx.brainDir, job.thread).turn_started_at === job.startedAt) writeJson(readyFile(ctx.brainDir, job.thread), { started_at: job.startedAt, ...block });
  recallLog(ctx.brainDir, { ev: 'scout', arm: 'on', thread: job.thread, started_at: job.startedAt, ms: Date.now() - t0, usd: res.usd, items: res.items.length, given: block?.keys.length || 0, paths: res.items.map((i) => i.doc.path) });
  // The records without labels get them now, for the list of the next scout and check (record-labels.mjs).
  const bare = docs.filter((d) => d.own && !d.labels.length);
  if (bare.length) {
    const made = await makeLabels(ctx.brainDir, bare, { model: ctx.policy?.recall?.model, deadline: Date.now() + 60000, max: LABELS_AFTER });
    recallLog(ctx.brainDir, { ev: 'labels', made: made.made, usd: made.usd, left: made.left, error: made.error || null });
  }
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(SELF)) {
  main().catch(() => { /* a failed scout gives nothing */ });
}
