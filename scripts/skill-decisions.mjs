// Decisions and the skills that carry them out (report 2026-11-17, a project thread: a thread confirmed a skill consistent with the
// decisions, but the check covered only the decisions the skill cites; a valid decision of another topic of the same brain
// set another form of the skill's output, and it never reached the thread of the skill). Nothing is refused (P-076): save
// skill names the valid decisions whose subject the skill covers and does not cite, save decision names the skills it may
// bind. The match is the share of the decision's word stems found in the skill (scripts/rule-gate.mjs stems).
// What a skill does is set only by the skill (operator 2026-12-08: the skill said "a product is never deleted", the
// operator wrote "you may delete" in a thread, the agent saved a decision, and every later session of that brain read a
// skill with a hole; the brain of a colleague has other decisions, so the same skill worked in another way there). A
// decision or a memory does not change a skill: the skill holds, a standing change is a change of the skill. An exception
// the operator gives in a turn is carried out in that turn and saved nowhere (skillException; rules P-008).
import { readDecisions, readSkills } from './records.mjs';
import { stems } from './rule-gate.mjs';

export const MIN_SHARE = 0.6;
const MIN_STEMS = 8;
const valid = (d) => !d.status || d.status === 'valid';
const decisionStems = (d) => stems(`${d.title || d.name} ${d.body}`);
const cites = (text, id) => !!id && new RegExp(`(^|[^\\w-])${id}($|[^\\w-])`).test(String(text || ''));

function share(ds, skillStems) {
  if (ds.size < MIN_STEMS) return 0;
  let n = 0;
  for (const s of ds) if (skillStems.has(s)) n++;
  return n / ds.size;
}

/** Valid decisions the skill text covers and does not cite: [{ id, title, share }], best first. */
export function uncitedDecisions(brainDir, skillText, { limit = 10, min = MIN_SHARE } = {}) {
  const sk = stems(skillText);
  return readDecisions(brainDir).filter((d) => valid(d) && d.id && !cites(skillText, d.id))
    .map((d) => ({ id: d.id, title: d.title || d.name, share: share(decisionStems(d), sk) }))
    .filter((d) => d.share >= min).sort((a, b) => b.share - a.share).slice(0, limit);
}

/** Skills a decision may bind (its subject is in their text) and that do not cite it: [{ name, path, share }], best first. */
export function boundSkills(brainDir, decision, { limit = 5, min = MIN_SHARE } = {}) {
  const ds = stems(`${decision.title || ''} ${decision.body || ''}`);
  // The text of a skill is its body with its text files (a part moved to a text file still cites and still binds).
  return readSkills(brainDir).map((s) => ({ s, text: `${s.body} ${s.docsText || ''}` })).filter(({ text }) => !cites(text, decision.id))
    .map(({ s, text }) => ({ name: s.skillName, path: s.path, share: share(ds, stems(`${s.description} ${text}`)) }))
    .filter((s) => s.share >= min).sort((a, b) => b.share - a.share).slice(0, limit);
}

/**
 * An exception from a skill or a rule in the text of a record: the matched words, or null. Measured on 110 decisions and
 * 140 memory records of three brains (2026-12-08): 3 hits, each a saved exception; "jednorazový" alone hit 4 other texts.
 */
const EXCEPTION_RE = /(jednorazov\S*|one[- ]?time|one[- ]?off)\s+(v[ýy]nimk\S*|exception)|(v[ýy]nimk\S*|exception)\s+(zo?|from|to)\s+(\S+\s+){0,3}?(skill|pravidl|n[áa]vod|rule)\S*/i;
export const skillException = (text) => EXCEPTION_RE.exec(String(text || ''))?.[0] || null;
/** Why save refuses a record that is an exception from a skill, with the way that passes (P-076). */
export const exceptionRefusal = (kind, hit) => `${kind} not saved: it records an exception from a skill or a rule ("${hit}"). An exception the operator gives in a turn is carried out in that turn only and is saved nowhere: not as a decision, a memory, a rule or a line of the handover; the next session works by the skill again (P-008). It holds from now on: change the skill (save.mjs skill <name> --origin operator --reason "operator <YYYY-MM-DD>: <their words>"), and save the reason of that change as a decision that names no exception`;

export const uncitedLine = (rows) => (rows.length ? `decisions of this brain the skill covers and does not cite (${rows.length}): ${rows.map((d) => `${d.id} "${String(d.title).slice(0, 70)}"`).join(', ')}; the skill sets what is done, a decision does not change it (P-008): before calling the skill consistent with the decisions, find for each its place in the skill text or code and cite the decision there; a conflict: the skill holds, tell the operator and change the skill or replace the decision by his word` : null);
export const boundLine = (id, rows) => (rows.length ? `skills that do what ${id} is about (${rows.length}): ${rows.map((s) => `${s.name} (${s.path})`).join(', ')}; ${id} does not change what a skill does, the skill holds (P-008). The skill has to do it from now on: change the skill now (save.mjs skill, or tell the topic that edits it: workflow:comms); until then the work follows the skill` : null);
