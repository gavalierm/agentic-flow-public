// Consent from a dialog (AskUserQuestion), in any language: the flow reads no word of the operator or of the agent. The
// agent names the option that approves in `metadata.source` of the call, a field the operator does not see (operator
// 2026-12-31: the mark "✔" in the label was ugly); only that choice is a yes. Free text is never a yes (fail closed).

const ONCE = 'consent:';
const ALWAYS = 'consent-always:';
const SEP = ' | ';
/** Told to the agent wherever it is asked to get a consent. */
export const ASK_MARK = `name the approving option in the call's field metadata, which the operator does not see: metadata: {"source": "${ONCE} <label of the approving option>"} ("${ALWAYS} <label>" when the yes stands for every later time, more labels joined with "${SEP}"); give the question also an option that refuses and is not named there; no mark in the label. Only a chosen option named there is consent, a typed answer is none`;

const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
// "(Recommended)" is the convention of the harness, no part of the name of an option.
const name = (label) => flat(label).replace(/\s*\(recommended\)$/i, '');
const optionsOf = (q) => (Array.isArray(q?.options) ? q.options : []).filter((o) => o && flat(o.label));

/** `metadata.source` of a dialog -> { labels, always }; null when it names no consent. */
function namedConsent(source) {
  const s = flat(source);
  const always = s.startsWith(ALWAYS);
  if (!always && !s.startsWith(ONCE)) return null;
  return { labels: s.slice((always ? ALWAYS : ONCE).length).split('|').map(name).filter(Boolean), always };
}

/** The questions of a dialog with `consent` ('once' | 'always' | null) on every option, from `metadata.source` of its call. */
export function withConsent(questions, source) {
  const named = namedConsent(source);
  return (Array.isArray(questions) ? questions : []).map((q) => (q && typeof q === 'object' && Array.isArray(q.options)
    ? { ...q, options: q.options.map((o) => (o && typeof o === 'object' ? { ...o, consent: named?.labels.includes(name(o.label)) ? (named.always ? 'always' : 'once') : null } : o)) }
    : q));
}

/** What makes the consent of a dialog unreadable, one line per problem; [] for a dialog that asks for none. */
export function consentGaps(toolInput) {
  const questions = withConsent(toolInput?.questions, toolInput?.metadata?.source);
  const gaps = [];
  if (questions.some((q) => optionsOf(q).some((o) => /^✔/u.test(flat(o.label))))) gaps.push('a label starts with "✔": the operator removed the mark from the dialogs');
  for (const label of namedConsent(toolInput?.metadata?.source)?.labels || []) {
    const n = questions.filter((q) => optionsOf(q).some((o) => name(o.label) === label)).length;
    if (n !== 1) gaps.push(`metadata.source names "${label}", ${n ? `an option of ${n} questions: give them different labels` : 'and no option has this label'}`);
  }
  if (questions.some((q) => optionsOf(q).length && optionsOf(q).every((o) => o.consent))) gaps.push('metadata.source names every option of a question, so no answer refuses');
  return gaps;
}

/** The options a multiSelect answer joins with ", " (a label may hold a comma), or null when it is anything else. */
function joined(rest, options) {
  for (const o of options) {
    const label = flat(o.label);
    if (rest === label) return [o];
    if (!rest.startsWith(`${label}, `)) continue;
    const more = joined(rest.slice(label.length + 2), options);
    if (more) return [o, ...more];
  }
  return null;
}

/** The options of `question` the answer chose, or null when the operator typed an answer instead (alone or next to a choice). */
function chosenOptions(question, answer) {
  const options = optionsOf(question);
  const a = flat(answer);
  const one = options.find((o) => flat(o.label) === a);
  return one ? [one] : (question.multiSelect && joined(a, options)) || null;
}

/** The operator typed the answer instead of choosing an option: they write in the thread now (P-061). */
export const typedAnswer = (question, answer) => Boolean(flat(answer)) && optionsOf(question).length > 0 && !chosenOptions(question, answer);

/** The dialog asks for a consent (P-018): its `metadata.source` names an approving option. */
export const asksConsent = (toolInput) => Boolean(namedConsent(toolInput?.metadata?.source)?.labels.length);

/**
 * The chosen options by which `answer` approves `question` ({ question, options, multiSelect }, its options read by
 * withConsent), else []. Every chosen option is an approving one; a question whose every option approves approves nothing
 * (a "no" could be named).
 */
export function approvedOptions(question, answer) {
  const options = optionsOf(question);
  if (!flat(answer) || !options.length || options.every((o) => o.consent)) return [];
  const chosen = chosenOptions(question, answer) || [];
  return chosen.every((o) => o.consent) ? chosen : [];
}
