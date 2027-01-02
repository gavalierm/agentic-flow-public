// Skill health (operator 2026-11-07): is a project skill a valid workflow skill, are its paths, references and scripts
// alive, is it free of known anti-patterns and of machine-specific paths. Scope: the skills of one project (its brain
// skills/operator and skills/agentic, and hand-written skills in <project>/.claude/skills that are not in brain).
// Findings: error (broken: the skill misleads or fails) and warn (heuristic: the agent judges).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sameName } from './config.mjs';
import { PLUGIN_ROOT, readJson, escapeRe } from './util.mjs';
import { parseFrontmatter, asList } from './frontmatter.mjs';
import { readSkills } from './records.mjs';
import { workflowSkillNames, GENERATED_MARKER, PROJECT_SKILLS_DIR, personaSkillPrefix, brainRepoSkillPrefix, PART_GUIDE, SKILL_GUIDE, skillPartOf } from './skills-sync.mjs';
import { dataLayoutVersion, topicHome, layoutFor, layoutVersions } from './layout.mjs';
import { isTestFile, header, today, addDays, DEFAULT_TTL_DAYS, skillPlan, budgetLine } from './test-header.mjs';
import { sharedBrain } from './stores.mjs';

const TRIGGER = /^(Použi|Použij|Use)\b/i;

/** NIST curve names (P-256 ...) look like principle ids; they are not references (Bob 2026-11-08, DNSSEC). */
const NIST_CURVES = new Set(['192', '224', '256', '384', '521']);

/** "skill `name`", "skillom `name`" ...: a reference to another skill by its name (flow-public#38). */
const SKILL_REF = /\bskill(?:om|u|y|ov|och|mi|e)?\s+`([a-z0-9][a-z0-9-]*)`/gi;

function principleIds() {
  const dir = path.join(PLUGIN_ROOT, 'docs', 'principles');
  try { return new Set(fs.readdirSync(dir).filter((f) => /^P-\d{3}\.md$/.test(f)).map((f) => f.slice(0, 5))); } catch { return null; }
}

