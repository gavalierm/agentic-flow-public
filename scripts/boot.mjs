import { createHash } from 'node:crypto';
// Boot sequence (P-021, P-022, P-024, P-026, P-038): items 1, 3-7 composed by the SessionStart hook.
import fs from 'node:fs';
import path from 'node:path';
import { PLUGIN_ROOT, shortSha, git, toPosix } from './util.mjs';
import { WORKFLOW_CONFIG, SCRATCH_DIR, readThreadState, updateThreadState } from './config.mjs';
import { assembleRules } from './rules.mjs';
import { buildIndexes, shownIndexes, indexLimit, topicLine } from './index.mjs';
import { recordAuthors, foreignAuthor } from './authors.mjs';
import { heldTopics, mailboxTopics, finishedHeld, topicRel } from './topic.mjs';
import { handoverAgeLine } from './compact.mjs';
import { noMailConfigLine, maintainerMailLine, mailCount, formatMail, mailNoticeLine, registerTopic, commsConfigured, closeArchivedTopics, isMainTopic, noticesCount, discussionMail } from './comms.mjs';
import { syncBrainSkills, dropRepoCopies, crontabDropNotes } from './skills-sync.mjs';
import { policyIgnoredLine } from './policy-layers.mjs';
import { gitAccessProblem, readHolder } from './brain.mjs';
import { readTopics } from './records.mjs';
import { undeliveredIssues, undeliveredFor } from './issue-watch.mjs';
import { sessionKnowledgeSources, skillSources, knowledgeKinds, domainRepos } from './repo-knowledge.mjs';
import { dataPath, dataRel, dataLayoutVersion, layoutOf, topicHome, topicWorkLabel, hasData, hasScratch, layoutRefusal, dataName, domainRootBrainDir } from './layout.mjs';
import { ensureDomainIcon } from './domain-icon.mjs';
import { workDir, workTopic } from './topic-files.mjs';
import { overview, overviewLines, obligationLines, isSupervisorSession, readMarks, FIRST_DAYS } from './overview.mjs';
import { openPosts, freshPosts } from './notes.mjs';
import { knownBrains, devClone } from './update.mjs';
import { repoWorkFinding, HELPER_DIR } from './work-classes.mjs';
import { migrateLocalMail } from './comms-migrate.mjs';
import { operatorProfile } from './people.mjs';
import { fixedWorkarounds } from './report.mjs';
export const BOOT_MARKERS = ['## Pravidlá', '## Stav vlákna', '## Index pamäte', '## Index rozhodnutí', '## Otvorené témy', '## Workflow'];

/**
 * Status line (P-023 e) plus the data behind it: held topics, mail count (with the listing items, P-044) and the rest of
 * the mail's `obligations` (`mail.obligations`, one request). `discussion` (D-0015, D-0022): the thread discusses with the
 * operator, so waiting steer and assist are left out until it ends. `since`: the cursor of recent rows already shown.
 */
export function statusInfo(ctx, { discussion = false, since = null, held = ctx.brainDir ? heldTopics(ctx.brainDir, ctx.thread) : [], counted = null } = {}) {
  // "owes nothing": the one work topic of the thread is finished (topicFinished), so a task off its subject replaces it
  // here without a dialog (rule P-012, operator 2026-12-06).
  const finished = ctx.brainDir && held.length ? finishedHeld(ctx.brainDir, ctx.thread, held) : null;
  const topic = held.length ? `${held[0].id} (${held[0].state || 'working'}, mode ${held[0].holder?.mode || 'operator'}${finished?.id === held[0].id ? ', owes nothing' : ''})` : '- (none)';
  // P-037 (operator 2026-12-10): a thread holds one work topic; a thread that took more before the guard (topic.mjs
  // otherHeld) is told, since the line named only the first and the work of the second went to it (report-a5766e3d).
  const work = held.filter((t) => !isMainTopic(t));
  const more = work.length > 1 && !ctx.brainInfo?.persona ? ` | also held: ${work.slice(1).map((t) => t.id).join(', ')} (one thread holds one topic, P-037: close or release the topics you do not work on, topic.mjs release <id>)` : '';
  // Mailboxes as in comms list/receive: held topics and free-point topics (P-044). `counted`: the mail a hook already
  // asked for (promptMail asks it together with the turn record); `held`: the topics it read for that.
  counted ||= mailCount(ctx, ctx.brainDir ? mailboxTopics(ctx) : [], { since });
  const mail = discussion ? discussionMail(counted) : counted;
  // Open notices of the instance, in the persona main thread only (D-0011: 41 open, none decided, nobody saw them).
  const notices = held.some(isMainTopic) && mail.available ? noticesCount(ctx) : null;
  const thread = ctx.thread || '- (no stable id: start via thread.mjs or T3; topics cannot be claimed)';
  // Answers on the reporter's own issues the check could not ring (project without persona, its topic closed; 3c.2).
  let issues = 0;
  try { issues = ctx.brainDir ? undeliveredFor(ctx.brainDir, { held, main: held.some(isMainTopic), hasHolder: (id) => !!readHolder(ctx.brainDir, id) }).length : undeliveredIssues(ctx.projectDir).length; } catch { /* only a notice */ }
  return {
    line: `thread ${thread} | topic ${topic}${more} | ${formatMail(mail)}${notices ? ` | notices: ${notices} open (comms notices; decide only on operator instruction, P-046)` : ''}${issues ? ` | issues: ${issues} answer(s) on your reports not delivered by mail: run error.mjs watch now, it prints each one once (read it on GitHub, then error.mjs confirm|reopen <url>)` : ''}`,
    held,
    finished,
    mail,
    notices,
  };
}

export function statusLine(ctx) {
  return statusInfo(ctx).line;
}

