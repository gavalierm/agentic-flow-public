// Labels of the records (operator 2026-12-20: "the labels are made from the content, not from a fixed list"): 6 to 15
// short labels per record, written by a small model from what the record says. The list the scout and the comparison
// read names each record by its title and its labels: measured on 40 real messages (2026-12-20) the model picked 79 and
// 83 % of the records that decide from such a list, 73 % from the titles and first lines; words alone find what the
// label holds and the record does not (a synonym, the wider notion).
// Derived data (P-039): <brain>/local/labels.json, never committed; the key is a hash of the text of the record, so a
// changed record gets new labels and nothing of it can be stale. A lost file costs only new labels (about 0.001 USD a record).
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { callModel, LIMIT_RE } from './model-call.mjs';
import { dataPath } from './layout.mjs';
import { readJson } from './util.mjs';

const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const BATCH = 10;
const PARALLEL = 3;
const TEXT_CHARS = 1500;
const LINE_CHARS = 180;

export const labelsFile = (brainDir) => dataPath(brainDir, 'local', 'labels.json');

/** The key of a record's labels: its kind, title and text (a record that changes gets new labels). */
export const labelKey = (doc) => createHash('sha1').update(`${doc.kind}\n${doc.title}\n${doc.parts.map((p) => p.text).join('\n')}`).digest('hex').slice(0, 16);

/** The docs with the labels this brain knows for them (doc.labels; a label of the record itself stays first). */
export function withLabels(brainDir, docs) {
  const known = brainDir ? readJson(labelsFile(brainDir), {}) || {} : {};
  for (const d of docs) { const l = known[labelKey(d)]; if (Array.isArray(l) && !d.labels.length) d.labels = l; }
  return docs;
}

/** The labels of a record as one line of the list, the first ones first, at most LINE_CHARS. */
export function labelLine(labels) {
  let line = '';
  for (const l of labels) { if (line.length + l.length + 2 > LINE_CHARS) break; line += `${line ? ', ' : ''}${l}`; }
  return line;
}

/** Writes labels into the file: read again just before and merged, so two writers lose at most a moment's labels. */
export function saveLabels(brainDir, entries) {
  if (!brainDir || !Object.keys(entries).length) return;
  const file = labelsFile(brainDir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const all = { ...(readJson(file, {}) || {}), ...entries };
  const tmp = `${file}.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(all));
  fs.renameSync(tmp, file);
}

export const LABEL_RULES = 'A label is 1 to 3 words in the base form (a noun in the singular, maybe with an adjective), lower case, a common word anyone would use, in the language of the records; a proper name, a code or the name of a tool exactly as written. No sentences and no general words (thing, work, rule, record, task).';
const LABELS_ASK = `You make labels for the records of a company, so that a script finds a record later by the labels of a new message. Give every record 6 to 15 labels from its content, more for a record that holds several things: what it is about (the thing and the wider notion it belongs to), what work touches it, the place, the system or tool, who or what approves.
${LABEL_RULES}
Answer ONLY with one JSON line, every record exactly once: {"labels":{"1":["label","label"],"2":["label"]}}`;

/**
 * Labels for the own records that have none, at most `max`, in parallel batches: { made, usd, error }. Writes them into
 * the brain's file. `command` replaces the model (tests, WORKFLOW_RECALL_CMD).
 */
export async function makeLabels(brainDir, docs, { model, deadline, max = 60, command = process.env.WORKFLOW_RECALL_CMD || null } = {}) {
  const todo = docs.filter((d) => d.own && !d.labels.length).slice(0, max);
  const batches = [];
  for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH));
  let usd = 0;
  let made = 0;
  let error = null;
  const one = async (batch) => {
    const input = batch.map((d, i) => `## ${i + 1} | ${d.kind} | ${d.title.slice(0, 160)}\n${flat(`${d.about} ${d.parts.map((p) => p.text).join(' ')}`).slice(0, TEXT_CHARS)}`).join('\n\n');
    const timeout = deadline - Date.now();
    if (timeout < 2000) return;
    try {
      const r = await callModel({ model, system: LABELS_ASK, input: `${input}\n\nAnswer only with the JSON object on one line.`, timeout, command });
      usd += r.usd;
      const got = {};
      batch.forEach((d, i) => {
        const l = [].concat(r.data?.labels?.[i + 1] || []).map((x) => flat(x).toLowerCase()).filter((x) => x && x.length <= 40);
        if (l.length) { got[labelKey(d)] = [...new Set(l)]; d.labels = got[labelKey(d)]; made += 1; }
      });
      saveLabels(brainDir, got);
    } catch (err) { error = err.message; if (LIMIT_RE.test(err.message)) stopped = true; }
  };
  const queue = [...batches];
  // The limit of the account: no worker starts another call (the threads of the operator live on the same limit).
  let stopped = false;
  // Batches only read the records; each writes its labels into the file at once (saveLabels merges).
  await Promise.all(Array.from({ length: PARALLEL }, async () => { while (queue.length && !stopped) await one(queue.shift()); }));
  return { made, usd, error, left: docs.filter((d) => d.own && !d.labels.length).length };
}
