// A new skill against the skills that exist (operator 2026-11-29: a brain held 37 skills, among them two checks of
// redirects with their own scripts and domain skills that repeat a rule of the workflow; save skill compared only the
// name). After the write, save skill names the existing skills that do the same job; the saving agent merges or states
// the boundary. Nothing is refused (P-076), as for a new topic and a new decision (scripts/overlap.mjs,
// scripts/decision-overlap.mjs).
// One step, not two: word stems do not pick candidates here. Measured on those 37 skills (2026-11-29): with 5 shared
// stems 24 skills had a candidate and a known pair stood at rank 9; the names and descriptions of all skills are about
// 3 000 tokens, so the judge reads all of them.
// The cost (P-079): one call of the judge per NEW skill and per edit that widens one (a new description or a new text
// file; operator 2026-12-17: a project skill took the form of the operator's pages that way); any other edit asks no judge.
import fs from 'node:fs';
import path from 'node:path';
import { askJudge } from './overlap.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { readText, PLUGIN_ROOT } from './util.mjs';

const oneLine = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

/** Skills of the workflow itself: [{ id: 'workflow:<name>', description }]. A domain skill must not repeat one of them. */
export function workflowSkills(root = path.join(PLUGIN_ROOT, 'skills')) {
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => {
    const { data } = parseFrontmatter(readText(path.join(root, e.name, 'SKILL.md'), ''));
    return data?.description ? { id: `workflow:${e.name}`, description: String(data.description) } : null;
  }).filter(Boolean);
}

/**
 * The line save skill prints after it wrote the new `skill` ({ name, description, body }): the skills of `existing`
 * ([{ id, description }]) the judge says do the same job. null: nothing to read, or no judge (a hint, never a gate).
 */
export function skillCheckLine(ctx, existing, skill, { ask = askJudge } = {}) {
  const others = existing.filter((s) => s.id !== skill.name);
  if (!others.length) return null;
  const prompt = [
    'You compare a new skill of a project with the skills that already exist. A skill is a procedure an agent loads for one kind of task. Answer only with the JSON object.',
    'overlaps: the existing skills whose main job is the main job of the new skill: an agent with the task in the description of the new skill could load the existing skill and reach the same result (a second procedure or script for one check or one lookup; a narrower case of the existing job: the same check for one brand, one source or one machine; the whole new skill is one rule or lesson of the existing skill\'s task, or a rule a workflow: skill already sets). Judge the main job only. Not an overlap: a shared step, caution or rule inside a different job; the same field, tool or words; a skill that only hands the task on to others. Most new skills overlap nothing: when in doubt, leave it out. how: the shared main job, in a few words.',
    '',
    '# Existing skills',
    ...others.map((s) => `## id: ${s.id}\n${oneLine(s.description, 400)}`),
    '',
    '# New skill',
    `name: ${skill.name}\ndescription: ${oneLine(skill.description, 400)}\n${oneLine(skill.body, 3000)}`,
  ].join('\n');
  const verdict = ask(ctx, prompt, others.map((s) => s.id));
  if (!verdict.ok) return /^judge off/.test(verdict.cause) ? null : `skill ${skill.name}: not compared with the existing skills (${verdict.cause})`;
  if (!verdict.overlaps.length) return null;
  const own = verdict.overlaps.filter((o) => !o.id.startsWith('workflow:'));
  const flow = verdict.overlaps.filter((o) => o.id.startsWith('workflow:'));
  const steps = [];
  if (own.length) steps.push(`one job has one skill: if ${skill.name} does the job of ${own.map((o) => o.id).join(' or ')}, merge it into that skill (save.mjs skill <name> --content "<whole body>" --replace --origin routine, scripts with --script) and remove this one (save.mjs skill ${skill.name} --remove --reason "merged into <name>"); if the job differs, write the boundary into both descriptions ("nie pri ...")`);
  if (flow.length) steps.push(`a rule of the workflow has no second copy in a project skill: keep in ${skill.name} only what ${flow.map((o) => o.id).join(', ')} does not hold, or remove it`);
  return `skill ${skill.name} against the existing skills (${verdict.overlaps.length}): ${verdict.overlaps.map((o) => `${o.id}: ${o.how}`).join('; ')}; ${steps.join('; ')}`;
}
