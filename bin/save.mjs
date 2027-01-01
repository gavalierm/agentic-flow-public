#!/usr/bin/env node
// Single entry point for writing knowledge (P-013, P-007, P-031, P-009, P-008, P-035, P-032, P-011).
// The agent classifies; this script only writes in a fixed format, deduplicates via find, commits via brain.mjs, regenerates indexes.
//   save.mjs memory <type> <name> --content "..." [--origin operator|derived|observed] [--aliases a,b] [--relates-to x,y] [--unrelate x,y] [--sources f1,f2] [--summary "..."] [--new] [--moved-to <key of the record that holds the subject now>]
//   save.mjs memory <type> <name> (--relates-to x,y | --unrelate x,y)   existing record: changes only its links, the body stays
//   save.mjs decision "<title>" --what "..." --alternatives "..." --reason "..." --relates-to x,y [--origin operator|agent] [--sources f1,f2] [--supersedes D-0001[,D-0002]] [--lasting "<words>"]
//     --lasting: the operator's words that say it holds for later work too, for a decision refused as an order for one work
//   save.mjs decision --supersede D-0001[,D-0002] --by D-0003 [--repo [<repo>]]   (an older decision the saved D-0003 replaces)
//     a replaced decision is deleted by the write that replaces it (--supersedes, --supersede); git keeps it; the links (relates_to) of the records of its store move to the successor in that write
//   sources (D-0036) of memory (derived: required, observed: optional, operator: none) and of a decision: a file tracked
//   in git, D-NNNN, P-NNN or a URL; a new source in scratch/, local/, outside git or missing is refused (scripts/links.mjs)
//   save.mjs decision --relink D-XXXX [--repo [<repo>]] (--relates-to x,y | --unrelate x,y)   changes only the links of a decision
//   relates_to (D-0029): a record key (<type>-<name>), a decision (D-NNNN, <store>/D-NNNN), a principle (P-NNN) or a file
//   tracked in git; a new link that resolves to none of them is refused (scripts/links.mjs)
//   save.mjs decision --remove D-XXXX [--repo [<repo>]] [--path <file>] --reason "operator <YYYY-MM-DD>: <why>"   only on an explicit operator order (P-008); --path when two decisions share the ID
//   save.mjs rule <name> [--repo [<repo>]] --content "..." (--enforced-by <file>[:<symbol>][,...] | --unenforced "<why code cannot check it>") [--title "..."] | --remove --reason "..."
//   save.mjs skill <name> --description "..." --content "..." --origin error|routine [--aliases a,b] [--part-of <root skill>] [--open-files <name with *>[,..]] [--script <file>[,<file>]] [--doc <file>.md[,<file>.md]] [--remove-script <file>[,<file>]] [--replace [--base <commit>] | --sed 's/<pattern>/<replacement>/[gim]' ...] (--doc: a text file of the skill, read on demand and named in SKILL.md; existing skill: --script, --doc or --description alone keeps the body; an edit needs --origin error|routine|operator, operator with --reason "operator <date>: ...") | --remove --reason "..."
//   save.mjs handover <topic> (--task ".." --done "a; b" --next "a; b" --files "a; b" --questions "a; b" --tasks "a; b" [--done-replace "a; b"] | --file <path>)
//                        six sections (P-011); --next (a step in Ďalší krok) is refused in a topic in mode discussion (spec 10.6)
//   save.mjs docs [--message "..."]   persona only: commits the files written directly into docs/ (P-024)
//   save.mjs person <alias|id> [--domain [<d>]] --content "..." | <id> --name "<name>" --content "..." [--aliases] [--domains] [--new]
//                        a fact about a person: osoby/ of the operator repo (spec 4.3, 6; memory person|operator is refused)
//   every save of a thread that holds a topic first pulls and verifies its locks; a lost lock writes nothing (spec 4.2.4)
//   --repo writes go through the own clone of the workflow: pull, write, push on the knowledge branch (spec 4.1)
//   memory project, decision, rule, skill: a NEW record of a thread that works in one repo goes into that repo (newRecordRepo);
//   --brain "<why>" sends it to the brain, --repo [<name>] names the repo (bare: the session repo); where code sees that the
//   scope is open (scopeSigns) the save stops until the command names the store
//   save.mjs handover --repo [<name>] (--file <path> | --content "...")   state of the repo: <repo>/agentic/HANDOVER.md
//   save.mjs move <brain path> --repo <name> [--dry-run]   moves a brain record (memory, decision, agentic skill) into the repo
//   save.mjs source <file|folder> [--topic <id>] [--description "..."] [--from <where>] [--as <name|subpath>] [--repo <name>]
//                        a source from outside, at once (spec 5, plan O15): zdroje/<topic>/ of the main target repo of the
//                        topic (layout 3: own clone, target branch or topic/<topic>--obsah when protected, 4.6), else of the
//                        project repo; a folder in one commit with names by the rule of names (the mapping is printed)
//   save.mjs source --record <file> --from <where> [--topic <id>] [--description "..."]   a file over the limit: its record
//   save.mjs source --check [--repo <name>]   files in the sources over the limit (exit 1)
//   save.mjs share <skill>[,<skill>] --to <brain dir> [--overwrite]   a saved agentic skill into another brain: one checked commit, pushed;
//     refused while the other brain has its own commits on the skill since the last share (--overwrite after taking them over)
//   save.mjs share <skill>[,<skill>] --to <brain dir> --retire --reason "..." [--overwrite]   removes the agentic skill in the
//     other brain (superseded there) by the same checked commit, pushed; git keeps it in the history
//   save.mjs result <file> [--topic <id>] [--as <name>] [--replace]   a result of the topic's work worth keeping, into
//                        topics/<topic>/ of the brain (spec 5; the SubagentStop hook writes none, O13)
import fs from 'node:fs';
import path from 'node:path';
import { fingerprint } from '../scripts/fingerprint.mjs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs, optionValues, unknownOptions, fail, today, readText, listFiles, relPosix, git, gitRemote } from '../scripts/util.mjs';
import { replyEndLine } from '../scripts/topic-turn.mjs';
import { loadContext, readThreadState, isWakeTurn, dialogApprovedInTurn, foreignProjectCwd, resolveBrain, brainExists, projectPolicy, inSubagent, loadPolicy, approverOf, freeEdits, sameName } from '../scripts/config.mjs';
import { ASK_MARK } from '../scripts/consent.mjs';
import { isMainTopic, commsProjectName } from '../scripts/comms.mjs';
import { brainId } from '../scripts/brain-id.mjs';
import { brainWrite, formatWriteResult, checkHolder, withBrainLock, hasRemote, brainSync, verifyHeldLocks, lockLostText, conflictText } from '../scripts/brain.mjs';
import { parseFrontmatter, serializeFrontmatter, asList } from '../scripts/frontmatter.mjs';
import { makeKey, normalizeKey, hasDiacritics, isValidId, KEY_TYPES } from '../scripts/keys.mjs';
import { find, findSimilar } from '../scripts/find.mjs';
import { checkLinks, linkProblems, checkSources, sourceProblems, linkProblem } from '../scripts/links.mjs';
import { readDecisions, readSkills, nextDecisionId } from '../scripts/records.mjs';
import { DECISION_REMOVED_ENV } from './brain-precommit.mjs';
import { recordAuthors, foreignAuthor, localIdentity } from '../scripts/authors.mjs';
import { skillApprover, stampedYes, askApprover, notOnlyFix, isOpenFile } from '../scripts/skill-approval.mjs';
import { assembleRules } from '../scripts/rules.mjs';
import { ruleCorpus, judgeRule, unanswered } from '../scripts/rule-gate.mjs';
import { buildIndexes } from '../scripts/index.mjs';
import { splitNote } from '../scripts/brain-checks.mjs';
import { writeHandover, HANDOVER_FIELDS } from '../scripts/handover-write.mjs';
import { readTopic, heldTopics } from '../scripts/topic.mjs';
import { dataPath, dataRel, layoutOf, hasData, layoutRefusal, topicHome, topicWorkLabel } from '../scripts/layout.mjs';
import { hasTypeTriage, targetRepoDir, mainTargetRepo, targetRepos, targetProtected, targetBranch, contentWrite, contentWhere } from '../scripts/target.mjs';
import { oversized, maxBytes, materialyDir, sourceAddOp, sourceAddDirOps, resultAddOp, recordBigFileOp } from '../scripts/materialy.mjs';
import { hasDataIndex, sourcesFileRel, sourcesWith } from '../scripts/data-index.mjs';
import { workflowSkillNames, PROJECT_SKILLS_DIR, syncBrainSkills, deployedSkillName, PART_GUIDE } from '../scripts/skills-sync.mjs';
import { skillSources, PROJECT_KNOWLEDGE, domainRepos, knowledgeDirs, repoByName, sessionRepo, singleRepoOf, scopeSigns, nextRepoDecisionId, repoWrite, formatRepoWrite, heldRepoTopic, repoPublic, cloneDecisionIds } from '../scripts/repo-knowledge.mjs';
import { isInside, nowIso, escapeRe } from '../scripts/util.mjs';
import { fieldsOp } from '../scripts/topic-files.mjs';
import { originUrl, fastForwardCheckout } from '../scripts/own-clone.mjs';
import { NOTE_STATES, newNote, readNotes, similarNotes, appendedNote, statedNote, BOARD_CHANNEL, ALL, postProblem } from '../scripts/notes.mjs';
import { resultsActive, tmpOwner, readBindings, stalePages, resultsHome, writeRepoResults } from '../scripts/results.mjs';
import { uncitedDecisions, uncitedLine, boundSkills, boundLine, skillException, exceptionRefusal } from '../scripts/skill-decisions.mjs';
import { decisionCheckLine, judgeDecision, taskOnlyRefusal, validDecision } from '../scripts/decision-overlap.mjs';
import { judgeSkill, narrowRefusal, skillCheckLine, skillsIn, workflowSkills } from '../scripts/skill-overlap.mjs';
import { resolvedItemsLine, newDoneText } from '../scripts/item-overlap.mjs';
import { checkOn, CHECK_MS, CHECK_SCRIPT } from '../scripts/record-check.mjs';
import { noteConflicts } from '../scripts/conflicts.mjs';
import { saveLabels } from '../scripts/record-labels.mjs';
import { recallLog } from '../scripts/recall-log.mjs';
import { checkSkill, meaningDiff, workLayout, namesOwnScript, SKILL_DOC, skillDocs, withDocs, SKILL_BODY_CHARS, SKILL_DOC_CHARS } from '../scripts/skill-check.mjs';
import { skillTestGate } from '../scripts/skill-tests.mjs';
import { skillPlan, budgetLine, removedNote, coreRoomError, isTestFile, header as testHeader } from '../scripts/test-header.mjs';
import { scriptAbout, similarScriptsLine, SCRIPT_FILE, ABOUT_MIN } from '../scripts/skill-scripts.mjs';
import { unseenSkillCommits, recordSkillSave, UNSEEN_REASON } from '../scripts/skill-base.mjs';
import { personRedirect, requireOperatorRepo, operatorRepo, operatorProfile, readPeople, findPeople, newPerson, changePerson, shortIdProblem, proposedId } from '../scripts/people.mjs';
import { machineStores, machineRecords, targetStore, sameStore, checkDecisionRefs, replacedSuffix, decisionRefs, rewriteDecisionRefs, subjectMatch, saveHint, displayPath, refFiles, linkedRecordFiles, isTombstone, SUBJECT_TYPES, ID_LINE, lc } from '../scripts/stores.mjs';

// A list option given more than once is one list (report-d0e80285: the parser kept the last value and the items of the
// others were lost); --sed applies every expression in order (2026-11-12). Any other repeated option stops the call.
const LIST_OPTIONS = ['aliases', 'doc', 'enforced-by', 'relates-to', 'remove-doc', 'remove-script', 'script', 'sources', 'supersede', 'supersedes', 'unrelate'];
const HANDOVER_LISTS = ['done', 'done-replace', 'next', 'files', 'questions', 'tasks'];
const args = parseArgs(process.argv.slice(2), { repeat: { sed: true, ...Object.fromEntries(LIST_OPTIONS.map((k) => [k, ','])), ...Object.fromEntries(HANDOVER_LISTS.map((k) => [k, '; '])) }, words: { memory: 3, decision: 2, rule: 2, skill: 2, handover: 2, person: 2, move: 2, source: 2, share: 2, result: 2, note: 3 } });
// An option save does not know stops the call before anything is read or written (report-b733e1a4: it was ignored and
// the write ran with the rest; scripts/util.mjs unknownOptions).
{
  const unknown = unknownOptions(args, fileURLToPath(import.meta.url));
  if (unknown.length) fail(`save.mjs: unknown option ${unknown.map((k) => `--${k}`).join(', ')}; nothing written (usage: save.mjs ${args._[0] || '<category>'} --help)`);
}
const SEDS = optionValues(args, 'sed').filter((v) => typeof v === 'string');
const [category, ...rest] = args._;
const out = (s) => process.stdout.write(s + '\n');
const toPosixPath = (p) => String(p).replace(/\\/g, '/');