/** Register held topics in the mail service at session start (idempotent, P-041); skipped during an outage. */
export function registerHeldTopics(ctx, info, brainCurrent = false) {
  if (!commsConfigured(ctx) || !info.mail.available) return [];
  // `brainCurrent`: the start pulled the brain, so its holder records are what origin has and the mail follows them. A
  // holder the mail knows from a release or a handoff whose mail part never arrived blocked the registration for good.
  const res = info.held.map((t) => registerTopic(ctx, t.id, { takeover: brainCurrent }));
  closeArchivedTopics(ctx);
  return res;
}

/**
 * Paths in an installed release that no release brought: untracked files and folders, empty ones too (git status lists
 * no empty folder), and folders git cannot open (Windows: a name over the path limit). An agent read the stderr note of
 * work-dir.mjs as a path and made 7 empty folders in the clone; git status was empty and only a warning of the next update
 * showed them (a machine with Windows, 2026-12-22). [] on a development clone (a branch): its new files are its work.
 */
export function installStrays(root = PLUGIN_ROOT) {
  if (devClone(root)) return [];
  const r = git(['ls-files', '--others', '--directory', '--exclude-standard'], { cwd: root });
  const unread = [...String(r.stderr || '').matchAll(/could not open directory '([^']+)'/g)].map((m) => m[1]);
  return [...new Set([...String(r.stdout || '').split('\n').filter(Boolean), ...unread])];
}

export function pluginVersionLine(root = PLUGIN_ROOT) {
  const sha = shortSha(root);
  const dirty = git(['status', '--porcelain'], { cwd: root }).stdout;
  const strays = installStrays(root);
  const line = `workflow ${sha}${dirty || strays.length ? ' (local changes in plugin clone, P-014)' : ''}`;
  if (!strays.length) return line;
  const shown = strays.slice(0, 3).map((p) => p.length > 80 ? `${p.slice(0, 77)}...` : p).join(', ');
  return `${line}; the installed workflow holds ${strays.length} path(s) no release brought (${shown}): an agent wrote into it. Report it now: node ${toPosix(path.join(root, 'bin', 'error.mjs'))} report --title "write into the installed workflow" --text "<the paths; the call that made them, if this thread knows it>"; do not change or remove them, the maintainer decides (P-014)`;
}

/**
 * Boot context (P-021). `includeRules: false` leaves item 1 out for a harness whose entry file already carries the rules
 * (Codex `AGENTS.md`, P-017); the rules are still assembled for limit checks and the staleness comparison.
 */
/** Hash of the assembled rules; a change during a session re-injects them (P-021). */
export function rulesHash(text) {
  return createHash('sha1').update(String(text || '')).digest('hex').slice(0, 16);
}

/** Chars of one rules part: the harness keeps at most 10 000 chars of one hook output in the context (audit 2026-11-11). */
export const RULES_PART_CHARS = 9000;
/** Entries of session-start-rules.mjs in hooks.json (parts 1 and 2). */
export const RULES_HOOK_PARTS = 2;

function ruleSections(text) {
  return String(text || '').trim().split(/\n(?=#{1,3} )/).map((s) => s.replace(/\s+$/, '')).filter(Boolean);
}

/**
 * `sections` packed in order into parts of at most `max` chars. A section over `max` is cut at its lines, and every
 * part it goes on in starts with its heading line and " (pokračovanie)"; a line over `max` is cut at `max`.
 */
export function packParts(sections, max) {
  const parts = [];
  let cur = '';
  // `more`: the heading a part starts with when it goes on with a section cut at its lines.
  const add = (text, more) => {
    if (cur && cur.length + 1 + text.length > max) { parts.push(cur); cur = more ? `${more}\n${text}` : text; } else cur = cur ? `${cur}\n${text}` : text;
  };
  for (const s of sections) {
    if (s.length <= max) { add(s, null); continue; }
    const [head, ...lines] = s.split('\n');
    const more = `${head} (pokračovanie)`;
    const step = max - more.length - 1;
    add(head, null);
    for (const whole of lines) for (let i = 0; i < Math.max(1, whole.length); i += step) add(whole.slice(i, i + step), more);
  }
  if (cur) parts.push(cur);
  return parts;
}

/** The rules cut at headings into parts of at most `max` chars, in order (packParts). */
export function rulesParts(text, max = RULES_PART_CHARS) {
  return packParts(ruleSections(text), max);
}

/**
 * The boot context over one hook output (P-021): the harness shows a hook output over 10 000 chars only as a 2 KB
 * preview and keeps the rest in a file. 404 boots of 3 days went that way, with a median of 40 000 chars (indexes of
 * memory and decisions, open topics, the handover after a compaction), and the agent opened the file after 35 of them
 * (2026-12-17: a thread asked the operator whether the shop has access to Merchant Center; its handover and memory said
 * so, but its start after the compaction was 93 682 chars). So session-start.mjs gives the first part and the
 * BOOT_HOOK_PARTS entries of session-start-part.mjs give the rest, each one hook output.
 */
export const BOOT_PART_CHARS = 9000;
export const BOOT_HOOK_PARTS = 5;
const bootPartsFile = (brainDir, sessionId) => path.join(bootDir(brainDir), `${encodeURIComponent(sessionId)}.parts.json`);
const bootFullFile = (brainDir, sessionId) => path.join(bootDir(brainDir), `${encodeURIComponent(sessionId)}.md`);

/** session-start.mjs: the parts after the first (an empty list too, so the part hooks do not wait) and the whole text. */
export function writeBootParts(brainDir, sessionId, parts, full) {
  if (!brainDir || !sessionId) return;
  try {
    fs.mkdirSync(bootDir(brainDir), { recursive: true });
    fs.writeFileSync(bootFullFile(brainDir, sessionId), full);
    const file = bootPartsFile(brainDir, sessionId);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(parts));
    fs.renameSync(`${file}.tmp`, file);
  } catch { /* the first part names the whole file; a missing part is read there */ }
}

/** session-start-part.mjs: the parts of this start (written at or after `since`), waiting at most `maxMs`; null without them. */
export function waitBootParts(brainDir, sessionId, { since = Date.now() - 5000, maxMs = 45_000 } = {}) {
  if (!brainDir || !sessionId) return null;
  const file = bootPartsFile(brainDir, sessionId);
  const end = Date.now() + maxMs;
  const cell = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    try { if (fs.statSync(file).mtimeMs >= since) return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* not yet */ }
    if (Date.now() >= end) return null;
    Atomics.wait(cell, 0, 0, 50);
  }
}