/** Absolute paths (/..., ~/..., X:/..., X:\...) in a line, without trailing punctuation; placeholders (<x>, $X, *) are not checked. */
function pathsIn(line) {
  const out = [];
  for (const m of line.matchAll(/(?<![\w.$}-])(~\/|\/(?:home|root|Users|opt|usr|etc|srv|var|tmp)\/|(?<![\\/])[A-Za-z]:[\\/](?![\\/]))[^\s`'"()<>|;,]*/g)) {
    const p = m[0].replace(/[.:)\]]+$/, '');
    if (/[<>$*{}]/.test(p) || p.length < 3 || line[m.index + m[0].length] === '<') continue; // events.<thread>.log
    out.push(p);
  }
  return out;
}

const expand = (p, home) => (p.startsWith('~/') ? path.join(home, p.slice(2)) : p);

/** A drive path (D:/..., D:\...); C:/Windows and C:/Program Files are the same on every Windows machine. */
const DRIVE = /^[A-Za-z]:[\\/]/;
const WINDOWS_SYSTEM = /^[A-Za-z]:[\\/](?:Windows|Program(?: Files)?|ProgramData)(?:[\\/]|$)/i;
/** A script of a skill named by its deployed path (…/.claude/skills/<name>/<file>). */
const SKILL_SCRIPT = /\/\.claude\/skills\/[^/]+\/[^/]+\.(mjs|js|sh|py)$/;

/** A path into the home folder of one user (/home/<user>/..., /root/..., /Users/<user>/...); the bare folder is a mention (a pattern in a check). */
const HOME_LIKE = /^(?:\/home\/[^/]+|\/root|\/Users\/[^/]+)\/[^/]/;

/**
 * A path of one machine in a skill, which other machines and projects deploy under their own root (report-fb6822da:
 * D:/... in SKILL.md and .py passed; report-d6cdaf3d: the absolute path of a script of the skill; report-2fba168b: 25
 * files of 11 skills in the brain of two machines). In a brain that several machines use (shared) every such path is an
 * error; elsewhere a script path and a Windows path warn and a path of this machine passes. [level, message] or null;
 * ~/... is the same on every machine, C:/Windows and C:/Program Files on every Windows one.
 */
function machinePath(p, home, shared) {
  if (p.startsWith('~/')) return null;
  const posix = p.replace(/\\/g, '/');
  if (SKILL_SCRIPT.test(posix) && !posix.startsWith(path.join(home, '.claude').split(path.sep).join('/') + '/')) {
    const [, name, file] = posix.match(/\/\.claude\/skills\/([^/]+)\/([^/]+)$/);
    return [shared ? 'error' : 'warn', `${p}: path of a skill script on one machine; write <projekt>/.claude/skills/${name}/${file} (another machine and project deploy the skill under their own root)`];
  }
  const drive = DRIVE.test(p) && !WINDOWS_SYSTEM.test(p) && !/\.\.\.|…/.test(p);
  if (shared && (drive || HOME_LIKE.test(posix))) return ['error', `${p}: path of one machine in a brain that several machines use; write it from <projekt>, from the folder of the script, or keep it as a setting of the machine in local/`];
  if (drive) return ['warn', `${p}: path of one Windows machine; other machines do not have it (name it from <projekt>, or let the script find it beside itself)`];
  return null;
}

/** The brain of a skill folder <brain>/skills/<owner>/<name>, else null. */
const skillBrain = (dir) => { const m = dir && String(dir).split(path.sep).join('/').match(/^(.*)\/skills\/(?:agentic|operator)\/[^/]+\/?$/); return m ? m[1] : null; };

/** ~/agentic/alice/... when ~/agentic/Alice exists: the path from before the domain rename (P-052). */
function oldDomainPath(abs, home) {
  const root = path.join(home, 'agentic');
  const rel = path.relative(root, abs);
  if (!rel || rel.startsWith('..')) return null;
  const first = rel.split(path.sep)[0];
  if (!/^[a-z]/.test(first)) return null;
  const upper = first[0].toUpperCase() + first.slice(1);
  if (fs.existsSync(path.join(root, first)) && fs.realpathSync(path.join(root, first)) !== path.join(root, first)) return path.join(root, upper, ...rel.split(path.sep).slice(1));
  if (!fs.existsSync(path.join(root, first)) && fs.existsSync(path.join(root, upper))) return path.join(root, upper, ...rel.split(path.sep).slice(1));
  return null;
}

// A line that names the anti-pattern as forbidden is a mention, not a use ("t3_thread_send … hook zamietne").
const MENTION = /(?<!\p{L})(nie|nikdy|never|not|zamietn\p{L}*|zakáz\p{L}*|denied|denies|forbidden|refuses)(?!\p{L})/iu;

// Anti-patterns: [regex, level, message]. Lines starting with "nie " (the documented wrong way) are skipped.
const ANTI = [
  [/--no-verify\b/, 'warn', 'skips git hooks (--no-verify): a bypass of a check (P-054)'],
  [/(?:\b(?:curl|wget)\b|\bbase64\s+(?:-d|--decode)\b)[^|]*\|\s*(?:sudo\s+)?(?:ba|z|da)?sh\b/, 'warn', 'runs a downloaded or encoded script unread: save the file, read it, then run it'],
  [/dangerouslyDisableSandbox/, 'warn', 'disables the sandbox: a bypass (P-054)'],
  [/\bgit\s+push\s+(?:\S+\s+)*(--force|-f)\b/, 'warn', 'force push rewrites shared history (P-018)'],
  [/\bgit\s+reset\s+--hard\b/, 'warn', 'git reset --hard discards work (P-018)'],
  [/\bt3_thread_send\b/, 'warn', 'another agent gets work only by mail, not t3_thread_send (P-041)'],
  [/--level\s+info\b/, 'error', 'mail level info was abolished (2026-11-02): assist'],
  [/\bsleep\s+\d{2,}/, 'warn', 'a long sleep is polling: wait on a notification or a timer (P-061)'],
  [/\bcd\s+"?\$\{?[A-Za-z_]/, 'warn', 'cd into a variable: the hook cannot resolve the target and asks (skill fix)'],
  [/(>|\btee\b|\bcp\b|\bmv\b|\brm\b|sed\s+-i).*~\/\.claude\/(?!skills\/workflow|projects)/, 'warn', 'writes into ~/.claude (user settings of the machine)'],
  [/\$\{CLAUDE_PLUGIN_ROOT\}/, 'error', '${CLAUDE_PLUGIN_ROOT} is not expanded in a project skill: use the script path the save output gives'],
];

/** The public command that prints and creates the work files folder of the thread (bin/work-dir.mjs, P-068). */
export const WORK_DIR_COMMAND = 'node ~/.claude/skills/workflow/bin/work-dir.mjs';

// "nie <wrong way>, lebo <why>" (also in a script comment): its paths document the wrong way, they are not a use.
const NIE_LINE = /^\s*(?:\/\/|#|\*|-)?\s*nie\s/i;
const NIE_LEBO = /(?<!\p{L})nie(?!\p{L}).*(?<!\p{L})lebo(?!\p{L})/iu;

/** Visible marker on a line that the check cannot tell from a use: its paths are not work files of the thread (P-068). */
export const WORK_PATH_OK = 'work-path: ok';
// A comment line of a script (#, //, /* or *): it describes, it does not use a path. The shebang is no path either.
const SCRIPT_COMMENT = /^\s*(?:#|\/\/|\/\*|\*)/;
// The label of a shell case branch (`scratch/?*)`): it matches a string, it does not touch the path.
const CASE_LABEL = /^\s*[^\s()|;]+(?:\|[^\s()|;]+)*\)/;
// The quoted message of echo or printf: text for the reader, a redirect after it stays checked.
const ECHO_MESSAGE = /\b(?:echo|printf)\s+(?:-\w+\s+)*(?:"[^"]*"|'[^']*')/g;
// The root before the path: a variable ($p/, ${p}/, not $HOME) or a placeholder (<projekt>/) names another folder
// chosen at run time (a pilot or a copied project), not the work files of this thread.
const FOREIGN_ROOT = String.raw`(?<!(?:\$(?!HOME\b)\w+|\$\{(?!HOME\})\w+\}|<[^<>\s]+>)\/)`;
const SCRATCH = new RegExp(String.raw`(?<![\w.$-])${FOREIGN_ROOT}scratch\/(?!,)`, 'g');
// The topic folders of every layout with work files per topic (temy/ in 2, topics/ in 3).
const TOPIC_DIRS = [...new Set(layoutVersions().map((v) => layoutFor(v)).filter((L) => L.topicTmp).map((L) => L.topics))].join('|');
const TOPIC_TMP = new RegExp(String.raw`(?<![\w.$-])${FOREIGN_ROOT}(?:${TOPIC_DIRS})\/[^\s/\`'"<>$*{}()[\]]+\/tmp(?![\w-])`, 'g');

/**
 * Fixed work files paths in one line (P-068): a use (write, read, cd, mktemp, redirect, command argument) of a literal
 * scratch/ or temy/<a concrete topic>/tmp. Not a use, so it passes: the placeholder temy/<téma>/tmp/ (also $X, ${x}, *);
 * "nie …, lebo …" lines; a shell variable named scratch ($scratch/); a path under another root in a variable or
 * placeholder ($p/scratch/, <projekt>/scratch/); the bare folder name in an enumeration ("scratch/, .worktrees");
 * the WORK_PATH_OK marker. In a script (script: true) also a comment line, a case label and an echo/printf message.
 * Meaningful only in a topic home of data layout 2.
 */
export function fixedWorkPaths(line, { script = false } = {}) {
  if (NIE_LINE.test(line) || NIE_LEBO.test(line) || line.includes(WORK_PATH_OK)) return [];
  let text = line;
  if (script) {
    if (SCRIPT_COMMENT.test(text)) return [];
    text = text.replace(CASE_LABEL, '').replace(ECHO_MESSAGE, '');
  }
  return [...text.matchAll(SCRATCH), ...text.matchAll(TOPIC_TMP)].map((m) => m[0]);
}

const workPathMessage = (p) => `fixed work files path ${p}: the folder depends on the topic the thread holds and the data layout; get it at run time with \`${WORK_DIR_COMMAND}\` (--main: topic main), in the text write the placeholder temy/<téma>/tmp/ (P-068); a line that only describes the path (data 1, another project) passes with the marker "${WORK_PATH_OK}"`;

/** Scripts in one skill folder above which the skill check says the skill is a program. */
export const SKILL_SCRIPTS_MAX = 20;

// Text files of a skill, read on demand (operator 2026-12-01). Measured on one brain: the guide of a skill stood at the
// 64 KB file limit five days in a row; a split into further skills took it to 40 KB for one day and added skills to the
// list every session reads. A skill held only SKILL.md and scripts, so text for one situation had no other place.
// SKILL.md is the router (hard rules, steps as commands, "situation -> file"); a part read in one situation is a file
// <name>.md next to it (save.mjs skill <name> --doc <file>), named in SKILL.md, loaded only when the agent reaches it.
// The budget is hard only against growth: a body or a text file over its limit is saved when it does not grow, so an
// old skill still takes an edit that shortens it (limits.skill_body_chars, limits.skill_doc_chars).
export const SKILL_DOC = /^[a-z0-9][a-z0-9._-]*\.md$/;
export const SKILL_BODY_CHARS = 8000;
export const SKILL_DOC_CHARS = 16000;

/** Text files of a skill folder: { <file>: content }, `pending` over the saved ones, without `removed`. */
export function skillDocs(dir, { pending = {}, removed = [] } = {}) {
  const out = {};
  let files = [];
  try { files = dir ? fs.readdirSync(dir).filter((f) => SKILL_DOC.test(f)) : []; } catch { files = []; }
  for (const f of files) { try { out[f] = fs.readFileSync(path.join(dir, f), 'utf8'); } catch { /* gone meanwhile */ } }
  Object.assign(out, pending);
  for (const f of removed) delete out[f];
  return out;
}

/** SKILL.md with its text files behind it: the whole text of the skill (facts, names of scripts and tests). */
export const withDocs = (text, docs = {}) => [String(text), ...Object.keys(docs).sort().map((f) => docs[f])].join('\n');

/**
 * The growth of a skill text against its budget: 'error' when it is over `limit` and new or longer than `before`
 * (chars; null: new, undefined: not a save), 'warn' when over and not grown, else null.
 */
export function growthLevel(chars, limit, before) {
  if (chars <= limit) return null;
  return before !== undefined && (before === null || chars > before) ? 'error' : 'warn';
}
const SPLIT_HINT = 'keep in SKILL.md the hard rules, the steps as commands and a table "situation -> file"; move a part read in one situation into a text file of the skill (save.mjs skill <name> --doc <file>.md, named in SKILL.md, read on demand), and leave out what a script prints itself';

/** Folders of the skills beside `dir`: its own owner folder and the other owner folders of the same store ([{ name, dir }]). */
export function siblingSkills(dir) {
  if (!dir) return [];
  const owners = [path.dirname(dir)];
  try { for (const e of fs.readdirSync(path.dirname(owners[0]), { withFileTypes: true })) if (e.isDirectory() && path.join(path.dirname(owners[0]), e.name) !== owners[0]) owners.push(path.join(path.dirname(owners[0]), e.name)); } catch { /* one folder */ }
  const out = [];
  for (const o of owners) {
    try { for (const e of fs.readdirSync(o, { withFileTypes: true })) if (e.isDirectory() && path.join(o, e.name) !== dir && fs.existsSync(path.join(o, e.name, SKILL_GUIDE))) out.push({ name: e.name, dir: path.join(o, e.name) }); } catch { /* gone */ }
  }
  return out;
}

/**
 * A skill system (skills-sync.mjs PART_GUIDE): a part names its root in `part_of`, the root names every part in its
 * text. A part the root does not name is reached by nobody, since the harness does not list it. Findings for the skill
 * `name` with the frontmatter `data` and the whole text `whole` (body and text files).
 */
function partFindings({ name, dir, data, whole }) {
  const out = [];
  const root = data.part_of ? String(data.part_of).trim() : null;
  const siblings = siblingSkills(dir);
  const named = (text, part) => new RegExp(`(?<![\\w-])${escapeRe(part)}(?![\\w-])`).test(text);
  if (root) {
    const home = siblings.find((s) => s.name === root);
    if (root === name || !home) out.push(['error', `part_of: skill ${root} ${root === name ? 'is this skill' : 'does not exist in this store'}; a part names its root skill (save.mjs skill ${name} --part-of <root>, --part-of "" makes it a skill of its own again)`]);
    else if (skillPartOf(home.dir)) out.push(['error', `part_of: skill ${root} is itself a part of ${skillPartOf(home.dir)}; a part names the root, parts do not nest`]);
    else {
      let rootText = '';
      try { rootText = withDocs(fs.readFileSync(path.join(home.dir, SKILL_GUIDE), 'utf8'), skillDocs(home.dir)); } catch { /* reported as missing above */ }
      if (!named(rootText, name)) out.push(['error', `skill ${root} does not name its part ${name}: the harness does not list a part, so nobody would find it. First add it to the text of ${root} (the task it does and its guide <project>/.claude/skills/${name}/${PART_GUIDE}), then save the part`]);
    }
    if (/(?<![\w/.-])SKILL\.md/.test(parseFrontmatter(whole).body)) out.push(['warn', `the text names SKILL.md: the deployed guide of a part is ${PART_GUIDE} (<project>/.claude/skills/${name}/${PART_GUIDE}); write "this file" or the path`]);
    return out;
  }
  const parts = siblings.filter((s) => skillPartOf(s.dir) === name).map((s) => s.name);
  const lost = parts.filter((p) => !named(whole, p));
  if (lost.length) out.push(['error', `this skill is the root of ${parts.length} part(s) and its text does not name ${lost.join(', ')}: the harness does not list a part, so nobody would find it; keep its row (the task and the guide <project>/.claude/skills/<part>/${PART_GUIDE}), or make the part a skill of its own first (save.mjs skill <part> --part-of "")`]);
  if (parts.length && !whole.includes(PART_GUIDE)) out.push(['warn', `this skill is the root of ${parts.length} part(s) and its text does not say how a part is read: the guide of a part is the file <project>/.claude/skills/<part>/${PART_GUIDE}, read with Read (the Skill tool does not load a part)`]);
  // A new skill beside a system: <root>-<x> without part_of enters the listing of the harness.
  const beside = siblings.filter((s) => name.startsWith(`${s.name}-`) && siblings.some((o) => skillPartOf(o.dir) === s.name)).map((s) => s.name);
  if (beside.length) out.push(['warn', `skill ${beside[0]} keeps its parts out of the skill listing (part_of: ${beside[0]}) and this skill has its name in front: when it belongs to that system, add its row to ${beside[0]} and save it with --part-of ${beside[0]}`]);
  return out;
}

/**
 * Check one skill. { name, dir, text, owner: operator|agentic|unmanaged, projectDir, home, limit, layout, scriptTexts }
 * -> findings [{ level, line, code, message }]. layout: data layout of the topic home (2: fixed work paths are errors);
 * scriptTexts: { <file>: content } of scripts being saved (others are read from dir). Pure apart from filesystem reads.
 */
export function checkSkill({ name, dir, text, owner, projectDir, home = os.homedir(), limit = 300, pendingScripts = [], removedScripts = [], known = null, layout = null, scriptTexts = {}, docs = {}, before = undefined, bodyLimit = SKILL_BODY_CHARS, docLimit = SKILL_DOC_CHARS, shared = null }) {
  const sharedHere = shared ?? sharedBrain(skillBrain(dir));
  const findings = [];
  const add = (level, line, code, message) => findings.push({ level, line, code, message });
  // Work files per topic (no scratch/: layouts 2, 3): a fixed work files path is an error (P-068).
  let perTopic = false;
  try { perTopic = layout !== null && layout !== undefined && layoutFor(layout).scratch === null; } catch { perTopic = false; }
  const prefix = personaSkillPrefix(projectDir);
  const { data, body } = parseFrontmatter(text);
  const bodyStart = text.split('\n').length - body.split('\n').length; // lines before the body
  if (!data.name) add('error', 1, 'name', 'frontmatter has no name');
  else if (String(data.name) !== name) add('error', 1, 'name', `frontmatter name "${data.name}" differs from the folder ${name}`);
  if (workflowSkillNames().includes(name)) add('error', 1, 'name', `"${name}" is a workflow skill name (P-024)`);
  const desc = data.description ? String(data.description) : '';
  if (!desc) add('error', 1, 'description', 'no description: the skill has no trigger (P-003)');
  else {
    if (!TRIGGER.test(desc)) add('warn', 1, 'description', 'description does not start with "Použi, keď …": a trigger names the situation (P-003)');
    if (desc.length > limit) add('error', 1, 'description', `description over ${limit} chars (P-022)`);
  }
  if (owner === 'agentic' && !['error', 'routine'].includes(data.origin)) add('error', 1, 'origin', 'skill in agentic/ needs origin: error | routine (P-032)');
  if (owner === 'unmanaged') add('warn', 1, 'unmanaged', `not in brain: find and consolidate do not see it and other machines do not get it; move it to skills/operator/${name}`);

  const allText = withDocs(text, skillDocs(dir, { pending: docs, removed: removedScripts }));
  for (const [level, message] of partFindings({ name, dir, data, whole: allText })) add(level, 1, 'part', message);

  const principles = principleIds();
  const wf = new Set(workflowSkillNames());
  const own = [...new Set([...(dir && fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.(mjs|js|sh|py)$/.test(f)) : []), ...pendingScripts])].filter((f) => !removedScripts.includes(f));
  // P-079 (operator 2026-11-22): a test saved into a skill names what it is; one without a header is rotated after 3 days.
  for (const [file, t] of Object.entries(scriptTexts)) {
    if (!isTestFile(file, t)) continue;
    const h = header(t);
    if (h.error) add('error', 0, 'test-header', `test ${file}: ${h.error}; a test of one fix: "// ttl: ${addDays(today(), DEFAULT_TTL_DAYS)}"; a "// keep:" test holds lasting room only within the test budget of the skill (P-079)`);
    else if (h.ttl && h.ttl < today()) add('error', 0, 'test-header', `test ${file}: ttl ${h.ttl} is past; a test of one fix lives at most ${DEFAULT_TTL_DAYS} days after its first commit (P-079)`);
  }
  const referenced = new Set();
  const allDocs = skillDocs(dir, { pending: docs, removed: removedScripts });
  let additions = 0;
  let hasNie = false;
  // The body, then every text file of the skill: a finding in a text file names the file and its line.
  const scan = (lines, start, file) => lines.forEach((raw, i) => {
    const n = file ? 0 : start + i + 1;
    const add = (level, at, code, message) => findings.push({ level, line: at, code, message: file ? `${file}:${i + 1}: ${message}` : message });
    const line = raw.trim();
    if (/^##\s+Doplnenie\b/.test(line)) additions++;
    for (const f of own) if (line.includes(f)) referenced.add(f);
    if (/^nie\s/i.test(line) || /\\nnie\s/.test(line)) hasNie = true;
    if (/^nie\s/i.test(line)) return;
    for (const m of line.matchAll(/\bworkflow:([a-z][a-z0-9-]*)/g)) if (!wf.has(m[1])) add('error', n, 'reference', `workflow:${m[1]} does not exist`);
    // flow-public#38: a project skill named a skill the project does not have and the checking worker did not load it.
    if (known) for (const m of line.matchAll(SKILL_REF)) if (!known.has(m[1])) add('error', n, 'reference', `skill ${m[1]} does not exist in this project`);
    if (principles) for (const m of line.matchAll(/\bP-(\d{3})\b/g)) if (!NIST_CURVES.has(m[1]) && !principles.has(`P-${m[1]}`)) add('error', n, 'reference', `P-${m[1]} does not exist`);
    for (const p of pathsIn(line)) {
      const machine = machinePath(p, home, sharedHere);
      if (machine) { add(machine[0], n, 'environment', machine[1]); continue; }
      if (DRIVE.test(p)) continue;
      const abs = expand(p, home);
      const renamed = oldDomainPath(abs, home);
      if (renamed) { add('error', n, 'path', `${p}: path from before the domain rename; now ${renamed.replace(home, '~')}`); continue; }
      const inSkills = /\/\.claude\/skills\/[^/]+\/[^/]+\.(mjs|js|sh|py)$/.test(abs);
      // D-0065: a persona deploys its own skill <name> as <persona>-<name>; the deployed copy rewrites the brain path.
      const prefixed = inSkills && prefix ? path.join(path.dirname(path.dirname(abs)), prefix + path.basename(path.dirname(abs)), path.basename(abs)) : null;
      if (!fs.existsSync(abs) && !(prefixed && fs.existsSync(prefixed))) {
        // A script of this skill is deployed at session start: it exists in the skill folder of brain.
        const deployedOwn = inSkills && [name, prefix + name].includes(path.basename(path.dirname(abs))) && own.includes(path.basename(abs));
        if (!deployedOwn) add(inSkills ? 'error' : 'warn', n, 'path', `${p} does not exist`);
      }
      const inProject = projectDir && (abs + path.sep).startsWith(path.dirname(path.resolve(projectDir)) + path.sep);
      if (!inProject && !abs.startsWith(path.join(home, '.claude')) && /^\/(home|root)\//.test(abs) && !abs.startsWith(home + path.sep)) {
        add('warn', n, 'environment', `${p}: home of another user; the skill works only on this machine`);
      }
    }
    if (perTopic) for (const p of fixedWorkPaths(line)) add('error', n, 'work-path', workPathMessage(p));
    if (/\S\\n\S|\\n\d+\./.test(line.replace(/`[^`]*`/g, ''))) add('error', n, 'format', 'literal \\n in the text: the line breaks were saved as characters (pass real newlines)');
    for (const [re, level, message] of ANTI) if (re.test(line) && (level === 'error' || !MENTION.test(line))) add(level, n, 'anti-pattern', message);
  });
  scan(body.split('\n'), bodyStart, null);
  for (const [file, content] of Object.entries(allDocs)) scan(String(content).split('\n'), 0, file);
  // The scripts go to the other machines too (report-fb6822da): a path of one machine in them; a test may hold such a fixture.
  const scriptText = (f) => { if (f in scriptTexts) return String(scriptTexts[f]); try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch { return ''; } };
  for (const f of own) {
    const t = scriptText(f);
    if (isTestFile(f, t)) continue;
    t.split('\n').forEach((raw, i) => { for (const p of pathsIn(raw)) { const m = machinePath(p, home, sharedHere); if (m) findings.push({ level: m[0], line: 0, code: 'environment', message: `${f}:${i + 1}: ${m[1]}` }); } });
  }
  if (owner === 'agentic' && data.origin === 'error' && !hasNie) add('warn', 0, 'nie-line', 'skill from an error has no "nie <wrong way>, lebo <why>" line (P-003)');
  // An appended section makes the skill a pile of additions instead of one procedure (operator 2026-11-08).
  if (additions >= 1) add('warn', 0, 'growth', `${additions} "## Doplnenie" section(s): merge them into one coherent body without loss of meaning (save skill --replace)`);
  const grown = growthLevel(body.length, bodyLimit, before === undefined ? undefined : before.body);
  if (grown) add(grown, 0, 'growth', `body ${body.length} chars, budget ${bodyLimit}${grown === 'error' ? `${before.body === null ? '' : ` (was ${before.body})`}: a body over the budget is saved only when it does not grow` : ''}: ${SPLIT_HINT}`);
  for (const [file, content] of Object.entries(allDocs)) {
    // Nobody reads a text file SKILL.md does not name.
    if (!body.includes(file)) add('error', 0, 'doc', `${file} is not named in SKILL.md: write in SKILL.md when the agent reads it ("<situation>: read <file>")`);
    const level = growthLevel(String(content).length, docLimit, before === undefined || !(file in docs) ? undefined : before.docs?.[file] ?? null);
    // The split by situation, exactly (operator 2026-12-13: an agent moved a rule behind a link and took it for a bypass of
    // the limit): what is read only in one situation leaves, a line "<situation>: <file>" stays; what is read before every
    // task stays and is shortened, since in another file read every time it is the same text.
    if (level) add(level, 0, 'growth', `${file} ${String(content).length} chars, budget ${docLimit}${level === 'error' ? ': a text file over the budget is saved only when it does not grow' : ''}: split it by situation: a part read only in one situation goes into another text file of the skill and leaves here one line "<situation>: <file>.md"; a part read before every task stays here, shortened or merged (in another file read every time it is the same text)`);
  }
  // SKILL.md names the scripts the agent runs. A test and a module another file of the skill imports (a library, a fixture
  // of a test) are no entry point (2026-12-21: one save warned about 30 such files of one skill).
  const fileText = scriptText;
  const unnamed = own.filter((f) => !referenced.has(f));
  const imported = new Set(unnamed.length ? own.flatMap((f) => [...fileText(f).matchAll(/['"]\.\/([^'"/]+)['"]/g)].map((m) => m[1])) : []);
  for (const f of unnamed) if (!imported.has(f) && !isTestFile(f, fileText(f))) add('warn', 0, 'script', `${f} in the skill folder is not called from SKILL.md or its text files`);
  if (dir) for (const [level, message] of loginFindings(dir, own, scriptTexts)) add(level, 0, 'login', message);
  // A skill with tens of scripts is a program kept as a procedure (operator 2026-11-30; measured 2026-11-29: two skills
  // with 143 and 51 scripts, copied whole into every project and brain that uses them).
  if (own.length > SKILL_SCRIPTS_MAX) add('warn', 0, 'program', `${own.length} scripts (over ${SKILL_SCRIPTS_MAX}): the skill is a program: propose to the operator to move the code into its own repository (tests, versions, one entry command) and keep in the skill only the procedure and the calls`);
  if (perTopic) {
    for (const f of own) {
      let content = scriptTexts[f];
      if (content === undefined) { try { content = fs.readFileSync(path.join(dir, f), 'utf8'); } catch { continue; } }
      String(content).split('\n').forEach((l, i) => { for (const p of fixedWorkPaths(l, { script: true })) add('error', 0, 'work-path', `${f}:${i + 1}: ${workPathMessage(p)}`); });
    }
  }
  return findings;
}

// A login with a password in a skill script (operator 2026-12-15: "ZASA TA ISTA CHYBA"): workflow:login asked for one
// login and a kept session since 2026-12-14, a day later a supplier module signed in on every run and from five threads
// at once and Shoptet blocked the IP address of the machine. The text was not enough, so save skill checks the code: a
// script that sends a password keeps the session through the flow (site-session.mjs: session file, lock, limit, stop),
// itself or through a module it imports; Python and shell keep a cookie jar or a token file (workflow:login 4 and 6).
const PASSWORD_SENT = [
  /(?:^|[^\w.$])['"]?(?:password|passwd|heslo)['"]?\s*(?::|=(?!=))\s*\S/i,
  /\.(?:type|fill)\s*\([^)]*pass/i,
];
const SESSION_FLOW = /site-session\.mjs/;
const SESSION_JAR = [/MozillaCookieJar/, /--cookie-jar\b/, /\bcurl\b[^\n]*\s-c\s/, /local\/tajomstva\/[^\s'"`]*(?:session|token|cookies)/];
const RELATIVE_IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*)['"](\.{1,2}\/[^'"]+)['"]/g;

/** The first line of the script that sends a password (1-based), or 0. Comments and "nie …" lines do not count. */
export function passwordLine(text) {
  const lines = String(text || '').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (SCRIPT_COMMENT.test(l) || NIE_LINE.test(l)) continue;
    if (PASSWORD_SENT.some((re) => re.test(l))) return i + 1;
  }
  return 0;
}

/** Does the script keep the session: the flow guard in it or in a module it imports (relative, 3 levels), or a jar (py, sh). */
export function keepsSession(file, text, read, depth = 3, seen = new Set()) {
  if (seen.has(file)) return false;
  seen.add(file);
  const t = String(text || '');
  if (SESSION_FLOW.test(t)) return true;
  if (/\.(py|sh)$/.test(file) && SESSION_JAR.some((re) => re.test(t))) return true;
  if (depth <= 0) return false;
  for (const m of t.matchAll(RELATIVE_IMPORT)) {
    const dep = path.resolve(path.dirname(file), m[1]);
    const depText = read(dep);
    if (depText !== null && keepsSession(dep, depText, read, depth - 1, seen)) return true;
  }
  return false;
}

/** Login findings of the scripts of a skill: [level, message]; error for a script of this save, warn for one already saved. */
export function loginFindings(dir, own, scriptTexts = {}) {
  const pending = new Map(Object.entries(scriptTexts).map(([f, t]) => [path.join(dir, f), t]));
  const read = (f) => { if (pending.has(f)) return pending.get(f); try { return fs.readFileSync(f, 'utf8'); } catch { return null; } };
  const out = [];
  for (const f of own) {
    if (isTestFile(f)) continue;
    const file = path.join(dir, f);
    const text = read(file);
    const at = text === null ? 0 : passwordLine(text);
    if (!at || keepsSession(file, text, read)) continue;
    out.push([f in scriptTexts ? 'error' : 'warn', `${f}:${at}: sends a password without the kept session of the flow, so every run and every thread signs in again (2026-12-15: about 25 logins from five threads and Shoptet blocked the IP address of the machine); sign in through ensureSiteSession of ~/.claude/skills/workflow/scripts/site-session.mjs, in the script or in the module of the skill it imports (workflow:login)`]);
  }
  return out;
}

/** Skills of the project: brain skills and hand-written ones in <project>/.claude/skills (not generated, not workflow). */
export function projectSkills(ctx) {
  const out = readSkills(ctx.brainDir).map((s) => ({ name: path.basename(path.dirname(s.path)), owner: s.owner, dir: path.dirname(path.join(ctx.brainDir, s.path)), file: path.join(ctx.brainDir, s.path) }));
  const target = path.join(ctx.harnessDir, PROJECT_SKILLS_DIR);
  const generated = new Set(readJson(path.join(target, GENERATED_MARKER), { generated: [] }).generated || []);
  const known = new Set([...out.map((s) => s.name), ...workflowSkillNames()]);
  if (fs.existsSync(target)) {
    for (const e of fs.readdirSync(target, { withFileTypes: true })) {
      const file = path.join(target, e.name, 'SKILL.md');
      if (e.isDirectory() && !generated.has(e.name) && !known.has(e.name) && fs.existsSync(file)) out.push({ name: e.name, owner: 'unmanaged', dir: path.join(target, e.name), file });
    }
  }
  return out;
}

/** Skill names a project skill may refer to: its brain and hand-written skills, skills deployed into the project (also from the domain brain), workflow skills and user-level skills. */
function knownSkillNames(ctx, skills) {
  const dirs = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { return []; } };
  // A text may name a skill as the persona deploys it in its own repo, <persona>-<name>.
  const persona = brainRepoSkillPrefix(ctx.brainDir);
  return new Set([...skills.flatMap((s) => (persona ? [s.name, `${persona}${s.name}`] : [s.name])), ...dirs(path.join(ctx.harnessDir, PROJECT_SKILLS_DIR)), ...workflowSkillNames(), ...dirs(path.join(os.homedir(), '.claude', 'skills'))]);
}

/** Data layout of the topic home whose work files the skills of this project use (topicHome: a brain in layout 2, else the project). */
export function workLayout(ctx) {
  const home = topicHome(ctx.brainDir, ctx.projectDir);
  return home ? dataLayoutVersion(home) : null;
}

export function checkProject(ctx, only = null) {
  const limit = ctx.policy?.limits?.skill_description_chars ?? 300;
  const skills = projectSkills(ctx);
  const known = knownSkillNames(ctx, skills);
  return skills.filter((s) => !only || sameName(s.name, only)).map((s) => ({
    ...s,
    findings: [...checkSkill({ name: s.name, dir: s.dir, text: fs.readFileSync(s.file, 'utf8'), owner: s.owner, projectDir: ctx.harnessDir, limit, known, layout: workLayout(ctx) }), ...testRotation(s.dir, withDocs(fs.readFileSync(s.file, 'utf8'), skillDocs(s.dir)))],
  }));
}

/**
 * Whether a skill body still calls its own script `base`: a bare name or a path through this skill's folder counts, a
 * path through another skill's folder (`<other-skill>/<base>`, the script moved there) does not (a project 2026-11-18).
 * A full stop after the name ends the sentence, not the name (2026-12-01: `… read old-steps.md.` did not count as named).
 */
export function namesOwnScript(text, base, skillName) {
  const esc = escapeRe(base);
  for (const m of String(text).matchAll(new RegExp(`(?:([\\w.-]+)/)?${esc}(?![\\w-]|\\.\\w)`, 'g'))) {
    if (m.index > 0 && /[\w.-]/.test(text[m.index - 1]) && !m[1]) continue; // part of a longer name
    if (!m[1] || m[1] === skillName) return true;
  }
  return false;
}

/** The test budget of a skill (P-079): its use, and what the next save of the skill removes. */
function testRotation(dir, text) {
  const p = skillPlan(dir, { pinned: (f) => namesOwnScript(text, f, path.basename(dir)) });
  // Only when the author can act on it: a line for every skill with tests is noise.
  if (!p || !p.rows.some((r) => r.gone || r.demoted)) return [];
  return [{ level: 'warn', line: 0, code: 'test-budget', message: budgetLine(p, 'the next save of the skill') }];
}

/**
 * What a skill text says: its description, its open files, its commands and paths (code spans) and every sentence of the body without
 * markup, quotes, commas and letter case. A step keeps its number, so steps in another order are another text.
 */
export function skillFacts(text) {
  const { data, body } = parseFrontmatter(text);
  const facts = new Set([`description:${String(data.description || '').replace(/\s+/g, ' ').trim()}`]);
  for (const f of asList(data.open_files)) facts.add(`open file:${f}`);
  for (const m of body.matchAll(/`([^`\n]+)`/g)) facts.add(`code:${m[1].replace(/\s+/g, ' ').trim()}`);
  for (const line of body.split('\n')) {
    const plain = line.replace(/^\s*(\d+)[.)]\s+/, '$1 ').replace(/^\s*[-*+>#|]+\s+/, '').replace(/[*_`"'„“”‚‘’,()[\]|]/g, ' ').toLowerCase();
    for (const s of plain.split(/[.;:!?…]+(?=\s|$)|\s[–—-]\s/)) if (/[\p{L}\p{N}]/u.test(s)) facts.add(`text:${s.replace(/\s+/g, ' ').trim()}`);
  }
  return facts;
}

