// Generated local indexes (P-039, P-010, P-022). Never committed: <brain>/local/index/.
import fs from 'node:fs';
import path from 'node:path';
import { writeText, localTime } from './util.mjs';
import { readMemory, readDecisions, readRules, readSkills, readTopics } from './records.mjs';
import { foreignAuthor, byTag, isOperatorMemory } from './authors.mjs';
import { dataPath } from './layout.mjs';

export function topicLine(t) {
  const holder = t.holder?.thread || '-';
  const next = t.next ? `, next: ${t.next}` : '';
  const state = t.state === 'paused' && t.paused_until ? `paused until ${localTime(t.paused_until)}` : t.state || 'working';
  return `${t.id} (${state}, ${holder}${next})`;
}

const memoryLine = (r, by = null) => `- ${r.key}: ${r.description}${byTag(by)}`;
const decisionLine = (r, by = null) => `- ${r.id || r.key}: ${r.title || r.description}${r.status && r.status !== 'valid' ? ` [${r.status}]` : ''}${byTag(by)}`;

/**
 * Memory and decision index as the session start shows them (P-021 items 4, 5), with the record authors of
 * scripts/authors.mjs: a record of another operator ends with `[by <name>]`; another operator's own memory (type operator,
 * their preferences) is one count line instead of its lines. The files in local/index/ stay without authors.
 */
/** The limits of the indexes: the key of policy.limits and the default, once (the start, the save and the Stop hook read them here). */
const INDEX_LIMITS = { memory: ['memory_index_lines', 50], decisions: ['decision_index_lines', 50], skills: ['skills_list_chars', 6000] };
export const indexLimit = (policy, name) => policy?.limits?.[INDEX_LIMITS[name][0]] ?? INDEX_LIMITS[name][1];
const indexFile = (brainDir, name) => dataPath(brainDir, 'local', 'index', `${name}.md`);

/**
 * The indexes over `percent` of their limit, from the files of the last buildIndexes (the start and every save write them):
 * [{ name, size, limit, unit }]. No file is no finding.
 */
export function indexesOver(brainDir, policy, percent = 100) {
  const over = [];
  for (const name of Object.keys(INDEX_LIMITS)) {
    let text;
    try { text = fs.readFileSync(indexFile(brainDir, name), 'utf8').replace(/\n$/, ''); } catch { continue; }
    const chars = name === 'skills';
    const size = chars ? text.length : text ? text.split('\n').length : 0;
    const limit = indexLimit(policy, name);
    if (size * 100 > limit * percent) over.push({ name, size, limit, unit: chars ? 'chars' : 'lines' });
  }
  return over;
}

/**
 * The decisions the session start shows, at most `limit` (operator 2026-12-07: 206 lines were 19 KB of every start and no
 * consolidation may delete a valid decision): those of the topics the thread holds first, then the newest; shown in the
 * order of the index. Returns { shown, hidden }.
 */
function startDecisions(decisions, held, limit) {
  if (decisions.length <= limit) return { shown: decisions, hidden: 0 };
  const num = (r) => Number(/\d+/.exec(r.id || r.key || '')?.[0] || 0);
  const mine = (r) => (held.includes(r.data?.topic) ? 1 : 0);
  const pick = new Set([...decisions].sort((x, y) => mine(y) - mine(x) || num(y) - num(x)).slice(0, limit));
  return { shown: decisions.filter((r) => pick.has(r)), hidden: decisions.length - limit };
}

export function shownIndexes(records, authors, { held = [], limit = Infinity, indexRel = null } = {}) {
  const memory = [];
  const theirs = [];
  for (const r of records.memory) {
    const by = foreignAuthor(authors, r.path);
    if (by && isOperatorMemory(r)) theirs.push(by);
    else memory.push(memoryLine(r, by));
  }
  if (theirs.length) memory.push(`foreign operator memory (other operators' preferences, not yours): ${theirs.length} [by ${[...new Set(theirs)].sort().join(', ')}]`);
  const { shown, hidden } = startDecisions(records.decisions, held, limit);
  const lines = shown.map((r) => decisionLine(r, foreignAuthor(authors, r.path)));
  if (hidden) lines.push(`+${hidden} more decisions are not shown (the older ones, those of other topics first): before you change a thing they may cover, search them (find.mjs "<thing>"${indexRel ? `, or the whole index ${indexRel}` : ''})`);
  return { memory: memory.join('\n').trim(), decisions: lines.join('\n').trim() };
}