/** The boot text cut into the first part and the parts of session-start-part.mjs: { first, rest }. */
export function splitBoot(text, brainDir, sessionId) {
  const parts = packParts(String(text).split(/\n(?=## )/), BOOT_PART_CHARS);
  if (parts.length === 1) return { first: parts[0], rest: [] };
  const carried = 1 + BOOT_HOOK_PARTS;
  const where = brainDir && sessionId ? toPosix(bootFullFile(brainDir, sessionId)) : null;
  const label = (i) => `(štart ${i + 1}/${Math.min(parts.length, carried)})`;
  const head = `boot: this start comes in ${Math.min(parts.length, carried)} blocks (${label(0)} … ${label(Math.min(parts.length, carried) - 1)})${where ? `; a block that did not arrive is in ${where}` : ''}`;
  const over = parts.length > carried ? `\nlimit: boot context ${String(text).length} chars needs ${parts.length} blocks, the start carries ${carried}; the rest is in ${where || 'the hook output'}: read it once, and run consolidate after the current unit of work (P-022)` : '';
  const rest = parts.slice(1, carried).map((p, i) => `${label(i + 1)}\n${p}`);
  if (over) rest[rest.length - 1] += over;
  return { first: `${head}\n${parts[0]}`, rest };
}

/**
 * Hotové of the handover the start shows after a compaction or /clear: the newest lines up to `max` chars (a Hotové of
 * 341 lines and 57 000 chars was the start of one thread, 2026-12-17); the older ones stay in the handover file `rel`.
 */
const handoverFile = (ctx, id) => toPosix(path.join(ctx.brainDir, topicRel(ctx.brainDir, id, 'handover')));
export const HANDOVER_DONE_CHARS = 4000;
export function shownHandover(text, rel, max = HANDOVER_DONE_CHARS) {
  return String(text).split(/\n(?=## )/).map((s) => {
    if (!s.startsWith('## Hotové\n') || s.length <= max) return s;
    const lines = s.split('\n').slice(1);
    const kept = [];
    let size = 0;
    for (let i = lines.length - 1; i >= 0 && size + lines[i].length + 1 <= max; i -= 1) { kept.unshift(lines[i]); size += lines[i].length + 1; }
    return `## Hotové\n- (+${lines.length - kept.length} starších riadkov Hotové v ${rel}; pred otázkou na fakt ich prehľadaj, P-059)\n${kept.join('\n')}`;
  }).join('\n');
}

/** Hash of every rules section by its heading line, so a change during a session re-injects only the changed sections. */
export function rulesSections(text) {
  const out = {};
  for (const s of ruleSections(text)) out[s.split('\n', 1)[0]] = rulesHash(s);
  return out;
}

/** Sections new or changed against `prev` (rulesSections of the injected rules) and the headings no longer present. */
export function changedRules(text, prev) {
  const seen = new Set();
  const changed = [];
  for (const s of ruleSections(text)) {
    const key = s.split('\n', 1)[0];
    seen.add(key);
    if (prev[key] !== rulesHash(s)) changed.push(s);
  }
  return { changed, removed: Object.keys(prev).filter((k) => !seen.has(k)).map((k) => k.replace(/^#+ /, '')) };
}

const bootDir = (brainDir) => dataPath(brainDir, 'local', 'boot');
const bootStamp = (brainDir, sessionId) => path.join(bootDir(brainDir), `${encodeURIComponent(sessionId)}.json`);

/**
 * session-start.mjs after the brain pull (P-040): the rules hook running at the same time reads the rules after it.
 * `extra` rides along for that hook (`foreign_rules`: { path: name } of the project rules of other operators), so it needs
 * no git call of its own; written whole (rename), the hook never reads half a stamp.
 */
export function stampBootPull(brainDir, sessionId, now = Date.now(), extra = {}) {
  if (!brainDir || !sessionId) return;
  try {
    const dir = bootDir(brainDir);
    fs.mkdirSync(dir, { recursive: true });
    for (const f of fs.readdirSync(dir)) {
      try { if (now - fs.statSync(path.join(dir, f)).mtimeMs > 86_400_000) fs.rmSync(path.join(dir, f), { force: true }); } catch { /* gone */ }
    }
    const file = bootStamp(brainDir, sessionId);
    fs.writeFileSync(`${file}.tmp`, JSON.stringify({ at: new Date(now).toISOString(), ...extra }));
    fs.renameSync(`${file}.tmp`, file);
  } catch { /* best effort: the rules hook waits at most maxMs */ }
}

// Three processes run at a session start: session-start.mjs records in the thread state that the rules were given, the
// rules themselves come from the two session-start-rules.mjs processes. A rules process that did not finish (stopped at
// its time limit, an error) left a session without rules and no later hook brought them (audit 2026-11-22). Each rules
// process leaves a mark when its part went out; the first prompt of the session names the way when a mark is missing.
const rulesMark = (brainDir, sessionId, part) => path.join(bootDir(brainDir), `${encodeURIComponent(sessionId)}.rules-${part}`);
/** The sibling processes of one start begin together; a mark older than the start by more than this is of an earlier start. */
const RULES_MARK_SLACK_MS = 5000;

/** session-start-rules.mjs, after part `part` went out (or it said its failure with the way). Never throws. */
export function markRulesPart(brainDir, sessionId, part) {
  if (!brainDir || !sessionId) return;
  try { fs.mkdirSync(bootDir(brainDir), { recursive: true }); fs.writeFileSync(rulesMark(brainDir, sessionId, part), ''); } catch { /* the prompt hook then names the way: one read of the rules too many */ }
}

/** Parts of the rules without a mark for the start `start` ({ session, at } of the thread state). */
export function missingRulesParts(brainDir, start) {
  if (!brainDir || !start?.session) return [];
  const since = (Date.parse(start.at) || 0) - RULES_MARK_SLACK_MS;
  return Array.from({ length: RULES_HOOK_PARTS }, (_, i) => i + 1).filter((part) => {
    try { return fs.statSync(rulesMark(brainDir, start.session, part)).mtimeMs < since; } catch { return true; }
  });
}

/** The way to the rules for a session that did not get them from its start. */
export const RULES_READ_WAY = `read the rules now: node "${toPosix(path.join(PLUGIN_ROOT, 'bin', 'rules.mjs'))}" (P-021)`;
export const rulesLostLine = (parts) => `rules: part ${parts.join(' and ')} of the rules did not reach this session (its start hook did not finish): ${RULES_READ_WAY}`;

/** The stamp of this boot as stampBootPull wrote it, or null. */
export function readBootStamp(brainDir, sessionId) {
  if (!brainDir || !sessionId) return null;
  try { return JSON.parse(fs.readFileSync(bootStamp(brainDir, sessionId), 'utf8')); } catch { return null; }
}

/** Wait (synchronously, at most `maxMs`) for the pull stamp of this boot; a stamp older than `since` is an earlier boot. */
export function waitBootPull(brainDir, sessionId, { since = Date.now() - 30_000, maxMs = 10_000 } = {}) {
  if (!brainDir || !sessionId) return false;
  const end = Date.now() + maxMs;
  const cell = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    try { if (fs.statSync(bootStamp(brainDir, sessionId)).mtimeMs >= since) return true; } catch { /* not yet */ }
    if (Date.now() >= end) return false;
    Atomics.wait(cell, 0, 0, 50);
  }
}

// `rulesHook`: item 1 comes from session-start-rules.mjs (Claude Code); the hash is recorded, on resume it is left as it is.
// `authors`: record authors (scripts/authors.mjs) the caller already read; else read here, the one git call they cost.
/**
 * The line of the nástenka (scripts/notes.mjs BOARD_CHANNEL): the open posts for the operator in the brains this machine
 * starts sessions in, the titles of the ones that came after the last list Čo som zameškal. No line without a post. Cost
 * (P-079): one readdir a brain, one git call a brain that holds a post; the walk of the domains (domainBrains, 15 ms on
 * 11 brains) is not done at every start.
 */
export function postsLine(ctx, me, { now = Date.now(), env = process.env } = {}) {
  const dirs = [...new Set([ctx?.brainDir, ...knownBrains(env)].filter(Boolean).map((d) => path.resolve(d)))];
  const marks = readMarks(env);
  let open = 0;
  const fresh = [];
  for (const dir of dirs) {
    const posts = openPosts(dir, me);
    if (!posts.length) continue;
    open += posts.length;
    const mark = marks[dir] || null;
    fresh.push(...freshPosts(dir, posts, { mark, at: Date.parse(mark?.at || '') || now - FIRST_DAYS * 86400_000 }));
  }
  if (!open) return null;
  const titles = fresh.map((n) => `"${n.title}"`).join(', ');
  return `nástenka: ${open} open post(s) for the operator${fresh.length ? `, new: ${titles}` : ', none new'}; ${fresh.length ? 'name the new ones to the operator in one line of your first answer; ' : ''}the text: board view Nástenka or overview.mjs missed (skill workflow:nastenka)`;
}

// `partsHook`: the text over one hook output goes on in session-start-part.mjs (splitBoot); a resume of a session that got
// the indexes and open topics at its start leaves them out, its transcript holds them (30 resumes in one thread of 191 turns).
export function buildBootContext(ctx, { source = 'startup', harness = 'claude-code', includeRules = true, rulesHook = false, partsHook = false, t3Note = null, catalogLines = [], authors = null, session = null, startedAt = Date.now(), brainCurrent = false } = {}) {
  const limits = ctx.policy?.limits || {};
  const bulkGiven = partsHook && source === 'resume' && !!session && !!ctx.brainDir && !!ctx.thread && readThreadState(ctx.brainDir, ctx.thread).boot_full_session === session;
  const notices = [];
  const parts = [];
  const who = ctx.brainDir ? authors || recordAuthors(ctx.brainDir) : null;

  // 1. rules (a rule of another operator applies to the project too, marked [by <name>])
  const rules = assembleRules({ brainDir: ctx.brainDir, policy: ctx.policy, foreign: (rel) => foreignAuthor(who, rel), layers: ctx.layers });
  if (includeRules && !rulesHook) parts.push(`${BOOT_MARKERS[0]}\n${rules.shown.trim()}`);
  // On resume the rules hook injects nothing when a hash is recorded, so the hash stays that of the rules in the transcript.
  const recordRules = includeRules && !(rulesHook && source === 'resume');
  if (rules.overLimit.length) notices.push(`limit: ${rules.overLimit.join('; ')} (P-022)`);
  // Layers (D-0025): what the project layer could not loosen, and a "domain" in .workflow.json that does not match.
  const ignoredLine = policyIgnoredLine(ctx.policyIgnored);
  if (ignoredLine) notices.push(ignoredLine);
  if (ctx.policyUncommitted?.length) notices.push(`policy: the policy file holds an uncommitted change of ${ctx.policyUncommitted.join(', ')}: it has no effect, the committed policy decides (an agent does not change its own rights, P-052); tell the operator once: they commit it themselves or it is dropped (git checkout HEAD -- <policy file> in the brain)`);
  if (ctx.domainError) notices.push(`domain: ${ctx.domainError}`);
  // Mail model 2, first run (4b step 5): the local waits go to the mail, the local message state goes (once per brain).
  if (ctx.brainDir && ctx.thread) { try { migrateLocalMail(ctx); } catch { /* retried at the next prompt */ } }
  // 3. status line (+ the waiting mail as mechanical lines, P-044; + handover of the held topic after compaction, P-026)
  const info = statusInfo(ctx);
  let status = info.line;
  const mailLine = mailNoticeLine(info.mail);
  // A brain git refuses (dubious ownership) fails every save, log and topic write: say it with the fix at start (#23).
  const gitProblem = ctx.brainDir ? gitAccessProblem(ctx.brainDir, who.git) : null;
  if (gitProblem) status += `\n${gitProblem}`;
  // The project repo too: a domain cloned through another account fails half (brain trusted, project not) without a word.
  const projectProblem = ctx.projectDir && (!ctx.brainDir || path.resolve(ctx.projectDir) !== path.resolve(ctx.brainDir)) ? gitAccessProblem(ctx.projectDir) : null;
  if (projectProblem) status += `\n${projectProblem}`;
  if (mailLine) status += `\n${mailLine}`;
  // flow-public#103: a brain without <brain>/local/comms.json called the mail of instance `default` without a key; every call
  // failed and nothing said why. One line with the fix while the mail client exists and the config does not.
  const noMail = noMailConfigLine(ctx);
  if (noMail) status += `\n${noMail}`;
  // Operator 2026-11-18: a report that fell back to an issue is no silent end; the broken mail to the maintainer is said.
  const toMaintainer = maintainerMailLine(process.env, ctx);
  if (toMaintainer) status += `\n${toMaintainer}`;
  // Spec 10.7: no status block; the first reply of a thread that holds a topic starts with the line of the topic's name.
  const named = info.held.find((t) => !isMainTopic(t)) || info.held[0];
  if (ctx.thread && named) status += `\nyour first reply in this session starts with the line "${ctx.projectName} / ${named.id}" (spec 10.7)`;
  // A thread without a topic wrote the name of its skill there, so the line read like a topic (operator 2026-11-17).
  // The topic comes from the operator's first message (operator 2026-11-17: a first message "Téma: Xy" got "bez témy").
  else if (ctx.thread && ctx.brainDir) status += `\nyour first reply in this session starts with the line "${ctx.projectName} / <topic>": the topic comes from the operator's first message (the one it names, "Téma: X", or the open topic it continues, else a new one); claim or create it before the reply; "${ctx.projectName} / bez témy" for a reply without work: an answer you get by reading (no change, no file) is no work and takes no topic (spec 10.7, P-012; never a skill or thread name in place of the topic)`;
  if (ctx.brainDir && ctx.thread) {
    const recorded = recordRules ? { rules_hash: rulesHash(rules.text), rules_sections: rulesSections(rules.text) } : null;
    // A compaction runs inside a turn: the turn keeps who started it (a turn a message started read as the operator's
    // after it and the locks of P-047 were off, audit 2026-11-22). Any other start is before the first prompt of the session.
    updateThreadState(ctx.brainDir, ctx.thread, (state) => ({ ...state, turn_source: source === 'compact' ? state.turn_source || 'operator' : 'operator', session_source: source, mail_signaled: info.mail.count, last_status: info.line, rules_hash: recorded ? recorded.rules_hash : state.rules_hash ?? null, rules_sections: recorded ? recorded.rules_sections : state.rules_sections ?? null, rules_hook: rulesHook, rules_start: recorded && rulesHook && session ? { session, at: new Date(startedAt).toISOString() } : state.rules_start ?? null, ...(partsHook && session ? { boot_full_session: session } : {}) }));
    registerHeldTopics(ctx, info, brainCurrent);
  }
  if (source === 'compact' && ctx.brainDir) {
    // The compaction summary is no source of rules (agentic-flow-public#18: a thread begun before a migration took the
    // rules of the old brain from its summary as valid and passed its own script default off as the operator's rule).
    status += `\nPo kompakcii (P-019): pravidlá a pokyny platia iba z kontextu tohto štartu („## Pravidlá“ a tento blok), z brainu (find) a z handoveru; pravidlo, hodnota alebo pokyn iba zo zhrnutia (stará pamäť, iný brain, archív migrácie) je nepotvrdený: over ho alebo sa spýtaj operátora; vlastnú hodnotu nevydávaj za pokyn operátora`;
    const held = info.held;
    if (held.length && held[0].handover) {
      // A handover saved long before the compaction must not overrule the newer summary (operator 2026-11-16).
      const age = handoverAgeLine(ctx.brainDir, held[0].id, readThreadState(ctx.brainDir, ctx.thread).compacted_at || null);
      status += `\nHandover (podklad zadania a stavu, P-026):\n${shownHandover(held[0].handover.trim(), handoverFile(ctx, held[0].id)).replace(/^## /gm, '### ')}${age ? `\n${age}` : ''}`;
    }
  }
  // Skill snapshot (operator 2026-11-18): after /clear the context is empty; the handover of the held topic is its state.
  const kept = info.held.find((t) => !isMainTopic(t));
  if (source === 'clear' && kept?.handover) status += `\nPo /clear (P-026): kontext je prázdny, téma ${kept.id} ostáva tvoja a jej stav je tento handover (zadanie, Hotové, Ďalší krok); pokračuj z neho, nie z pamäte:\n${shownHandover(kept.handover.trim(), handoverFile(ctx, kept.id)).replace(/^## /gm, '### ')}`;
  // Spec 3.9 and 10.5 (plan B6): the supervisor's session starts with the overview of the topics of this machine and its
  // open obligations of the mail (what it owes and awaits); the overview is the same as overview.mjs prints.
  if (isSupervisorSession(ctx)) {
    try { for (const line of overviewLines(overview({ ctx, owed: info.mail.obligations?.owed || [] }))) status += `\n${line}`; } catch (err) { status += `\noverview: not read (${err.message})`; }
    for (const line of obligationLines(info.mail.available ? info.mail.obligations : null)) status += `\n${line}`;
  } else if (ctx.brainDir) {
    // The work files of this brain over the limit, shown on the machine that holds them (operator 2026-11-20: the finding
    // went only to the supervisor, who does not see that disk; topic main and three topics under the topic limit were
    // over the limit of the brain and no thread of the machine saw a line). One walk of tmp/ per session start.
    try { const work = repoWorkFinding(ctx.brainDir, layoutOf(ctx.brainDir)); if (work) status += `\nwork files over the limit: ${work.text}`; } catch { /* an unknown layout: the start names it elsewhere */ }
  }
  // repo knowledge of the session repo and held code topics (D-0002): one line each, the HANDOVER of a topic's repo in full.
  for (const line of repoKnowledgeLines(ctx)) status += `\n${line}`;
  // catalog of project data (scripts/catalog/hooks.mjs): 1 line per source, computed by session-start after its scan.
  for (const line of catalogLines) status += `\n${line}`;
  // spec 4 and 6.1: profile.md of the operator repo -> osoby/<operator>.md, at every start (plan B9, O9).
  const profile = operatorProfile();
  if (profile.lines) status += `\n${profile.lines.join('\n')}`;
  else notices.push(profile.notice);
  try { const line = postsLine(ctx, profile.person?.id || null); if (line) status += `\n${line}`; } catch { /* a broken post: the board names it */ }
  // The session folder made real at session start (session-start t3Session, realSessionDirs).
  if (t3Note) status += `\n${t3Note}`;
  parts.push(`${BOOT_MARKERS[1]}\n${status}`);

  // 4-6. indexes and open topics
  let indexes = { text: { memory: '', decisions: '' }, warnings: [] };
  let shown = { memory: '', decisions: '' };
  let topics = [];
  if (ctx.brainDir) {
    indexes = buildIndexes(ctx.brainDir, ctx.policy);
    shown = shownIndexes(indexes.records, who, { held: info.held.map((t) => t.id), limit: indexLimit(ctx.policy, 'decisions'), indexRel: toPosix(path.relative(ctx.brainDir, indexes.files.decisions)) });
    topics = heldTopicsAll(ctx);
    notices.push(...indexes.warnings.map((w) => `limit: ${w}`));
    notices.push(...fixedWorkarounds(ctx));
    // CLAUDE.md is loaded unchecked into every session and goes stale; its knowledge belongs in brain (P-007, operator 2026-11-03).
    const stray = ['CLAUDE.md', 'CLAUDE.local.md'].filter((f) => fs.existsSync(path.join(ctx.projectDir, f)));
    if (stray.length) notices.push(`${stray.join(', ')} in the project: loaded into every session unchecked, so it goes stale; move what is still valid into brain (workflow:save) and delete it (git rm), after the current unit of work (P-007)`);
  }
  const given = '(v kontexte zo štartu tejto session; nové záznamy nájde find)';
  parts.push(`${BOOT_MARKERS[2]}\n${bulkGiven ? given : shown.memory || '(prázdny)'}`);
  parts.push(`${BOOT_MARKERS[3]}\n${bulkGiven ? given : shown.decisions || '(prázdny)'}`);
  parts.push(`${BOOT_MARKERS[4]}\n${bulkGiven ? given : topics.length ? topics.map((t) => `open: ${topicLine(t)}`).join('\n') : '(žiadne)'}`);

  // skills of the brain into the project (P-017)
  if (ctx.brainDir) {
    try {
      notices.push(...syncBrainSkills({ projectDir: ctx.harnessDir, brainDir: ctx.brainDir, harness, repoSources: skillSources(ctx), domainBrainDir: ctx.layers?.projectBrain ? ctx.layers.domainBrain : null }).inUse);
      // The domain root deploys the skills of all repos: an old copy in a repo root goes (dropRepoCopies, report-547bb76c),
      // and a crontab line that ran it gets a warning with the new path (report-162928c4).
      if (ctx.domain?.root && path.resolve(ctx.harnessDir) === path.resolve(ctx.domain.root)) {
        const repoDirs = [...new Set([ctx.brainDir, ...domainRepos(ctx.domain, ctx.brainDir).map((r) => r.dir)].map((d) => path.resolve(d)))];
        notices.push(...crontabDropNotes(ctx.harnessDir, repoDirs, dropRepoCopies(repoDirs, { harness }), { harness }).map((w) => `warning: ${w}`));
      }
    } catch (err) {
      notices.push(err.message);
    }
    // The icon of the domain project (domain root only): copied from the brain, taken from a repo, or asked for.
    try { notices.push(...ensureDomainIcon(ctx)); } catch (err) { notices.push(`ikona domény: ${err.message}`); }
  }

  // 7. version and configuration notices
  const version = [pluginVersionLine()];
  if (!ctx.brainDir) {
    const rel = ctx.brainInfo?.brainRel;
    version.push(!ctx.brainInfo
      ? `brain: none (optional, P-024): project without its own brain; do not propose one, it is created only on the operator's instruction`
      : ctx.brainInfo.error || `brain not found at ${rel}; propose: node <plugin>/bin/brain-init.mjs ${rel} (only after operator approval, P-024)`);
  }
  version.push(...dataMapLines(ctx));
  // The harness names its own scratchpad in the system temp dir; the write hook refuses it (P-052) and the refusal cost
  // turns (alice 2026-11-07: a patch script in /tmp was refused, the work waited for the operator).
  if (harness === 'claude-code') {
    // Layout 2 (D-0048): the work files belong to the held topic (temy/<topic>/tmp, main without one), outside git; a
    // brain in layout 2 holds them (D-0056), else the project repo.
    const v1 = hasScratch(topicHome(ctx.brainDir, ctx.projectDir));
    const here = toPosix(workDir(ctx));
    version.push(`work files: ${here}/ (gitignored${v1 ? '' : `; per topic ${topicWorkLabel(ctx.brainDir, ctx.projectDir)}, the topic this thread holds or main`}); the harness "scratchpad directory" in the system temp dir is not used here: Write/Edit and shell commands there go to ${v1 ? 'this scratch/' : 'this folder'} (read the file there), other writes outside the project (/tmp, $TMPDIR, mktemp) are refused (P-052)`);
  }
  // The limit lines stand first, not in the last section (2026-11-29: over 10 000 chars the harness keeps this output in a
  // file and shows its first 2 KB; the lines stood at the end, so in 36 of 37 starts of one project no agent saw that a
  // limit was passed, and in 8 of them the agent never opened the file with the indexes).
  const limitLines = notices.filter((n) => n.startsWith('limit: '));
  version.push(...notices.filter((n) => !n.startsWith('limit: ')));
  parts.push(`${BOOT_MARKERS[5]}\n${version.join('\n')}`);

  const body = parts.join('\n\n') + '\n';
  const limit = limits.boot_context_chars ?? 9500;
  const overLimit = body.length + limitLines.join('\n').length > limit;
  if (overLimit && !partsHook) {
    const largest = parts.map((x) => ({ name: x.split('\n', 1)[0].replace(/^## /, ''), chars: x.length })).sort((x, y) => y.chars - x.chars).slice(0, 3);
    limitLines.unshift(`limit: boot context ${body.length} chars > ${limit}; nothing was trimmed, but the harness shows a hook output over 10 000 chars only as this 2 KB preview: read the saved file it names once (the indexes and the open topics are there), then shorten rules or run consolidate (P-022); largest: ${largest.map((x) => `${x.name} ${x.chars}`).join(', ')}`);
  }
  const whole = limitLines.length ? `${limitLines.join('\n')}\n\n${body}` : body;
  const { first: text, rest } = partsHook ? splitBoot(whole, ctx.brainDir, session) : { first: whole, rest: [] };
  return { text, rest, whole, chars: whole.length, overLimit, notices, rules, source };
}

/**
 * Layout guard of a session (spec 11.10, plan O18): the refusal when the project repo of the session does not carry the
 * layout of its brain (layoutRefusal), else null. The session start shows it in place of the boot, save refuses with it.
 */
export function layoutGuard(ctx) {
  if (!ctx?.brainDir || !ctx.projectDir) return null;
  try { return layoutRefusal(ctx.brainDir, ctx.projectDir); } catch (err) { return `data layout not readable (${err.message}); no work in this repo until it is (spec 11.10)`; }
}

/**
 * Start block "Dáta tohto repa" (D-0048): the paths of the logical names rules and skills use (zdroje, práca témy,
 * pracovné súbory, výstupy, fakt o subjekte, INDEX.md) for the layout version of this project and its brain, so no rule
 * or skill spells a folder of one layout. Topics, decisions and memory live in the brain, sources and documents in the
 * project repo; the work of a topic and its work files in a brain without scratch/ (layouts 2 and 3, D-0056), else in the
 * project repo (P-052, P-024). Layout 3 (spec 4): outputs by type in vystupy/<typ>/ and sources of the project repo; a
 * brain without them says where they go. Every branch tests the map (hasData, hasScratch), not the version.
 */
export function dataMapLines(ctx) {
  const proj = ctx?.projectDir;
  if (!proj) return [];
  const brain = ctx.brainDir || null;
  let pv;
  let bv = null;
  try { pv = dataLayoutVersion(proj); layoutOf(proj); if (brain) { bv = dataLayoutVersion(brain); layoutOf(brain); } } catch { return []; }
  const same = brain && path.resolve(brain) === path.resolve(proj);
  const P = same ? 'brain' : 'projekt';
  const at = (who, root, name, ...rest) => `${who} ${[dataRel(root, name), ...rest].filter(Boolean).join('/')}/`;
  const topic = workTopic(ctx);
  const t = topic && topic !== 'main' ? topic : '<téma>';
  // A domain root (the T3 project of the whole domain): no repo of its own; the agent picks the repo of each work.
  const rootOfDomain = brain && !!domainRootBrainDir(proj);
  // A persona brain in its domain is the session of the domain root too (config.mjs domainRootProject): it gets the repos
  // of the domain and how a work names its repo. Bob 2026-12-21 had no such line, kept a client's knowledge in the brain
  // and left the client's repo empty until the operator asked.
  const repoNames = (rootOfDomain || (same && ctx.domain)) ? domainRepos(ctx.domain, brain).map((r) => r.name) : [];
  const pick = `repá domény: ${repoNames.join(', ') || 'žiadne'}; repo práce vyber podľa úlohy: kódová téma \`topic.mjs create … --project <priečinok repa>\`, záznam repa \`--repo <repo>\``;
  // Skills say „project root“ and their scripts read data and state from the working folder. In a domain root that is no
  // repo: a skill script of one domain lost the register of blocked sites and sent fetch to them (2026-12-23). The tool of T3
  // for a pull request refused there 32 times in 5 days, each a lost step (2026-12-25).
  // A save deploys a skill only into the domain root: with „projekt“ = the work repo the path of a script led to a missing file
  // or to an older copy in the repo, which then ran (report-fbc8c998, 2026-12-27).
  const skillRoot = ctx.harnessDir || proj;
  const head = rootOfDomain
    ? `Dáta domény (dáta ${dataName(pv)}; projekt = koreň domény ${toPosix(proj)}, nie repo; brain = repo ${toPosix(brain)}; ${pick}; skripty skillov spúšťaj z koreňa repa práce, ale vždy z nasadenej kópie v koreni domény (\`cd <repo> && node ${toPosix(proj)}/.claude/skills/<skill>/<skript>\`): \`<projekt>/.claude/skills/\` v skille je ${toPosix(proj)}/.claude/skills/ (kópia v repe chýba alebo je staršia), inak je „projekt“ v skille repo práce, nie koreň domény ani brain; pull request: \`cd <worktree> && gh pr create …\` a potom \`link_pull_request\`, lebo \`pull_request_create\` nástroja T3 koreň s viacerými repami odmietne; cesta nižšie je od koreňa repa, ktoré riadok menuje):`
    : `Dáta tohto repa (dáta ${dataName(pv)}${brain && !same && bv !== pv ? `, brain dáta ${dataName(bv)}` : ''}; ${same ? `brain = projekt = repo ${toPosix(proj)}${repoNames.length ? `; ${pick}` : ''}` : `projekt = repo ${toPosix(proj)}${brain ? `, brain = repo ${toPosix(brain)}` : ''}`}${skillRoot === proj ? '' : `; \`<projekt>/.claude/skills/\` v skille je ${toPosix(skillRoot)}/.claude/skills/`}; cesta nižšie je od koreňa repa, ktoré riadok menuje):`;
  const index = [[P, proj], ...(brain && !same ? [['brain', brain]] : [])].filter(([, root]) => hasData(root, 'index')).map(([who]) => `${who} INDEX.md (generuje workflow pri zápise, ručne nie)`);
  // D-0056: a brain without scratch/ holds the whole topic (work, tmp/), also beside a project repo in layout 1.
  const inBrain = !!brain && !hasScratch(brain);
  const home = brain && inBrain ? brain : proj;
  // Worker conclusions in zavery/ exist only where the topic home keeps documents (layout 2); layout 3 has none.
  const work = hasData(home, 'docs') ? 'handover, .tema.json, súbory práce, závery pracovníkov v zavery/' : 'handover, .tema.json, výsledky práce';
  const triaged = inBrain && !same ? ' (hotové výsledky témy sem presunie triáž pri done --topic)' : '';
  // Operator 2026-12-08: the results of a topic lie in the repo of its project (scripts/results.mjs), the brain keeps its index.
  const resultsIn = inBrain && !same && hasData(proj, 'outputs') ? `; výsledky práce témy tohto projektu ležia v ${at(P, proj, 'topics', t)} (zapíše ich save.mjs result a koniec ťahu, ručne nie; brain drží ich väzby)` : '';
  const outputs = hasData(proj, 'outputs')
    ? `výstupy podľa typu ${at(P, proj, 'outputs', '<typ>')} (téma v hlavičke súboru)${triaged}`
    : hasData(proj, 'docs') ? `dokumenty ${at(P, proj, 'docs')}${triaged}` : 'dokumenty: brain ich nemá, idú do cieľového repa témy';
  return [
    head,
    `- zdroje (súbory zvonka, nemenia sa): ${hasData(proj, 'materialy') ? at(P, proj, 'materialy', '<téma>') : 'brain ich nemá, idú do cieľového repa témy'}`,
    hasScratch(proj) && !inBrain
      ? `- práca témy: handover ${brain ? at('brain', brain, 'topics', t) : 'bez brainu'}, výsledky práce ${at(P, proj, 'materialy', t)}`
      : `- práca témy (${work}): ${brain ? at('brain', brain, 'topics', t) : at(P, proj, 'topics', t)}${resultsIn}`,
    // The helper folder is named here, where an agent reads the path (it was named only by the line of a folder over the
    // size limit); `work-dir.mjs --helper` gives it for the topic the thread holds then. Topic main is not emptied.
    `- pracovné súbory (mimo gitu, ${same || inBrain ? 'v brainu' : 'v repe projektu'}): ${toPosix(workDir(ctx))}/${hasScratch(topicHome(ctx.brainDir, ctx.projectDir)) ? '' : `; jednorazový skript a výstup jedného kroku do ${HELPER_DIR}/ v priečinku témy (\`work-dir.mjs --helper\`; koniec ťahu ho zmaže, v téme main nie)`}`,
    `- rozhodnutia: ${brain ? at('brain', brain, 'decisions') : 'bez brainu'}${brain && !same && hasData(proj, 'outputs') ? `; rozhodnutie iba tohto projektu ide do ${at(P, proj, 'decisions')} (predvolené pri práci v jednom repe), spoločné pre projekty domény do brainu (--brain "<dôvod>")` : ''}`,
    `- výstupy: ${outputs}`,
    `- fakt o subjekte (pamäť agenta): ${brain ? at('brain', brain, 'memory') : 'bez brainu'}`,
    // Layout 1 has no INDEX.md: the block does not name it there.
    ...(index.length ? [`- INDEX.md: ${index.join(', ')}`] : []),
  ];
}

/** Records in a repo knowledge folder (memory, decisions, runbooks, skills). */
function countKnowledge(dir) {
  let n = 0;
  const kinds = knowledgeKinds(dir);
  for (const sub of Object.keys(kinds)) {
    const d = path.join(dir, ...sub.split('/'));
    if (!fs.existsSync(d)) continue;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (kinds[sub] === 'skill' ? e.isDirectory() && fs.existsSync(path.join(d, e.name, 'SKILL.md')) : e.isFile() && e.name.endsWith('.md')) n++;
    }
  }
  return n;
}

/** Start lines for repo knowledge (D-0002): `repo vedomosti: <repo> n záznamov, HANDOVER`, plus a topic repo's HANDOVER.md. */
export function repoKnowledgeLines(ctx) {
  const lines = [];
  for (const src of sessionKnowledgeSources(ctx)) {
    const handover = dataPath(src.dir, 'repoHandover');
    const has = fs.existsSync(handover);
    lines.push(`repo vedomosti: ${src.repo}${src.topic ? ` (téma ${src.topic})` : ''} ${countKnowledge(src.dir)} záznamov, ${has ? 'HANDOVER' : 'bez HANDOVER'}`);
    if (has && src.topic) lines.push(`HANDOVER ${src.repo} (stav projektu):\n${fs.readFileSync(handover, 'utf8').trim().replace(/^## /gm, '### ')}`);
  }
  return lines;
}

/** All open topics, one line each (P-021 item 6); the limit is reported through index warnings. */
function heldTopicsAll(ctx) {
  return ctx.brainDir ? readTopics(ctx.brainDir) : [];
}

export function brainRelDefault(projectDir) {
  return `../${path.basename(projectDir)}-brain`;
}
