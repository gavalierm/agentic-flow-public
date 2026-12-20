// The open conflicts of this machine (<brain>/local/conflicts.json; derived, never committed, P-039): what the check of a
// save found between the saved record and a valid one (scripts/record-check.mjs). An entry goes once the saved record is
// compared again in full; find, the scout and consolidate show the open ones.
import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from './layout.mjs';
import { readJson } from './util.mjs';

const conflictsFile = (brainDir) => dataPath(brainDir, 'local', 'conflicts.json');
// Only a contradiction is open: a repeat (the same thing written twice) is printed at the save and merged there, but as an
// "open conflict" the scout and find marked records that agree (2026-12-21: 21 of 30 entries were repeats).
const CONFLICT = 'conflict';
const readAll = (brainDir) => (brainDir ? readJson(conflictsFile(brainDir), []) || [] : []).filter((c) => c.relation === CONFLICT);
// A record changed after the check (an edit, a pull from another machine) or gone: the conflict is no longer known.
const unchangedSince = (brainDir, rel, atMs) => { try { return fs.statSync(path.resolve(brainDir, rel)).mtimeMs <= atMs; } catch { return false; } };

/** The open conflicts of this machine: [{ a, b, key, relation, why, quote, at }] (a: the record saved, b: the record found). */
export const readConflicts = (brainDir) => readAll(brainDir).filter((c) => unchangedSince(brainDir, c.a, Date.parse(c.at)) && unchangedSince(brainDir, c.b, Date.parse(c.at)));
/** The open conflicts of the record at `rel`, from either side; `all`: also those whose record changed since (an edit just written). */
export const conflictsOf = (brainDir, rel, { all = false } = {}) => (all ? readAll(brainDir) : readConflicts(brainDir)).filter((c) => c.a === rel || c.b === rel);

/** After a write: the conflicts of `rel` are what this check found (the old ones of the record go: it was compared again). */
export function noteConflicts(brainDir, rel, findings, { full }) {
  if (!brainDir) return;
  const file = conflictsFile(brainDir);
  // A check of the changed part only does not settle the old conflicts of the record: they stay.
  const keep = readConflicts(brainDir).filter((c) => !full || (c.a !== rel && c.b !== rel));
  const at = new Date().toISOString();
  const add = findings.filter((f) => f.relation === CONFLICT).map((f) => ({ a: rel, b: f.path, key: f.key, relation: f.relation, why: f.why, quote: f.quote.slice(0, 200), at }));
  const next = [...keep.filter((c) => !add.some((x) => x.a === c.a && x.b === c.b)), ...add];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(next));
  fs.renameSync(tmp, file);
}

