// Brain board (operator 2026-12-07: "a brain dashboard, an aggregate of the brains, what is open and in progress"): the
// state of every brain of this machine as one object for the page of bin/board.mjs: the items that wait for the operator
// (questions and tasks of the handovers, stuck steps), the open topics with their turn state and alarm, the notes, the
// knowledge (decisions, memory, skills) and the feed of the brain commits.
//   - read only: nothing here writes a brain; every reader is the one the flow already has (records, notes, topic files);
//   - a brain is read again only when its git log moved (every write of a brain is a commit, config.mjs BRAIN_COMMIT_TAG),
//     so a poll costs one stat per brain (P-079);
//   - the page never names a path: a record it may open has a `ref` and the server maps the ref to the file (refs).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { git } from '../util.mjs';
import { machineRoot, machineName, BRAIN_COMMIT_TAG } from '../config.mjs';
import { domainBrains, subdirs } from '../stores.mjs';
import { readTopics, readDecisions, readMemory, readSkills, readRules } from '../records.mjs';
import { readNotes } from '../notes.mjs';
import { handoverQuestions, handoverTasks, handoverNextStep, sectionItems } from '../brain-checks.mjs';
import { dataPath, hasData, dataName, dataLayoutVersion, layoutOf } from '../layout.mjs';
import { isMainTopic } from '../comms.mjs';
import { domainRepos } from '../repo-knowledge.mjs';
import { asList } from '../frontmatter.mjs';

/** Days of the activity strip of a topic and of a brain (commits a day), and of the feed. */
export const ACTIVITY_DAYS = 14;
/** Events of the feed kept for a brain and for the machine. */
export const FEED_BRAIN = 150;
export const FEED_MACHINE = 400;
/** Commits of one kind for one topic this close together are one event of the feed. */
const FEED_MERGE_S = 30 * 60;
const DONE_SHOWN = 8;
const PREVIEW = 320;

const str = (v) => (v === undefined || v === null ? '' : String(v));
const iso = (v) => { const s = str(v).replace(/^"|"$/g, ''); return s && !Number.isNaN(Date.parse(s)) ? s : null; };
const oneLine = (v, n = PREVIEW) => { const s = str(v).replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s; };

/**
 * One commit subject of a brain as an event of the feed, or null for a commit that says nothing to the operator (a log
 * flush, the failures of workers). { k, topic?, text }.
 */
export function feedEvent(subject) {
  const s = str(subject).startsWith(`${BRAIN_COMMIT_TAG} `) ? str(subject).slice(BRAIN_COMMIT_TAG.length + 1) : str(subject);
  if (/^(logs flush|worker failures|index\b)/.test(s)) return null;
  let m;
  if ((m = /^handover (\S+)/.exec(s))) return { k: 'handover', topic: m[1], text: '' };
  if ((m = /^turn (\S+) ([^\s;]+)/.exec(s))) return { k: 'turn', topic: m[1], text: m[2] === 'state' ? '' : m[2] };
  if ((m = /^topic create (\S+)/.exec(s))) return { k: 'create', topic: m[1], text: '' };
  if ((m = /^done --topic ([^\s:]+)/.exec(s))) return { k: 'done', topic: m[1], text: oneLine(s.slice(m[0].length).replace(/^:\s*/, ''), 160) };
  if ((m = /^results (\S+?):\s*(.*)/.exec(s))) return { k: 'result', topic: m[1], text: oneLine(m[2], 120) };
  if ((m = /^save (decision|memory|skill|note|result|source|rule|person)\b\s*(.*)/.exec(s))) return { k: m[1], text: oneLine(m[2], 160) };
  return { k: 'other', text: oneLine(s, 160) };
}