// Skill scripts (--script): node, shell or Python (agentic-flow-public#24: a procedure built on a Python script). The
// runner is printed with the deployed path; Python is `python` on Windows (python3 is the Store alias there), else python3.
const SKILL_SCRIPT = /^[a-z0-9][a-z0-9._-]*\.(mjs|js|sh|py)$/;
const SKILL_SCRIPT_TYPES = '.mjs | .js | .sh | .py';
// A .sh script with a bash shebang (arrays, [[ ]]) runs as bash: sh (dash) breaks it (Alice 2026-11-09).
// P-049: a script name says what the script does, in English. Each token of the basename (split on - _ .) is an English
// word (system word list, also with a trailing s/es/ed/ing stripped), short (1-3 chars) or with a digit, a built-in tech
// term, or a word of the skill text (product names; the script file names are removed from that text first).
// Machines without a word list (macOS, Windows) skip the token check: only the SKILL_SCRIPT charset check applies there.
const TECH_TERMS = new Set(['api', 'cli', 'json', 'csv', 'ftp', 'sftp', 'ssh', 'dns', 'url', 'http', 'https', 'npm', 'git', 'github', 'cloudflare', 'wrangler', 't3', 'mcp', 'repo', 'config', 'sync', 'env', 'auth', 'dev', 'prod', 'src', 'tmp', 'yaml', 'html', 'css', 'sql', 'regex', 'stdin', 'stdout', 'webhook', 'oauth', 'ssl', 'tls', 'cron', 'docker', 'lint', 'init', 'async', 'unix', 'linux', 'macos', 'xml', 'pdf', 'png', 'jpg', 'svg', 'utf']);
let wordListCache;
function wordList() {
  if (wordListCache !== undefined) return wordListCache;
  try { wordListCache = new Set(fs.readFileSync('/usr/share/dict/words', 'utf8').split('\n').map((w) => w.trim().toLowerCase()).filter(Boolean)); } catch { wordListCache = null; }
  return wordListCache;
}
// Returns the tokens of the script name that are not English (empty = fine, or no word list on this machine).
export function nonEnglishScriptTokens(base, skillText = '', scriptNames = [base], words = wordList()) {
  if (!words) return [];
  let text = String(skillText);
  // Script names with and without the extension do not count, nor paths (skill folder names are often Slovak:
  // dev-nahlad-tunel/nahlad.sh passed on its own folder name, 2026-11-11).
  for (const n of new Set([base, ...scriptNames])) text = text.split(n).join(' ').split(n.replace(/\.[^.]+$/, '')).join(' ');
  text = text.replace(/[^\s`'"()]*\/[^\s`'"()]*/g, ' ');
  // Only a capitalized word (a proper name: Cloudflare, Beszel; also in camel case: VirginiaShop) or an upper-case
  // identifier part (ZENTRA_KEY) of the text counts, not Slovak prose without diacritics.
  const capitalized = text.match(/(?<![\p{L}\d])(?:\p{Lu}[a-z0-9]+)+(?![\p{L}\d])/gu) || [];
  const upper = text.match(/(?<![\p{L}\d])[A-Z][A-Z0-9]{3,}(?![\p{Ll}])/gu) || [];
  const inText = new Set([...capitalized, ...upper].map((w) => w.toLowerCase()));
  const known = (t) => words.has(t) || TECH_TERMS.has(t) || inText.has(t) || (t.startsWith('re') && t.length > 5 && words.has(t.slice(2)));
  const stem = base.replace(/\.[^.]+$/, '').toLowerCase();
  return stem.split(/[-_.]+/).filter(Boolean).filter((t) => {
    if (t.length <= 3 || /\d/.test(t)) return false;
    if (known(t)) return false;
    for (const suf of ['s', 'es', 'ed', 'ing']) if (t.endsWith(suf) && t.length > suf.length + 1 && known(t.slice(0, -suf.length))) return false;
    return true;
  });
}
function checkScriptName(src, base, skillText, scriptNames, flag = '--script') {
  const bad = nonEnglishScriptTokens(base, skillText, scriptNames);
  if (bad.length) fail(`${flag} ${src}: the name must be English; not English: ${bad.join(', ')}. Name the action and its target, e.g. \`deploy-cloudflare.sh\`, not \`nasad-produkciu.sh\` or \`deploy-production.sh\`. A proper name (product, supplier, service) passes when the skill text names it with a capital letter, e.g. \`Cloudflare\`. A saved script with such a name (also in a fix): save it under the English name, drop the old one in the same call (--remove-script <old name>) and change its calls in the text (--sed) (P-049)`);
}

/**
 * One --script file of a skill, checked (name, size): { base, content, about }. `about` (what the script does, its first
 * comment) is asked only of a script the skill does not hold yet (`heldFile(base)`: its path in the store), else null: find
 * shows that line, so the next agent finds the script instead of writing a second one (scripts/skill-scripts.mjs).
 */
function skillScriptFile(src, skillText, scriptFiles, heldFile, doc = false, open = []) {
  const file = path.resolve(src);
  const base = path.basename(file);
  const flag = doc ? '--doc' : '--script';
  // A text file of the skill (--doc, scripts/skill-check.mjs SKILL_DOC): its size is the budget of the skill check.
  if (doc && !SKILL_DOC.test(base)) fail(`--doc ${src}: a text file of a skill is <lowercase-english-name>.md (P-049); SKILL.md itself goes with --content`);
  if (!doc && !SKILL_SCRIPT.test(base)) fail(`--script ${src}: name must be lowercase english, ${SKILL_SCRIPT_TYPES} (P-049)${/\.md$/i.test(base) ? '; a text file read on demand goes with --doc' : ''}`);
  // The user of the skill names an open file by its input (a supplier): a name the text of the skill need not hold.
  if (!isOpenFile(open, base)) checkScriptName(src, base, skillText, scriptFiles, flag);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) fail(`${flag} ${src}: file not found`);
  if (!doc && fs.statSync(file).size > 64 * 1024) fail(`--script ${src}: over 64 KB; a skill script stays small`);
  const content = fs.readFileSync(file, 'utf8');
  let about = null;
  if (SCRIPT_FILE.test(base) && !isTestFile(base, content) && !fs.existsSync(heldFile(base))) {
    about = scriptAbout(content);
    if (about.length < ABOUT_MIN) fail(`--script ${src}: a new script starts with a comment that says what it does and when to use it (one sentence, at least ${ABOUT_MIN} chars, after the shebang; find.mjs shows it), e.g. "// Kontrola presmerovaní z CSV proti živému webu: cieľ odpovedá 200, žiadna reťaz."; nothing saved`);
  }
  return { base, content, about };
}

export function scriptRunner(base, platform = process.platform, content = '') {
  if (base.endsWith('.sh')) return /^#!.*\bbash\b/.test(String(content).split('\n', 1)[0]) ? 'bash' : 'sh';
  if (base.endsWith('.py')) return platform === 'win32' ? 'python' : 'python3';
  return 'node';
}

/**
 * Deploy the saved skill into the project now (skills-sync, as at session start): the path printed by
 * "script runs as" exists right after the save, not only at the next session (Bob 2026-11-08: only SKILL.md was there).
 * Returns null when deployed, else the reason.
 */
function deploySkills(ctx) {
  if (!ctx.brainDir || !ctx.projectDir) return 'no brain or project';
  // A copy the sync could not update is said, never "deployed" (report-a297087e).
  try { return syncBrainSkills({ projectDir: ctx.projectDir, brainDir: ctx.brainDir, repoSources: skillSources(ctx), domainBrainDir: ctx.layers?.projectBrain ? ctx.layers.domainBrain : null }).inUse.join('; ') || null; }
  catch (err) { return err.message; }
}

/**
 * Scripts of a repo skill save whose deployed copy is not the saved text: the save never says "deployed" then
 * (report-bc2dbc9b: the copy came from an older topic worktree; report-a297087e: a refused rename). Line ends are
 * compared without CR (a checkout with autocrlf).
 */
function staleScripts(projectDir, name, ops, bases) {
  const lf = (t) => (t === null ? null : String(t).replace(/\r\n/g, '\n'));
  const saved = new Map(ops.filter((o) => !o.remove).map((o) => [path.posix.basename(o.path), o.content]));
  const stale = bases.filter((b) => saved.has(b) && lf(readText(path.join(projectDir, PROJECT_SKILLS_DIR, name, b), null)) !== lf(saved.get(b)));
  return stale.length ? `the deployed ${stale.join(', ')} is not the saved one` : null;
}

function finish(ctx, res, paths) {
  out(formatWriteResult(res, paths));
  const idx = buildIndexes(ctx.brainDir, ctx.policy);
  for (const w of idx.warnings) out(`limit: ${w}`);
  // P-022: the agent keeps its own rules within the limit; nobody else hands it the task (operator 2026-11-01).
  const rules = assembleRules({ brainDir: ctx.brainDir, policy: ctx.policy, layers: ctx.layers });
  if (rules.overLimit.length) out(`limit: ${rules.overLimit.join('; ')}: condense your project rules after the current unit of work (skill workflow:consolidate; mandated by the workflow, not out of scope, P-002): merge overlapping ones, shorten wording, remove those a core principle covers (save rule <name> --remove --reason "superseded by P-XXX"), P-022`);
}

/**
 * Repo target of a save (D-0002, P-007 step 4): `--repo <name>` writes into `<repo>/agentic/`, bare `--repo` into the
 * session repo. Returns the repo name or null (brain).
 */
/** Memory types that never belong to one repo (D-0002 boundary: operator, people). */
const BRAIN_ONLY_TYPES = ['operator', 'person'];

function repoTarget(ctx) {
  if (args.repo === undefined) return null;
  if (args.brain !== undefined) fail('--repo and --brain exclude each other');
  const name = args.repo === true ? sessionRepo(ctx) : String(args.repo);
  if (!name) fail('--repo without a name: this session has no repo of its own (it runs in the brain); name it: --repo <name>');
  repoByName(ctx.domain, name, ctx.brainDir);
  return name;
}

/**
 * Repo a NEW record goes into when the command names no store (operator 2026-12-07: the brain of
 * a domain held 29 decisions and its repo one, because --repo was a thing to remember): the one repo the held topic
 * works in, else the repo of the session. `--brain "<why>"` sends the record to the brain of the domain. Null (brain)
 * where the repo cannot hold it or is not the only subject: a session in the brain, a topic that works in several repos,
 * a repo public on GitHub (its knowledge would be pushed publicly), a repo without origin (save pushes, spec 4.1) and a
 * protected target branch (the record would wait on topic/<topic>--obsah for a human, unseen by the other threads).
 * A record that exists stays in its store, and a decision that replaces brain decisions is saved beside them.
 */
function projectRepo(ctx) {
  if (args.repo !== undefined || args.brain !== undefined || !ctx.domain) return null;
  const held = heldTopics(ctx.brainDir, ctx.thread).find((t) => t.kind !== 'main');
  const own = held ? targetRepos(ctx, held) : null;
  const named = own?.from === 'topic' || own?.from === 'project';
  if (named && own.list.length > 1) return null;
  const name = named ? own.list[0] : sessionRepo(ctx);
  const repo = name && domainRepos(ctx.domain, ctx.brainDir).find((r) => sameName(r.name, name));
  if (!repo || repoPublic(repo.dir) || targetProtected(repo.dir) || !originUrl(repo.dir)) return null;
  return name;
}
/** The line a save into the default repo prints: where the record went and when the brain is its place. */
const projectRepoNote = (repo) => `store: repo ${repo} (the project this thread works on; knowledge that other projects of the domain need to act on, or about people or the environment: --brain "<why>")`;
/** The question that decides the store of a record (skill save, "Projekt alebo brain"). */
const SCOPE_QUESTION = 'would a thread in another project of the domain make a mistake without it?';

/**
 * The default store of a NEW record of kind `kind` (operator 2026-12-08: the default is the repo for every kind, and it
 * must not send knowledge of the domain into one project). `repo`: projectRepo(ctx). The agent decides the scope; code
 * stops the default where it sees that the decision is open (scopeSigns of the texts of the record) and the command
 * then names the store: --brain "<why>" or --repo. `strict` (skill: only the sessions of its store deploy it, so a
 * general skill in a repo is lost for the other projects): the default also needs a sign that the record is of the
 * project. Returns `repo`, or null without one.
 */
function newRecordRepo(ctx, repo, kind, texts, { strict = false } = {}) {
  if (!repo) return null;
  const { general, own, alone } = scopeSigns(ctx.domain, ctx.brainDir, repo, texts);
  const open = general || (strict && !own && !alone ? `nothing in it names repo ${repo} or a file of it` : null);
  if (open) fail(`store of the new ${kind} is not decided: this thread works in repo ${repo}, but ${open}. Decide: ${SCOPE_QUESTION} Yes: --brain "<who needs it and why>". No, it is knowledge of one repo alone: --repo [<that repo>] (bare: ${repo}). Nothing was written.`);
  out(projectRepoNote(repo));
  return repo;
}

/**
 * Brain is for knowledge of the persona, the operator, people, the environment and of several repos; one repo's own
 * knowledge goes into that repo. Code checks only what it can decide: a `project-<repo>` key is refused in brain, a
 * record whose references all point into one repo gets a note (the agent decides). `--brain "<why>"` keeps it in brain.
 */
function brainGuard(ctx, key, refs = []) {
  if (!ctx.domain) return;
  const why = typeof args.brain === 'string' ? args.brain.trim() : '';
  if (args.brain !== undefined && why.length < 10) fail('--brain needs the reason why this repo knowledge stays in brain (at least 10 characters)');
  if (why) return;
  const all = domainRepos(ctx.domain, ctx.brainDir);
  // The key is normalized (keys.mjs), so the repo name is compared normalized too (web_A is project-web-a).
  const repos = all.filter((r) => !repoPublic(r.dir)).map((r) => ({ name: r.name, key: normalizeKey(r.name) })).sort((a, b) => b.key.length - a.key.length);
  const own = repos.find((r) => key === `project-${r.key}` || String(key).startsWith(`project-${r.key}-`))?.name;
  if (own) fail(`${key} describes repo ${own}: its knowledge belongs to ${repoHome(ctx, own)}/ (add --repo ${own}); only when it is not knowledge of that repo alone: --brain "<why>" (D-0002, P-007)`);
  const one = singleRepoOf(ctx.domain, ctx.brainDir, refs);
  if (one && !all.some((r) => r.name === one && repoPublic(r.dir))) out(`note: looks like repo ${one} (every reference points into it): knowledge of that repo alone is saved with --repo ${one}; knowledge of several repos, people or the environment stays in brain (P-007)`);
}

/** Path of a record inside `<repo>/agentic/` from its brain-relative path, or null when it lies elsewhere. */
function knowledgeRel(ctx, recPath) {
  const abs = path.resolve(ctx.brainDir, recPath);
  // Layout 2: the knowledge root is the repo (or its topic worktree) itself; the path relative to it.
  const roots = domainRepos(ctx.domain, ctx.brainDir).flatMap((r) => knowledgeDirs(ctx.domain, r.name))
    .filter((k) => layoutOf(k.dir).projectKnowledge === '' && isInside(k.dir, abs)).sort((a, b) => b.dir.length - a.dir.length);
  if (roots.length) return toPosixPath(path.relative(roots[0].dir, abs));
  const parts = toPosixPath(path.relative(ctx.domain.root, abs)).split('/');
  const i = parts.indexOf(PROJECT_KNOWLEDGE);
  return i === -1 ? null : parts.slice(i + 1).join('/');
}

/** Root a record path is relative to: the knowledge folder of the repo (`<repo>/agentic/`), or the brain. */
const recordRoot = (ctx, repo) => (repo ? dataPath(path.join(ctx.domain.root, repo), 'projectKnowledge') : ctx.brainDir);
/** How a message names the knowledge of a repo: `<repo>/agentic` (layout 1), `<repo>` (layout 2: the repo root). */
const repoHome = (ctx, repo) => [repo, dataRel(path.join(ctx.domain.root, repo), 'projectKnowledge')].filter(Boolean).join('/');
/** Regex source of a literal path part (the map in layout.mjs). */
/** Owner folder of the agent's skills inside skills/ (P-032): an owner name, not a data folder of the map. */
const AGENTIC_OWNER = 'agentic';

/** Same key elsewhere (brain or another repo, or a topic worktree the thread does not hold) is refused: one record per key (P-031). */
function otherHome(ctx, matches, repo) {
  const held = repo ? heldRepoTopic(ctx, repo)?.topic || null : null;
  return matches.find((m) => (repo ? m.repo !== repo || (m.topic && m.topic !== held) : !!m.repo));
}

/**
 * --content through an alias of another record: the alias has no file of its own (consolidate keeps the keys of merged
 * records as aliases and sections), so the agent built the body from nothing and the write replaced the whole merged
 * record; 7 sections were gone without a word (report-1e9cea1e, 2026-12-14). The whole body is written by the record's own
 * key; an empty record and a links-only edit through the alias pass.
 */
function aliasGuard(key, hit, existing) {
  if (hit.key === key || !existing.body.trim()) return;
  const sections = [...existing.body.matchAll(/^##\s+(.+?)\s*$/gm)].map((m) => m[1]);
  const at = hit.key.indexOf('-');
  const part = sections.includes(key) ? `, its section ## ${key}` : '';
  fail(`${key} is an alias of ${hit.key} (${hit.path}${sections.length ? `, ${sections.length} section(s)${part}` : ''}); --content replaces the whole body of ${hit.key}, nothing saved. Read ${hit.path}, change it there and save the whole body by the record's own key: save.mjs memory ${hit.key.slice(0, at)} ${hit.key.slice(at + 1)} --content "<the whole body>"`);
}

function saveMemory(ctx) {
  const [type, ...nameParts] = rest;
  const name = nameParts.join(' ');
  if (!type || !name) fail(`usage: save.mjs memory <type> <name> --content "..." | --remove --reason "..." (types: ${KEY_TYPES.join(', ')})`);
  if (args.remove) return removeMemory(ctx, type, name);
  // spec 4.3, 11.4: a person or the operator is written to osoby/ of the operator repo; memory keeps them for reading only.
  if (BRAIN_ONLY_TYPES.includes(type)) fail(personRedirect(type, name));
  // --relates-to or --unrelate alone changes the links of an existing record; body, origin and sources stay (D-0029:
  // the fix consolidate prints must not make the agent retype the content).
  const linksOnly = args.content === undefined && (args['relates-to'] !== undefined || args.unrelate !== undefined);
  if (args.content === undefined && !linksOnly) fail('--content required');
  const exception = skillException(args.content);
  if (exception) fail(exceptionRefusal('memory', exception));
  const key = makeKey(type, name);
  if (args.origin !== undefined && !['operator', 'derived', 'observed'].includes(args.origin)) fail('origin must be operator | derived | observed (P-009)');
  const matches = find(ctx.brainDir, key, ctx.domain).filter((m) => m.kind === 'memory');
  const byAlias = matches.length ? matches : find(ctx.brainDir, name, ctx.domain).filter((m) => m.kind === 'memory' && m.key.startsWith(type + '-'));
  // A new record of a project goes into the repo of that project (projectRepo); service, tool and environment records
  // are shared by the projects of a domain and stay in brain.
  const byDefault = !byAlias.length && type === 'project' ? newRecordRepo(ctx, projectRepo(ctx), 'project record', [name, args.content, args.summary, ...asList(args['relates-to']), ...asList(args.sources)]) : null;
  // A record that exists is rewritten where it is: no store option is needed for it.
  const repo = repoTarget(ctx) || byDefault || (args.brain === undefined && byAlias[0]?.repo) || null;
  if (!repo) brainGuard(ctx, key, [...asList(args['relates-to']), ...asList(args.sources)]);
  const elsewhere = otherHome(ctx, byAlias, repo);
  if (elsewhere) fail(`${elsewhere.key} already exists in ${elsewhere.repo ? `repo ${elsewhere.repo}${elsewhere.topic ? ` (topic ${elsewhere.topic})` : ''}` : 'brain'}: ${elsewhere.path}; one record per key (P-031): ${elsewhere.repo ? `save it with --repo ${elsewhere.repo}` : repo ? `move it: save.mjs move ${elsewhere.path} --repo ${repo}` : ''}`);
  const target = targetStore(ctx, repo);
  const refs = checkDecisionRefs(ctx, target, [args.content, args.summary, ...asList(args['relates-to'])]);
  if (refs) fail(refs);
  // One subject, one record on the machine (D-0028): a new project, service, person or tool record is refused when
  // another store already has its key, name or alias. operator and environment records belong to each brain.
  if (!byAlias.length && SUBJECT_TYPES.includes(type) && !args.new) {
    const names = [name, ...asList(args.aliases)];
    const hit = machineRecords(ctx).filter((r) => !sameStore(r.storeOf, target)).map((r) => ({ r, how: subjectMatch(r, { key, names }) })).find((x) => x.how);
    if (hit) fail(`${key}: this subject already has a record in store ${hit.r.storeOf.name} (${hit.how}): ${displayPath(hit.r)}; one subject has one record: write into that record (${saveHint(ctx, hit.r)}), or pass --new when it is another subject`);
  }
  let rel = dataRel(recordRoot(ctx, repo), 'memory', `${key}.md`);
  let existing = null;
  let by = null;
  if (byAlias.length) {
    rel = repo ? knowledgeRel(ctx, byAlias[0].path) : byAlias[0].path;
    existing = parseFrontmatter(readText(path.resolve(ctx.brainDir, byAlias[0].path), ''));
    if (!linksOnly) aliasGuard(key, byAlias[0], existing);
    // Author = who added the file (scripts/authors.mjs): a shared record is overwritten and the output names its author.
    // (Operator and person records are no memory type any more, spec 4.3: refused above.)
    by = repo ? null : foreignAuthor(recordAuthors(ctx.brainDir, { paths: [rel] }), rel);
  } else {
    const similar = findSimilar(ctx.brainDir, key, ctx.domain);
    if (similar.length && !args.new) {
      fail(`similar key exists (P-031): ${similar.map((s) => `${s.key} (${s.path})`).join(', ')}\nchoose explicitly: reuse the existing name, or pass --new to create ${key}`);
    }
  }
  // A rewrite without --origin keeps the origin of the record, and without --sources its sources: the default 'operator'
  // turned an observed record into an operator one and dropped its sources without a word (report-b1cf6b3c).
  const origin = args.origin || existing?.data.origin || 'operator';
  let sources = args.sources !== undefined || origin === 'operator' ? asList(args.sources) : asList(existing?.data.sources);
  if (!linksOnly && origin === 'derived' && !sources.length) fail('derived record needs --sources f1,f2 (P-009)');
  // An operator record is what the operator said: it has no source to check, and --sources was dropped silently (D-0036).
  if (!linksOnly && origin === 'operator' && sources.length) fail('--sources belong to a derived or observed record (what it was derived from or checked against); an operator record has none (D-0036)');
  // An alias names one subject: it must not be the key, name or alias of another record in any store (D-0028). The
  // operator or environment record of the same key in another brain is the same subject kept per brain, no clash.
  const selfKey = existing?.data.key || key;
  const self = (r) => r.key === selfKey && (sameStore(r.storeOf, target) || !SUBJECT_TYPES.includes(type));
  for (const alias of asList(args.aliases)) {
    const clash = machineRecords(ctx).find((r) => r.kind === 'memory' && !self(r) && [r.key, r.data?.name, ...r.aliases].filter((v) => v !== undefined && v !== null).map(lc).includes(lc(alias)));
    if (clash) fail(`--aliases ${alias}: already the key, name or alias of ${clash.key} in store ${clash.storeOf.name}: ${displayPath(clash)}; an alias names one subject only, nothing saved`);
  }
  // --relates-to adds to the links a record has; --unrelate drops a link that no longer holds (a decision of another
  // store named bare, a removed record): a rewrite alone kept it and consolidate kept reporting it (D-0028).
  const linked = asList(existing?.data.relates_to);
  const unrelate = asList(args.unrelate);
  const absent = unrelate.filter((v) => !linked.includes(v));
  if (absent.length) fail(`--unrelate ${absent.join(', ')}: not in relates_to of ${existing?.data.key || key} (${linked.join(', ') || 'empty'}), nothing saved`);
  if (linksOnly) {
    if (!existing) fail(`${key} does not exist: --relates-to or --unrelate without --content changes the links of an existing record; give --content`);
    if (args.origin !== undefined || args.sources !== undefined || args.summary !== undefined || args.aliases !== undefined) fail('--relates-to or --unrelate without --content changes only the links: give --content to change origin, sources, summary or aliases');
    sources = asList(existing.data.sources);
  }
  // A new link must resolve (D-0029); links the record already has are reported, and the agent drops them with --unrelate.
  const added = asList(args['relates-to']).filter((v) => !linked.includes(v));
  const badLinks = checkLinks(ctx, target, added);
  if (badLinks) fail(badLinks);
  // A new source must last (D-0036); sources the record already has are named, like old links.
  const hadSources = asList(existing?.data.sources);
  const badSources = linksOnly ? null : checkSources(ctx, target, sources.filter((s) => !hadSources.includes(s)));
  if (badSources) fail(badSources);
  const oldBadSources = linksOnly ? [] : sourceProblems(ctx, target, sources.filter((s) => hadSources.includes(s)));
  const kept = linked.filter((v) => !unrelate.includes(v));
  const oldBad = linkProblems(ctx, target, kept);
  // --moved-to: this record only points to the record that holds its subject now (isTombstone); the target must resolve.
  const movedTo = args['moved-to'] === undefined ? (linksOnly ? existing.data.moved_to : undefined) : String(args['moved-to']).trim();
  if (args['moved-to'] !== undefined) {
    if (args['moved-to'] === true || !movedTo || movedTo === (existing?.data.key || key)) fail('--moved-to needs the key of another record, the one that holds the subject now; nothing saved');
    const unresolved = movedToProblem(ctx, target, movedTo, linksOnly ? existing.body : String(args.content));
    if (unresolved) fail(`--moved-to: ${unresolved}; nothing saved`);
  }
  const data = {
    key: existing?.data.key || key,
    type,
    name: existing?.data.name || name,
    origin,
    aliases: [...new Set([...(asList(existing?.data.aliases)), ...asList(args.aliases)])],
    relates_to: [...new Set([...linked, ...asList(args['relates-to'])])].filter((v) => !unrelate.includes(v)),
    summary: args.summary || existing?.data.summary || undefined,
    moved_to: movedTo || undefined,
    created: existing?.data.created || today(),
    updated: today(),
  };
  if (origin === 'derived') {
    data.sources = sources;
    // Sources of a repo record are paths in that repo (D-0002), so consolidate checks them from any session. A links-only
    // edit keeps the fingerprint: the sources were not read again.
    data.fingerprint = linksOnly ? existing.data.fingerprint : fingerprint(repo ? path.join(ctx.domain.root, repo) : ctx.projectDir, sources);
  } else if (origin === 'observed' && sources.length) data.sources = sources; // where it was checked; no fingerprint (D-0036)
  const op = { path: rel, content: serializeFrontmatter(data, linksOnly ? existing.body : String(args.content)) };
  const notes = [
    oldBad.length ? `links of ${data.key} that resolve to nothing (drop or replace them: --unrelate x [--relates-to <key>]): ${oldBad.join('; ')}` : null,
    oldBadSources.length ? `sources of ${data.key} that do not last (replace them in --sources: a file in git, ${materialyDir(ctx.projectDir)}/<topic>/, D-NNNN, P-NNN or a URL): ${oldBadSources.join('; ')}` : null,
    existing && !linksOnly && args.origin === undefined && origin !== 'operator' ? `origin ${origin} kept${args.sources === undefined && sources.length ? ` with its sources (${sources.join(', ')})` : ''}; if the operator said the new content, save it again with --origin operator` : null,
  ].filter(Boolean);
  const note = notes.length ? `note: ${notes.join('; ')}` : null;
  const hint = () => { if (!linksOnly) itemsHint(ctx, `${name} ${args.content}`); };
  const docRel = repo ? toPosixPath(path.relative(ctx.brainDir, path.join(recordRoot(ctx, repo), rel))) : rel;
  const checked = linksOnly ? () => {} : checkRecord(ctx, { kind: 'memory', rel: docRel, content: op.content, before: existing ? readText(path.resolve(ctx.brainDir, byAlias[0].path), '') : null, brainStore: !repo });
  if (repo) { out(formatRepoWrite(repoWrite(ctx, repo, { ops: [op], message: `save memory ${data.key}` }))); if (note) out(note); checked(); hint(); return; }
  const res = brainWrite(ctx, { ops: [op], message: `save memory ${data.key}`, sync: 'background' });
  finish(ctx, res, [rel]);
  checked();
  if (by) out(`record by ${by}`);
  if (note) out(note);
  hint();
}

// Removal of a valid decision is an explicit operator order only (P-008); a replaced one is deleted by the write that
// replaces it. Not the shell (git rm), which the brain hook denies (report-526ff5ce, 2026-11-13).
const OPERATOR_REASON_RE = /^operator\b/i;

function removeDecision(ctx) {
  const id = String(args.remove === true ? rest[0] || '' : args.remove).trim();
  if (!/^([a-z0-9-]+\/)?D-\d{4}$/i.test(id)) fail('usage: save.mjs decision --remove D-XXXX [--repo [<repo>]] --reason "operator <YYYY-MM-DD>: <why>"');
  // The operator's answer in a dialog of this turn is the order (D-0011), as in done --topic (report-f52368f8).
  if (ctx.thread && isWakeTurn(ctx.brainDir, ctx.thread) && !dialogApprovedInTurn(ctx.brainDir, ctx.thread)) fail(`decisions cannot be removed in a turn started by a message, and the operator approved nothing in a dialog of it: ask the operator with AskUserQuestion (P-047, D-0011; ${ASK_MARK})`);
  if (!args.reason || !OPERATOR_REASON_RE.test(String(args.reason))) fail('--remove needs --reason "operator <YYYY-MM-DD>: <why>": a decision is removed only on an explicit operator order; otherwise replace it with --supersedes (P-008)');
  const repo = decisionStore(ctx, [id]);
  if (repo) {
    const key = decisionKey(repo, id);
    const old = decisionHit(ctx, repo, id);
    out(formatRepoWrite(repoWrite(ctx, repo, { ops: [{ path: knowledgeRel(ctx, old.path), remove: true }], message: `remove decision ${key}: ${args.reason}` })));
    return out(`decision ${repo}/${key} removed; references to it elsewhere stay as they are, and consolidate reports them as history (removed in <commit>), not as references that do not resolve`);
  }
  const key = id.toUpperCase();
  // Two decisions with one ID (two saves at once, decision-id-race): --path names the one to remove; the first match
  // would have removed either of them.
  const hits = readDecisions(ctx.brainDir).filter((d) => (d.id || d.key) === key);
  if (!hits.length) fail(`decision ${key} not found`);
  const want = typeof args.path === 'string' ? toPosixPath(args.path).replace(/^\.\//, '') : null;
  if (want && !hits.some((d) => toPosixPath(d.path) === want)) fail(`decision ${key} has no file ${want}; its files: ${hits.map((d) => d.path).join(', ')}`);
  if (!want && hits.length > 1) fail(`decision ${key} has ${hits.length} files (one ID, two decisions): name the one to remove with --path <file>: ${hits.map((d) => d.path).join(', ')}`);
  const old = want ? hits.find((d) => toPosixPath(d.path) === want) : hits[0];
  const res = brainWrite(ctx, { ops: [{ path: old.path, remove: true }], message: `remove decision ${key}: ${args.reason}`, env: { [DECISION_REMOVED_ENV]: old.path } });
  finish(ctx, res, [old.path]);
  out(`decision ${key} removed; references to it elsewhere (relates_to, supersedes, commit messages) stay as they are, and consolidate reports them as history (removed in <commit>), not as references that do not resolve`);
}

// An operator record with moved_to leaves without the operator, so the field needs facts: the target holds content (a
// memory record, a decision or a file git tracks; a principle or a URL is none) and the record itself only points there.
const TOMBSTONE_MAX = 200;
function movedToProblem(ctx, store, movedTo, body) {
  if (/^(P-\d{3}|https?:\/\/.*)$/i.test(movedTo)) return `${movedTo} holds no content of this record: name a memory record, a decision or a tracked file`;
  if (String(body).trim().length > TOMBSTONE_MAX) return `a record that moved only points (at most ${TOMBSTONE_MAX} characters of content): move the content to ${movedTo} first`;
  return linkProblem(ctx, store, movedTo);
}

// A memory record leaves through save only (P-013): a duplicate folded into its home record, a tombstone, a stale derived
// record. save had no way, and consolidate kept reporting them while the brain hook denies the shell (D-0028).
// A record of origin operator goes only on an explicit operator order (P-009); a tombstone holds no subject of its own.
function removeMemory(ctx, type, name) {
  const key = makeKey(type, name);
  if (ctx.thread && isWakeTurn(ctx.brainDir, ctx.thread) && !dialogApprovedInTurn(ctx.brainDir, ctx.thread)) fail(`memory records cannot be removed in a turn started by a message, and the operator approved nothing in a dialog of it: ask the operator with AskUserQuestion (P-047; ${ASK_MARK})`);
  if (!args.reason || args.reason === true) fail(`--remove needs --reason "<why>": nothing removed (${key})`);
  const repo = repoTarget(ctx);
  const held = repo ? heldRepoTopic(ctx, repo)?.topic || null : null;
  const same = find(ctx.brainDir, key, ctx.domain).filter((m) => m.kind === 'memory' && m.key === key);
  const hit = same.find((m) => (repo ? m.repo === repo && (!m.topic || m.topic === held) : !m.repo));
  if (!hit) {
    const other = same.find((m) => m.repo);
    fail(`memory ${key} not found in ${repo ? `repo ${repo}` : 'brain'}${other ? `; it is in repo ${other.repo}: add --repo ${other.repo}` : ''}`);
  }
  const abs = path.resolve(ctx.brainDir, hit.path);
  const { data, body } = parseFrontmatter(readText(abs, ''));
  // Checked again here: the target may be gone, and the body may have grown since the field was written.
  const tombstone = isTombstone(data) && !movedToProblem(ctx, targetStore(ctx, repo), String(data.moved_to).trim(), body);
  if (data.origin === 'operator' && !tombstone && !OPERATOR_REASON_RE.test(String(args.reason))) fail(`${key} is an operator record (origin: operator): it is removed only on an explicit operator order, --reason "operator <YYYY-MM-DD>: <why>"; otherwise rewrite it with save.mjs memory ${type} ${name} --content "..." (P-009)`);
  // Records that still name the key (relates_to, text) are listed for the agent to change; the record of the same key in
  // another store is that store's own record, not a reference.
  const word = new RegExp(`(^|[^a-z0-9-])${key}([^a-z0-9-]|$)`, 'i');
  const named = machineStores(ctx).flatMap((s) => refFiles(s)).filter((f) => path.resolve(f) !== abs && word.test(readText(f, '').replace(/^key:.*$/m, '')));
  const message = `remove memory ${key}: ${args.reason}`;
  if (repo) out(formatRepoWrite(repoWrite(ctx, repo, { ops: [{ path: knowledgeRel(ctx, hit.path), remove: true }], message })));
  else finish(ctx, brainWrite(ctx, { ops: [{ path: hit.path, remove: true }], message }), [hit.path]);
  out(`memory ${key} removed; ${named.length ? `still named in (change them with save): ${[...new Set(named.map(toPosixPath))].join(', ')}` : 'no other record names it'}`);
}

/**
 * Links of a decision (D-0029): --relink D-XXXX with --relates-to adds, --unrelate drops; the choice and its body stay
 * (a wrong link is no new choice, so no --supersedes). A decision keeps at least one link (P-008).
 */
function relinkDecision(ctx) {
  const id = String(args.relink === true ? rest[0] || '' : args.relink).trim();
  if (!/^([a-z0-9-]+\/)?D-\d{4}$/i.test(id) || (args['relates-to'] === undefined && args.unrelate === undefined)) fail('usage: save.mjs decision --relink D-XXXX [--repo [<repo>]] (--relates-to x,y | --unrelate x,y)');
  const repo = decisionStore(ctx, [id]);
  const target = targetStore(ctx, repo);
  const key = decisionKey(repo, id);
  const hit = decisionHit(ctx, repo, id);
  const parsed = parseFrontmatter(readText(path.resolve(ctx.brainDir, hit.path), ''));
  const linked = asList(parsed.data.relates_to);
  const unrelate = asList(args.unrelate);
  const absent = unrelate.filter((v) => !linked.includes(v));
  if (absent.length) fail(`--unrelate ${absent.join(', ')}: not in relates_to of ${key} (${linked.join(', ') || 'empty'}), nothing saved`);
  const added = asList(args['relates-to']).filter((v) => !linked.includes(v));
  const refs = checkDecisionRefs(ctx, target, added);
  if (refs) fail(refs);
  const bad = checkLinks(ctx, target, added);
  if (bad) fail(bad);
  const relates = [...new Set([...linked, ...added])].filter((v) => !unrelate.includes(v));
  if (!relates.length) fail(`decision ${key} keeps at least one link (P-008): add --relates-to <key|D-NNNN|P-NNN|file> with the --unrelate`);
  const op = { path: repo ? knowledgeRel(ctx, hit.path) : hit.path, content: serializeFrontmatter({ ...parsed.data, relates_to: relates, updated: today() }, parsed.body) };
  const message = `relink decision ${key}`;
  if (repo) out(formatRepoWrite(repoWrite(ctx, repo, { ops: [op], message })));
  else finish(ctx, brainWrite(ctx, { ops: [op], message }), [hit.path]);
  out(`decision ${repo ? `${repo}/` : ''}${key} relates_to: ${relates.join(', ')}`);
}

/** ID of a decision inside its store: `<repo>/D-0001` and `d-0001` are D-0001. */
const decisionKey = (repo, id) => (repo ? String(id).replace(new RegExp(`^${repo}/`), '') : String(id)).toUpperCase();

/** The saved decision `id` of the store a save writes into (the brain, or with `repo` that repo), or null. */
function decisionMatch(ctx, repo, id) {
  const key = decisionKey(repo, id);
  if (!repo) return readDecisions(ctx.brainDir).find((d) => (d.id || d.key) === key) || null;
  const held = heldRepoTopic(ctx, repo)?.topic || null;
  return find(ctx.brainDir, key, ctx.domain).find((m) => m.kind === 'decision' && m.repo === repo && (!m.topic || m.topic === held)) || null;
}
/** decisionMatch, which fails when the store has no such decision. */
const decisionHit = (ctx, repo, id) => decisionMatch(ctx, repo, id) || fail(`decision ${id} not found${repo ? ` in repo ${repo}${behindNote(ctx, repo, id)}` : ''}`);
/** Why a decision origin holds is not found: the checkout could not follow (fastForwardCheckout says what blocks it). */
function behindNote(ctx, repo, id) {
  const { dir } = repoByName(ctx.domain, repo, ctx.brainDir);
  if (!cloneDecisionIds(dir).includes(decisionKey(repo, id))) return '';
  const note = fastForwardCheckout(dir, targetBranch(dir));
  return `: it is saved on origin, ${note || 'and the checkout is updated now: run the command again'}`;
}

/**
 * A bare D-NNNN that a replacing save takes from the brain, in a thread whose new records go into repo `own`
 * (projectRepo; null when the command names the store): fails before anything is written when that repo has the number
 * too. A thread of the repo replaced a decision of the operator in the brain it never meant (report-fcef98c4, 2026-12-10).
 */
function bareDecisionStore(ctx, own, ids) {
  const bare = ids.map((v) => String(v ?? '').trim().toUpperCase()).filter((v) => /^D-\d{4}$/.test(v));
  const both = own ? bare.filter((id) => decisionMatch(ctx, null, id) && decisionMatch(ctx, own, id)) : [];
  if (both.length) fail(`decision ${both.join(', ')}: the brain and repo ${own} both have this number, and a bare D-NNNN here means the brain. Name the store: --repo ${own} (the decision of the repo) or --brain "<why>" (the decision of the brain); nothing written`);
}
/** Store of the existing decisions `ids` a command changes: the named repo (--repo), else the brain once bareDecisionStore lets it. */
function decisionStore(ctx, ids) {
  const repo = repoTarget(ctx);
  if (!repo) bareDecisionStore(ctx, projectRepo(ctx), ids);
  return repo;
}

/**
 * A decision (its file as parsed) may be replaced by a decision of `origin`: fails when it is replaced already, or when a
 * decision of the agent would replace a decision of the operator (operator 2026-11-21: only the operator changes what he
 * decided). Called before a lock is taken (process.exit skips its release). Returns the parsed file.
 */
function replaceable(parsed, oldId, origin) {
  if (!validDecision(parsed.data)) fail(`decision ${oldId} is already ${parsed.data.status}; nothing written`);
  if (parsed.data.origin === 'operator' && origin === 'agent') fail(`decision ${oldId} is a decision of the operator: a decision of the agent (origin agent) does not replace it. The operator decided the new one: save it with --origin operator. He did not: ask him (P-059); nothing written`);
  return parsed;
}
// A replaced decision is deleted by the write that replaces it (operator 2026-11-30: what was replaced goes at once, no
// question to him); git keeps it and the successor names it in `supersedes`. A decision an older version only marked
// (status superseded-by) goes with the next such write of the brain.
const markedReplaced = (d) => /^superseded-by /.test(String(d.status || ''));
/** Decisions of the brain a write that replaces `ids` deletes: those and every one only marked as replaced. */
const replacedInBrain = (ctx, ids) => readDecisions(ctx.brainDir).filter((d) => ids.includes(d.id || d.key) || markedReplaced(d));
/** Another decision of the folder `dir` carries the number of the decision file `rel` (the name of a decision starts d-NNNN-). */
function numberTaken(dir, rel) {
  const own = path.posix.basename(toPosixPath(rel));
  const number = /^d-(\d+)/i.exec(own)?.[1];
  let files = [];
  try { files = fs.readdirSync(dir); } catch { return false; }
  return !!number && files.some((f) => f !== own && Number(/^d-(\d+)/i.exec(f)?.[1]) === Number(number));
}

/** brainWrite options of a commit that deletes the decisions `gone` (the brain hook lets only named files go). */
const replacedWrite = (gone) => (gone.length ? { env: { [DECISION_REMOVED_ENV]: gone.map((d) => d.path).join(',') } } : {});
const goneIds = (gone) => gone.map((d) => d.id || d.key);

/**
 * Ops that move the links (relates_to) of the records in `files` from the replaced decisions `gone` to their successor
 * `by`, in the same write as the replace (2026-12-21: after a replace 9 decisions linked the deleted one and were relinked
 * by hand). A link is no choice (relinkDecision), so an operator record is relinked too; references in a text stay, they
 * are history (refProblem). `skip`: the paths the write removes or writes. `name`: the store, for links written <name>/D-NNNN.
 */
function relinkOps(files, gone, by, { relOf, skip = [], name = null }) {
  const to = (l) => (gone.includes(l) ? by : name && gone.some((g) => l === `${name}/${g}`) ? `${name}/${by}` : l);
  return files.flatMap((f) => {
    const rel = relOf(f);
    if (skip.includes(rel)) return [];
    const parsed = parseFrontmatter(readText(f, ''));
    const links = asList(parsed.data.relates_to);
    if (!links.some((l) => to(l) !== l)) return [];
    return [{ path: rel, content: serializeFrontmatter({ ...parsed.data, relates_to: [...new Set(links.map(to))] }, parsed.body) }];
  });
}
const relinkedLine = (ops, by) => (ops.length ? `links moved to ${by}: ${ops.map((o) => o.path).join(', ')}` : null);

/**
 * An older decision the saved one replaces, marked after the save (save decision names the candidates only when it has
 * written the new one): save.mjs decision --supersede D-0001[,D-0002] --by D-0003 [--repo [<repo>]].
 */
function supersedeDecision(ctx) {
  const given = asList(args.supersede === true ? rest[0] : args.supersede);
  const repo = decisionStore(ctx, [...given, args.by]);
  const ids = [...new Set(given.map((v) => decisionKey(repo, v)))];
  const by = typeof args.by === 'string' ? decisionKey(repo, args.by) : '';
  if (!ids.length || !ids.every((v) => /^D-\d{4}$/.test(v)) || !/^D-\d{4}$/.test(by) || ids.includes(by)) fail('usage: save.mjs decision --supersede D-XXXX[,D-YYYY] --by D-ZZZZ [--repo [<repo>]]');
  const rel = (hit) => (repo ? knowledgeRel(ctx, hit.path) : hit.path);
  const parse = (hit) => parseFrontmatter(readText(path.resolve(ctx.brainDir, hit.path), ''));
  const next = decisionHit(ctx, repo, by);
  const nextParsed = parse(next);
  if (!validDecision(nextParsed.data)) fail(`decision ${by} is ${nextParsed.data.status}: a replaced decision replaces nothing; nothing written`);
  const named = ids.map((id) => { const hit = decisionHit(ctx, repo, id); replaceable(parse(hit), id, nextParsed.data.origin); return hit; });
  const gone = repo ? named : replacedInBrain(ctx, ids).filter((d) => (d.id || d.key) !== by);
  const ops = gone.map((hit) => ({ path: rel(hit), remove: true }));
  const all = [...new Set([...asList(nextParsed.data.supersedes), ...ids])];
  ops.push({ path: rel(next), content: serializeFrontmatter({ ...nextParsed.data, supersedes: all.length === 1 ? all[0] : all, updated: today() }, nextParsed.body) });
  const message = `supersede decision ${ids.join(', ')} by ${by}${replacedSuffix(goneIds(gone))}`;
  const store = targetStore(ctx, repo);
  const skip = ops.map((o) => toPosixPath(o.path));
  let relinked = [];
  if (repo) out(formatRepoWrite(repoWrite(ctx, repo, { ops, message, rewrite: (kdir) => (relinked = relinkOps(linkedRecordFiles(kdir), ids, by, { relOf: (f) => relPosix(kdir, f), skip, name: repo })) })));
  else {
    relinked = relinkOps(linkedRecordFiles(ctx.brainDir), ids, by, { relOf: (f) => relPosix(ctx.brainDir, f), skip, name: store.name });
    finish(ctx, brainWrite(ctx, { ops: [...ops, ...relinked], message, ...replacedWrite(gone) }), [...ops, ...relinked].map((o) => o.path));
  }
  out(`decision ${ids.join(', ')}: replaced by ${by} and deleted (git keeps it)`);
  const moved = relinkedLine(relinked, by);
  if (moved) out(moved);
}

/** The open items of the handovers this write may resolve (scripts/item-overlap.mjs); never fails the save. */
function itemsHint(ctx, text, skip = null) {
  try { const line = resolvedItemsLine(ctx, text, { skip }); if (line) out(line); } catch { /* a hint never fails the save */ }
}

const RECORD_DIRS = /(^|\/)(memory|decisions|rules|skills)\//;
const quoteOf = (f) => `"${f.quote.length > 240 ? `${f.quote.slice(0, 240)}…` : f.quote}"`;
const CHECK_STEP = 'settle each one now (P-008, P-010): what no longer holds is changed by the script that owns it (save.mjs memory, rule or skill; a decision: save.mjs decision --supersede <old> --by <new>); a decision of the operator or a skill with an approver changes only on their word, so name the conflict in the reply in one sentence; is the new record the wrong one, save it again; a repeat: one thing has one record, keep one. Until one of the two records changes, find and consolidate show it as an open conflict';

/**
 * The check of a record after its write (policy recall.check, scripts/record-check.mjs): which valid records the new
 * text contradicts or repeats, and its labels. Called before the write, it returns after(rel), which runs the check
 * outside the brain lock (up to CHECK_MS), compares a record another thread wrote meanwhile too (HEAD moved), prints the
 * findings and keeps them as open conflicts and the labels. Nothing is refused (P-076); a check that fails prints so.
 * `rel`: the path of the record relative to the brain (a new decision has none before its number: after() gets it).
 */
function checkRecord(ctx, { kind, rel, content, labelContent = null, before = null, skip = [], brainStore = true }) {
  if (!checkOn(ctx.policy) || !ctx.brainDir) return () => {};
  const head = brainStore ? git(['rev-parse', 'HEAD'], { cwd: ctx.brainDir }).stdout : null;
  const run = (extra = {}) => {
    const res = spawnSync(process.execPath, [CHECK_SCRIPT], { input: JSON.stringify({ project: args.project, kind, rel, content, labelContent, before, skip, ...extra }), encoding: 'utf8', timeout: CHECK_MS + 5000, windowsHide: true, cwd: process.cwd() });
    try { return JSON.parse(res.stdout); } catch { return { error: res.error?.code === 'ETIMEDOUT' ? `no answer in ${CHECK_MS / 1000} s` : String(res.stderr || 'no answer').trim().split('\n')[0].slice(0, 200) }; }
  };
  // The own write in that diff: the record, its replaced decisions, the text files of its skill.
  const own = (f, finalRel) => f === rel || f === finalRel || skip.includes(f) || (kind === 'skill' && f.startsWith(`${path.posix.dirname(rel)}/`));
  // After the write: the record is committed before the model is asked, so a save cut off during the check loses nothing,
  // and the push in the background runs while the model reads.
  return (finalRel = rel) => {
    const res = run();
    // Two saves at once, or a sync of another machine during the check: what changed meanwhile is compared too (the
    // own write is in the diff too; it is the record itself).
    const changed = head && !res.error && !res.unchanged ? git(['diff', '--name-only', head, 'HEAD'], { cwd: ctx.brainDir }).stdout.split('\n').filter((f) => f && f.endsWith('.md') && RECORD_DIRS.test(f) && !own(f, finalRel)) : [];
    if (changed.length) {
      const again = run({ only: changed, full: true });
      if (!again.error) { res.findings.push(...again.findings); res.usd += again.usd || 0; }
    }
    try { recallLog(ctx.brainDir, { ev: 'check', kind, ms: res.ms, usd: res.usd, findings: res.findings?.length ?? null, error: res.error || null }); } catch { /* the log never fails the save */ }
    if (res.error) return out(`check: ${kind} saved without the comparison with the valid records (${res.error})`);
    if (res.unchanged) return;
    try {
      if (res.labels?.length) saveLabels(ctx.brainDir, { [res.labelKey]: res.labels });
      if (finalRel) noteConflicts(ctx.brainDir, finalRel, res.findings, { full: res.full || !before });
    } catch { /* derived data: the next check makes it again */ }
    if (!res.findings.length) return;
    const line = (f) => `- ${f.relation}: ${f.key} (${f.kind}${f.origin ? `, origin ${f.origin}` : ''}${f.store ? `, store ${f.store}` : ''}, ${f.path}): ${quoteOf(f)}${f.why ? `: ${f.why}` : ''}`;
    out([`check: the new ${kind} against the valid records (${res.findings.length}):`, ...res.findings.map(line), CHECK_STEP].join('\n'));
  };
}

/**
 * The judge on the new decision before its write (scripts/decision-overlap.mjs): refuses an order of the operator for one
 * piece of work, returns the function that names, after the write, the valid decisions of the store it contradicts or repeats.
 * An error of the check never fails the save.
 */
function checkNewDecision(ctx, repo, { origin, lasting }) {
  let judged;
  try {
    const store = repo ? targetStore(ctx, repo) : null;
    const decisions = repo ? machineRecords(ctx).filter((r) => r.kind === 'decision' && sameStore(r.storeOf, store)) : readDecisions(ctx.brainDir);
    const skip = asList(args.supersedes).map((v) => decisionKey(repo, v));
    const text = [rest.join(' '), args.what, args.alternatives, args.reason].filter((v) => typeof v === 'string').join(' ');
    // The check of the records (checkRecord) compares the decision with every valid record; the judge then asks only the scope.
    judged = judgeDecision(ctx, checkOn(ctx.policy) ? [] : decisions.filter((d) => !skip.includes(d.id)), { text }, { scope: origin === 'operator' && !lasting });
  } catch { return () => {}; }
  const refusal = taskOnlyRefusal(judged);
  if (refusal) fail(refusal);
  return (id) => { const line = decisionCheckLine(judged, id, { flags: repo ? ` --repo ${repo}` : '' }); if (line) out(line); };
}

/** Body of a decision record; `lasting`: the operator's words that it holds for later work too (--lasting). */
const decisionBody = (lasting) => `**Rozhodnuté:** ${args.what}\n\n**Zamietnuté alternatívy:** ${args.alternatives || '-'}\n\n**Dôvod:** ${args.reason}${lasting ? ` Platí natrvalo, slovami operátora: „${lasting}“.` : ''}\n`;

function saveDecision(ctx) {
  if (args.remove) return removeDecision(ctx);
  if (args.relink !== undefined) return relinkDecision(ctx);
  if (args.supersede !== undefined) return supersedeDecision(ctx);
  const title = rest.join(' ');
  if (!title) fail('usage: save.mjs decision "<title>" --what "..." --alternatives "..." --reason "..." --relates-to x,y');
  const relates = asList(args['relates-to']);
  if (!relates.length) fail('decision needs --relates-to (P-008, P-031)');
  if (!args.what || !args.reason) fail('decision needs --what and --reason (P-008)');
  // An exception from a skill is carried out in its turn and never saved (operator 2026-12-08, scripts/skill-decisions.mjs).
  const exception = skillException(`${title} ${args.what}`);
  if (exception) fail(exceptionRefusal('decision', exception));
  // A new decision goes into the repo of the project (projectRepo); one that replaces decisions is saved where they are:
  // `<repo>/D-0001` in that repo, a bare D-0001 in brain.
  const own = projectRepo(ctx);
  bareDecisionStore(ctx, own, asList(args.supersedes));
  const byDefault = own && asList(args.supersedes).every((v) => String(v).startsWith(`${own}/`)) ? newRecordRepo(ctx, own, 'decision', [title, args.what, args.alternatives, args.reason, ...relates]) : null;
  const repo = repoTarget(ctx) || byDefault;
  const refs = checkDecisionRefs(ctx, targetStore(ctx, repo), [title, args.what, args.alternatives, args.reason, ...relates, args.supersedes].map((v) => (typeof v === 'string' ? v : '')));
  if (refs) fail(refs);
  const badLinks = checkLinks(ctx, targetStore(ctx, repo), relates);
  if (badLinks) fail(badLinks);
  // Who decided and on what basis (D-0036): the origin was only free text in the body, so nobody could check or filter it.
  const origin = args.origin || 'operator';
  if (!['operator', 'agent'].includes(origin)) fail('decision origin must be operator | agent (who decided, D-0036)');
  const sources = asList(args.sources);
  const badSources = checkSources(ctx, targetStore(ctx, repo), sources);
  if (badSources) fail(badSources);
  const meta = { origin, sources: sources.length ? sources : undefined };
  const lasting = args.lasting === undefined ? null : String(args.lasting).trim();
  if (args.lasting === true || lasting === '') fail('--lasting needs the words of the operator that say the decision holds for later work too (P-008)');
  if (repo) return saveRepoDecision(ctx, repo, title, relates, meta, lasting);
  brainGuard(ctx, '', relates);
  const supers = [...new Set(asList(args.supersedes).map((v) => decisionKey(null, v)))];
  const parsedOld = (hit) => parseFrontmatter(readText(path.join(ctx.brainDir, hit.path), ''));
  for (const s of supers) replaceable(parsedOld(decisionHit(ctx, null, s)), s, origin);
  const nameOverlaps = checkNewDecision(ctx, null, { origin, lasting });
  const slug = normalizeKey(title).slice(0, 40);
  const checked = checkRecord(ctx, { kind: 'decision', rel: dataRel(ctx.brainDir, 'decisions', `(new)-${slug}.md`), content: serializeFrontmatter({ title }, decisionBody(lasting)), skip: replacedInBrain(ctx, supers).map((d) => d.path) });
  // The ID is assigned under the brain lock after a sync: two threads saving at once both got D-0033 when the ID was taken
  // before the lock (report-392ea415, 2026-11-13).
  // Several machines and operators on one brain (operator 2026-12-09): the number is free only by the state of origin. A
  // machine that could not take origin in (no connection, a conflict that waits for the operator) numbered from its old
  // state, and both decisions landed on origin under one ID (reproduced 2026-12-09). Such a save is refused; a number a
  // second machine took between this sync and this push is given up before anybody reads it (renumber below).
  let id; let rel; let refused = null; let relinked = [];
  const res = withBrainLock(ctx.brainDir, () => {
    const first = hasRemote(ctx.brainDir) ? brainSync(ctx.brainDir) : null;
    // No fail() here: process.exit skips the release of the lock.
    if (first && !first.pushed) { refused = first.conflict ? conflictText(first.conflict) : first.error; return null; }
    // Read again after the sync; checked above, before the lock.
    const gone = replacedInBrain(ctx, supers);
    // The topic this thread works on (frontmatter `topic`): the decision names the topic it was made in.
    const topic = heldTopics(ctx.brainDir, ctx.thread).find((t) => t.kind !== 'main')?.id;
    const record = () => {
      id = nextDecisionId(ctx.brainDir);
      rel = dataRel(ctx.brainDir, 'decisions', `${id.toLowerCase()}-${slug}.md`);
      const data = { key: id, id, title, status: 'valid', ...meta, relates_to: relates, aliases: asList(args.aliases), supersedes: supers.length > 1 ? supers : supers[0], ...(topic ? { topic } : {}), created: today() };
      return { path: rel, content: serializeFrontmatter(data, decisionBody(lasting)) };
    };
    const files = supers.length ? linkedRecordFiles(ctx.brainDir) : [];
    const links = (from, op) => relinkOps(files, from, id, { relOf: (f) => relPosix(ctx.brainDir, f), skip: [...gone.map((d) => d.path), op.path], name: path.basename(path.resolve(ctx.brainDir)) });
    let op = record();
    relinked = links(supers, op);
    let write = brainWrite(ctx, { ops: [...gone.map((old) => ({ path: old.path, remove: true })), op, ...relinked], message: `save decision ${id} ${slug}${replacedSuffix(goneIds(gone))}`, ...replacedWrite(gone) });
    for (let turn = 0; turn < 3 && numberTaken(dataPath(ctx.brainDir, 'decisions'), rel); turn++) {
      const was = { id, path: rel };
      op = record();
      // The links moved to the number given up follow the new one.
      relinked = relinked.length ? links([was.id], op) : [];
      write = brainWrite(ctx, { ops: [{ path: was.path, remove: true }, op, ...relinked], message: `save decision ${id} ${slug} (was ${was.id}: another machine took the number at the same time)`, ...replacedWrite([was]) });
    }
    return write;
  });
  if (refused) fail(`decision not saved: the brain could not be brought to the state of origin (${refused}), and the number of a decision is free only by that state (two machines would give one ID to two decisions). Settle the brain (node ${toPosixPath(ctx.pluginRoot)}/bin/brain.mjs sync), then save the decision again`);
  finish(ctx, res, [rel]);
  out(`decision ${id}: reference it in the commit message of the change it drives (P-008)`);
  const moved = relinkedLine(relinked, id);
  if (moved) out(moved);
  checked(rel);
  // Report 2026-11-17: a decision of one topic set the output of a skill another topic edited, and never reached it.
  try { const line = boundLine(id, boundSkills(ctx.brainDir, { id, title, body: `${args.what} ${args.reason || ''}` })); if (line) out(line); } catch { /* a hint never fails the save */ }
  itemsHint(ctx, `${title} ${args.what}`);
  nameOverlaps(id);
}

// The ID is assigned under the repo lock (repoWrite takes it again, re-entrant): two threads saving into one repo at once,
// from the checkout and a topic worktree, would both get the next ID (decision-id-race, 2026-11-13). Checks that fail()
// run before the lock: process.exit skips its release.
/** Decision of one repo: numbered within the repo over its main checkout and all topic worktrees (`<repo>/D-0001`). */
function saveRepoDecision(ctx, repo, title, relates, meta, lasting) {
  let old = null;
  if (args.supersedes) {
    const held = heldRepoTopic(ctx, repo)?.topic || null;
    old = find(ctx.brainDir, String(args.supersedes).replace(new RegExp(`^${repo}/`), ''), ctx.domain)
      .find((m) => m.kind === 'decision' && m.repo === repo && (!m.topic || m.topic === held));
    if (!old) fail(`decision ${args.supersedes} not found in repo ${repo}`);
    replaceable(parseFrontmatter(readText(path.resolve(ctx.brainDir, old.path), '')), decisionKey(repo, args.supersedes), meta.origin);
  }
  const nameOverlaps = checkNewDecision(ctx, repo, { origin: meta.origin, lasting });
  const checked = checkRecord(ctx, { kind: 'decision', rel: `${repo}/(new)`, content: serializeFrontmatter({ title }, decisionBody(lasting)), skip: old ? [old.path] : [], brainStore: false });
  const id = withBrainLock(repoByName(ctx.domain, repo, ctx.brainDir).dir, () => saveRepoDecisionLocked(ctx, repo, title, relates, old, meta, lasting));
  checked(null);
  nameOverlaps(id);
}

function saveRepoDecisionLocked(ctx, repo, title, relates, old, meta, lasting) {
  const slug = normalizeKey(title).slice(0, 40);
  let id; let rel;
  // The number is taken inside the write, from the own clone as origin has it now (repoWrite calls `ops` after its
  // fetch): taken before, from the state of the last write of this machine, it was the number a second machine had given
  // meanwhile (operator 2026-12-09, several operators on one repo).
  const record = () => {
    id = nextRepoDecisionId(ctx.domain, repo);
    rel = dataRel(recordRoot(ctx, repo), 'decisions', `${id.toLowerCase()}-${slug}.md`);
    const data = { key: id, id, title, status: 'valid', ...meta, relates_to: relates, aliases: asList(args.aliases), supersedes: args.supersedes ? String(args.supersedes).replace(new RegExp(`^${repo}/`), '') : undefined, created: today() };
    return { path: rel, content: serializeFrontmatter(data, decisionBody(lasting)) };
  };
  const message = () => `save decision ${id} ${slug}${replacedSuffix(old ? [decisionKey(repo, args.supersedes)] : [])}`;
  let relinked = [];
  const links = (from) => (from.length ? (kdir) => (relinked = relinkOps(linkedRecordFiles(kdir), from, id, { relOf: (f) => relPosix(kdir, f), skip: [...(old ? [toPosixPath(knowledgeRel(ctx, old.path))] : []), toPosixPath(rel)], name: repo })) : null);
  let write = repoWrite(ctx, repo, { ops: () => [...(old ? [{ path: knowledgeRel(ctx, old.path), remove: true }] : []), record()], message, rewrite: links(old ? [decisionKey(repo, args.supersedes)] : []) });
  // A push refused by a newer commit is put on top of it as it is: a number that commit took is given up here.
  const decisions = () => dataPath(dataPath(write.clone, 'projectKnowledge'), 'decisions');
  for (let turn = 0; turn < 3 && write.clone && numberTaken(decisions(), rel); turn++) {
    const was = { id, rel };
    write = repoWrite(ctx, repo, { ops: () => [{ path: was.rel, remove: true }, record()], message: () => `save decision ${id} ${slug} (was ${was.id}: another machine took the number at the same time)`, rewrite: links(relinked.length ? [was.id] : []) });
  }
  out(formatRepoWrite(write));
  out(`decision ${repo}/${id}: reference it as ${repo}/${id} in the commit message of the change it drives (P-008)`);
  const moved = relinkedLine(relinked, `${repo}/${id}`);
  if (moved) out(moved);
  return id;
}

// P-007: a rule is a gate (required or forbidden, or a pointer to a skill); steps and commands belong in a skill (Bob 2026-11-02).
const STEP_LINE_RE = /^\s*\d+[.)]/;
const COMMAND_RE = /`[^`\n]*\b(node|npm|npx|git|sudo|systemctl|docker|curl|ssh|scp|sed|awk|apt|pip|python3?)\s[^`\n]*`/;

/** Why the content reads as a procedure (numbered steps or shell commands), or null. */
function procedureSignal(content) {
  const text = String(content);
  const steps = text.split('\n').filter((l) => STEP_LINE_RE.test(l)).length;
  if (steps >= 2) return `${steps} step lines`;
  const cmd = COMMAND_RE.exec(text);
  if (cmd) return `command ${cmd[0]}`;
  return null;
}

/**
 * A rule only in text is unreliable (operator 2026-11-02: "rules are unreliable, solve it in code"): every saved rule names
 * the code that enforces it (hook, script, test) or states why code cannot check it. `<file>[:<symbol>]` resolves against
 * the workflow, the project and brain; the symbol must occur in the file. Returns frontmatter fields or fails.
 */
function enforcementOf(ctx, existing, opts = args, extraRoots = []) {
  const given = opts['enforced-by'] !== undefined && opts['enforced-by'] !== true;
  const why = opts.unenforced !== undefined && opts.unenforced !== true ? String(opts.unenforced).trim() : null;
  if (given && why) fail('--enforced-by and --unenforced exclude each other');
  if (!given && !why) {
    if (existing.enforced_by?.length) return { enforced_by: existing.enforced_by };
    if (existing.unenforced) return { unenforced: existing.unenforced };
    fail(`a rule needs --enforced-by <file>[:<symbol>] (the hook, script or test that blocks the violation; write that code first, skill ${deployedSkillName(ctx.projectDir, 'fix')}) or --unenforced "<why code cannot check it>"; a rule only in text is not reliable (operator 2026-11-02)`);
  }
  if (why) {
    if (why.length < 20) fail('--unenforced needs the reason why code cannot check the rule (at least 20 characters)');
    return { unenforced: why };
  }
  const refs = asList(opts['enforced-by']);
  const roots = [ctx.pluginRoot, ctx.projectDir, ctx.brainDir, ...extraRoots].filter(Boolean);
  for (const ref of refs) {
    const [file, symbol] = ref.split(':');
    const abs = roots.map((r) => path.resolve(r, file)).find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
    if (!abs) fail(`--enforced-by ${ref}: file ${file} not found in the workflow, the project${extraRoots.length ? ', the repo' : ''} or brain`);
    if (symbol && !fs.readFileSync(abs, 'utf8').includes(symbol)) fail(`--enforced-by ${ref}: ${symbol} does not occur in ${file}`);
  }
  return { enforced_by: refs };
}

/**
 * New rule gate (operator 2026-11-03: rules multiply without end, eat the limit and still do not stop the errors): the
 * rules must stay within the limit; an existing rule on the same subject is extended instead of a second rule; a
 * conflict is resolved in the conflicting rule first; and a new rule the code could replace is refused.
 */
function ruleGate(ctx, name, content, oldBody, isNew, enforcedBy, target = null) {
  // A repo rule (D-0025) is judged within the rules of that repo's sessions: workflow, domain brain, project brain, repo.
  const where = target || { brainDir: ctx.brainDir, policy: ctx.policy, layers: ctx.layers, id: name };
  const rules = assembleRules({ brainDir: where.brainDir, policy: where.policy, layers: where.layers });
  const grow = content.trim().length - oldBody.trim().length + (isNew ? name.length + 6 : 0);
  if (grow > 0 && rules.projectChars + grow > rules.projectLimit) fail(`project rules would have ${rules.projectChars + grow} chars > ${rules.projectLimit}: a rule must not grow the project rules over the limit; put the gate into the code (hook, script) or into an existing rule by rewording it shorter, and condense first (skill workflow:consolidate, P-022)`);
  const corpus = ruleCorpus({ brainDir: where.brainDir, coreDir: path.join(ctx.pluginRoot, 'rules'), skip: where.id, layers: where.layers });
  const verdict = judgeRule({ id: where.id, text: content, enforcedBy, oldText: isNew ? '' : oldBody }, corpus, { spawn: spawnSync });
  const list = (a) => a.map((x) => `${x.id} (${x.how})`).join('; ');
  const fix = (id) => (/^P-\d{3}$/.test(id) ? `${id} is a workflow principle: report it to the workflow maintainer (error.mjs report --title ... --text ...)`
    : id.includes('/') ? `save.mjs rule ${id.split('/')[1]} --repo ${id.split('/')[0]} --content "<reworded>"` : `save.mjs rule ${id} --content "<reworded>"`);
  if (verdict.conflicts.length) fail(`rule ${name} conflicts with ${list(verdict.conflicts)}: two rules must not order different behaviour; resolve the conflict in that rule first (${verdict.conflicts.map((c) => fix(c.id)).join('; ')}), then save this one only if something is left [${verdict.by}]`);
  if (!isNew) return;
  const open = unanswered(verdict.overlaps, args.distinct);
  if (open.length) fail(`rule ${name} overlaps ${list(verdict.overlaps.filter((o) => open.includes(o.id)))}: extend or narrow the existing rule instead of a new one (${open.map(fix).join('; ')}); only when it truly is another subject: --distinct "<id>: <how it differs and why it does not conflict>; …" for each [${verdict.by}]`);
  if (verdict.code_instead && !(typeof args['needs-text'] === 'string' && args['needs-text'].trim().length >= 20)) fail(`rule ${name} can be enforced by code alone: ${verdict.code_instead} Do that (skill ${deployedSkillName(ctx.projectDir, 'fix')}, or report it to the workflow maintainer: error.mjs report) and drop the rule; the code's own message teaches the agent. Only when the agent must know it before acting: --needs-text "<why>" [${verdict.by}]`);
}

/**
 * Target of a repo rule (D-0025): `<repo>/agentic/rules/` of the held code topic worktree, else of the repo checkout,
 * with the layers, policy and brain of that repo's sessions (its own brain when it has one), for the rule gate.
 */
function repoRuleTarget(ctx, repo, name) {
  if (!ctx.layers?.inDomain) fail(`rule --repo: the domain ${ctx.domain?.root || ''} has no brain, so repo rules would not be read; create the domain brain first (D-0025)`);
  const held = heldRepoTopic(ctx, repo);
  const dir = held ? held.dir : path.join(ctx.domain.root, repo);
  const info = resolveBrain(dir);
  const brainDir = info && !info.error && brainExists(info.brain) ? info.brain : null;
  const composed = projectPolicy({ projectDir: dir, brainDir, domain: ctx.domain });
  return { repo, dir, base: dataPath(dir, 'projectKnowledge'), brainDir, policy: composed.policy, layers: composed.layers, id: `${repo}/${name}` };
}

/**
 * Repo of a rule saved without a store option (operator 2026-12-08), or null (brain). A rule that exists is saved where
 * it is, the brain first. A new rule of a thread that works in one repo is a rule of that repo only when the code that
 * enforces it lies in that repo alone: code of the workflow or of the brain guards every project of the domain.
 */
function defaultRuleRepo(ctx, name) {
  if (fs.existsSync(path.join(ctx.brainDir, dataRel(ctx.brainDir, 'rules', `${name}.md`))) || !ctx.layers?.inDomain) return null;
  const own = projectRepo(ctx);
  if (!own) return null;
  const t = repoRuleTarget(ctx, own, name);
  if (fs.existsSync(path.join(t.base, dataRel(t.base, 'rules', `${name}.md`)))) return own;
  if (args.remove) return null;
  const isFile = (root, f) => { try { return Boolean(root) && fs.statSync(path.resolve(root, f)).isFile(); } catch { return false; } };
  const code = asList(args['enforced-by']).filter((r) => typeof r === 'string').map((r) => r.split(':')[0]);
  if (!code.length) return null;
  if (code.every((f) => isFile(t.dir, f) && !isFile(ctx.pluginRoot, f) && !isFile(ctx.brainDir, f))) return newRecordRepo(ctx, own, 'rule', [name, args.title, args.content]);
  out(`store: brain (the code that enforces the rule is not code of repo ${own} alone, so it guards every project of the domain; a rule of that repo alone: --repo ${own})`);
  return null;
}

function saveRule(ctx) {
  const [name] = rest;
  if (!name || !isValidId(name)) fail('usage: save.mjs rule <name> [--repo [<repo>]] --content "..." | --remove --reason "..." (name: lowercase, digits, hyphens)');
  if (ctx.thread && isWakeTurn(ctx.brainDir, ctx.thread)) fail('rules cannot change in a turn started by a message (P-047)');
  // A rule of one repo lives in that repo (`<repo>/agentic/rules/`, D-0025), written by repoWrite like its other knowledge.
  const repo = repoTarget(ctx) || defaultRuleRepo(ctx, name);
  if (!repo && args.brain !== undefined) brainGuard(ctx, '');
  const target = repo ? repoRuleTarget(ctx, repo, name) : null;
  const rel = dataRel(target ? target.base : ctx.brainDir, 'rules', `${name}.md`);
  const file = path.join(target ? target.base : ctx.brainDir, rel);
  const shown = target ? `rule ${name} of repo ${repo}` : `rule ${name}`;
  // A project rule superseded by a workflow principle is removed, not kept twice (P-007, P-022).
  if (args.remove) {
    if (!fs.existsSync(file)) fail(`${shown} does not exist`);
    if (!args.reason) fail('--remove needs --reason "superseded by P-XXX | ..."');
    if (target) return out(formatRepoWrite(repoWrite(ctx, repo, { ops: [{ path: rel, remove: true }], message: `remove rule ${name}: ${args.reason}` })));
    const res = brainWrite(ctx, { ops: [{ path: rel, remove: true }], message: `remove rule ${name}: ${args.reason}` });
    return finish(ctx, res, [rel]);
  }
  if (args.content === undefined) fail('--content required');
  const proc = procedureSignal(args.content);
  if (proc) fail(`rule content reads as a procedure (${proc}): save the steps as a skill (save.mjs skill <name> --description "Použi, keď ..." --origin routine) and keep in the rule only the gate (what is required or forbidden, "skill <name>"), P-007`);
  const refs = checkDecisionRefs(ctx, targetStore(ctx, repo), [String(args.content), typeof args.title === 'string' ? args.title : '']);
  if (refs) fail(refs);
  const existing = parseFrontmatter(readText(file, ''));
  const isNew = !fs.existsSync(file);
  // Code first (operator 2026-11-03): a new rule exists only next to the code that blocks its violation; what code cannot
  // check goes into an existing rule, not a new one.
  // A behaviour no code of the domain checks is a workaround plus a report (operator 2026-12-21): a thread saved the
  // operator's repeated "write products as links" as a memory record, no report came, and the agent kept writing bare URLs.
  if (isNew && args.unenforced !== undefined) fail('a new rule needs --enforced-by <file>[:<symbol>]: rules are unreliable, so a new one exists only next to the code that blocks its violation; what code cannot check belongs in an existing rule (extend it: save.mjs rule <existing> --content ...), not a new one. An instruction of the operator on how the agent works (how it replies, writes or acts) that no code of this domain checks is a workaround plus a report: keep it where the work reads it (an existing rule, the skill of the work, else a memory record) and report the need of code to the maintainer of the workflow: error.mjs report --title "..." --text "chyba: ...; príčina: ...; potreba kódu: ...; uložené: <where>" (workflow:error steps 2 and 5, P-003)');
  const enforcement = enforcementOf(ctx, existing.data, args, target ? [target.dir] : []);
  ruleGate(ctx, name, String(args.content), existing.body || '', isNew, enforcement.enforced_by?.join(', '), target);
  const data = { key: `rule-${name}`, title: args.title || existing.data.title || name, aliases: asList(args.aliases), ...enforcement, created: existing.data.created || today(), updated: today() };
  const op = { path: rel, content: serializeFrontmatter(data, String(args.content)) };
  const checked = checkRecord(ctx, { kind: 'rule', rel: target ? toPosixPath(path.relative(ctx.brainDir, file)) : rel, content: op.content, before: isNew ? null : readText(file, ''), brainStore: !target });
  if (target) out(formatRepoWrite(repoWrite(ctx, repo, { ops: [op], message: `save rule ${name}` })));
  else finish(ctx, brainWrite(ctx, { ops: [op], message: `save rule ${name}`, sync: 'background' }), [rel]);
  checked();
  out('rule check (P-007): if it says how or when to do something (order of work, how to deploy or update), it is a skill with a trigger in its description; the rule keeps only the gate');
}

const SED_SPECIAL = '().*+?[]{}|^$\\';

/**
 * Hint for a --sed pattern that matched nothing (flow-public#79: `(D-0038)` was read as a group and the agent searched
 * the text for the mistake): the pattern is a regex, which characters to escape, and, when the pattern has unescaped
 * special characters and its plain text is in the body, that escaping them is the fix.
 */
function sedRegexHint(body, pattern, flags) {
  const bare = [];
  let plain = '';
  for (let i = 0; i < pattern.length; i++) {
    if (pattern[i] === '\\' && i + 1 < pattern.length) { plain += SED_SPECIAL.includes(pattern[i + 1]) ? pattern[i + 1] : pattern.slice(i, i + 2); i++; continue; }
    if (SED_SPECIAL.includes(pattern[i]) && !bare.includes(pattern[i])) bare.push(pattern[i]);
    plain += pattern[i];
  }
  let hint = `; the pattern is a JavaScript regex: escape ${SED_SPECIAL.split('').join(' ')} with a backslash to match them as text`;
  const hay = flags.includes('i') ? body.toLowerCase() : body;
  if (bare.length && hay.includes(flags.includes('i') ? plain.toLowerCase() : plain)) hint += `; as plain text the pattern is in the body: escape ${bare.join(' ')} (${bare.map((c) => `\\${c}`).join(' ')})`;
  return hint;
}

/** `s<d>pattern<d>replacement<d>flags` (sed syntax, JavaScript regex; flags g, i, m) applied to the body; fails when it matches nothing. */
function applySed(body, expr) {
  const m = /^s(.)/.exec(String(expr));
  if (!m) throw new Error(`--sed ${expr}: expected s/<pattern>/<replacement>/[gim]`);
  const d = m[1];
  const parts = [];
  let cur = '';
  for (let i = 2; i < expr.length; i++) {
    if (expr[i] === '\\' && expr[i + 1] === d) { cur += d; i++; continue; }
    if (expr[i] === d) { parts.push(cur); cur = ''; continue; }
    cur += expr[i];
  }
  parts.push(cur);
  if (parts.length !== 3 || /[^gim]/.test(parts[2])) throw new Error(`--sed ${expr}: expected s/<pattern>/<replacement>/[gim]`);
  // Line-oriented like sed: ^ and $ match at every line, not only at the start and end of the body (report-fb996133:
  // `s/^- Krok/.../` reported "pattern not found" for a line inside the body).
  const re = new RegExp(parts[0], parts[2].includes('m') ? parts[2] : `${parts[2]}m`);
  if (!re.test(body)) throw new Error(`--sed ${expr}: pattern not found in the skill body; nothing changed${sedRegexHint(body, parts[0], parts[2])}`);
  re.lastIndex = 0;
  // sed group references \1..\9 are honoured like $1..$9 (report-46e5fd4c: `\1` was written into the skill verbatim
  // and the clause matched by the group was lost); & stays literal, because skill texts carry `&&`.
  const groups = new RegExp(`${parts[0]}|`).exec('').length - 1;
  const repl = parts[1].replace(/\\([1-9])/g, (_, n) => {
    if (Number(n) > groups) throw new Error(`--sed ${expr}: \\${n} names a group the pattern does not have; nothing changed`);
    return `$${n}`;
  }).replace(/\\n/g, '\n');
  return body.replace(re, repl);
}

/**
 * New knowledge for an existing skill is merged into its whole body, not appended as another section: a skill reads as
 * one procedure, not a pile of additions that repeat or contradict each other (P-003; operator 2026-11-08).
 */
function requireRefactor(name, rel, body) {
  fail(`skill ${name} exists (${rel}): merge the new knowledge into the whole skill and save the result with --content "<whole body>" --replace, so it reads as one procedure without a step that repeats or contradicts another (P-003); a local fix of a few words: --sed. Current body:\n${body.trim()}`);
}

/** A skill superseded by a workflow skill or principle is removed, not kept twice (P-007, P-022; agent 2026-11-03). */
function removeSkill(ctx, name) {
  if (!args.reason) fail('--remove needs --reason "superseded by workflow:<skill> | P-XXX | ..."');
  const hit = readSkills(ctx.brainDir).find((s) => s.skillName === name);
  if (!hit) fail(`skill ${name} does not exist`);
  if (hit.owner === 'operator') fail(`skill ${name} belongs to the operator (skills/operator); propose the removal instead (P-032)`);
  requireApprover(ctx, ctx.brainDir, ctx.policy, name, 'its removal', hit.path);
  const dir = path.dirname(hit.path);
  const files = fs.readdirSync(path.join(ctx.brainDir, dir), { recursive: true }).map(String)
    .filter((f) => fs.statSync(path.join(ctx.brainDir, dir, f)).isFile()).map((f) => path.posix.join(dir, f.split(path.sep).join('/')));
  const res = brainWrite(ctx, { ops: files.map((rel) => ({ path: rel, remove: true })), message: `remove skill ${name}: ${args.reason}` });
  // git does not track directories: the emptied skill dir stays and the brain hook denies rmdir (alice 2026-11-04).
  const abs = path.join(ctx.brainDir, dir);
  const left = fs.existsSync(abs) ? fs.readdirSync(abs, { recursive: true }).map(String).filter((f) => fs.statSync(path.join(abs, f)).isFile()) : [];
  if (fs.existsSync(abs) && !left.length) fs.rmSync(abs, { recursive: true });
  finish(ctx, res, files);
  const notDeployed = deploySkills(ctx);
  if (notDeployed) out(`not removed from the project (${notDeployed}); it leaves at the next session start`);
}

/**
 * issue #64: after a test an agent changed an existing skill on its own (a lesson read as a permission, P-002); an edit
 * of an existing skill names its basis: error (a mistake, P-003), routine (repeated procedure, consolidate, P-005) or
 * operator with their order in --reason "operator <YYYY-MM-DD>: <their words>" (or --approved of P-032). The basis
 * goes into the commit message of the brain or repo.
 */
function editBasis(name) {
  const o = args.origin;
  if (o === undefined && typeof args.approved === 'string' && args.approved.trim().length >= 2) return `operator: ${args.approved.trim().slice(0, 120)}`;
  if (o === undefined && args.fix !== undefined) return `fix ${args.fix}`; // checked by skillFix
  if (!['error', 'routine', 'operator'].includes(o)) fail(`skill ${name} exists: an edit names its basis with --origin error (a mistake of this session, P-003) | routine (repeated procedure, consolidate, P-005) | operator with --reason "operator <YYYY-MM-DD>: <their words>"; a lesson from a test or your own idea is no basis: propose the change to the operator (P-002)`);
  if (o !== 'operator') return o;
  if (!OPERATOR_REASON_RE.test(String(args.reason || ''))) fail('--origin operator needs --reason "operator <YYYY-MM-DD>: <their words>" (the order the edit carries out, P-002)');
  return `operator: ${String(args.reason).replace(/^operator\b[:\s]*/i, '').slice(0, 120)}`;
}

/**
 * P-079 (operator 2026-11-22: domain skills gathered ~1550 tests in a week that nobody rotated; one worker run held 1309):
 * a save of a skill removes in the same commit the tests the test budget of the skill does not hold (scripts/test-header.mjs:
 * past their day, or over the budget). A file of this save stays; a test the skill text names stays and takes lasting room.
 * fresh: { name: content } of the files of this save, removed: the files it removes. Returns { ops, line, note } (note: the
 * commit message names the removed tests).
 */
const NO_ROTATION = Object.freeze({ ops: [], line: '', note: '' });
function skillTestRotation(dir, relDir, text, fresh, removed) {
  const p = skillPlan(dir, { fresh, skip: removed, pinned: (f) => namesOwnScript(text, f, path.basename(dir)) });
  if (!p) return NO_ROTATION;
  const core = coreRoomError(p);
  if (core) fail(`${core}; nothing saved`);
  const gone = p.rows.filter((r) => r.gone);
  const ops = gone.map((r) => ({ path: `${relDir}/${r.file}`, remove: true }));
  return { ops, line: gone.length || p.rows.some((r) => r.demoted || r.next) ? budgetLine(p, 'this save') : '', note: removedNote(p) };
}

/** --approved "<words>" of a skill save: the yes of a person, so never in a turn a message started (P-047). */
function approvedSave(ctx, what) {
  const approved = typeof args.approved === 'string' && args.approved.trim().length >= 2;
  // In a turn started by a message the approval holds only from the operator: a dialog answered in the turn or a message
  // with the stamp of an operator read in it (stamp_at; 2026-12-15 a stamped approval of skills was refused here, D-0011).
  if (approved && ctx.thread && isWakeTurn(ctx.brainDir, ctx.thread) && !dialogApprovedInTurn(ctx.brainDir, ctx.thread)) fail(`--approved: ${what} in a turn started by a message (P-047); the approver approves in a dialog of this turn (${ASK_MARK}) or in a message with the stamp of an operator (comms send --stamp)`);
  return approved;
}
/**
 * --fix bug|supplier (operator 2026-12-13, decision of a project brain: "vyslovene chyby (teda bugy a nie feature alebo
 * modifikacie alebo vynimky) tie netreba schvalovat a mozu sa hned adaptovat. Bugy okamzite, ostatne akekolvek zmeny na
 * schvalenie"; the rule he confirmed in a dialog): an edit of an existing skill is saved without the approver and
 * announced to the operator when it fixes a bug (the skill did something it should not) or adapts the skill to a change
 * of a supplier (web, code, format, a changed address) that the operator confirmed. A change of behaviour and a new
 * request of the operator go for approval; in doubt, for approval. Returns { kind, reason } or null; a wrong one fails.
 */
const FIX_RULE = 'operator 2026-12-13: a bug and a supplier change the operator confirmed are saved at once and announced; a change of behaviour, a new request and every doubt go for approval';
function skillFix(ctx, name, isNew) {
  if (args.fix === undefined) return null;
  const kind = String(args.fix);
  const reason = String(args.reason || '').trim();
  if (!['bug', 'supplier'].includes(kind)) fail(`--fix ${kind}: bug (the skill did something it should not) | supplier (a change of a supplier the operator confirmed) (${FIX_RULE})`);
  if (isNew) fail(`--fix: skill ${name} does not exist; a new skill is no fix (${FIX_RULE})`);
  if (kind === 'bug' && reason.length < 15) fail('--fix bug needs --reason "<what the skill did that it should not>"; nothing saved');
  if (kind === 'supplier') {
    if (!/\boperator \d{4}-\d{2}-\d{2}:\s*\S/i.test(reason)) fail('--fix supplier needs --reason "<what the supplier changed>; operator <YYYY-MM-DD>: <their words confirming it>"; nothing saved');
    if (ctx.thread && isWakeTurn(ctx.brainDir, ctx.thread)) fail('--fix supplier: the confirmation of the operator cannot come in a turn started by a message (P-047)');
  }
  return { kind, reason };
}
const fixNote = (fix) => (fix ? `; fix ${fix.kind} without approval (${fix.reason.slice(0, 160)})` : '');
/** The line the agent passes to the operator after an edit saved without approval (a fix, or a skill of skills.free_edits). */
let freeEdit = false;
const fixLine = (name) => (freeEdit ? `tell the operator in your reply, in one sentence, what changed in skill ${name} (its edits need no approval: policy skills.free_edits)` : args.fix !== undefined ? `tell the operator in your reply: skill ${name} saved without approval as a fix (${args.fix}): ${String(args.reason).trim()} (${FIX_RULE})` : '');
/**
 * The judge on a new skill before its write and before anybody is asked for an approval (scripts/skill-overlap.mjs): refuses
 * one that is too narrow for its craft (not a part of a set, not with --recurring) and returns its verdict for skillCheckLine.
 */
function judgeNewSkill(ctx, name, body, { part = false } = {}) {
  if (args.recurring !== undefined && (typeof args.recurring !== 'string' || args.recurring.trim().length < 10)) fail('--recurring needs the reason: when the situation came before and what differs from the craft');
  let verdict = null;
  try { verdict = judgeSkill(ctx, comparedSkills(ctx), { name, description: args.description, body }, { scope: !part && args.recurring === undefined }); } catch { return null; /* no judge, no gate */ }
  const refusal = narrowRefusal(verdict, name);
  if (refusal) fail(refusal);
  return verdict;
}
/** What a new skill is compared with: the skills of the brain, of the repos this session works with, and of the workflow. */
function comparedSkills(ctx) {
  const repos = skillSources(ctx).flatMap((x) => skillsIn(dataPath(x.dir, 'skills')));
  const all = [...readSkills(ctx.brainDir).map((x) => ({ id: x.skillName, description: x.data.description })), ...repos, ...workflowSkills()];
  return [...new Map(all.map((x) => [x.id, x])).values()];
}

/**
 * Brain policy skills.approver (mail 20261130T220530669Z: the operator of a project named one person who creates and
 * approves skills, and P-003 and P-005 made the agent create them alone): a new skill, every change of its text and of
 * what it runs are saved only with their yes. `before` is the saved text, null for a new skill. A script is what the skill
 * does, so a change of one needs the same approval (`scripts`, changedScripts; operator 2026-12-07: an exception was saved
 * into the scripts of a skill with no yes of the approver). Who approves and what proves the yes: skill-approval.mjs
 * (`rel`: the SKILL.md of an existing brain skill; `open`: changed files the skill leaves to its user; `files`: () => { before, after }, the changed files for the check that a
 * fix made where the approver is not is only a fix). Returns the commit note of the approval. Nobody to approve: P-005.
 */
function requireSkillApproval(ctx, name, before, next, { scripts = [], open = [], rel = null, files = null } = {}) {
  const fix = skillFix(ctx, name, before === null);
  const right = skillApprover(ctx.brainDir, ctx.policy, rel);
  if (!right) return fixNote(fix);
  const diff = before === null ? null : meaningDiff(before, next);
  if (diff && !diff.length && !scripts.length) return fix ? fixNote(fix) : open.length ? `; open files of the skill, no approval: ${open.join(', ')}` : '';
  if (fix && right.here) return fixNote(fix);
  // Operator 2027-01-01: one skill under work asked for a yes 14 times in a day, each time yes; "do not ask me" held only
  // for its turn. The approver names such a skill in the policy; where the approver is not, their message opens an edit as before.
  if (before !== null && right.here && freeEdits(ctx.policy).includes(name)) { freeEdit = true; return '; free edit (policy skills.free_edits)'; }
  const given = typeof args.approved === 'string' && args.approved.trim().length >= 2;
  const stamp = !right.here ? stampedYes(ctx.brainDir, ctx.thread, right, name) : null;
  const note = (by) => `; approved by ${right.who}${by}: ${String(args.approved).trim().slice(0, 120)}`;
  if (given && stamp) return note(` (message ${stamp.id})`);
  const more = fix ? notOnlyFix(ctx, { who: right.who, ...fix, ...files() }) : null;
  if (fix && !more) return fixNote(fix);
  if (right.here && approvedSave(ctx, 'a skill cannot be approved')) return note('');
  const why = more || (diff === null ? 'this is a new skill' : [diff.length ? `this edit changes its text (${diff.slice(0, 8).join('; ')}${diff.length > 8 ? '; …' : ''})` : '', scripts.length ? `this save changes what the skill runs (${scripts.join(', ')})` : ''].filter(Boolean).join('; '));
  // report-b75ba47e: the refusal named only --approved, so threads asked the operator for the approval of a bug fix.
  const fixWay = before === null || fix ? '' : `A fix needs no approval: an edit that fixes a bug (the skill did something it should not) saves again with --fix bug --reason "<what the skill did that it should not>"; one that adapts the skill to a supplier change the operator confirmed, with --fix supplier --reason "<what the supplier changed>; operator <YYYY-MM-DD>: <their words>" (${FIX_RULE}). `;
  const ask = right.here ? `Approval: give ${right.who} the proposal (name, trigger, steps) and why; after their yes save it again with --approved "<their words>"${before === null ? '' : `. When ${right.who} says not to ask about the edits of this skill any more, keep that: brain.mjs approver --free ${name}`}` : askApprover(right, name, ctx.policy);
  fail(`skill ${name}: this brain saves a skill only with the approval of ${right.who} (${right.machines ? 'policy skills.approver' : 'the author of the skill'}); ${why}. ${fixWay}${ask}. Until then the skill works as it is saved: a memory or a decision does not change what a skill does (P-008), so do not save the change as one`);
}

/**
 * A skill removed (--remove, share --retire) or copied into another brain (share): on the machine of the approver the call
 * is their yes, elsewhere their stamped message. brainDir, policy: the brain that changes.
 */
function requireApprover(ctx, brainDir, policy, name, what, rel = null) {
  const right = skillApprover(brainDir, policy, rel);
  if (!right || right.here || stampedYes(ctx.brainDir, ctx.thread, right, name)) return;
  fail(`skill ${name}: ${what} needs the approval of ${right.who}; nothing written. ${askApprover(right, name, policy)}`);
}

/** The changed files of an edit, before and after, without the tests: what notOnlyFix reads. */
function editedFiles(dir, oldText, next, files, removed) {
  const old = (b) => readText(path.join(dir, b), null);
  const code = files.map((f) => [f.base, readText(path.resolve(String(f.src)), null)]).filter(([b, text]) => !isTestFile(b, text || ''));
  return {
    before: { 'SKILL.md': oldText, ...Object.fromEntries([...code.map(([b]) => b), ...removed].map((b) => [b, old(b)])) },
    after: { 'SKILL.md': next, ...Object.fromEntries(code) },
  };
}

/**
 * The scripts this call changes in what the skill does: a script of the call that is new or whose text differs from the
 * saved one, and a removed script. A test and a text file are not among them (a test changes no step of the skill, the
 * text has its own check of meaning), but the removal of a lasting test ("// keep:") is: it guards what the skill does
 * (operator 2026-12-19). The tests the test budget removes are no choice of the call; the commit names them. The files the
 * saved skill leaves open to its user (isOpenFile) come back apart. Returns { scripts, open }.
 */
function changedScripts(files, removed, skillDir) {
  const changed = files.filter((f) => !f.doc).filter((f) => { const next = readText(path.resolve(String(f.src)), null); return next !== null && !isTestFile(f.base, next) && next !== readText(path.join(skillDir, f.base), null); }).map((f) => f.base);
  const lasting = (text) => { const h = testHeader(text); return Boolean(h.keep || h.guarded); };
  const gone = removed.filter((b) => { const text = readText(path.join(skillDir, b), '') || ''; return !SKILL_DOC.test(b) && (!isTestFile(b, text) || lasting(text)); });
  const patterns = openFilesOf(skillDir);
  const all = [...changed, ...gone];
  return { scripts: all.filter((b) => !isOpenFile(patterns, b)), open: all.filter((b) => isOpenFile(patterns, b)) };
}
/** The patterns of the files a saved skill leaves open to its user (isOpenFile). */
const openFilesOf = (skillDir) => asList(parseFrontmatter(readText(path.join(skillDir, 'SKILL.md'), '') || '').data.open_files);
/** --remove-script and --remove-doc of this call: the file names. */
const removeListArg = () => [...asList(args['remove-script']), ...asList(args['remove-doc'])].map((x) => path.basename(String(x)));
/**
 * The remove ops of --remove-script / --remove-doc for an existing skill in `skillDir` (brain and repo skills, 2026-12-11:
 * the repo skill dropped the option without a word and its old script stayed). `dirRel`: the skill folder in the write.
 */
function removeOps(name, removeList, { exists, scriptFiles, skillDir, fullText, dirRel, shown }) {
  if (!removeList.length) return [];
  if (!exists) fail(`--remove-script: skill ${name} does not exist`);
  return removeList.map((base) => {
    if (base === 'SKILL.md') fail('--remove-script: SKILL.md is the skill itself; remove the whole skill with --remove --reason "..."');
    if (scriptFiles.includes(base)) fail(`--remove-script ${base}: also given in --script; one of them`);
    if (!fs.existsSync(path.join(skillDir, base))) fail(`--remove-script ${base}: skill ${name} has no such file (${shown}/)`);
    // The body must not call a script that goes: the deployed path would point at nothing.
    if (namesOwnScript(fullText, base, path.basename(skillDir))) fail(`--remove-script ${base}: SKILL.md or a text file of the skill still names it; change that text in the same call (--sed, --content --replace or --doc), nothing saved`);
    return { path: `${dirRel}/${base}`, remove: true };
  });
}
/** --script and --doc files of this call: [{ src, base, doc }]; a text file is also read here (the approval reads it). */
function skillFileArgs() {
  return [...asList(args.script).map((src) => ({ src, doc: false })), ...asList(args.doc).map((src) => ({ src, doc: true }))].map((f) => ({ ...f, base: path.basename(path.resolve(String(f.src))) }));
}
const pendingDocsOf = (files) => Object.fromEntries(files.filter((f) => f.doc).map((f) => [f.base, readText(path.resolve(String(f.src)), '')]));
/** The sizes the growth budget compares with: the saved body (null: new skill) and the saved text files of this call. */
function sizesBefore(dir, oldText, pendingDocs) {
  const saved = skillDocs(dir);
  return { body: oldText === null ? null : parseFrontmatter(oldText).body.length, docs: Object.fromEntries(Object.keys(pendingDocs).map((f) => [f, f in saved ? saved[f].length : null])) };
}
const skillBudget = (ctx) => ({ bodyLimit: ctx.policy?.limits?.skill_body_chars ?? SKILL_BODY_CHARS, docLimit: ctx.policy?.limits?.skill_doc_chars ?? SKILL_DOC_CHARS });
/**
 * The deployed file of a skill (rel: .claude/skills/<name>/<file>). A script is called in the skill text by <projekt>/<rel>:
 * the brain goes to other machines and projects and each deploys the skill under its own root (report-d6cdaf3d: the line
 * named the absolute path of this machine, the agent wrote it into SKILL.md and the call failed on a Windows machine).
 */
const fileLine = (base, runner, projectDir, rel) => (SKILL_DOC.test(base) ? `text file read on demand: ${toPosixPath(path.join(projectDir, rel))} (name it in SKILL.md with the situation it is read in)`
  : `script runs as: ${runner} <projekt>/${toPosixPath(rel)} (write it so in the skill text, not the path of this machine; <projekt> here: ${toPosixPath(projectDir)})`);

/**
 * Core tests of the skill system and the tests a save writes, before and after the save (scripts/skill-tests.mjs): a
 * regression refuses the save. ops: the ops of the save in the skill folder, expired: those of the test budget.
 */
function skillTests(skillDir, storeDir, ops, expired) {
  const gate = skillTestGate({ skillDir, storeDir, ops: ops.map((o) => ({ base: path.posix.basename(o.path), content: o.content, remove: Boolean(o.remove), expired: expired.includes(o) })) });
  if (gate.refuse) fail(`${gate.refuse}; nothing saved`);
  for (const line of gate.lines) out(line);
}

function saveSkill(ctx) {
  const [name] = rest;
  // report-5d6c4ce2: the usage listed only the new-skill form, so an agent editing an existing skill passed a
  // placeholder --description and it replaced the real one; the edit forms keep the description without it.
  if (!name || !isValidId(name) || hasDiacritics(name)) fail('usage: save.mjs skill <name> --description "Použi, keď ..." --content "..." --origin error|routine (new skill)\n'
    + '       save.mjs skill <name> --origin error|routine|operator --sed \'s/<pattern>/<replacement>/\' | --script <file> | --doc <file>.md | --content "..." --replace (existing skill: keeps its description; --description only to change it, it replaces the old one)');
  const repo = repoTarget(ctx);
  if (repo) return saveRepoSkill(ctx, repo, name);
  if (args.brain !== undefined) brainGuard(ctx, '');
  // A skill that exists is saved and removed where it is (operator 2026-12-08): no store option is needed for it.
  const inRepo = ctx.domain && find(ctx.brainDir, name, ctx.domain).find((m) => m.kind === 'skill' && m.repo);
  if (inRepo && args.brain === undefined) return saveRepoSkill(ctx, inRepo.repo, name);
  if (args.remove) return removeSkill(ctx, name);
  if (workflowSkillNames().includes(name)) fail(`"${name}" is a workflow skill name; choose another (P-024)`);
  if (inRepo) fail(`skill ${name} exists in repo ${inRepo.repo} (${inRepo.path}): one skill name per domain, skills-sync deploys both; save it without --brain (it is saved where it is)`);
  const origin = args.origin || 'error';
  if (!['error', 'routine', 'operator'].includes(origin)) fail('origin must be error | routine (P-032); operator only for an edit of an existing skill');
  const sed = args.sed === undefined ? null : SEDS.length ? SEDS : [String(args.sed)];
  if (sed !== null && (args.content !== undefined || args.replace)) fail('--sed edits the existing body; do not combine it with --content or --replace');
  // --script alone adds or updates the scripts of an existing skill and keeps its body (report-dffad7fe: an agent
  // passed a dummy --sed 's/^/^/' to save only a script and the edit put a ^ in front of the body). --description alone
  // likewise changes only the description (workflow-dev 2026-11-14: it was refused and the body had to be re-sent).
  // --remove-script drops scripts of an existing skill (a project 2026-11-18: scripts moved to another skill stayed in the
  // old one, in its deployed copy and, by share, in the other brain; only --remove of the whole skill existed).
  const removeList = removeListArg();
  const files = skillFileArgs();
  const pendingDocs = pendingDocsOf(files);
  // --part-of <root>: the skill is a part of the skill system <root> (skills-sync.mjs PART_GUIDE); "" makes it a skill of
  // its own again. Alone it changes only that field.
  const partOf = args['part-of'] === undefined ? undefined : args['part-of'] === true ? '' : String(args['part-of']).trim();
  // --open-files <name with *>[,..]: the files that are the input of the skill's user (isOpenFile); "" closes them again.
  const openFiles = args['open-files'] === undefined ? undefined : asList(args['open-files'] === true ? '' : args['open-files']);
  const scriptOnly = sed === null && args.content === undefined && !args.replace && (files.length > 0 || removeList.length > 0 || Boolean(args.description) || partOf !== undefined || openFiles !== undefined);
  if (sed === null && args.content === undefined && !scriptOnly) fail('--content required (or --sed s/<pattern>/<replacement>/ to edit an existing skill, or --script / --doc / --remove-script / --description alone to change its files or description)');
  const skills = readSkills(ctx.brainDir);
  const hit = skills.find((s) => s.skillName === name || s.aliases.map(normalizeKey).includes(normalizeKey(name)))
    || find(ctx.brainDir, name).map((m) => skills.find((s) => s.path === m.path)).find(Boolean);
  // A new skill of a thread that works in one repo goes into that repo (operator 2026-12-08). Only the sessions of its
  // store deploy a skill, so the default is strict: the text must name the repo or a file of it. A part of a skill
  // system (--part-of: repo skills have no parts) and a skill of the operator (P-032) stay in the brain.
  if (!hit && args.content !== undefined && sed === null && partOf === undefined && !(args.approved !== undefined && !approverOf(ctx.policy))) {
    const own = newRecordRepo(ctx, projectRepo(ctx), 'skill', [name, args.description, args.content], { strict: true });
    if (own) return saveRepoSkill(ctx, own, name);
  }
  const ops = [];
  let rel;
  let basis = null;
  // A save that replaces a whole file (the body, an existing script) needs the commits of the skill the thread knows.
  let whole = true;
  let approval = '';
  let oldText = null;
  // An edit that widens the skill (a new description or a new text file) is judged as a new skill is (below).
  let widened = null;
  let judged = null;
  if (hit) {
    basis = editBasis(hit.skillName);
    rel = hit.path;
    const dir = path.posix.dirname(toPosixPath(rel));
    whole = Boolean(args.replace) || files.some((f) => fs.existsSync(path.join(ctx.brainDir, dir, f.base)));
    if (whole && ctx.thread) {
      const since = heldTopics(ctx.brainDir, ctx.thread).map((t) => t.holder?.since).filter(Boolean).sort()[0] || null;
      const base = typeof args.base === 'string' && args.base.trim() ? args.base.trim() : null;
      let unseen = [];
      try { unseen = unseenSkillCommits(ctx.brainDir, ctx.thread, hit.skillName, dir, { base, since }); } catch (err) { fail(err.message); }
      if (unseen.length) fail(UNSEEN_REASON(hit.skillName, dir, ctx.brainDir, unseen, base));
    }
    oldText = readText(path.join(ctx.brainDir, rel), '');
    const parsed = parseFrontmatter(oldText);
    const data = { ...parsed.data, aliases: [...new Set([...asList(parsed.data.aliases), ...asList(args.aliases)])], updated: today() };
    if (args.description) data.description = args.description;
    if (partOf) data.part_of = partOf; else if (partOf === '') delete data.part_of;
    if (openFiles?.length) data.open_files = openFiles; else if (openFiles) delete data.open_files;
    // --replace: the refactored whole body replaces the old one; --sed: in-place edit, frontmatter kept.
    if (sed === null && !args.replace && !scriptOnly) requireRefactor(hit.skillName, rel, parsed.body);
    const body = scriptOnly ? parsed.body : sed !== null ? sed.reduce((b, e) => applySed(b, e), parsed.body) : `${String(args.content).trim()}\n`;
    const next = serializeFrontmatter(data, body);
    // P-032 (operator 2026-11-07): an operator skill changes without approval only by a cosmetic edit (markup, moved
    // lines); another change of its text is reported to the operator and saved with --approved after their yes.
    // The text of a skill is its body with its text files: a part moved into a text file is not lost.
    const absDir = path.join(ctx.brainDir, dir);
    const [wholeBefore, wholeNext] = [withDocs(oldText, skillDocs(absDir)), withDocs(next, skillDocs(absDir, { pending: pendingDocs, removed: removeList }))];
    if (hit.owner === 'operator') {
      const diff = meaningDiff(wholeBefore, wholeNext);
      const approved = approvedSave(ctx, 'an operator skill cannot change');
      if (diff.length && !approved && args.fix === undefined) fail(`skill ${hit.skillName} belongs to the operator: this edit changes its text (${diff.slice(0, 8).join('; ')}${diff.length > 8 ? '; …' : ''}). Show the operator the change and why; after their yes save it again with --approved "<their words>" (P-032)`);
    }
    // The approver of the brain also covers a skill of the operator: its text passed P-032 above, its scripts are checked here.
    approval = requireSkillApproval(ctx, hit.skillName, wholeBefore, wholeNext, { ...changedScripts(files, removeList, absDir), rel, files: () => editedFiles(absDir, oldText, next, files, removeList) });
    ops.push({ path: rel, content: next });
    if ((args.description && String(args.description).trim() !== String(parsed.data.description || '').trim()) || Object.keys(pendingDocs).some((b) => !fs.existsSync(path.join(absDir, b)))) widened = { description: data.description, body: wholeNext };
  } else {
    if (sed !== null) fail(`--sed: skill ${name} does not exist`);
    if (origin === 'operator') fail('--origin operator is for an edit of an existing skill; a new skill is error | routine (P-032)');
    if (scriptOnly) fail(`--${files.length ? 'script or --doc' : 'description'} alone: skill ${name} does not exist; a new skill needs --content`);
    if (!args.description) fail('new skill needs --description "Použi, keď ..." (trigger, P-003)');
    rel = dataRel(ctx.brainDir, 'skills', AGENTIC_OWNER, name, 'SKILL.md');
    const data = { name, description: args.description, origin, aliases: asList(args.aliases), ...(partOf ? { part_of: partOf } : {}), ...(openFiles?.length ? { open_files: openFiles } : {}), created: today() };
    ops.push({ path: rel, content: serializeFrontmatter(data, String(args.content)) });
    judged = judgeNewSkill(ctx, name, withDocs(String(args.content), pendingDocs), { part: Boolean(partOf) });
    approval = requireSkillApproval(ctx, name, null, withDocs(ops[0].content, pendingDocs));
  }
  // Scripts of the skill (P-030 "skill with a script"): copied next to SKILL.md; skills-sync deploys the whole directory.
  const scripts = [];
  const newScripts = [];
  const runners = new Map();
  const scriptFiles = files.map((f) => f.base);
  const skillDir = path.join(ctx.brainDir, path.dirname(rel));
  // The text of the skill is the body with its text files: a proper name in a script name passes when any of them names
  // it (report-a101a862: the name moved to a text file with the split of the guide and --script was refused).
  const fullText = withDocs(ops[0].content, skillDocs(skillDir, { pending: pendingDocs, removed: removeList }));
  for (const { src, doc } of files) {
    const sc = skillScriptFile(src, fullText, scriptFiles, (b) => path.join(skillDir, b), doc, openFilesOf(skillDir));
    const scriptRel = `${path.posix.dirname(toPosixPath(rel))}/${sc.base}`;
    ops.push({ path: scriptRel, content: sc.content });
    if (sc.about !== null) newScripts.push({ file: sc.base, about: sc.about });
    scripts.push(scriptRel);
    runners.set(scriptRel, scriptRunner(sc.base, process.platform, sc.content));
  }
  // Skill health (skill workflow:skill-check): a broken skill is not saved.
  ops.push(...removeOps(name, removeList, { exists: !!hit, scriptFiles, skillDir, fullText, dirRel: path.posix.dirname(toPosixPath(rel)), shown: toPosixPath(path.relative(ctx.brainDir, skillDir)) }));
  const scriptTexts = Object.fromEntries(ops.slice(1).filter((o) => !o.remove).map((o) => [path.posix.basename(o.path), o.content]));
  const rotation = hit ? skillTestRotation(skillDir, path.posix.dirname(toPosixPath(rel)), fullText, scriptTexts, removeList) : NO_ROTATION;
  const expired = rotation.ops;
  ops.push(...expired);
  const found = checkSkill({ name: path.basename(path.dirname(rel)), dir: skillDir, text: ops[0].content, owner: rel.split('/')[1], projectDir: ctx.projectDir, limit: ctx.policy?.limits?.skill_description_chars ?? 300, pendingScripts: scripts.map((s) => path.posix.basename(s)).filter((b) => !SKILL_DOC.test(b)), removedScripts: [...removeList, ...expired.map((o) => path.posix.basename(o.path))], layout: workLayout(ctx), scriptTexts, docs: pendingDocs, before: sizesBefore(skillDir, oldText, pendingDocs), ...skillBudget(ctx) });
  const errors = found.filter((x) => x.level === 'error');
  if (errors.length) fail(`skill check: ${errors.map((x) => `${x.line ? `line ${x.line} ` : ''}${x.message}`).join('; ')}; nothing saved (workflow:skill-check)`);
  for (const w of found.filter((x) => x.level === 'warn')) out(`skill check warn: ${w.line ? `line ${w.line} ` : ''}${w.message}`);
  skillTests(skillDir, path.dirname(path.dirname(skillDir)), ops, expired);
  // The text of the skill is its body with its text files (--doc): what changes it is compared, a script alone is not.
  const oldFull = oldText ? withDocs(oldText, skillDocs(skillDir)) : null;
  const checked = fullText === oldFull ? () => {} : checkRecord(ctx, { kind: 'skill', rel, content: fullText, labelContent: ops[0].content, before: oldFull });
  const res = brainWrite(ctx, { ops, message: `save skill ${name} (${hit ? `${sed !== null ? 'edit' : 'refactor'}, ${basis}` : origin}${approval})${rotation.note}`, sync: 'background' });
  finish(ctx, res, [rel, ...scripts]);
  checked();
  if (res.committed) recordSkillSave(ctx.brainDir, ctx.thread, hit ? hit.skillName : name, path.posix.dirname(toPosixPath(rel)), { whole });
  const notDeployed = deploySkills(ctx);
  out(hit ? `${sed !== null ? 'edited' : 'refactored'} existing skill ${hit.skillName}` : `new skill ${name} (origin: ${origin})`);
  if (hit && res.committed && fixLine(hit.skillName)) out(fixLine(hit.skillName));
  // A new script against the scripts of the other skills, by words (scripts/skill-scripts.mjs); a hint, never a gate.
  if (res.committed) for (const sc of newScripts) { try { const line = similarScriptsLine(ctx.brainDir, sc, hit ? hit.skillName : name); if (line) out(line); } catch { /* a hint never fails the save */ } }
  // A new skill is compared with the existing ones by function, not only by name (scripts/skill-overlap.mjs); a hint, never a gate.
  // So is an edit that widens one: a skill of a project took the form of the operator's pages through a new description and
  // a new text file, and the agent took its form instead of workflow:proposal (operator 2026-12-17).
  if ((!hit || widened) && res.committed) {
    try {
      const line = hit ? skillCheckLine(judgeSkill(ctx, comparedSkills(ctx), { name: hit.skillName, ...widened }), hit.skillName) : skillCheckLine(judged, name);
      if (line) out(line);
    } catch { /* a hint never fails the save */ }
  }
  if (removeList.length) out(`removed from skill ${name}: ${removeList.join(', ')} (brain and deployed copy; save.mjs share removes them in the other brain too)`);
  if (rotation.line) out(rotation.line);
  // D-0065: in a persona its own skill is deployed as <persona>-<name>; the brain keeps the name.
  const deployedName = deployedSkillName(ctx.projectDir, name);
  out(notDeployed ? `not deployed to the project (${notDeployed}); it reaches the project at the next session start` : `deployed to ${toPosixPath(path.join(ctx.projectDir, PROJECT_SKILLS_DIR))}${deployedName !== name ? ` as skill ${deployedName}` : ''}`);
  const savedPart = parseFrontmatter(ops[0].content).data.part_of;
  if (savedPart && !notDeployed) out(`part of skill ${savedPart}: the harness does not list it and the Skill tool does not load it; its deployed guide is ${toPosixPath(path.join(ctx.projectDir, PROJECT_SKILLS_DIR, deployedName, PART_GUIDE))}, named in skill ${savedPart}`);
  // P-052: the skill text calls its script in the deployed folder from the project root, never relative to the cwd or from scratch.
  for (const s of scripts) out(fileLine(path.posix.basename(s), runners.get(s), ctx.projectDir, path.join(PROJECT_SKILLS_DIR, deployedName, path.posix.basename(s))));
  // Report 2026-11-17: the skill was called consistent with the decisions it cites; a valid decision of another topic it does not cite set its output.
  try { const line = uncitedLine(uncitedDecisions(ctx.brainDir, fullText)); if (line) out(line); } catch { /* a hint never fails the save */ }
}

/** Skill of one repo (`<repo>/agentic/skills/<name>/`): agentic only, one name per domain (skills-sync deploys both). */
function saveRepoSkill(ctx, repo, name) {
  if (args.approved !== undefined && !approverOf(ctx.policy)) fail('skills of a repo are agentic only; operator skills stay in brain (P-032)');
  if (workflowSkillNames().includes(name)) fail(`"${name}" is a workflow skill name; choose another (P-024)`);
  const inBrain = readSkills(ctx.brainDir).find((sk) => sk.skillName === name);
  if (inBrain) fail(`skill ${name} exists in brain (${inBrain.path}): one skill name per domain; move it: save.mjs move ${path.posix.dirname(inBrain.path)} --repo ${repo}`);
  const held = heldRepoTopic(ctx, repo)?.topic || null;
  const found = find(ctx.brainDir, name, ctx.domain).filter((m) => m.kind === 'skill' && m.repo);
  const other = found.find((m) => m.repo !== repo);
  if (other) fail(`skill ${name} exists in repo ${other.repo} (${other.path}): one skill name per domain`);
  const hit = found.find((m) => m.topic === held && held) || found.find((m) => !m.topic);
  // The topic worktree is the skill's folder only when the topic changed the skill; else its copy is from before the fork
  // and main holds the skill this save edits and writes (report-bc2dbc9b, repo-knowledge.mjs withTopicSkills).
  const kdir = dataPath(held && hit?.topic === held ? heldRepoTopic(ctx, repo).dir : path.join(ctx.domain.root, repo), 'projectKnowledge');
  const dirAbs = dataPath(kdir, 'skills', name);
  const rel = hit ? knowledgeRel(ctx, hit.path) : dataRel(kdir, 'skills', name, 'SKILL.md');
  if (args.remove) {
    if (!hit) fail(`skill ${name} does not exist in repo ${repo}`);
    if (!args.reason) fail('--remove needs --reason "superseded by workflow:<skill> | P-XXX | ..."');
    requireApprover(ctx, ctx.brainDir, ctx.policy, name, 'its removal');
    const files = fs.existsSync(dirAbs) ? fs.readdirSync(dirAbs, { recursive: true }).map(String).filter((f) => fs.statSync(path.join(dirAbs, f)).isFile()) : [];
    out(formatRepoWrite(repoWrite(ctx, repo, { ops: files.map((f) => ({ path: dataRel(kdir, 'skills', name, toPosixPath(f)), remove: true })), message: `remove skill ${name}: ${args.reason}` })));
    const notDeployed = deploySkills(ctx);
    if (notDeployed) out(`not removed from this project (${notDeployed}); it leaves at the next session start`);
    return;
  }
  const origin = args.origin || 'error';
  if (!['error', 'routine', 'operator'].includes(origin)) fail('origin must be error | routine (P-032); operator only for an edit of an existing skill');
  const sed = args.sed === undefined ? null : SEDS.length ? SEDS : [String(args.sed)];
  if (sed !== null && (args.content !== undefined || args.replace)) fail('--sed edits the existing body; do not combine it with --content or --replace');
  const removeList = removeListArg();
  const files = skillFileArgs();
  const pendingDocs = pendingDocsOf(files);
  const scriptOnly = sed === null && args.content === undefined && !args.replace && (files.length > 0 || removeList.length > 0 || Boolean(args.description));
  if (sed === null && args.content === undefined && !scriptOnly) fail('--content required (or --sed s/<pattern>/<replacement>/ to edit an existing skill, or --script / --doc / --remove-script / --description alone to change its files or description)');
  let text;
  let basis = null;
  if (hit) {
    basis = editBasis(name);
    const parsed = parseFrontmatter(readText(path.resolve(ctx.brainDir, hit.path), ''));
    const data = { ...parsed.data, aliases: [...new Set([...asList(parsed.data.aliases), ...asList(args.aliases)])], updated: today() };
    if (args.description) data.description = args.description;
    if (sed === null && !args.replace && !scriptOnly) requireRefactor(name, hit.path, parsed.body);
    const body = scriptOnly ? parsed.body : sed !== null ? sed.reduce((b, e) => applySed(b, e), parsed.body) : `${String(args.content).trim()}\n`;
    text = serializeFrontmatter(data, body);
  } else {
    if (sed !== null) fail(`--sed: skill ${name} does not exist in repo ${repo}`);
    if (origin === 'operator') fail('--origin operator is for an edit of an existing skill; a new skill is error | routine (P-032)');
    if (scriptOnly) fail(`--${files.length ? 'script or --doc' : 'description'} alone: skill ${name} does not exist in repo ${repo}; a new skill needs --content`);
    if (!args.description) fail('new skill needs --description "Použi, keď ..." (trigger, P-003)');
    text = serializeFrontmatter({ name, description: args.description, origin, aliases: asList(args.aliases), created: today() }, String(args.content));
  }
  const oldText = hit ? readText(path.resolve(ctx.brainDir, hit.path), '') : null;
  const fullText = withDocs(text, skillDocs(dirAbs, { pending: pendingDocs, removed: removeList }));
  const judged = hit ? null : judgeNewSkill(ctx, name, withDocs(String(args.content), pendingDocs));
  const approval = requireSkillApproval(ctx, name, hit ? withDocs(oldText, skillDocs(dirAbs)) : null, fullText, { ...changedScripts(files, removeList, dirAbs), files: () => editedFiles(dirAbs, oldText, text, files, removeList) });
  const ops = [{ path: rel, content: text }];
  const scripts = [];
  const runners = new Map();
  const scriptFiles = files.map((f) => f.base);
  for (const { src, doc } of files) {
    const sc = skillScriptFile(src, fullText, scriptFiles, (b) => path.join(dirAbs, b), doc, openFilesOf(dirAbs));
    ops.push({ path: `${path.posix.dirname(rel)}/${sc.base}`, content: sc.content });
    scripts.push(sc.base);
    runners.set(sc.base, scriptRunner(sc.base, process.platform, sc.content));
  }
  ops.push(...removeOps(name, removeList, { exists: !!hit, scriptFiles, skillDir: dirAbs, fullText, dirRel: path.posix.dirname(rel), shown: path.posix.dirname(rel) }));
  const scriptTexts2 = Object.fromEntries(ops.slice(1).filter((o) => !o.remove).map((o) => [path.posix.basename(o.path), o.content]));
  const rotation = hit ? skillTestRotation(dirAbs, path.posix.dirname(rel), fullText, scriptTexts2, removeList) : NO_ROTATION;
  const expired = rotation.ops;
  ops.push(...expired);
  const found2 = checkSkill({ name, dir: dirAbs, text, owner: 'agentic', projectDir: ctx.projectDir, limit: ctx.policy?.limits?.skill_description_chars ?? 300, pendingScripts: scripts.filter((b) => !SKILL_DOC.test(b)), removedScripts: [...removeList, ...expired.map((o) => path.posix.basename(o.path))], layout: workLayout(ctx), scriptTexts: scriptTexts2, docs: pendingDocs, before: sizesBefore(dirAbs, oldText, pendingDocs), ...skillBudget(ctx) });
  const errors = found2.filter((x) => x.level === 'error');
  if (errors.length) fail(`skill check: ${errors.map((x) => `${x.line ? `line ${x.line} ` : ''}${x.message}`).join('; ')}; nothing saved (workflow:skill-check)`);
  for (const w of found2.filter((x) => x.level === 'warn')) out(`skill check warn: ${w.line ? `line ${w.line} ` : ''}${w.message}`);
  skillTests(dirAbs, path.dirname(dirAbs), ops, expired);
  const docRel = toPosixPath(path.relative(ctx.brainDir, path.join(dirAbs, 'SKILL.md')));
  const oldFull = oldText === null ? null : withDocs(oldText, skillDocs(dirAbs));
  const checked = fullText === oldFull ? () => {} : checkRecord(ctx, { kind: 'skill', rel: docRel, content: fullText, labelContent: text, before: oldFull, brainStore: false });
  out(formatRepoWrite(repoWrite(ctx, repo, { ops, message: `save skill ${name} (${hit ? `${sed !== null ? 'edit' : 'refactor'}, ${basis}` : origin}${approval})${rotation.note}` })));
  checked();
  const notDeployed = deploySkills(ctx) || staleScripts(ctx.projectDir, name, ops, scripts.filter((b) => !SKILL_DOC.test(b)));
  out(hit ? `${sed !== null ? 'edited' : 'extended'} skill ${name} of repo ${repo}` : `new skill ${name} of repo ${repo} (origin: ${origin})`);
  if (hit && fixLine(name)) out(fixLine(name));
  if (skillCheckLine(judged, name)) out(skillCheckLine(judged, name));
  if (removeList.length) out(`removed from skill ${name}: ${removeList.join(', ')} (repo and deployed copy)`);
  if (rotation.line) out(rotation.line);
  out(notDeployed ? `not deployed to this project (${notDeployed}); other sessions of the repo get it at their next start` : `deployed to ${toPosixPath(path.join(ctx.projectDir, PROJECT_SKILLS_DIR))}; other sessions of the repo get it at their next start`);
  for (const base of scripts) out(fileLine(base, runners.get(base), ctx.projectDir, path.join(PROJECT_SKILLS_DIR, name, base)));
}

/** State of a repo for whoever takes it over (`<repo>/agentic/HANDOVER.md`); the handover of a topic stays in brain (P-011). */
function saveRepoHandover(ctx, repo) {
  const content = args.file ? fs.readFileSync(String(args.file), 'utf8') : args.content !== undefined ? String(args.content) : null;
  if (content === null) fail('usage: save.mjs handover --repo [<name>] --file <path> | --content "..." (the whole current state of the repo)');
  const refs = checkDecisionRefs(ctx, targetStore(ctx, repo), [content]);
  if (refs) fail(refs);
  out(formatRepoWrite(repoWrite(ctx, repo, { ops: [{ path: dataRel(recordRoot(ctx, repo), 'repoHandover'), content: content.endsWith('\n') ? content : `${content}\n` }], message: `handover ${repo}` })));
}

/**
 * Move a brain record of one repo into the repo (D-0002): written into the repo first, then removed from brain; no
 * "moved" stub stays. A decision gets the next number of the repo and `moved_from: <brain>/<old id>`.
 */
function saveMove(ctx) {
  const [src] = rest;
  const repo = repoTarget(ctx);
  if (!src || !repo) { const B = layoutOf(ctx.brainDir); fail(`usage: save.mjs move <brain path: ${B.memory}/<key>.md | ${B.decisions}/<file>.md | ${B.skills}/${AGENTIC_OWNER}/<name>> --repo <name> [--dry-run]`); }
  const rel = toPosixPath(src).replace(/^\.\//, '').replace(/\/$/, '');
  const abs = path.join(ctx.brainDir, rel);
  // Brain paths that move (memory, decisions, an agentic skill), from the map of the brain and of the repo (layout.mjs).
  const L = Object.fromEntries(['memory', 'decisions', 'skills'].map((n) => [n, escapeRe(layoutOf(ctx.brainDir)[n])]));
  const MOVE_MEMORY = new RegExp(`^${L.memory}/[^/]+\\.md$`);
  const MOVE_DECISION = new RegExp(`^${L.decisions}/[^/]+\\.md$`);
  const MOVE_SKILL = new RegExp(`^${L.skills}/${AGENTIC_OWNER}/[^/]+(/SKILL\\.md)?$`);
  const OPERATOR_SKILL = new RegExp(`^${L.skills}/operator/`);
  if (rel.split('/').includes('..') || !fs.existsSync(abs)) fail(`${rel}: not found in brain`);
  const brainName = path.basename(ctx.brainDir);
  const repoDir = path.join(ctx.domain.root, repo);
  const repoKnowledge = dataPath(repoDir, 'projectKnowledge');
  const source = targetStore(ctx);
  const dest = targetStore(ctx, repo);
  const others = machineStores(ctx).filter((s) => !sameStore(s, source) && !sameStore(s, dest));
  let ops = [];
  let removed = [];
  let note = null;
  // References to the moved record (D-0028): rewritten in brain and in the repo within the commits of the move, listed
  // (path:line) in the other stores. brainEdit(text, file) and repoEdit(text, file) return the new text of a file.
  let brainEdit = null;
  let brainFiles = [];
  let repoEdit = null;
  let repoFiles = () => [];
  let elsewhere = () => [];
  if (MOVE_MEMORY.test(rel)) {
    const type = String(parseFrontmatter(fs.readFileSync(abs, 'utf8')).data.type || path.basename(rel, '.md').split('-')[0]);
    if (BRAIN_ONLY_TYPES.includes(type)) fail(`${rel}: ${type} records stay in brain: knowledge about the operator and people is not knowledge of one repo (D-0002, P-007)`);
    ops = [{ path: dataRel(repoKnowledge, 'memory', path.posix.basename(rel)), content: fs.readFileSync(abs, 'utf8') }];
    removed = [rel];
    // Derived records with the moved record among their sources: the source path names its new place, the fingerprint
    // is renewed when it was fresh (a stale one stays stale). Brain sources are relative to the project, repo ones to the repo.
    const newAbs = path.join(repoKnowledge, ops[0].path);
    const pending = new Map([[newAbs, ops[0].content]]);
    const derived = (base) => (text) => rebaseSources(text, base, abs, newAbs, pending);
    brainEdit = derived(ctx.projectDir);
    brainFiles = listFiles(dataPath(ctx.brainDir, 'memory'), (f) => f.endsWith('.md')).filter((f) => path.resolve(f) !== path.resolve(abs));
    repoEdit = derived(repoDir);
    repoFiles = (kdir) => listFiles(dataPath(kdir, 'memory'), (f) => f.endsWith('.md'));
    elsewhere = () => others.flatMap((s) => listFiles(dataPath(s.knowledge, 'memory'), (f) => f.endsWith('.md')).flatMap((f) => sourceLines(f, s.kind === 'repo' ? s.dir : s.project || s.dir, abs)));
  } else if (MOVE_DECISION.test(rel)) {
    const parsed = parseFrontmatter(fs.readFileSync(abs, 'utf8'));
    const oldId = String(parsed.data.id || parsed.data.key || path.basename(rel, '.md'));
    // A move that stopped after its repo commit left the decision in the repo (moved_from names this one): the same
    // number goes on. A second run took the next number and the decision was in the repo twice (audit 2026-11-22).
    const there = listFiles(dataPath(repoKnowledge, 'decisions'), (f) => f.endsWith('.md')).find((f) => String(parseFrontmatter(readText(f, '')).data.moved_from || '') === `${brainName}/${oldId}`);
    const id = there ? String(parseFrontmatter(readText(there, '')).data.id) : nextRepoDecisionId(ctx.domain, repo);
    const newRef = `${repo}/${id}`;
    const slug = path.basename(rel, '.md').replace(/^d-\d+-?/i, '') || normalizeKey(String(parsed.data.title || '')).slice(0, 40);
    // In the repo a bare D-NNNN means the repo's own decision: the moved record names brain decisions <brain>/D-NNNN.
    const content = rewriteDecisionRefs(serializeFrontmatter({ ...parsed.data, key: id, id, moved_from: `${brainName}/${oldId}`, updated: today() }, parsed.body), { bare: (d) => (d === oldId ? newRef : `${brainName}/${d}`), qualified: (s, d) => (s === brainName && d === oldId ? newRef : null) });
    ops = there ? [{ path: relPosix(repoKnowledge, there), content: readText(there, '') }] : [{ path: dataRel(repoKnowledge, 'decisions', `${id.toLowerCase()}-${slug}.md`), content }];
    removed = [rel];
    const old = (s, d) => s === brainName && d === oldId;
    brainEdit = (text) => rewriteDecisionRefs(text, { bare: (d) => (d === oldId ? newRef : null), qualified: (s, d) => (old(s, d) ? newRef : null) });
    brainFiles = refFiles(source).filter((f) => path.resolve(f) !== path.resolve(abs));
    repoEdit = (text) => rewriteDecisionRefs(text, { qualified: (s, d) => (old(s, d) ? newRef : null) });
    repoFiles = (kdir) => refFiles(dest, kdir);
    elsewhere = () => others.flatMap((s) => refFiles(s).flatMap((f) => decisionRefs(readText(f, ''), { skip: ID_LINE }).filter((r) => old(r.store, r.id)).map((r) => `${toPosixPath(f)}:${r.line}`)));
    note = `decision ${brainName}/${oldId} is now ${newRef}; references to it in ${brainName} and ${repo} now read ${newRef} (commit messages stay as they are)`;
  } else if (MOVE_SKILL.test(rel)) {
    const dir = rel.replace(/\/SKILL\.md$/, '');
    const name = path.posix.basename(dir);
    const files = fs.readdirSync(path.join(ctx.brainDir, dir), { recursive: true }).map(String).filter((f) => fs.statSync(path.join(ctx.brainDir, dir, f)).isFile()).map(toPosixPath);
    ops = files.map((f) => ({ path: dataRel(repoKnowledge, 'skills', name, f), content: fs.readFileSync(path.join(ctx.brainDir, dir, f), 'utf8') }));
    removed = files.map((f) => `${dir}/${f}`);
  } else if (OPERATOR_SKILL.test(rel)) {
    fail(`${rel}: operator skills stay in brain; skills of a repo are agentic only (P-032)`);
  } else {
    const B = layoutOf(ctx.brainDir);
    fail(`${rel}: only ${B.memory}/, ${B.decisions}/ and ${B.skills}/${AGENTIC_OWNER}/<name> move into a repo`);
  }
  const target = ops.map((o) => `${repoHome(ctx, repo)}/${o.path}`);
  // Brain files a thread may not write (a topic handover it does not hold) are listed, not rewritten.
  const brainOps = [];
  const brainHeld = [];
  for (const f of brainEdit ? brainFiles : []) {
    const text = readText(f, '');
    const next = brainEdit(text);
    if (next === text) continue;
    const r = relPosix(ctx.brainDir, f);
    if (checkHolder(ctx.brainDir, r, ctx.thread)) brainHeld.push(r);
    else brainOps.push({ path: r, content: next });
  }
  const repoOps = (kdir) => (repoEdit ? repoFiles(kdir) : []).map((f) => {
    const text = readText(f, '');
    const next = repoEdit(text);
    return next === text ? null : { path: relPosix(kdir, f), content: next };
  }).filter(Boolean);
  const listed = [...brainHeld.map((r) => `${toPosixPath(path.join(ctx.brainDir, r))} (topic not held by this thread)`), ...elsewhere()];
  if (args['dry-run']) {
    out(`dry run: ${removed.join(', ')} -> ${target.join(', ')}`);
    const kdir = dataPath(heldRepoTopic(ctx, repo)?.dir || repoDir, 'projectKnowledge');
    const rewrites = [...brainOps.map((o) => `${brainName}/${o.path}`), ...repoOps(kdir).filter((o) => !ops.some((m) => m.path === o.path)).map((o) => `${repoHome(ctx, repo)}/${o.path}`)];
    if (rewrites.length) out(`would rewrite references in: ${rewrites.join(', ')}`);
    if (listed.length) out(`references elsewhere, not changed:\n${listed.join('\n')}`);
    if (note) out(note);
    return;
  }
  const exists = ops.map((o) => path.join(repoKnowledge, o.path)).find((f) => fs.existsSync(f));
  // The repo holds exactly what this move writes: an earlier run stopped between its two commits. It goes on with the
  // brain part. Before, the second run said "already exists", a brain save said "save it with --repo" and a repo save
  // said "move it": no command finished the move.
  const half = !!exists && ops.every((o) => readText(path.join(repoKnowledge, o.path), null) === o.content);
  if (exists && !half) fail(`${toPosixPath(path.relative(ctx.domain.root, exists))} already exists in the repo with another content; nothing moved`);
  if (half) out(`${target.join(', ')} is in the repo already (an earlier move stopped there); the move goes on with the brain part`);
  else out(formatRepoWrite(repoWrite(ctx, repo, { ops, message: `move ${brainName}/${rel} into ${repo}`, rewrite: repoEdit ? repoOps : null })));
  let res;
  try {
    res = brainWrite(ctx, { ops: [...removed.map((r) => ({ path: r, remove: true })), ...brainOps], message: `move ${rel} to ${repoHome(ctx, repo)}`, env: { WORKFLOW_DECISION_MOVED: removed.join(',') } });
  } catch (err) {
    fail(`${rel} is now in ${repo} but stays in brain too (${err.message.split('\n')[0]}): one record per key (P-031); fix the cause and remove it from brain, or revert the commit in ${repo}`);
  }
  const skillMoved = MOVE_SKILL.test(rel);
  const emptied = path.join(ctx.brainDir, skillMoved ? rel.replace(/\/SKILL\.md$/, '') : '');
  if (skillMoved && fs.existsSync(emptied) && !fs.readdirSync(emptied, { recursive: true }).length) fs.rmSync(emptied, { recursive: true });
  finish(ctx, res, [...removed, ...brainOps.map((o) => o.path)]);
  if (brainOps.length) out(`references rewritten in ${brainName}: ${brainOps.map((o) => o.path).join(', ')}`);
  if (listed.length) out(`references elsewhere, not changed:\n${listed.join('\n')}`);
  if (note) out(note);
}

/** Text of a derived memory record with the source oldAbs renamed to newAbs (relative to base); fingerprint renewed when fresh. */
function rebaseSources(text, base, oldAbs, newAbs, pending) {
  const { data, body } = parseFrontmatter(text);
  if (data.origin !== 'derived') return text;
  const sources = asList(data.sources).map(String);
  const hit = (s) => path.resolve(base, s) === path.resolve(oldAbs);
  if (!sources.some(hit)) return text;
  const next = sources.map((s) => (hit(s) ? relPosix(base, newAbs) : s));
  const fresh = data.fingerprint === fingerprint(base, sources);
  return serializeFrontmatter({ ...data, sources: next, ...(fresh ? { fingerprint: fingerprint(base, next, pending) } : {}) }, body);
}

/** path:line of a derived record in file whose sources name abs (relative to base). */
function sourceLines(file, base, abs) {
  const text = readText(file, '');
  const { data } = parseFrontmatter(text);
  if (data.origin !== 'derived') return [];
  const hits = asList(data.sources).map(String).filter((s) => path.resolve(base, s) === path.resolve(abs));
  if (!hits.length) return [];
  const lines = text.split('\n');
  return hits.map((s) => `${toPosixPath(file)}:${Math.max(1, lines.findIndex((l) => l.includes(s)) + 1)}`);
}

const HANDOVER_OPTIONS = [...HANDOVER_FIELDS, 'done-replace', 'file', 'project', 'repo'];

function saveHandover(ctx) {
  const repo = repoTarget(ctx);
  if (repo) return saveRepoHandover(ctx, repo);
  const topic = rest[0]?.toLowerCase();
  // An unknown option or no content overwrote the topic's handover with an empty one (pilot of v0.9.73, 2026-11-12:
  // `save.mjs handover <topic> --help`): refuse before anything is written, the current handover stays.
  // `--topic <id>` from memory got only the usage line: name the replacement, as comms send does (report-d718bc1f).
  const unknown = Object.keys(args).filter((k) => k !== '_' && !HANDOVER_OPTIONS.includes(k));
  const hint = (k) => (k === 'topic' ? ` (the topic is the first argument: save.mjs handover ${typeof args.topic === 'string' ? args.topic : '<topic>'} ...)` : '');
  if (!topic && !unknown.length) fail('usage: save.mjs handover <topic> --task ".." --done "a; b" --next "a; b" --files "a; b" --questions "a; b" --tasks "a; b" [--done-replace "a; b"] | --file <path>');
  if (unknown.length) fail(`save.mjs handover: unknown option ${unknown.map((k) => `--${k}${hint(k)}`).join(', ')}; nothing written, the current handover stays (usage: save.mjs handover <topic> --task ".." --done "a; b" --next "a; b" --files "a; b" --questions "a; b" --tasks "a; b" [--done-replace "a; b"] | --file <path>)`);
  // --done adds to Hotové (the topic's history); --done-replace rewrites it (a line that must change, e.g. done --topic).
  if (typeof args['done-replace'] === 'string' && typeof args.done === 'string') fail('save.mjs handover: --done adds to Hotové, --done-replace rewrites it; give one of them; nothing written, the current handover stays');
  if (typeof args['done-replace'] === 'string') { args.done = args['done-replace']; args.replaceDone = true; }
  if (!args.file && !HANDOVER_FIELDS.some((k) => typeof args[k] === 'string')) fail('save.mjs handover: no content (--task, --done, --next, --files, --questions, --tasks or --file); nothing written, the current handover stays');
  // Without --file only the sections given change; the others keep their current text (P-018, mergeHandover).
  const fields = { ...Object.fromEntries(HANDOVER_FIELDS.map((k) => [k, typeof args[k] === 'string' ? args[k] : undefined])), replaceDone: args.replaceDone === true };
  const w = writeHandover(ctx, topic, args.file ? { file: fs.readFileSync(args.file, 'utf8') } : { fields });
  if (w.error) fail(w.error);
  const { res, content, merged, oldHandover, lastHandover, handoverRel } = w;
  out(formatWriteResult(res, [handoverRel]));
  // A result written into Hotové may resolve an item open in the handover of another topic (scripts/item-overlap.mjs).
  itemsHint(ctx, newDoneText(oldHandover, content), topic);
  // Skill proposal, Report výsledku: one work is one page; a state change goes into the published page, not only the handover.
  const stale = stalePages(ctx.brainDir, topic, lastHandover);
  if (stale.length) out(`published page${stale.length > 1 ? 's' : ''} ${stale.map((p) => `${p.name} (${p.url})`).join(', ')} not changed since the handover before this one: if the state it describes changed, update its work file and publish it again with its url (skill proposal, Report výsledku)`);
  // The end of the reply by the facts now, before the agent writes it (scripts/topic-turn.mjs replyEndLine).
  if (ctx.thread) {
    const held = heldTopics(ctx.brainDir, ctx.thread);
    const end = held.some((t) => t.id === topic) ? replyEndLine(readThreadState(ctx.brainDir, ctx.thread), held, { isMain: isMainTopic, brainDir: ctx.brainDir }) : null;
    if (end) out(end);
  }
  for (const k of ['questions', 'tasks']) { const note = !args.file && typeof args[k] === 'string' ? splitNote(k, args[k]) : null; if (note) out(note); }
  if (merged?.kept.length) out(`kept from the current handover: ${merged.kept.join(', ')} (an option not given keeps its section; --<option> "" empties it)`);
  if (merged && merged.added !== null) out(`Hotové: ${merged.added} item(s) added after the current ones (--done adds; --done-replace rewrites Hotové; --done "" empties it)`);
  for (const r of merged?.replaced || []) out(`${r.heading} rewritten: --${r.key} replaces the whole section and does not add; ${r.gone} line(s) of the previous ${r.heading} are gone (git log -p -- ${handoverRel} holds them); to add, give --${r.key} the previous items with the new one after them`);
}

/**
 * A fact about a person (spec 4.3, 6, plan B8): written to osoby/ of the operator repo (scripts/people.mjs, its own clone),
 * never to memory/. The one person the alias names is changed; with --name and no match a new person <id> is made. No or
 * several matches without --name are refused: the operator says who it is first (spec 6.2).
 */
function savePerson(ctx) {
  const alias = rest.join(' ');
  if (!alias) fail('usage: save.mjs person <alias|id> [--domain [<domain>]] (--content "<one fact>" [--section kto|komunikacia|preferencie|roly|fakty|sukromne] [--source <s>] | --name | --aliases a,b | --domains d1,d2) | save.mjs person <id> --name "<name>" --content "..." [--aliases a,b] [--domains d1,d2] [--new]   (a new person)');
  const repo = requireOperatorRepo();
  const domain = args.domain === undefined ? null : args.domain !== true ? String(args.domain) : ctx.domain?.root ? path.basename(ctx.domain.root) : fail('--domain without a name: this session has no domain; name it: --domain <domain>');
  const fields = { name: args.name, aliases: args.aliases, domains: args.domains, content: args.content, source: args.source, another: !!args.new };
  const create = args.name !== undefined && !findPeople(readPeople(repo.dir), alias, domain).length;
  // A new person gets the id meno-priezvisko when --name is the full name; the word it was called by stays an alias.
  let id = alias;
  if (create && shortIdProblem(alias, [String(args.name)])) {
    id = proposedId(String(args.name));
    const given = String(fields.aliases || '').split(',').map((a) => a.trim()).filter(Boolean);
    if (!given.map((a) => a.toLowerCase()).includes(alias.toLowerCase())) fields.aliases = [...given, alias].join(',');
  }
  // The text for a person who has a record is one more fact, never the new body (operator 2026-12-23).
  const { content, source, ...given } = fields;
  const fact = typeof content === 'string' ? [{ text: content, source, section: typeof args.section === 'string' ? args.section : 'fakty' }] : [];
  for (const line of create ? newPerson(repo, { id, ...fields }) : changePerson(repo, { alias, domain, ...given, facts: fact })) out(line);
}

/** Persona docs/ (P-024): files written directly are committed and pushed in one script commit. */
function saveDocs(ctx) {
  // Data layout 3 (spec 4): a brain keeps no documents and no sources; they go to the target repo of the topic.
  if (!hasData(ctx.brainDir, 'docs')) fail('save.mjs docs: a brain of data 2.1 keeps no documents (spec 4): a result of the topic goes to topics/<topic>/ (save.mjs result), data from outside to the target repo (save.mjs source), and done --topic sorts the topic files into vystupy/<typ>/ of the target repo; nothing written');
  if (!ctx.brainInfo?.persona) fail(`save.mjs docs: only a persona keeps documents in brain (${dataRel(ctx.brainDir, 'docs')}/, ${dataRel(ctx.brainDir, 'materialy')}/); in a project they belong to the project repo (P-024)`);
  // materialy/ like docs/ (D-0011). A file is committed byte for byte (PDF, image); only .md is read as text for its checks.
  const docs = dataRel(ctx.brainDir, 'docs');
  const materialy = dataRel(ctx.brainDir, 'materialy');
  const st = spawnSync('git', ['-c', 'core.quotepath=false', 'status', '--porcelain', '-uall', '--', docs, materialy], { windowsHide: true, cwd: ctx.brainDir, encoding: 'utf8' });
  const rels = st.stdout.split('\n').filter(Boolean).map((l) => l.slice(3).replace(/^.* -> /, ''));
  if (!rels.length) { out(`unchanged: ${docs}/, ${materialy}/ (nothing to commit)`); return; }
  const read = (rel) => fs.readFileSync(path.join(ctx.brainDir, rel), rel.endsWith('.md') ? 'utf8' : undefined);
  const ops = rels.map((rel) => (fs.existsSync(path.join(ctx.brainDir, rel)) ? { path: rel, content: read(rel) } : { path: rel, remove: true }));
  const res = brainWrite(ctx, { ops, message: `docs: ${args.message || rels.join(', ')}` });
  finish(ctx, res, rels);
}

/** Topic of a source or a result: --topic, else the one work topic this thread holds. */
function sourceTopic(ctx, what) {
  if (typeof args.topic === 'string') return args.topic;
  const held = ctx.brainDir ? heldTopics(ctx.brainDir, ctx.thread).filter((t) => t.kind !== 'main') : [];
  if (held.length === 1) return held[0].id;
  return fail(held.length ? `${what}: this thread holds several topics (${held.map((t) => t.id).join(', ')}); pass --topic <id>` : `${what}: this thread holds no topic; pass --topic <id> (the topic the file came for)`);
}

/**
 * Repo the sources of a topic go to: --repo <name>; in data layout 3 the main target repo of the topic (spec 4.5, written
 * through the own clone on its target branch or topic/<id>--obsah, 4.6); in an older layout the project repo of the
 * session (as materialy.mjs did). Returns { name, dir, clone }.
 */
function sourceRepo(ctx, id) {
  if (typeof args.repo === 'string') {
    const dir = targetRepoDir(ctx, args.repo);
    if (!dir) fail(`--repo ${args.repo}: no such repo of ${ctx.domain ? 'the domain' : 'this session'}`);
    return { name: path.basename(dir), dir, clone: hasData(dir, 'outputs') };
  }
  if (hasTypeTriage(ctx.brainDir)) {
    const topic = readTopic(ctx.brainDir, id);
    if (!topic) fail(`topic ${id} does not exist`);
    const m = mainTargetRepo(ctx, topic);
    if (m.error) fail(`save.mjs source: ${m.error}`);
    return { ...m, clone: hasData(m.dir, 'outputs') };
  }
  const dir = ctx.projectDir;
  return { name: path.basename(dir), dir, clone: false };
}

/**
 * Write ops of sources into their repo: through the own clone in a repo of data layout 3 (the clone must not have the file
 * yet, sources.json from the clone), else a write of that repo as before (layout 1 and 2).
 */
function writeSources(ctx, repo, id, files, { message, describe = null }) {
  const rels = files.map((f) => f.rel);
  if (repo.clone) {
    const res = contentWrite(ctx, repo.dir, id, {
      message,
      ops: (clone) => {
        const exists = rels.filter((r) => fs.existsSync(path.join(clone, ...r.split('/'))));
        if (exists.length) throw new Error(`${exists.join(', ')} exists already in ${repo.name}: a source is not changed, choose another name (--as <name>); nothing written`);
        const ops = files.map((f) => ({ path: f.rel, content: f.content }));
        if (describe && hasDataIndex(clone)) ops.push({ path: sourcesFileRel(clone), content: sourcesWith(clone, describe.rels || rels, describe.fields) });
        return ops;
      },
    });
    return { line: `${res.committed ? 'written' : 'unchanged'}: ${rels.slice(0, 5).join(', ')}${rels.length > 5 ? `, … (+${rels.length - 5})` : ''}${res.sha ? ` (${repo.name} ${res.sha})` : ''} [${contentWhere(res)}]${(res.notes || []).length ? `\n${res.notes.join('\n')}` : ''}` };
  }
  const ops = files.map((f) => ({ path: f.rel, content: f.content }));
  const paths = [...rels];
  if (describe && hasDataIndex(repo.dir)) {
    const sourcesRel = sourcesFileRel(repo.dir);
    ops.push({ path: sourcesRel, content: sourcesWith(repo.dir, describe.rels || rels, describe.fields) });
    paths.push(sourcesRel, 'INDEX.md');
  }
  const isBrain = ctx.brainDir && path.resolve(ctx.brainDir) === path.resolve(repo.dir);
  const res = brainWrite({ brainDir: repo.dir, thread: ctx.thread, policy: ctx.policy }, { ops, message, sync: !!isBrain });
  return { line: formatWriteResult(res, paths) };
}

/** The longest folder all paths are under. */
function commonDir(rels) {
  const parts = rels.map((r) => r.split('/').slice(0, -1));
  const dirs = [];
  for (let i = 0; parts.every((p) => i < p.length && p[i] === parts[0][i]); i++) dirs.push(parts[0][i]);
  return dirs.join('/');
}

/**
 * A source from outside (spec 5: saved at once; plan O15, the former materialy.mjs add|record|check):
 *   save.mjs source <file|folder> [--topic <id>] [--description "..."] [--from <where>] [--as <name|subpath>] [--repo <name>]
 *   save.mjs source --record <file> --from <where> [--topic <id>] [--description "..."]   a file over the limit: its record only
 *   save.mjs source --check [--repo <name>]   files in the sources over the limit (exit 1 when there are some)
 * Into zdroje/<topic>/ of the main target repo of the topic (layout 3, own clone), else of the project repo.
 */
function saveSource(ctx) {
  if (args.check) {
    const repo = typeof args.repo === 'string' || hasTypeTriage(ctx.brainDir) ? sourceRepo(ctx, sourceTopic(ctx, 'save.mjs source --check')) : { dir: ctx.projectDir };
    const big = oversized(repo.dir, ctx.policy);
    if (!big.length) { out(`ok: v ${materialyDir(repo.dir)}/ nič nad ${maxBytes(ctx.policy) / 1048576} MB`); return; }
    for (const b of big) out(`nad limitom: ${b.path} (${(b.size / 1048576).toFixed(0)} MB)`);
    fail(`${big.length} súbor(ov) nad ${maxBytes(ctx.policy) / 1048576} MB: presuň ich mimo gitu (stiahnuté do ${topicWorkLabel(ctx.brainDir, ctx.projectDir)}) a zaznamenaj cez save.mjs source --record`);
  }
  const record = typeof args.record === 'string' ? args.record : null;
  const file = record || rest[0];
  if (!file) fail('usage: save.mjs source <file|folder> [--topic <id>] [--description "..."] [--from <where>] [--as <name|subpath>] [--repo <name>] | source --record <file> --from <where> [--topic <id>] [--description "..."] | source --check');
  const id = sourceTopic(ctx, 'save.mjs source');
  const repo = sourceRepo(ctx, id);
  if (!hasData(repo.dir, 'materialy')) fail(`save.mjs source: repo ${repo.name} has no sources folder in its data layout`);
  const from = typeof args.from === 'string' ? args.from : '';
  const description = typeof args.description === 'string' ? args.description : '';
  if (record) {
    const { rel, content, record: rec } = recordBigFileOp(repo.dir, id, record, { from: from || null, brainDir: ctx.brainDir });
    const res = writeSources(ctx, repo, id, [{ rel, content }], { message: `save source --record ${rel}`, describe: { rels: rel.replace(/\.zaznam\.json$/, ''), fields: { description, from, date: rec.date } } });
    out(`záznam: ${rel}\n${rec.size} B, sha256 ${rec.sha256.slice(0, 12)}…; súbor ostal ${rec.stored_at}; do gitu patrí iba záznam`);
    out(res.line);
    return;
  }
  const name = typeof args.as === 'string' ? args.as : null;
  const folder = fs.existsSync(file) && fs.statSync(file).isDirectory();
  const added = folder ? sourceAddDirOps(repo.dir, id, file, { name, policy: ctx.policy }) : null;
  const one = folder ? null : sourceAddOp(repo.dir, id, file, { name, policy: ctx.policy });
  const files = folder ? added.ops : [one];
  const rels = files.map((f) => f.rel);
  if (!hasDataIndex(repo.dir) && (description || from)) out('--description a --from: iba v repe s INDEX.md; tu sa nezapíšu');
  const res = writeSources(ctx, repo, id, files, { message: folder ? `save source ${commonDir(rels)}/ (${rels.length} file(s))` : `save source ${rels[0]}`, describe: { fields: { description, from, date: folder ? added.date : one.date } } });
  out(res.line);
  if (added?.mapping.length) {
    out(`mená podľa pravidla mien (${added.mapping.length}):`);
    for (const [a, b] of added.mapping) out(`  ${a} -> ${b}`);
  }
}

/**
 * A result of the topic's work worth keeping (spec 5: topics/<topic>/ in the brain, the manager decides; plan O13: the
 * SubagentStop hook no longer writes it): save.mjs result <file> [--topic <id>] [--as <name>] [--replace]. Into the topic
 * home (a brain without scratch/ topics/<id>/, layout 1 the sources of the project as before).
 */
function saveResult(ctx) {
  const file = rest[0];
  if (!file) fail('usage: save.mjs result <file> [--topic <id>] [--as <name>] [--replace]');
  const id = sourceTopic(ctx, 'save.mjs result');
  const home = topicHome(ctx.brainDir, ctx.projectDir);
  const inBrain = !!ctx.brainDir && path.resolve(ctx.brainDir) === path.resolve(home);
  // P-078: a result saved from the work files stays bound to its source; the end of each turn copies a change over it.
  const name = typeof args.as === 'string' ? args.as : null;
  const bound = inBrain && resultsActive(home);
  const owner = bound ? tmpOwner(home, path.resolve(file)) : null;
  const bindings = bound ? readBindings(home, id) : {};
  const target = name || path.basename(path.resolve(file));
  const same = !!owner && bindings[target]?.from === owner.from;
  // The results of a topic with a project repo lie in that repo (scripts/results.mjs); the binding stays in the brain.
  const store = bound ? resultsHome(ctx, id) : null;
  const inRepo = !!store?.repo;
  const { rel, content } = resultAddOp(home, id, file, { name, policy: ctx.policy, replace: args.replace === true || same, store: inRepo ? store : null });
  const ops = inRepo ? [] : [{ path: rel, content }];
  if (bound) {
    const base = path.posix.basename(rel);
    const prev = bindings[base];
    const next = owner ? { from: owner.from, via: prev?.from === owner.from ? prev.via : 'save', ...(prev?.from === owner.from && prev.url ? { url: prev.url } : {}), at: prev?.from === owner.from ? prev.at : nowIso() } : { from: null, via: 'manual', at: nowIso() };
    if (JSON.stringify(prev) !== JSON.stringify(next)) ops.push(fieldsOp(home, id, { results: { ...bindings, [base]: next } }));
  }
  if (inRepo) {
    // The data first, then the record of the brain that names it.
    const w = writeRepoResults(ctx, [{ id, res: { ops, repo: { ...store.repo, ops: [{ path: rel, content }] } } }], { message: `save result ${rel}` });
    if (w.failed.size) fail(`save.mjs result: ${w.failed.get(id)}; nothing written`);
    out(`written: ${store.repo.name}/${rel} (the repo of the project of topic ${id}, branch ${store.repo.branch}, pushed from the own clone of the workflow)`);
    for (const note of w.notes) out(note);
  }
  if (ops.length) {
    const res = brainWrite(inBrain ? ctx : { brainDir: home, thread: ctx.thread, policy: ctx.policy }, { ops, message: `save result ${rel}`, sync: inBrain, presynced: !!ctx.presynced });
    const shown = inBrain && path.resolve(home) !== path.resolve(ctx.projectDir) ? `brain ${inRepo ? ops[0].path : rel}` : rel;
    out(formatWriteResult(res, [shown, ...(hasDataIndex(home) && !inRepo ? ['INDEX.md'] : [])]));
  }
  if (owner) out(`bound to ${owner.from}: its changes are saved at the end of each turn (P-078)`);
}

const NOTE_USAGE = 'usage: save.mjs note <channel> --title "..." (--content "..." | --file <path>) [--new] | note <channel> <id> (--content "..." | --file <path>) | note <channel> <id>[,<id>] --state processed|rejected|open --reason "..." | note <channel> --list [--all] | note nastenka --title "..." --content "..." [--to <person>|all] [--form report|quote] [--source "<where it was said>"]';

/**
 * The fields of a post of the nástenka (scripts/notes.mjs BOARD_CHANNEL): `to` a person of osoby/ (an alias resolves) or
 * all, `from` the operator of this installation (profile.md; else the git identity), `form`, `source`. Fails on a report
 * the board does not take.
 */
function postFields(ctx, title, body) {
  const form = typeof args.form === 'string' ? args.form : 'report';
  const problem = postProblem({ title, body, form });
  if (problem) fail(`save.mjs note ${BOARD_CHANNEL}: ${problem}; nothing written`);
  const alias = typeof args.to === 'string' && args.to.trim() ? args.to.trim() : ALL;
  let to = ['all', 'všetci', 'vsetci'].includes(lc(alias)) ? ALL : null;
  const repo = to ? null : operatorRepo();
  if (!to && repo && !repo.error) {
    const hits = findPeople(readPeople(repo.dir), alias);
    if (hits.length !== 1) fail(`save.mjs note ${BOARD_CHANNEL} --to ${alias}: ${hits.length ? 'several people' : 'no person'} of that name in osoby/ (people.mjs find ${alias}); nothing written`);
    to = hits[0].id;
  }
  if (!to) to = isValidId(alias) ? alias : fail(`save.mjs note ${BOARD_CHANNEL} --to ${alias}: a person id (jan-novak) or all; nothing written`);
  const from = operatorProfile().person?.id || localIdentity(ctx.brainDir)?.name || 'unknown';
  const source = typeof args.source === 'string' && args.source.trim() ? args.source.trim().slice(0, 40) : 'vlákno';
  return { to, from, form, source };
}

/**
 * A note of a channel (scripts/notes.mjs; operator 2026-11-21: a remark to a skill is not worked into it at once, it waits
 * for the processing the operator orders). Any thread adds, with no topic held; the file is new per note, so no thread
 * overwrites another. A similar open note refuses the add (one remark, one note): add to it (`note <channel> <id>`) or
 * pass --new. The state changes only in a turn of the operator (a mail body never orders the processing, P-047).
 */
function saveNote(ctx) {
  const [channel, idArg, ...more] = rest;
  if (!channel || !isValidId(channel) || more.length) fail(NOTE_USAGE);
  if (!ctx.brainDir || !hasData(ctx.brainDir, 'notes')) fail('save.mjs note: this brain has no notes (they need data 2.1); nothing written');
  const line = (n) => `${n.id} | ${n.state} | ${String(n.created || '').slice(0, 10)} | ${channel === BOARD_CHANNEL ? `${n.data.from || '?'} → ${n.data.to || ALL} | ` : ''}${n.title} | ${n.rel}`;
  const pick = (id) => readNotes(ctx.brainDir, channel).find((n) => n.id === id) || fail(`save.mjs note: no note ${id} in channel ${channel} (save.mjs note ${channel} --list --all); nothing written`);
  if (args.list) {
    // The thread that processes the channel reads the notes of every machine: pull first.
    if (hasRemote(ctx.brainDir)) brainSync(ctx.brainDir);
    const all = readNotes(ctx.brainDir, channel);
    const shown = args.all ? all : all.filter((n) => n.state === 'open');
    return out(shown.length ? shown.map(line).join('\n') : `no ${args.all ? '' : 'open '}notes in channel ${channel}`);
  }
  if (args.state !== undefined) {
    const state = String(args.state);
    const reason = String(args.reason || '').trim();
    if (!idArg || !NOTE_STATES.includes(state)) fail(NOTE_USAGE);
    if (state !== 'open' && !reason) fail('save.mjs note --state needs --reason "<what was done with the note>"');
    if (isWakeTurn(ctx.brainDir, ctx.thread)) fail('save.mjs note --state refused: this turn was started by a message, not by the operator; the state of a note changes only in a turn of the operator (P-047)');
    if (hasRemote(ctx.brainDir)) brainSync(ctx.brainDir, { recent: true });
    const ops = idArg.split(',').map((id) => pick(id.trim())).filter((n) => n.state !== state).map((n) => ({ path: n.rel, content: statedNote(n, state, reason) }));
    if (!ops.length) return out(`unchanged: ${idArg} (already ${state})`);
    return out(formatWriteResult(brainWrite(ctx, { ops, message: `save note ${channel} ${state}: ${idArg}` }), ops.map((o) => o.path)));
  }
  const text = args.file ? fs.readFileSync(String(args.file), 'utf8') : typeof args.content === 'string' ? args.content : '';
  if (!text.trim()) fail(NOTE_USAGE);
  if (idArg) {
    if (channel === BOARD_CHANNEL) fail(`save.mjs note ${BOARD_CHANNEL}: a post is not changed; post a new one and take the old one down (--state processed); nothing written`);
    const note = pick(idArg);
    if (note.state !== 'open') fail(`save.mjs note: ${idArg} is ${note.state}; add a new note (a closed one is not changed); nothing written`);
    return out(formatWriteResult(brainWrite(ctx, { ops: [{ path: note.rel, content: appendedNote(note, text) }], message: `save note ${channel} ${idArg} (added)` }), [note.rel]));
  }
  const title = typeof args.title === 'string' ? args.title.trim() : '';
  if (!normalizeKey(title)) fail(NOTE_USAGE);
  const similar = args.new ? [] : similarNotes(readNotes(ctx.brainDir, channel), title);
  if (similar.length) fail(`similar open note in channel ${channel}:\n  ${similar.map(line).join('\n  ')}\nthe same remark: add to it (save.mjs note ${channel} <id> --content "..."); another remark: pass --new; nothing written`);
  const held = heldTopics(ctx.brainDir, ctx.thread).filter((t) => t.kind !== 'main');
  const post = channel === BOARD_CHANNEL ? postFields(ctx, title, text) : null;
  if (post && isWakeTurn(ctx.brainDir, ctx.thread)) fail(`save.mjs note ${BOARD_CHANNEL} refused: this turn was started by a message, not by the operator; a post goes up only in a turn of the operator (P-047); nothing written`);
  const note = newNote(ctx.brainDir, channel, { title, body: text, topic: held.length === 1 ? held[0].id : null, extra: post || {} });
  if (fs.existsSync(path.join(ctx.brainDir, note.rel))) fail(`save.mjs note: ${note.rel} exists (the same title in the same second); nothing written, run it again`);
  out(formatWriteResult(brainWrite(ctx, { ops: [{ path: note.rel, content: note.content }], message: `save note ${channel} ${note.id}` }), [note.rel]));
  if (post) out(`na nástenke: ${title} → ${post.to === ALL ? 'všetci' : post.to} (${post.form}, ${post.source})`);
}

/**
 * A saved agentic skill into another brain (a project, 2026-11-18: a skill went to a peer's brain by `git commit
 * --no-verify`, so every transfer asked the operator for a dialog against a standing order): save.mjs share <skill>[,<skill>]
 * --to <brain dir>. The files of each skill (as saved in this brain) replace the skill in the other brain in one commit made
 * by the brain script, checked by its pre-commit (P-040) and pushed; nothing else of the other brain changes.
 */
/**
 * a project 2026-11-19: a share overwrote three edits a thread of the other brain made to the skill after the last share.
 * The commits of `to` on the skill since its last share of `name` (all of them when it was never shared): [{ h, a, s }].
 */
function foreignSkillCommits(to, destRel, name) {
  // The upstream too: brainWrite pulls it before the copy, so a commit only there would be overwritten as well.
  const up = git(['rev-parse', '--verify', '--quiet', '@{u}'], { cwd: to }).ok ? ['@{u}'] : [];
  const log = git(['log', '--format=%h%x09%an%x09%s', 'HEAD', ...up, '--', destRel], { cwd: to }).stdout.trim();
  if (!log) return [];
  const rows = log.split('\n').map((l) => { const [h, a, ...s] = l.split('\t'); return { h, a, s: s.join('\t') }; });
  const shared = (r) => { const m = r.s.match(/share skill (.+?) from /); return !!m && m[1].split(',').map((x) => x.trim()).includes(name); };
  const last = rows.findIndex(shared);
  return (last === -1 ? rows : rows.slice(0, last)).filter((r) => !shared(r));
}

const skillFiles = (d) => (fs.existsSync(d) ? fs.readdirSync(d, { recursive: true }).map(String).filter((f) => fs.statSync(path.join(d, f)).isFile() && !f.split(/[\\/]/).includes('__pycache__')).map(toPosixPath) : []);

/** The other brain's own edits of the skills since the last share would be lost: refused until taken over (a project 2026-11-19). */
function refuseForeignEdits(to, names) {
  if (hasRemote(to)) gitRemote(['fetch', '--quiet', 'origin'], { cwd: to });
  if (args.overwrite) return;
  const found = names.flatMap((name) => foreignSkillCommits(to, dataRel(to, 'skills', AGENTIC_OWNER, name), name).map((r) => `${name}: ${r.h} ${r.a} "${r.s.slice(0, 80)}"`));
  if (found.length) fail(`save.mjs share: ${toPosixPath(to)} has its own commits on the skill since the last share, the ${args.retire ? 'removal' : 'copy'} would ${args.retire ? 'drop' : 'overwrite'} them:\n  ${found.join('\n  ')}\ntake them over into this brain first (git -C ${toPosixPath(to)} show <commit>, then save.mjs skill here), then run the share again with --overwrite; nothing written`);
}

/**
 * a project 2026-11-19: skills replaced in a peer's brain on this machine could not be retired from here (save.mjs skill
 * --remove works only in this session's brain, share never removed a skill), so the agent asked the peer's agent by mail,
 * which the operator refused: edits of another brain on this machine are made here. --retire removes the agentic skill in
 * the other brain in one commit of its brain script, checked by its pre-commit and pushed; git keeps it in the history.
 */
function retireShared(ctx, names, to) {
  const reason = String(args.reason || '').trim();
  if (!reason) fail('save.mjs share --retire needs --reason "superseded by <skill> | operator <YYYY-MM-DD>: <their words>"');
  const ops = [];
  const dirs = [];
  for (const name of names) {
    const destRel = dataRel(to, 'skills', AGENTIC_OWNER, name);
    if (!fs.existsSync(path.join(to, destRel, 'SKILL.md'))) fail(`save.mjs share --retire: no agentic skill ${name} in ${toPosixPath(to)} (skills/${AGENTIC_OWNER}/; a skill of the operator is not retired from here, P-032); nothing written`);
    requireApprover(ctx, to, loadPolicy(to), name, `its removal in ${toPosixPath(to)}`, `${destRel}/SKILL.md`);
    dirs.push(path.join(to, destRel));
    for (const f of skillFiles(path.join(to, destRel))) ops.push({ path: `${destRel}/${f}`, remove: true });
  }
  refuseForeignEdits(to, names);
  const res = brainWrite({ brainDir: to, thread: ctx.thread, policy: loadPolicy(to) }, { ops, message: `retire skill ${names.join(', ')} from ${path.basename(ctx.brainDir)}: ${reason.slice(0, 160)}` });
  // git does not track directories: an emptied skill folder (only __pycache__ left) goes too, as with save.mjs skill --remove.
  for (const d of dirs) if (fs.existsSync(d) && !skillFiles(d).length) fs.rmSync(d, { recursive: true, force: true });
  out(res.committed ? formatWriteResult(res, [`${toPosixPath(to)}: skill ${names.join(', ')} removed`]) : `nothing to retire: skill ${names.join(', ')} in ${toPosixPath(to)}`);
  if (res.committed) out('the other machine drops it after a pull and a new session (skills are deployed at session start)');
}

function saveShare(ctx) {
  const names = String(typeof args.retire === 'string' ? args.retire : rest[0] || '').split(',').map((s) => s.trim()).filter(Boolean);
  const to = typeof args.to === 'string' ? path.resolve(args.to) : null;
  if (!names.length || !to) fail('usage: save.mjs share <skill>[,<skill>] --to <brain dir> [--overwrite] | --retire --reason "..."');
  if (!ctx.brainDir) fail('save.mjs share: this session has no brain to take the skill from');
  if (path.resolve(to) === path.resolve(ctx.brainDir)) fail('save.mjs share: --to is this brain; a skill of this brain is saved with save.mjs skill');
  if (!brainExists(to) || !fs.existsSync(path.join(to, '.githooks'))) fail(`save.mjs share: ${toPosixPath(to)} is no brain of the workflow (topics/, .git and .githooks/); nothing written`);
  if (args.retire) return retireShared(ctx, names, to);
  const ops = [];
  // The copy names the topic that develops the skill, as a mail address (operator 2026-11-18: a thread of the other brain
  // reported a fault of the skill, did not know which thread develops it, and the report reached nobody).
  const dev = heldTopics(ctx.brainDir, ctx.thread).filter((t) => !isMainTopic(t));
  // Mail model 3: `<brain id>:<project>/<topic>`, so the report reaches that brain's topic, not one of the same name.
  const devProject = dev.length === 1 ? (typeof dev[0].project === 'string' && dev[0].project) || commsProjectName(ctx) : null;
  const devAt = devProject ? `${brainId(ctx.brainDir)}:${devProject}/${dev[0].id}` : null;
  for (const name of names) {
    const rel = dataRel(ctx.brainDir, 'skills', AGENTIC_OWNER, name);
    const src = path.join(ctx.brainDir, rel);
    if (!fs.existsSync(path.join(src, 'SKILL.md'))) fail(`save.mjs share: no agentic skill ${name} in this brain (${toPosixPath(src)}); save it first (save.mjs skill)`);
    if (git(['status', '--porcelain', '--', rel], { cwd: ctx.brainDir }).stdout.trim()) fail(`save.mjs share: ${rel} has changes not saved in this brain; the saved state is shared (save.mjs skill first)`);
    const destRel = dataRel(to, 'skills', AGENTIC_OWNER, name);
    requireApprover(ctx, to, loadPolicy(to), name, `its copy into ${toPosixPath(to)}`, `${destRel}/SKILL.md`);
    const files = skillFiles(src);
    for (const f of files) {
      const buf = fs.readFileSync(path.join(src, f));
      let content = f.endsWith('.md') ? buf.toString('utf8') : buf;
      if (f === 'SKILL.md' && devAt) { const fm = parseFrontmatter(content); content = serializeFrontmatter({ ...fm.data, developed_in: devAt }, fm.body); }
      ops.push({ path: `${destRel}/${f}`, content });
    }
    for (const f of skillFiles(path.join(to, destRel))) if (!files.includes(f)) ops.push({ path: `${destRel}/${f}`, remove: true });
  }
  refuseForeignEdits(to, names);
  const sha = git(['rev-parse', '--short', 'HEAD'], { cwd: ctx.brainDir }).stdout.trim();
  const res = brainWrite({ brainDir: to, thread: ctx.thread, policy: loadPolicy(to) }, { ops, message: `share skill ${names.join(', ')} from ${path.basename(ctx.brainDir)} (${sha})` });
  out(res.committed ? formatWriteResult(res, [`${toPosixPath(to)}: skill ${names.join(', ')}`]) : `nothing to share: skill ${names.join(', ')} in ${toPosixPath(to)} is the same as here`);
  if (res.committed) out(`the other machine gets it after a pull and a new session (skills are deployed at session start)${devAt ? `; the copy names its developer: developed_in ${devAt} (a report on it: error.mjs report --to ${devAt})` : ''}`);
}

try {
  const ctx = loadContext({ project: args.project });
  const foreign = foreignProjectCwd(ctx, args.project);
  if (foreign) fail(foreign);
  // Spec 11.10, plan O18: the guard of the session start, again before a write (a session started before the migration).
  if (ctx.brainDir && ctx.projectDir) { const refusal = layoutRefusal(ctx.brainDir, ctx.projectDir); if (refusal) fail(`save.mjs refused, nothing written: ${refusal}`); }
  const handlers = { memory: saveMemory, decision: saveDecision, rule: saveRule, skill: saveSkill, handover: saveHandover, docs: saveDocs, move: saveMove, person: savePerson, source: saveSource, result: saveResult, share: saveShare, note: saveNote };
  if (!handlers[category]) fail('usage: save.mjs memory|decision|rule|skill|handover|docs|move|person|source|result|share|note ...');
  if (args.repo !== undefined && !['memory', 'decision', 'rule', 'skill', 'handover', 'move', 'source'].includes(category)) fail(`--repo: ${category} lives in brain only (memory, decision, rule, skill, handover, move and source take --repo)`);
  // Spec 4.2.4 (plan B5): a thread that holds a topic pulls and verifies its locks before any write; a lost one stops the
  // save with nothing written, whatever it writes (not only the files of the topic).
  if (ctx.brainDir && ctx.thread && !inSubagent()) {
    const locks = verifyHeldLocks(ctx.brainDir, ctx.thread);
    if (locks.lost.length) fail(lockLostText(locks.lost));
    if (locks.sync) ctx.presynced = true;
  }
  handlers[category](ctx);
} catch (err) {
  fail(err.message);
}
