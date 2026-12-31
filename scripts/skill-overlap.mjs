// A new skill against the skills that exist (operator 2026-11-29: a brain held 37 skills, among them two checks of
// redirects with their own scripts and domain skills that repeat a rule of the workflow; save skill compared only the
// name). After the write, save skill names the existing skills that do the same job; the saving agent merges or states
// the boundary. An overlap refuses nothing (P-076), as for a new topic and a new decision (scripts/overlap.mjs,
// scripts/decision-overlap.mjs).
// One step, not two: word stems do not pick candidates here. Measured on those 37 skills (2026-11-29): with 5 shared
// stems 24 skills had a candidate and a known pair stood at rank 9; the names and descriptions of all skills are about
// 3 000 tokens, so the judge reads all of them.
// The same call says whether a new skill is too narrow for its craft; such a skill is refused before the write (narrowRefusal).
// The cost (P-079): one call of the judge per NEW skill and per edit that widens one (a new description or a new text
// file; operator 2026-12-17: a project skill took the form of the operator's pages that way); any other edit asks no judge.
import fs from 'node:fs';
import path from 'node:path';
import { askJudge } from './overlap.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { readText, PLUGIN_ROOT } from './util.mjs';

const oneLine = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

/** The skills of a folder of skills: [{ id: '<prefix><name>', description }]. */
export function skillsIn(root, prefix = '') {
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => {
    const { data } = parseFrontmatter(readText(path.join(root, e.name, 'SKILL.md'), ''));
    return data?.description ? { id: `${prefix}${e.name}`, description: String(data.description) } : null;
  }).filter(Boolean);
}
/** Skills of the workflow itself. A domain skill must not repeat one of them. */
export const workflowSkills = (root = path.join(PLUGIN_ROOT, 'skills')) => skillsIn(root, 'workflow:');

const SCOPE_FIELDS = { scope: { type: 'string', enum: ['kind', 'occasion', 'slice'] }, scope_why: { type: 'string' }, wider: { type: 'string' } };
const SCOPE_ASK = [
  'scope: a skill stays loaded in the list of skills for every later session, so it pays only when its situation comes back. Judge the situation in the description, and what of the body holds outside it.',
  '- "occasion": the skill is cut to the one job it came from: one holiday, event, date, campaign, customer order, article or picture. The next job of the craft would not find it.',
  '- "slice": the situation can come back, but the skill holds one motif, subject or output of a wider craft and its steps are the steps of the craft: put another output of the same craft in place of this one (another picture, text, mail, page) and nearly every step stays true, no existing skill covers the craft, and the next such output would need a second skill with the same steps. A skill whose steps or facts belong to its own case (its data, its form, its system, its traps) is no slice.',
  '- "kind": everything else: a kind of task, a tool or service and its traps, a named system, page, device or program that stays, a regular report, a recurring failure, a part of a set of skills with its own rules. A narrow tool or a named system is neither an occasion nor a slice.',
  '- In doubt: "kind". scope_why: one short sentence in the language of the skill. wider: for "occasion" and "slice" the name of the skill the craft needs (an existing skill id when one covers the craft, else a new short name of the craft in the language of the names above); else an empty string.',
];

/**
 * One call of the judge on a new or widened `skill` ({ name, description, body }) against `existing` ([{ id, description }]),
 * for narrowRefusal and skillCheckLine. `scope`: ask also whether it is cut to one occasion or one output of a craft (operator 2026-12-31: a skill for a
 * greeting picture of one day "dies with that day, and the skill is carried on for ever"; it had to be a skill of the craft).
 */
export function judgeSkill(ctx, existing, skill, { scope = false, ask = askJudge } = {}) {
  const others = existing.filter((s) => s.id !== skill.name);
  if (!others.length && !scope) return null;
  const prompt = [
    'You compare a new skill of a project with the skills that already exist. A skill is a procedure an agent loads for one kind of task. Answer only with the JSON object.',
    'overlaps: the existing skills whose main job is the main job of the new skill: an agent with the task in the description of the new skill could load the existing skill and reach the same result (a second procedure or script for one check or one lookup; a narrower case of the existing job: the same check for one brand, one source or one machine; the whole new skill is one rule or lesson of the existing skill\'s task, or a rule a workflow: skill already sets). Judge the main job only. Not an overlap: a shared step, caution or rule inside a different job; the same field, tool or words; a skill that only hands the task on to others. Most new skills overlap nothing: when in doubt, leave it out. how: the shared main job, in a few words.',
    ...(scope ? SCOPE_ASK : []),
    '',
    '# Existing skills',
    ...others.map((s) => `## id: ${s.id}\n${oneLine(s.description, 400)}`),
    '',
    '# New skill',
    `name: ${skill.name}\ndescription: ${oneLine(skill.description, 400)}\n${oneLine(skill.body, 3000)}`,
  ].join('\n');
  return ask(ctx, prompt, others.map((s) => s.id), scope ? { fields: SCOPE_FIELDS } : {});
}

/** Why save skill does not write a skill cut to one occasion or one output of a craft, with the way that passes (P-076); null: it writes. No judge: it writes. */
export function narrowRefusal(verdict, name) {
  if (!verdict?.ok || !['occasion', 'slice'].includes(verdict.scope)) return null;
  const wider = oneLine(verdict.wider, 80);
  return `skill ${name} not saved: it is too narrow (${oneLine(verdict.scope_why, 200)}). A skill holds the craft${wider ? `, here ${wider}` : ''}: its body holds the steps for every job of that craft, this job is one example or one text file in it (--doc), and a kind with rules of its own becomes a part (--part-of) when it comes a second time. The craft has a skill already: add to it. Only a lesson, no procedure: save.mjs memory. Its steps belong to this case alone and it comes back: the same command with --recurring "<when it came before, what differs from the craft>". Do this before you ask anybody for an approval`;
}

/**
 * The line save skill prints after it wrote the skill `name`: the skills the judge says do the same job (`verdict`:
 * judgeSkill). null: nothing to read, or no judge (a hint, never a gate).
 */
export function skillCheckLine(verdict, name) {
  if (!verdict) return null;
  if (!verdict.ok) return /^judge off/.test(verdict.cause) ? null : `skill ${name}: not compared with the existing skills (${verdict.cause})`;
  if (!verdict.overlaps.length) return null;
  const own = verdict.overlaps.filter((o) => !o.id.startsWith('workflow:'));
  const flow = verdict.overlaps.filter((o) => o.id.startsWith('workflow:'));
  const steps = [];
  if (own.length) steps.push(`one job has one skill: if ${name} does the job of ${own.map((o) => o.id).join(' or ')}, merge it into that skill (save.mjs skill <name> --content "<whole body>" --replace --origin routine, scripts with --script) and remove this one (save.mjs skill ${name} --remove --reason "merged into <name>"); if the job differs, write the boundary into both descriptions ("nie pri ...")`);
  if (flow.length) steps.push(`a rule of the workflow has no second copy in a project skill: keep in ${name} only what ${flow.map((o) => o.id).join(', ')} does not hold, or remove it`);
  return `skill ${name} against the existing skills (${verdict.overlaps.length}): ${verdict.overlaps.map((o) => `${o.id}: ${o.how}`).join('; ')}; ${steps.join('; ')}`;
}
