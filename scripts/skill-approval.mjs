// Who approves a change of a skill and what proves their yes (P-005, P-032). Operator 2026-12-19: an operator of another
// machine answered a dialog "approved by <approver>" in the approver's place, and the save named the approver. So a yes
// counts only where the approver is: on their machine (policy skills.approver_machine), elsewhere only as a message of
// that machine with the stamp of an operator (comms send --stamp) that names the skill.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { git, escapeRe } from './util.mjs';
import { machineName, sameMachine, readThreadState, approverOf } from './config.mjs';
import { recordAuthors, foreignAuthor } from './authors.mjs';
import { dataPath } from './layout.mjs';
import { readDecisions } from './records.mjs';
import { askJudge } from './overlap.mjs';
import { addDays, today } from './test-header.mjs';

const machinesOf = (brainDir) => { try { return fs.readdirSync(dataPath(brainDir, 'logs'), { withFileTypes: true }).filter((e) => e.isDirectory()).length; } catch { return 0; } };

/**
 * Who approves a change of the skill: { who, machines, here } (here: this is a machine of theirs; machines null: any other
 * machine of the brain), or null when nobody but the agent does (P-005). The approver of the policy; without one the
 * author of the skill (operator 2026-12-19: "všeobecne platí, že tvorca je schvaľovateľ"), when another operator is. One
 * person can have had several git identities, so the author counts only in a brain that works on more machines. `rel`: the
 * SKILL.md of an existing brain skill; a new skill and a skill of a repo have only the approver of the policy.
 */
export function skillApprover(brainDir, policy, rel = null) {
  const set = approverOf(policy);
  if (set) return set;
  if (!rel || machinesOf(brainDir) < 2) return null;
  const who = foreignAuthor(recordAuthors(brainDir, { paths: [rel] }), rel);
  return who ? { who, machines: null, here: false } : null;
}

/** A stamped message opens the saves of the skills it names for one day: one proposal can take more than one save. */
const STAMP_HOURS = 24;
const fresh = (list) => (Array.isArray(list) ? list : []).filter((s) => Date.now() - Date.parse(s.at) < STAMP_HOURS * 3600000);

/** Thread state patch of a received message with a trusted stamp (comms receive): kept as the proof of a yes. */
export function keepStamped(state, m, at) {
  return { ...state, stamped: [...fresh(state.stamped), { id: m.id, by: m.stamp.by || '', at, text: String(m.text || '').slice(0, 8000) }].slice(-5) };
}

/** The received message in which the approver says yes to the skill, or null. */
export function stampedYes(brainDir, thread, right, name) {
  if (!brainDir || !thread) return null;
  const named = (text) => String(text).split(/[^\w-]+/).includes(name);
  const from = (by) => !!by && (right.machines ? right.machines.includes(by.toLowerCase()) : !sameMachine(by));
  return fresh(readThreadState(brainDir, thread).stamped).reverse().find((s) => from(s.by) && named(s.text)) || null;
}

/**
 * Whether a file of a skill holds the input of its user and not its behaviour (frontmatter `open_files`: names with `*`).
 * Operator 2026-12-19: "to, čo je výstup, to schvaľujem. Ale to, čo je vstup, to znamená, aký produkt, aký dodávateľ, aká
 * cena … neschvaľujem". Whoever works with the skill saves such a file without the approver; which files are open is a part
 * of the skill, so a change of the list needs the approval (meaningDiff).
 */
export const isOpenFile = (patterns, file) => patterns.some((p) => new RegExp(`^${String(p).split('*').map(escapeRe).join('.*')}$`).test(file));

/**
 * The thread that keeps a group of skills (policy topics.skill_proposals: { "<name prefix>": "<project>/<topic>" }), or null.
 * Operator 2026-12-28: a proposal for a skill of the shop came to the maintainer of the workflow, who does not keep it.
 */
export function proposalAddress(policy, name) {
  const hit = Object.entries(policy?.topics?.skill_proposals || {}).find(([prefix]) => name === prefix || name.startsWith(`${prefix}-`));
  return hit ? String(hit[1]) : null;
}