/** Feed and activity of a brain from its git log: { feed: [{ t, k, topic, text, n }], act: [n a day], topics: { id: [n a day] }, last }. */
export function brainLog(brainDir, { now = Date.now(), days = ACTIVITY_DAYS } = {}) {
  const out = { feed: [], act: Array(days).fill(0), topics: {}, last: null };
  const log = git(['log', `--since=${days}.days`, '--format=%ct%x09%s'], { cwd: brainDir, maxBuffer: 64 * 1024 * 1024 });
  if (!log.ok) return out;
  const today = new Date(now); today.setHours(0, 0, 0, 0);
  const dayOf = (sec) => { const d = new Date(sec * 1000); d.setHours(0, 0, 0, 0); return days - 1 - Math.round((today - d) / 864e5); };
  for (const line of log.stdout.split('\n')) {
    const tab = line.indexOf('\t');
    if (tab === -1) continue;
    const t = Number(line.slice(0, tab));
    const ev = feedEvent(line.slice(tab + 1));
    if (!out.last) out.last = t;
    const d = dayOf(t);
    if (d >= 0 && d < days) {
      out.act[d] += 1;
      if (ev?.topic) (out.topics[ev.topic] ||= Array(days).fill(0))[d] += 1;
    }
    if (!ev || out.feed.length >= FEED_BRAIN) continue;
    const prev = out.feed.at(-1);
    // The log is newest first: a commit merges into the newer event of its kind and topic.
    if (prev && prev.k === ev.k && (prev.topic || '') === (ev.topic || '') && (ev.topic || ev.k === 'other') && prev.t - t < FEED_MERGE_S) { prev.n += 1; continue; }
    out.feed.push({ t, k: ev.k, topic: ev.topic || null, text: ev.text, n: 1 });
  }
  return out;
}

/** State of one brain: { brain, topics, notes, decisions, memory, skills, feed, refs }. `refs`: ref -> file the server may give out. */
export function brainState(b, { now = Date.now() } = {}) {
  const domain = b.domainRoot ? path.basename(b.domainRoot) : b.name;
  const refs = new Map();
  const ref = (kind, id, abs) => { const r = `${b.name}:${kind}:${id}`; refs.set(r, abs); return r; };
  const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };
  const log = safe(() => brainLog(b.dir, { now }), { feed: [], act: [], topics: {}, last: null });
  const L = layoutOf(b.dir);

  const topics = safe(() => readTopics(b.dir), []).map((t) => {
    const done = sectionItems(t.handover, '## Hotové') || [];
    const results = t.results && typeof t.results === 'object' ? Object.entries(t.results) : [];
    return {
      key: `${b.name}/${t.id}`, brain: b.name, domain, id: t.id, main: isMainTopic(t),
      title: str(t.title), subject: str(t.subject), task: oneLine((sectionItems(t.handover, '## Zadanie') || []).join(' ') || t.task, 700),
      cls: str(t.class), kind: str(t.kind), mode: str(t.mode), project: str(t.project || t.repos?.main),
      state: str(t.turn?.state), alarmAt: iso(t.turn?.alarm_at), stuck: asList(t.turn?.stuck).map(str),
      created: iso(t.created), updated: iso(t.updated) || iso(t.created),
      holder: t.holder?.thread ? { thread: str(t.holder.thread), machine: str(t.holder.machine), mode: str(t.holder.mode), since: iso(t.holder.since) } : null,
      next: handoverNextStep(t.handover) || [], questions: handoverQuestions(t.handover) || [], tasks: handoverTasks(t.handover) || [],
      done: done.slice(-DONE_SHOWN).map((s) => oneLine(s, 260)), doneN: done.length,
      results: results.length, artifacts: results.filter(([, r]) => r?.url).map(([name, r]) => ({ name, url: str(r.url) })),
      act: log.topics[t.id] || null,
      ref: ref('handover', t.id, dataPath(b.dir, 'topics', t.id, L.handover)),
    };
  });

  const notes = [];
  if (hasData(b.dir, 'notes')) {
    for (const dir of safe(() => subdirs(dataPath(b.dir, 'notes')), [])) {
      const channel = path.basename(dir);
      for (const n of safe(() => readNotes(b.dir, channel), [])) {
        notes.push({ brain: b.name, domain, channel, id: n.id, title: n.title, state: n.state, created: iso(n.created), updated: iso(n.data.updated), closed: iso(n.data.closed),
          topic: str(n.data.topic), reason: oneLine(n.data.reason, 240), preview: oneLine(n.body), ref: ref('note', `${channel}/${n.id}`, path.join(b.dir, n.rel)) });
      }
    }
  }

  const decisions = safe(() => readDecisions(b.dir), []).map((r) => ({ brain: b.name, domain, id: str(r.id || r.key).toUpperCase(), title: str(r.title || r.name), topic: str(r.data.topic), created: str(r.data.created),
    origin: str(r.origin), relates: r.relates_to, supersedes: asList(r.data.supersedes).map(str), ref: ref('decision', r.key, r.abs) }));
  const memory = safe(() => readMemory(b.dir), []).map((r) => ({ brain: b.name, domain, id: r.key, type: str(r.type), title: r.description, created: str(r.data.created), updated: str(r.data.updated),
    origin: str(r.origin), relates: r.relates_to, ref: ref('memory', r.key, r.abs) }));
  const skills = safe(() => readSkills(b.dir), []).map((r) => ({ brain: b.name, domain, id: r.skillName, owner: r.owner, title: r.description, created: str(r.data.created), updated: str(r.data.updated),
    ref: ref('skill', `${r.owner}/${r.skillName}`, r.abs) }));
  const rules = safe(() => readRules(b.dir), []).length;

  const brain = {
    name: b.name, domain, dir: b.dir, layout: safe(() => dataName(dataLayoutVersion(b.dir)), ''), last: log.last, act: log.act,
    repos: safe(() => domainRepos({ root: b.domainRoot }, b.dir).map((r) => r.name), []),
    counts: { topics: topics.filter((t) => !t.main).length, decisions: decisions.length, memory: memory.length, skills: skills.length, rules, notesOpen: notes.filter((n) => n.state === 'open').length },
  };
  return { brain, topics, notes, decisions, memory, skills, feed: log.feed.map((e) => ({ ...e, brain: b.name, domain })), refs };
}

