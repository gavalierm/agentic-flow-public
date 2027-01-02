// Overview of the supervisor without an agent (flow v2 spec 3.9, 4.2.2, 10.2; plan B6, O6, O23): code reads the topic
// record (`.tema.json`: turn.state, turn.alarm_at, turn.stuck, mode, holder) and the last push of the state of every open topic of every
// domain of this machine, in the layout of each brain (layout 2 temy/, layout 3 topics/), and lists what waits for the
// supervisor's review:
//   1. stuck steps (10.2: the continuation reached its cap; the question already waits for the operator);
//   2. idle locks (4.2.2: inactivity from the last push of the topic state, not counted while the state is otázka, hotovo
//      or čakám before its alarm, after a missed alarm from the alarm's time; over overview.idle_days, default 30:
//      operator 2026-11-19, a lock idle for hours is no finding): propose a takeover to the operator;
//   3. topics hotovo without work outside mode discussion (10.6 item 4) and without a question the supervisor owes an answer
//      to, for overview.idle_days since the last push of the state: propose closing to the operator.
// The overlap of topics (3.9.4) stays the supervisor's judgement: no code here. Read only; nothing here writes a brain.
// The wake job `overview` (bin/overview.mjs wake) mails the supervisor only when a finding is new.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { git, localTime, readJson, writeJson, relPosix, machineConfigDir } from './util.mjs';
import { tryLock } from './lock.mjs';
import { machineRoot, sameMachine, brainExists, BRAIN_COMMIT_TAG, DOMAIN_MARKER } from './config.mjs';
import { domainBrains, subdirs } from './stores.mjs';
import { domainRepos } from './repo-knowledge.mjs';
import { layoutOf, dataPath } from './layout.mjs';
import { listTopicRecords } from './topic-files.mjs';
import { isMainTopic, commsProjectName, supervisorOf } from './comms.mjs';
import { DONE, QUESTION, WAITING } from './topic-state.mjs';

/** Policy defaults (plan O23): the interval of the wake job and the inactivity threshold of a lock. */
export const OVERVIEW_INTERVAL_MIN = 30;
export const STALE_HOURS = 12;
export const overviewIntervalMs = (policy) => (Number(policy?.overview?.interval_min) > 0 ? Number(policy.overview.interval_min) : OVERVIEW_INTERVAL_MIN) * 60_000;
/**
 * Operator 2026-11-19: the overview reports a topic idle for 30 days (policy overview.idle_days), not for hours: an idle
 * lock, and a topic hotovo without work counted from the last push of its state, so work on it starts the count again
 * (a topic hotovo, worked on, hotovo again was mailed as a new finding each time).
 */
export const IDLE_DAYS = 30;
// The marks of the list Čo som zameškal (scripts/missed.mjs), here because the session start reads them for the line of
// the nástenka and loads this module anyway (missed.mjs would add its imports to every start).
/** The first list of a repo reads the last FIRST_DAYS days. */
export const FIRST_DAYS = 7;
/** The marks of this machine: { marks: { <repo dir>: { sha, at } } }. WORKFLOW_MISSED_STATE replaces the file (tests). */
export const markFile = (env = process.env) => env.WORKFLOW_MISSED_STATE || path.join(machineConfigDir(env), 'missed.json');
export const readMarks = (env = process.env) => readJson(markFile(env), null)?.marks || {};
export const idleHours = (policy, env = process.env) => {
  if (Number(env.WORKFLOW_OVERVIEW_IDLE_HOURS) > 0) return Number(env.WORKFLOW_OVERVIEW_IDLE_HOURS);
  const days = Number(policy?.overview?.idle_days);
  return (days > 0 ? days : IDLE_DAYS) * 24;
};

const ms = (v) => {
  const t = typeof v === 'number' ? v : Date.parse(v || '');
  return Number.isFinite(t) ? t : null;
};

/**
 * Since when the inactivity of a lock counts (spec 4.2.2), or null while it does not count: the state otázka or hotovo
 * (the topic waits rightfully or has no work), čakám before its alarm time. After a missed alarm it counts from the
 * alarm's time, or from a later push. Another state (none yet) counts from the last push.
 */
