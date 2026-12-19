// A new decision against the valid ones (operator 2026-11-21: a decision of the operator cancelled a list that an agent's
// decision of the day before had set; both stayed valid, and the save named no older decision). After the write, save
// decision names the older valid decisions the new one contradicts or repeats; the saving agent reads them and marks the
// replaced ones (save.mjs decision --supersede ... --by ...). Nothing is refused (P-076).
// Two steps, as for a new topic (scripts/overlap.mjs): word stems pick the candidates, a cheap judge says which of them
// the new decision contradicts. Words alone do not tell: measured on the 141 decisions of a project (2026-11-21), 135
// saves had 5 older decisions with 5 shared stems, and no share or weight of the stems set the 7 known pairs apart from
// the rest; the related decision was among the first 5 by the count of shared stems for each pair (CANDIDATES has a margin).
// The count: stems of the new decision (title, choice, alternatives, reason) found in the title and choice of an older one.
// The same call, before the write, judges whether a decision of the operator holds from now on (operator 2026-12-08 and
// 2026-12-19: an order in a turn is an exception of that turn and is saved nowhere). Case: "do not change the name nor the
// title", said for the descriptions of 4 products, was saved as a rule for every product of the shop; for 12 days no thread
// changed a title with its description. The words alone do not tell (skillException finds none of 291 such records), so the
// judge reads the operator's words in the record. Not saved when they order one piece of work; --lasting "<his words>" saves it.
// The cost (P-079): one call of the judge per saved decision that has a candidate or comes from the operator, 5 to 15 s;
// another decision without a candidate asks no judge. Measured 2026-12-19 on 291 decisions of the operator
// in all brains: 4 judged "task" (both known cases, 2 orders for one case), no false alarm; median 6 s, p90 11 s, 0.002 USD.
import { stems } from './rule-gate.mjs';
import { askJudge } from './overlap.mjs';

export const OVERLAP_MIN = 5;
export const CANDIDATES = 8;
/** Candidates named by words when no judge ran. */
const UNJUDGED = 3;
export const validDecision = (d) => !d.status || d.status === 'valid';
const oneLine = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
/** Title and choice of a saved decision (its body up to the rejected alternatives; a body in another form whole). */
const choice = (d) => `${d.title || d.name || ''} ${String(d.body || '').split(/\n\s*\*\*Zamietnuté alternatívy:\*\*/)[0]}`;

/** Valid decisions of `decisions` that share words with the new one ({ id, text }), best first: the records, with `shared`. */
export function overlappingDecisions(decisions, { id, text }, { limit = CANDIDATES, min = OVERLAP_MIN } = {}) {
  const mine = stems(text);
  const seen = new Set([id]);
  return decisions.filter((d) => d.id && validDecision(d) && !seen.has(d.id) && seen.add(d.id))
    .map((d) => { const theirs = stems(choice(d)); let shared = 0; for (const s of mine) if (theirs.has(s)) shared++; return { ...d, shared }; })
    .filter((d) => d.shared >= min).sort((a, b) => b.shared - a.shared || b.id.localeCompare(a.id)).slice(0, limit);
}

const named = (d, how = '') => `${d.id} "${oneLine(d.title || d.name, 80)}"${d.origin ? ` (${d.origin})` : ''}${how ? `: ${how}` : ''}`;
const STEP = (id, flags) => `read each one now (P-008): two valid decisions must not order different things. ${id} replaces one of them: mark it, save.mjs decision --supersede <D-NNNN>[,<D-NNNN>] --by ${id}${flags}; what of a replaced decision still holds must stand in ${id} or in a new decision. A decision of the operator is replaced only by a decision of the operator: in doubt ask (P-059). No conflict: nothing to do`;

const SCOPE_FIELDS = { scope: { type: 'string', enum: ['lasting', 'task'] }, scope_why: { type: 'string' } };
const SCOPE_ASK = [
  'scope: every later session reads the record as a standing choice; judge whether it is one.',
  '- "task": the operator told how to do one piece of work (one request, batch or order: what to change, what to leave alone, how far to go this time), and his quoted words do not say that it holds for later work. This holds also when the record itself widens the words to all things of the kind ("existing products", "always") or says that he gave the same order twice.',
  '- "lasting": his words set how it is from now on (always, never, from now on, a rule, a way of working), or the choice is about a thing that stays as chosen: the look, text, name, price, structure or state of a named page, product, category, document, device or program, a purchase or a service (also "not now"), a technical choice, a policy; or he corrects a fact or a mistake in the content.',
  '- In doubt: "lasting". scope_why: one short sentence in the language of the record, naming the words that decide.',
];

/**
 * One call of the judge on a new decision ({ text }) before its write: { candidates, verdict } for taskOnlyRefusal and
 * decisionCheckLine. `scope`: ask also whether it holds from now on (a decision of the operator without --lasting).
 */
export function judgeDecision(ctx, decisions, { text }, { scope = false, ask = askJudge } = {}) {
  const candidates = overlappingDecisions(decisions, { id: null, text });
  if (!candidates.length && !scope) return { candidates, verdict: null };
  const prompt = [
    'You check a new decision of a project before it is saved. Answer only with the JSON object.',
    'overlaps: the older decisions the new one contradicts or cancels, in whole or in part (they order different things for the same case; the new one removes, replaces or narrows what the older one sets), and the older decisions that already decide the same thing. Not a decision that only shares words or the field, and not one the new decision merely builds on. Ids exactly as given; how: one short sentence in the language of the decisions, starting with "conflict:" or "same choice:", naming what differs or repeats. Empty array when none.',
    ...(scope ? SCOPE_ASK : []),
    '',
    '# Older valid decisions',
    ...(candidates.length ? candidates.map((d) => `## id: ${d.id}\n${oneLine(choice(d), 1500)}`) : ['(none)']),
    '',
    '# New decision',
    oneLine(text, 3000),
  ].join('\n');
  return { candidates, verdict: ask(ctx, prompt, candidates.map((d) => d.id), scope ? { fields: SCOPE_FIELDS } : {}) };
}

/** Why save decision does not write an order for one piece of work, with the way that passes (P-076); null: it writes. No judge: it writes. */
export function taskOnlyRefusal({ verdict }) {
  if (!verdict?.ok || verdict.scope !== 'task') return null;
  return `decision not saved: it reads as an order for one piece of work (${oneLine(verdict.scope_why, 200)}). Such an order is carried out in that work and stands only in its task (save.mjs handover <topic> --task); it is not saved as a decision, a memory or a rule, the next work goes by the skill and the valid decisions (P-008). No question for it: say in the reply that it held for this work only, so the operator can tell you to keep it. His words already say that it holds for later work: the same command with --lasting "<those words>"`;
}

/**
 * The line save decision prints after it wrote the decision `id`: the valid decisions the judge says it contradicts, cancels
 * or repeats (`judged`: judgeDecision); without a judge the first candidates by words. null: nothing to read. `flags`: options of
 * the store for the command, e.g. ` --repo web`.
 */
export function decisionCheckLine({ candidates, verdict }, id, { flags = '' } = {}) {
  if (!candidates.length) return null;
  if (!verdict.ok) return `decision ${id}: not compared with the older decisions (${verdict.cause}); valid decisions with the most words in common: ${candidates.slice(0, UNJUDGED).map((d) => named(d)).join(', ')}; ${STEP(id, flags)}`;
  if (!verdict.overlaps.length) return null;
  return `decision ${id} against the valid decisions (${verdict.overlaps.length}): ${verdict.overlaps.map((o) => named(candidates.find((d) => d.id === o.id), o.how)).join('; ')}; ${STEP(id, flags)}`;
}