/**
 * What an edit lost or added ([] = the text says the same). Every other word is a change (operator 2026-12-13: "ostatne
 * akekolvek zmeny na schvalenie"): until 2026-12-19 only commands, numbers, "nie" lines and a growth over 15 % counted, and
 * a new rule written as a plain sentence passed as a rewording. Markup, spaces, moved lines and the case of a domain
 * folder (~/agentic/alice -> Alice) are no change.
 */
export function meaningDiff(before, after) {
  const fix = (f) => f.replace(/agentic\/([A-Za-z])/g, (m, c) => `agentic/${c.toLowerCase()}`);
  const a = new Set([...skillFacts(before)].map(fix));
  const b = new Set([...skillFacts(after)].map(fix));
  return [...[...a].filter((f) => !b.has(f)).map((f) => `lost ${f}`), ...[...b].filter((f) => !a.has(f)).map((f) => `added ${f}`)].map((f) => (f.length > 160 ? `${f.slice(0, 160)}…` : f));
}

export function formatFindings(results) {
  const lines = [];
  for (const r of results) {
    const errors = r.findings.filter((f) => f.level === 'error').length;
    const warns = r.findings.length - errors;
    lines.push(`${r.name} (${r.owner}): ${r.findings.length ? `${errors} error, ${warns} warn` : 'ok'}`);
    for (const f of r.findings) lines.push(`  ${f.level} ${f.line ? `line ${f.line}` : 'skill'} [${f.code}] ${f.message}`);
  }
  return lines.join('\n');
}