/** What to do where the approver is not: the words of a refusal. */
export function askApprover(right, name, policy = null) {
  if (right.machines && !right.machines.length) return `policy skills.approver_machine is empty, so no yes can be checked: on the machine of ${right.who} run brain.mjs approver "${right.who}" --machine <its id>`;
  const to = proposalAddress(policy, name);
  const where = right.machines ? `on ${right.machines.join(', ')}` : 'on their machine';
  return `Approval: ${right.who} answers ${where}; a dialog or a word of the operator of this machine (${machineName()}) is not their yes, so do not ask here whether ${right.who} approved. Send the whole proposal (skill ${name}, what changes, why) ${to ? `by comms.mjs send --to ${to} --level assist: that thread keeps these skills and gets the yes of ${right.who}, the maintainer of the workflow does not (--maintainer only when that topic is closed)` : `by comms.mjs send --maintainer --level assist, or to a thread of this brain ${where}`}; their answer comes as a message with the stamp of an operator (comms send --stamp) that names the skill, read it with comms receive and save again with --approved "<their words>"`;
}

/** Unified diff of two states of the skill files ({ name: text }) without the tests. */
function filesDiff(before, after) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'skill-diff-'));
  try {
    for (const [side, files] of [['a', before], ['b', after]]) {
      fs.mkdirSync(path.join(dir, side));
      for (const [f, text] of Object.entries(files)) if (text !== null) fs.writeFileSync(path.join(dir, side, f), text);
    }
    return git(['diff', '--no-index', '--no-color', '--unified=1', 'a', 'b'], { cwd: dir }).stdout.split('\n').filter((l) => !/^(index|diff --git) /.test(l)).join('\n').slice(0, 12000);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

/** A decision the account of this machine saved in the last days is a new request: the skill that does not follow it has no bug. */
const NEW_DECISION_DAYS = 14;
function ownNewDecision(brainDir, reason) {
  const ids = new Set(String(reason).match(/\bD-\d{4}\b/g) || []);
  if (!ids.size) return null;
  const since = addDays(today(), -NEW_DECISION_DAYS);
  const day = (v) => (v instanceof Date ? v.toISOString() : String(v || '')).slice(0, 10);
  const found = readDecisions(brainDir).filter((d) => ids.has(String(d.data?.id || d.key)) && day(d.data?.created) >= since);
  if (!found.length) return null;
  const authors = recordAuthors(brainDir, { paths: found.map((d) => d.path) });
  const own = found.find((d) => !foreignAuthor(authors, d.path));
  return own ? String(own.data?.id || own.key) : null;
}

/**
 * Whether an edit saved as a fix (--fix bug|supplier) where the approver is not is only that: null, or why it goes for
 * approval. Measured on 11 fixes saved before, two runs (2026-12-19): the judge held the 6 that dropped a value of the
 * supplier in 11 of 12 answers and never a repair; a fix it passes is still announced and named in the commit. 3 to 11 s a
 * save, on the machine of the approver none (P-079).
 */
export function notOnlyFix(ctx, { who, kind, reason, before, after }) {
  const decision = ownNewDecision(ctx.brainDir, reason);
  if (decision) return `${decision} was saved on this machine in the last ${NEW_DECISION_DAYS} days: a skill that does not follow it yet has no bug, this is a new request`;
  const prompt = `A skill is the written procedure and the scripts an agent follows. In this brain ${who} approves changes of skills. Two kinds of change need no approval and go at once: a fix of a bug (the skill gave a wrong result or failed) and an adaptation to a supplier that changed its web, code, format or address. You check that this change is only that.
Refuse it (allowed: false) only when the diff itself shows one of these:
A. a check, a step, a plan, a question or a stop is skipped, removed, weakened or made optional;
B. data of the source is dropped, ignored, or put into a catch-all or "not important" group (for example the meaning 'other', a mere warning) where it does not reach the result;
C. a new behaviour that the named fault does not need: a new option, another default, a request, an exception for one case;
D. the reason names no wrong result of the skill and no change at the supplier, or it is only a permission to work alone.
These are normal parts of a fix and no reason to refuse: a new check or stop that catches the named fault, a line that warns of it ("nie …"), a fallback that makes the tool work, reading data that was missed, a test, wording, more than one file.
Kind: ${kind}
Reason: ${String(reason).slice(0, 600)}
Diff (+ added, - removed):
${filesDiff(before, after)}
Answer: allowed, and why: one short sentence in Slovak; for a refusal it starts with the letter A, B, C or D and names the line. overlaps: always [].`;
  const r = askJudge(ctx, prompt, [], { fields: { allowed: { type: 'boolean' }, why: { type: 'string' } } });
  if (!r.ok) return `the check that this is only a fix did not run (${r.cause}); run the save again, or ask for approval`;
  return r.allowed === true ? null : `this is more than a fix: ${r.why || 'no reason given'}`;
}