export function buildIndexes(brainDir, policy) {
  const limits = policy?.limits || {};
  const memoryRecords = readMemory(brainDir);
  const decisionRecords = readDecisions(brainDir);
  const memory = memoryRecords.map((r) => memoryLine(r));
  const decisions = decisionRecords.map((r) => decisionLine(r));
  const topics = readTopics(brainDir).map((t) => `- ${topicLine(t)}`);
  const skills = readSkills(brainDir).map((r) => `- ${r.skillName} [${r.owner}]: ${r.description}`);
  const rules = readRules(brainDir).map((r) => `- ${r.path}: ${r.title || r.description}`);
  const text = {
    memory: memory.join('\n') + (memory.length ? '\n' : ''),
    decisions: decisions.join('\n') + (decisions.length ? '\n' : ''),
    topics: topics.join('\n') + (topics.length ? '\n' : ''),
    skills: skills.join('\n') + (skills.length ? '\n' : ''),
    rules: rules.join('\n') + (rules.length ? '\n' : ''),
  };
  const warnings = [];
  if (memory.length > indexLimit(policy, 'memory')) warnings.push(`memory index ${memory.length} lines > ${indexLimit(policy, 'memory')} (run consolidate, P-010)`);
  if (decisions.length > indexLimit(policy, 'decisions')) warnings.push(`decision index ${decisions.length} lines > ${indexLimit(policy, 'decisions')} (run consolidate: merge the decisions of one thing into one, P-008)`);
  // The persona main topic (P-045) is permanent and outside the limit.
  const openTopics = readTopics(brainDir).filter((t) => t.kind !== 'main').length;
  if (openTopics > (limits.open_topics_lines ?? 10)) warnings.push(`open topics ${openTopics} > ${limits.open_topics_lines} (P-022)`);
  const skillsChars = skills.join('\n').length;
  if (skillsChars > indexLimit(policy, 'skills')) warnings.push(`brain skills list ${skillsChars} chars > ${indexLimit(policy, 'skills')} (run consolidate, P-003)`);
  const files = {};
  for (const [name, content] of Object.entries(text)) {
    const file = indexFile(brainDir, name);
    writeText(file, content);
    files[name] = file;
  }
  return { text, files, warnings, records: { memory: memoryRecords, decisions: decisionRecords }, counts: { memory: memory.length, decisions: decisions.length, topics: topics.length, skills: skills.length } };
}

/**
 * Operator 2026-12-07: an index over FORCE_PERCENT of its limit is consolidated on an order, not on a line of the start (of
 * 94 sessions of one brain 85 saw the line and 5 ran the consolidation). The Stop hook gives the order to the thread that
 * ends a unit of work, once per FORCE_DAYS and brain (the mark is written with the order): what the consolidation cannot
 * shorten stays, the skill then tells the operator. Returns the order text, or null.
 */
const FORCE_PERCENT = 200;
const FORCE_DAYS = 7;
export function consolidationOrder(brainDir, policy, now = Date.now()) {
  const mark = dataPath(brainDir, 'local', 'consolidate-order.json');
  try { if (now - fs.statSync(mark).mtimeMs < FORCE_DAYS * 864e5) return null; } catch { /* no order yet */ }
  const over = indexesOver(brainDir, policy, FORCE_PERCENT);
  if (!over.length) return null;
  const list = over.map((o) => `${o.name} ${o.size} ${o.unit} (limit ${o.limit})`).join(', ');
  writeText(mark, `${JSON.stringify({ at: new Date(now).toISOString(), over })}\n`);
  return `the brain is over ${FORCE_PERCENT} % of an index limit: ${list}. The operator ordered it (2026-12-07): run skill workflow:consolidate now, before this turn ends, without asking. The operator already has your reply above: after the consolidation write one short reply (what was merged, the sizes before and after) with the state line`;
}