/** What moves when a brain is written: its git log (size and time), else its HEAD. */
export function brainStamp(brainDir) {
  for (const rel of ['.git/logs/HEAD', '.git/HEAD']) {
    try { const st = fs.statSync(path.join(brainDir, rel)); return `${st.size}:${st.mtimeMs}`; } catch { /* next */ }
  }
  return '';
}

/**
 * The board of a machine: `refresh()` reads the brains whose git log moved (true when the state changed), `state()` is
 * the object for the page, `file(ref)` the path of a record the page may open (null for anything else).
 */
export function createBoard({ root = null, env = process.env } = {}) {
  const base = root ? path.resolve(root) : machineRoot(env);
  const parts = new Map();
  let version = '';
  let body = null;
  const refresh = ({ now = Date.now() } = {}) => {
    const brains = base ? domainBrains(base) : [];
    let changed = false;
    for (const name of [...parts.keys()]) if (!brains.some((b) => b.name === name)) { parts.delete(name); changed = true; }
    for (const b of brains) {
      const stamp = brainStamp(b.dir);
      const have = parts.get(b.name);
      // The activity strips are by day: a brain nobody wrote is read again when the day changes.
      const day = new Date(now).toDateString();
      if (have && have.stamp === stamp && have.day === day) continue;
      parts.set(b.name, { stamp, day, ...brainState(b, { now }) });
      changed = true;
    }
    if (!changed && body) return false;
    const all = [...parts.values()];
    const flat = (k) => all.flatMap((p) => p[k]);
    body = {
      machine: machineName(env), root: base,
      brains: all.map((p) => p.brain).sort((a, b) => a.domain.localeCompare(b.domain)),
      topics: flat('topics'), notes: flat('notes'), decisions: flat('decisions'), memory: flat('memory'), skills: flat('skills'),
      feed: flat('feed').sort((a, b) => b.t - a.t).slice(0, FEED_MACHINE),
    };
    const next = crypto.createHash('sha1').update(JSON.stringify(body)).digest('hex').slice(0, 12);
    if (next === version) return false;
    version = next;
    return true;
  };
  return {
    root: base,
    refresh,
    state: () => ({ version, at: new Date().toISOString(), ...body }),
    version: () => version,
    brains: () => (base ? domainBrains(base) : []),
    file: (r) => { for (const p of parts.values()) if (p.refs.has(r)) return p.refs.get(r); return null; },
  };
}
