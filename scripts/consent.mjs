// Consent from a dialog (AskUserQuestion), in any language: the flow reads no word of the operator or of the agent. The
// agent marks the option that approves; only that choice is a yes. Free text is never a yes (fail closed).

export const CONSENT_MARK = '✔';
/** Told to the agent wherever it is asked to get a consent. */
export const ASK_MARK = 'start the label of the approving option with "✔" ("✔✔" when the yes stands for every later time) and give the question also an option without the mark that refuses (when every option has the mark, no answer is a consent): only a chosen "✔" option is consent, a typed answer is none';

const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
export const marked = (label) => flat(label).startsWith(CONSENT_MARK);
export const standingMarked = (label) => /^✔️?✔/u.test(flat(label));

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

/**
 * The chosen options by which `answer` approves `question` (the object of the tool input: { question, options,
 * multiSelect }), else []. Every chosen option carries the mark; a question whose every option carries it approves
 * nothing (a "no" could be marked).
 */
export function approvedOptions(question, answer) {
  const options = (Array.isArray(question?.options) ? question.options : []).filter((o) => o && flat(o.label));
  const a = flat(answer);
  if (!a || !options.length || options.every((o) => marked(o.label))) return [];
  const one = options.find((o) => flat(o.label) === a);
  const chosen = one ? [one] : (question.multiSelect && joined(a, options)) || [];
  return chosen.every((o) => marked(o.label)) ? chosen : [];
}