export function lockIdleSince({ state = null, alarmAt = null, lastPush = null, now = Date.now() } = {}) {
  if (state === QUESTION || state === DONE) return null;
  const push = ms(lastPush);
  const alarm = ms(alarmAt);
  if (state === WAITING && alarm !== null) {
    if (ms(now) < alarm) return null;
    return Math.max(alarm, push ?? alarm);
  }
  return push;
}

/** Inactivity of a lock in hours when it reaches `hours` (the overview: overview.idle_days): { since, hours } or null. */
export function lockInactivity(facts, hours = STALE_HOURS) {
  const since = lockIdleSince(facts);
  if (since === null) return null;
  const idle = (ms(facts.now ?? Date.now()) - since) / 3600_000;
  return idle >= hours ? { since: new Date(since).toISOString(), hours: Math.floor(idle) } : null;
}

/** Items of a stuck step: turn.stuck is the list of the Ďalší krok items marked at the wake that reached the cap (10.2, B4). */
export function stuckItems(stuck) {
  return Array.isArray(stuck) ? stuck.map((s) => String(s).trim()).filter(Boolean) : [];
}

/**
 * Time (ISO) of the last commit of the topic state (its record and handover) in the brain, or null. A migration of the
 * data moves every topic and is no work on one (2026-12-16: 8 topics idle since 12. 11. counted from the migration of
 * 16. 11.); its subject is COMMIT_SUBJECT of scripts/migrate.mjs and scripts/migrate-3.mjs, not imported: the session
 * start loads this module.
 */
const MIGRATION_SUBJECT = '] migrate data ';
export function lastStatePush(brainDir, id) {
  const L = layoutOf(brainDir);
  const files = [...new Set([L.topicFile, L.holderFile, L.handover])].map((f) => relPosix(brainDir, dataPath(brainDir, 'topics', id, f)));
  const r = git(['log', '-1', '--format=%cI', '--fixed-strings', '--invert-grep', `--grep=${MIGRATION_SUBJECT}`, '--', ...files], { cwd: brainDir });
  return r.ok && r.stdout.trim() ? r.stdout.trim() : null;
}

/**
 * The findings of one open topic: [{ kind: 'stuck'|'lock'|'done', ... }]. `rec` is a listTopicRecords entry, `owed` the
 * supervisor's owed items of the mail ({ from_topic }), a topic with one is not proposed for closing (3.9.3).
 */
export function topicFindings(rec, { now = Date.now(), hours = STALE_HOURS, lastPush = null, owed = [] } = {}) {
  const topic = rec.topic || {};
  if (isMainTopic({ ...topic, id: rec.id })) return [];
  const turn = topic.turn && typeof topic.turn === 'object' ? topic.turn : {};
  const holder = rec.holder || {};
  const out = [];
  const stuck = stuckItems(turn.stuck);
  if (stuck.length) out.push({ kind: 'stuck', items: stuck });
  if (holder.thread) {
    const idle = lockInactivity({ state: turn.state || null, alarmAt: turn.alarm_at || null, lastPush, now }, hours);
    if (idle) out.push({ kind: 'lock', holder: holder.thread, machine: holder.machine || null, since: idle.since, hours: idle.hours, state: turn.state || null });
  }
  const owes = owed.some((w) => w && w.from_topic === rec.id);
  const doneFor = ms(lastPush) === null ? Infinity : (ms(now) - ms(lastPush)) / 3600_000;
  // A standing topic has no end and a paused one was put aside on purpose (P-036): neither is proposed for closing.
  if (turn.state === DONE && !topic.standing && topic.state !== 'paused' && topic.mode !== 'discussion' && !owes && doneFor >= hours) out.push({ kind: 'done', since: lastPush, machine: holder.machine || null });
  return out;
}

/** Brains of the machine: every domain under the projects root (`root`, else the saved one, else the parent of `ctx`'s domain). */
export function overviewRoot({ root = null, ctx = null, env = process.env } = {}) {
  if (root) return path.resolve(root);
  const saved = machineRoot(env);
  if (saved) return saved;
  return ctx?.domain?.root ? path.dirname(path.resolve(ctx.domain.root)) : null;
}

