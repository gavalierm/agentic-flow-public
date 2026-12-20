// The check of a record save has just written (policy recall.check, off by default): which valid records the new text
// contradicts or repeats (recall.mjs compare), and its labels. Nothing is refused (P-076): save writes the record, prints
// the findings with the step that settles them, and keeps each one as an open conflict of this machine until one of the
// two records changes (local/conflicts.json: derived, never committed; find, the scout and consolidate show them).
// save.mjs is synchronous and the calls run in parallel, so the check is a process of its own:
//   node record-check.mjs < { project, kind, rel, content, labelContent, before, skip, only } → { findings, labels, labelKey, usd, ms } | { error }
import fs from 'node:fs';
import path from 'node:path';
import { loadContext } from './config.mjs';
import { recordOf } from './records.mjs';
import { recallDocs, compare, docOf } from './recall.mjs';
import { labelKey } from './record-labels.mjs';
import { PLUGIN_ROOT } from './util.mjs';
import { isMain } from './hooks-io.mjs';
import { conflictsOf } from './conflicts.mjs';

/** Time of the whole check; a check that does not finish saves the record unchecked (the knowledge is never lost). */
export const CHECK_MS = 25000;
const TEXT_CHARS = 6000;
export const checkOn = (policy) => policy?.recall?.check === true;
export const CHECK_SCRIPT = path.join(PLUGIN_ROOT, 'scripts', 'record-check.mjs');

/** What a record says: its description (a skill's trigger) and its parts with their headings. */
export const textOf = (doc) => [doc.about, ...doc.parts.map((p) => (p.where ? `[${p.where}] ${p.text}` : p.text))].filter(Boolean).join('\n');

/** The new text of an edit: its lines the old text does not have. The whole text when the record has an open conflict. */
export function newText(body, before, full) {
  if (!before || full) return body;
  const old = new Set(before.split('\n').map((l) => l.trim()).filter(Boolean));
  return body.split('\n').filter((l) => l.trim() && !old.has(l.trim())).join('\n');
}

async function main() {
  const t0 = Date.now();
  const job = JSON.parse(fs.readFileSync(0, 'utf8'));
  const ctx = loadContext({ project: job.project || undefined });
  const self = docOf(recordOf(job.content, job.rel, job.kind), { own: true });
  const full = !!job.full || conflictsOf(ctx.brainDir, job.rel, { all: true }).length > 0;
  const before = job.before ? textOf(docOf(recordOf(job.before, job.rel, job.kind), { own: true })) : null;
  const text = newText(textOf(self), before, full).slice(0, TEXT_CHARS);
  // A skill is compared with its text files; its labels belong to its SKILL.md (the record the list shows).
  const key = labelKey(job.labelContent ? docOf(recordOf(job.labelContent, job.rel, job.kind), { own: true }) : self);
  if (!text.trim()) return { findings: [], labels: [], labelKey: key, full, ms: Date.now() - t0, usd: 0, unchanged: true };
  const skip = new Set([job.rel, ...(job.skip || [])]);
  const dir = job.kind === 'skill' ? path.posix.dirname(job.rel) : null;
  const docs = recallDocs(ctx);
  const only = job.only ? docs.filter((d) => job.only.includes(d.path)) : null;
  // The check runs after the write: the record with the same content is the record itself (a new decision gets its path
  // only in the write). A copy in another store is the "same subject in another store" of consolidate.
  const own = labelKey(self);
  const res = await compare(ctx, { title: self.title, text }, { deadline: t0 + CHECK_MS, docs, only, skip: (d) => skip.has(d.path) || (dir && d.path.startsWith(`${dir}/`)) || (d.kind === self.kind && labelKey(d) === own) });
  const findings = res.findings.map((f) => ({ path: f.doc.path, key: f.doc.key, kind: f.doc.kind, origin: f.doc.rec?.origin || null, store: f.doc.own ? null : f.doc.store?.name || null, relation: f.relation, quote: f.quote, why: f.why }));
  return { findings, labels: res.labels, labelKey: key, full, ms: Date.now() - t0, usd: res.usd };
}

if (isMain(import.meta.url)) {
  main().then((r) => process.stdout.write(JSON.stringify(r)), (err) => process.stdout.write(JSON.stringify({ error: String(err.message || err).split('\n')[0].slice(0, 300) })));
}