/**
 * The overview of the machine: { root, brains, topics, findings }. Each finding names its domain, brain and topic.
 * `brains` may be given (tests, one brain); else every brain of every domain under the root.
 */
export function overview({ root = null, ctx = null, brains = null, now = Date.now(), policy = null, owed = [], env = process.env } = {}) {
  const base = brains ? null : overviewRoot({ root, ctx, env });
  const list = brains || (base ? domainBrains(base) : []);
  const hours = idleHours(policy || ctx?.policy, env);
  const findings = [];
  const scanned = [];
  let topics = 0;
  for (const b of list) {
    let recs = [];
    try { recs = listTopicRecords(b.dir); scanned.push(b.dir); } catch { recs = []; }
    for (const rec of recs) {
      if (isMainTopic({ ...rec.topic, id: rec.id })) continue;
      topics++;
      const lastPush = lastStatePush(b.dir, rec.id) || rec.holder?.since || rec.topic?.created || null;
      for (const f of topicFindings(rec, { now, hours, lastPush, owed })) {
        findings.push({ ...f, domain: b.domainRoot ? path.basename(b.domainRoot) : null, brain: b.name, brainDir: b.dir, id: rec.id, subject: rec.topic?.subject || '' });
      }
    }
    // The work files of a brain over the limit are no finding of the overview (operator 2026-11-21: tidying them is the
    // duty of the threads of that brain on the machine that holds them; a finding mailed to the supervisor, who does not
    // see that disk, only made mail, reports and waits). The start of a session of that brain names them (scripts/boot.mjs).
  }
  return { root: base, brains: list.length, scanned, topics, findings };
}

const where = (f) => `${f.domain ? `${f.domain}/` : ''}${f.brain}/${f.id}`;
const subject = (f) => (f.subject ? ` (${String(f.subject).replace(/\s+/g, ' ').slice(0, 80)})` : '');

/** One line of a finding. */
export function findingLine(f) {
  if (f.kind === 'stuck') return `stuck: ${where(f)}${subject(f)}: ${f.items.join('; ')}; the question waits for the operator, instruct the manager only within your jurisdiction (spec 3.9.1)`;
  if (f.kind === 'lock') return `idle lock: ${where(f)}${subject(f)} held by ${f.holder}${f.machine ? ` on ${f.machine}` : ''}, inactive ${f.hours >= 48 ? `${Math.floor(f.hours / 24)} d` : `${f.hours} h`} since ${localTime(f.since)} (state ${f.state || '-'}): propose a takeover to the operator (spec 4.2.2)`;
  return `done without work: ${where(f)}${subject(f)} is hotovo${f.since ? ` since ${localTime(f.since)}` : ''}: propose closing to the operator (spec 3.9.3)`;
}

/** The key of a finding: a new key wakes the supervisor (the same finding mails once). */
export const findingKey = (f) => `${f.kind}|${f.brainDir}|${f.id}|${f.kind === 'stuck' ? f.items.join(';') : f.kind === 'lock' ? f.since : ''}`;

/** The overview as lines: a head line, then a line per finding. */
export function overviewLines(res) {
  const head = res.findings.length
    ? `overview: ${res.findings.length} finding(s) in ${res.topics} open topic(s) of ${res.brains} brain(s)`
    : `overview: nothing waits for the supervisor (${res.topics} open topic(s) of ${res.brains} brain(s))`;
  return [head, ...res.findings.map(findingLine)];
}

/** `--since` of the work list: an ISO date or `<n>d` (days back from `now`); the time in ms, or null when it is neither. */
export function sinceTime(value, now = Date.now()) {
  const days = /^(\d+)d$/.exec(String(value ?? '').trim());
  if (days) return ms(now) - Number(days[1]) * 86400_000;
  const at = Date.parse(String(value ?? ''));
  return Number.isNaN(at) ? null : at;
}

const day = (iso) => String(iso || '').slice(0, 10);
const oneLine = (s, n = 140) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

/**
 * The work of the machine since a time, for a reader that writes about it (operator 2026-11-23: a thread of one domain
 * writes articles from the work of all of them): per folder under the projects root its topics changed since then (open
 * and closed, with the path of the handover), the count of decisions added and the commits of its code repos without the commits of
 * the workflow scripts. A folder counts with a domain marker or with a git repo of its own (the workflow's own repos have
 * no brain). A brain gives topics and decisions, never commits: a copy of another machine's brain kept for reading gives
 * nothing. Read only; one git call per repo and per topic, so it runs on request, never in a hook.
 * [{ name, dir, topics: [{ brain, id, state, date, subject, handover }], decisions: [{ brain, count, dir }], repos: [{ name, total, commits: [{ date, subject }] }] }]
 */
export function machineWork({ root = null, ctx = null, since, limit = 30, env = process.env } = {}) {
  const base = overviewRoot({ root, ctx, env });
  if (!base) return { root: null, folders: [] };
  const iso = new Date(since).toISOString();
  const brains = domainBrains(base);
  const folders = [];
  for (const dir of subdirs(base)) {
    const own = brains.filter((b) => b.domainRoot && path.resolve(b.domainRoot) === path.resolve(dir));
    const repos = domainRepos({ root: dir }).filter((r) => fs.existsSync(path.join(r.dir, '.git')) && !brainExists(r.dir));
    if (!fs.existsSync(path.join(dir, DOMAIN_MARKER)) && !repos.length) continue;
    const folder = { name: path.basename(dir), dir, topics: [], decisions: [], repos: [] };
    for (const b of own) {
      const L = layoutOf(b.dir);
      let recs = [];
      try { recs = [...listTopicRecords(b.dir), ...listTopicRecords(b.dir, { closed: true })]; } catch { recs = []; }
      for (const rec of recs) {
        if (isMainTopic({ ...rec.topic, id: rec.id })) continue;
        const date = lastStatePush(b.dir, rec.id) || rec.topic?.updated || rec.topic?.created || null;
        if (ms(date) === null || ms(date) < since) continue;
        const handover = path.join(rec.dir, L.handover);
        folder.topics.push({ brain: b.name, id: rec.id, state: rec.topic?.state === 'closed' ? 'closed' : rec.topic?.turn?.state || rec.topic?.state || '', date: day(date), subject: oneLine(rec.topic?.subject), handover: fs.existsSync(handover) ? handover : rec.dir });
      }
      // Decisions as a count and their folder: a busy brain adds tens a week, and the topic that made them names them.
      const decisions = dataPath(b.dir, 'decisions');
      const added = git(['log', `--since=${iso}`, '--diff-filter=A', '--name-only', '--format=', '--', relPosix(b.dir, decisions)], { cwd: b.dir });
      const count = (added.ok ? added.stdout.split('\n') : []).filter((l) => l.endsWith('.md') && fs.existsSync(path.join(b.dir, l))).length;
      if (count) folder.decisions.push({ brain: b.name, count, dir: decisions });
    }
    for (const r of repos) {
      const log = git(['log', `--since=${iso}`, '--no-merges', '--format=%cs%x09%s'], { cwd: r.dir });
      const commits = (log.ok ? log.stdout.split('\n') : []).filter(Boolean).map((l) => { const [date, ...rest] = l.split('\t'); return { date, subject: rest.join('\t') }; })
        .filter((c) => !c.subject.startsWith(`${BRAIN_COMMIT_TAG} `));
      if (commits.length) folder.repos.push({ name: r.name, total: commits.length, commits: commits.slice(0, limit).map((c) => ({ date: c.date, subject: oneLine(c.subject) })) });
    }
    folder.topics.sort((a, b) => b.date.localeCompare(a.date));
    if (folder.topics.length || folder.decisions.length || folder.repos.length) folders.push(folder);
  }
  return { root: base, since: iso, folders };
}

/** The work list as lines: a head line, then per folder its topics, decisions and repos. */
export function workLines(res) {
  const out = [`work since ${day(res.since)} under ${res.root}: ${res.folders.length} folder(s) with work (read only; a topic line ends with its handover, read only the ones you choose)`];
  for (const f of res.folders) {
    out.push(`== ${f.name}`);
    for (const t of f.topics) out.push(`topic ${t.date} ${t.id} [${t.state}] ${t.subject} -> ${t.handover}`);
    for (const d of f.decisions) out.push(`decisions: ${d.count} added -> ${d.dir}`);
    for (const r of f.repos) {
      out.push(`repo ${r.name}: ${r.total} commit(s)${r.total > r.commits.length ? `, the newest ${r.commits.length} (more: --limit <n>)` : ''}`);
      for (const c of r.commits) out.push(`  ${c.date} ${c.subject}`);
    }
  }
  return out;
}

/** The open obligations of the mail for the supervisor's session start (spec 10.5): owed and awaited, one line each. */
export function obligationLines(d) {
  if (!d) return ['obligations: comms unavailable, not checked'];
  const from = (w) => (w.from_project && w.from_topic ? `${w.from_project}/${w.from_topic}` : w.sender || '?');
  const off = d.offline ? ' (offline)' : '';
  const owed = (d.owed || []).map((w) => `owed${off}: ${w.id} ${w.level} from ${from(w)} (${w.status === 'picked' ? 'picked without an answer' : `final reply due, ${w.answer_state || '-'}`})`);
  const awaiting = (d.awaiting || []).map((a) => `awaiting${off}: ${a.id} ${a.level} -> ${a.to} | ${a.status}${a.wait_due_at ? ` | next check ${localTime(a.wait_due_at)}` : ''}`);
  return owed.length || awaiting.length ? [...owed, ...awaiting] : [`obligations${off}: nothing owed, nothing awaited`];
}

/** This session is the supervisor's: a persona brain whose mail name is the supervisor persona of the policy (plan O5). */
export function isSupervisorSession(ctx) {
  const sup = supervisorOf(ctx?.policy);
  return !!ctx?.brainDir && !!ctx.brainInfo?.persona && !!sup.persona && commsProjectName(ctx) === sup.persona;
}

/** The state of the wake job (the keys of the findings last mailed): ~/.config/agentic-flow/overview-state.json. */
export function overviewStateFile(env = process.env) {
  return env.WORKFLOW_OVERVIEW_STATE || path.join(machineConfigDir(env), 'overview-state.json');
}
export function readOverviewState(env = process.env) {
  const d = readJson(overviewStateFile(env), null);
  return d && Array.isArray(d.keys) ? d : { keys: [] };
}
/** Atomic (writeJson): a run that read the file while another one wrote it got no keys and mailed every finding as new. */
export function writeOverviewState(state, env = process.env) {
  writeJson(overviewStateFile(env), state);
}
/**
 * The lock of a wake run (`<state>.lock.d`, as the round of issue-watch): a release function, or null while another run of
 * this machine holds it, and that run then skips. The job of each wake instance of a machine starts in the same second and
 * all read and write the one state: doma-pc 2026-12-17 sent 5 overviews in 0.5 s, and a run that read the state between
 * two writes mailed 16 known findings as new (00:00 and 10:30 the next day).
 */
export const lockOverviewRun = (env = process.env) => tryLock(`${overviewStateFile(env)}.lock.d`, { staleMs: 30 * 60_000 });

/**
 * This machine mails the finding: the machine that holds the topic does, because two machines with the same brain mailed
 * each finding twice (2026-12-27). Another machine mails it only after twice the limit, when the holder's machine did not
 * act and may be gone. A topic without a holder and a stuck step are mailed by every machine.
 */
export const mailedHere = (f, { hours = IDLE_DAYS * 24, now = Date.now(), env = process.env } = {}) => !f.machine || !f.since || sameMachine(f.machine, env)
  || ms(now) - ms(f.since) >= 2 * hours * 3600_000;

/** Findings not mailed yet: those whose key the state does not hold. */
export const newFindings = (findings, state) => findings.filter((f) => !(state?.keys || []).includes(findingKey(f)));
/**
 * The keys the state keeps after a run: the findings of the brains this run read, and the earlier keys of the brains it
 * did not read. The state is one per machine and the wake job of each project reads the brains under its own root (no
 * saved projects root) or fails to read one: such a run wrote an empty state and the next run of another project mailed
 * its 8 known findings again as new (doma-pc 2026-12-16, 10:00 and 11:30).
 */
export function overviewKeys(state, res) {
  const read = new Set(res.scanned || []);
  const kept = (state?.keys || []).filter((k) => !read.has(k.split('|')[1]));
  return [...new Set([...kept, ...res.findings.map(findingKey)])];
}
