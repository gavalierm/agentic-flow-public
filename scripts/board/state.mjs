// Brain board (operator 2026-12-07: "a brain dashboard, an aggregate of the brains, what is open and in progress"): the
// state of every brain of this machine as one object for the page of bin/board.mjs: the items that wait for the operator
// (questions and tasks of the handovers, stuck steps), the open topics with their turn state and alarm, the notes, the
// knowledge (decisions, memory, skills) and the feed of the brain commits. A brain is the brain of a domain: the board
// also names the projects of the domain (its repos) and reads the knowledge each one keeps in itself (operator 2026-12-07:
// "the brain aggregates several repos and the board does not say it").
//   - read only: nothing here writes a brain; every reader is the one the flow already has (records, notes, topic files);
//   - a brain is read again only when its git log moved (every write of a brain is a commit, config.mjs BRAIN_COMMIT_TAG)
//     or the git log of one of its repos did, so a poll costs one stat per brain and per repo (P-079; the list of the
//     repos of 9 domains is 1 ms a poll, measured 2026-12-07);
//   - the page never names a path: a record it may open has a `ref` and the server maps the ref to the file (refs). A link
//     to a rule a reply cites names its file (link.mjs boardLink): the server opens it only as the file of a ref (refOf),
//     and the refs also hold the text files of the skills, the rules of the brain and the principles and
//     rules of the workflow (operator 2026-12-10: a cited rule opens with one click).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { git, toPosix, PLUGIN_ROOT, realPathLoose } from '../util.mjs';
import { recordAuthors } from '../authors.mjs';
import { machineRoot, machineName, sameMachine, BRAIN_COMMIT_TAG } from '../config.mjs';
import { domainBrains, subdirs } from '../stores.mjs';
import { readTopics, readDecisions, readMemory, readSkills, readRules, repoRecords } from '../records.mjs';
import { readNotes, BOARD_CHANNEL } from '../notes.mjs';
import { operatorProfile, operatorRepo, readPeople } from '../people.mjs';
import { handoverQuestions, handoverTasks, handoverNextStep, sectionItems } from '../brain-checks.mjs';
import { dataPath, dataRel, hasData, dataName, dataLayoutVersion, layoutOf } from '../layout.mjs';
import { isMainTopic } from '../comms.mjs';
import { domainRepos, repoWorktrees } from '../repo-knowledge.mjs';
import { asList } from '../frontmatter.mjs';
import { PAGE_FILE_RE } from './link.mjs';

/** The value of `fn`, or `fallback` when it throws: one broken brain or file does not stop the board. */
const safe = (fn, fallback) => { try { return fn(); } catch { return fallback; } };
/** Who reads the nástenka on this machine: the person id of profile.md, or null. */
export const postReader = (env = process.env) => safe(() => operatorProfile(env).person?.id, null) || null;
/** The names of the people that `posts` name ({ id: name }); without an operator repo the ids stay as they are. */
export function postNames(posts, env = process.env) {
  const repo = posts.length ? safe(() => operatorRepo(env), null) : null;
  const ids = new Set(posts.flatMap((p) => [p.to, p.from]));
  return repo && !repo.error ? Object.fromEntries(safe(() => readPeople(repo.dir), []).filter((p) => ids.has(p.id)).map((p) => [p.id, p.name])) : {};
}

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
 * The author of a record is the author of the commit that added its file (authors.mjs: a record has no author field;
 * the name only, never the e-mail). The first commit of a file does not change, so git runs only for a store with a
 * record the board has not seen yet (P-079: one git log for 100 to 300 ms a store, not a poll). A file git does not
 * know yet is not kept: its store is asked again at the next read.
 */
const AUTHOR_OF = new Map();
function readAuthors(dir, recs) {
  const rel = (r) => toPosix(path.relative(dir, r.abs));
  const fresh = recs.filter((r) => r.abs && !AUTHOR_OF.has(r.abs) && !rel(r).startsWith('..'));
  if (!fresh.length) return;
  let files = new Map();
  try { ({ files } = recordAuthors(dir, { paths: [...new Set(fresh.map((r) => rel(r).split('/')[0]))] })); } catch { /* a board without authors */ }
  for (const r of fresh) { const name = files.get(rel(r))?.name; if (name) AUTHOR_OF.set(r.abs, name); }
}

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
  // `done --topic --cancel <id>`: the flag is no topic (the feed named the topic "--cancel").
  if ((m = /^done --topic (?:--cancel )?([^\s:]+)/.exec(s))) return { k: 'done', topic: m[1], text: oneLine(s.slice(m[0].length).replace(/^:\s*/, ''), 160) };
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

/**
 * Who works at a machine: the author of most of the last commits of its log in the brain ('' when it has none). A holder
 * names only its machine; the page names the operator a topic of another machine waits for (operator 2026-12-08: one
 * brain is shared, "waits for you" may be a thread on the machine of another operator).
 */
export function machineAuthor(brainDir, machine) {
  const r = git(['log', '-20', '--format=%an', '--', `${dataRel(brainDir, 'logs')}/${machine}`], { cwd: brainDir });
  const n = {};
  for (const a of r.ok ? r.stdout.split('\n').filter(Boolean) : []) n[a] = (n[a] || 0) + 1;
  return Object.keys(n).sort((a, b) => n[b] - n[a])[0] || '';
}

/**
 * Who created and who worked last on the topics of a brain, from one git log: { created: { id: author }, last: { id: author } }.
 *   - created: the author of the commit `topic create <id>` (operator 2026-12-15: who created the topic, at a glance on
 *     the board). A topic older than the history of its brain (a merge of brains) has no such commit;
 *   - last: the author of the newest commit that released the topic, saved its handover or ended its turn (the commits of
 *     its thread; a commit of maintenance, such as a move of results, does not count). A free topic has no holder that
 *     names its machine, so its author says whose it is (operator 2026-12-11: "Pre teba" listed topics released on the
 *     machine of another operator).
 * The log stops once every id has its author. One git log a brain, ~90 ms for 7 400 commits.
 */
export function topicAuthors(brainDir, { created = [], last = [] } = {}) {
  const want = { created: new Set(created), last: new Set(last) };
  const out = { created: {}, last: {} };
  if (!want.created.size && !want.last.size) return out;
  const tag = BRAIN_COMMIT_TAG.replace(/[[\]]/g, '\\$&');
  const r = git(['log', '-E', `--grep=^${tag} (handover|turn|topic release|topic create) `, '--format=%an%x09%s'], { cwd: brainDir, maxBuffer: 64 * 1024 * 1024 });
  for (const line of r.ok ? r.stdout.split('\n') : []) {
    const [author, subject = ''] = line.split('\t');
    const m = /^(handover|turn|topic release|topic create) (\S+)/.exec(subject.slice(BRAIN_COMMIT_TAG.length + 1));
    if (!author || !m) continue;
    const kind = m[1] === 'topic create' ? 'created' : 'last';
    if (want[kind].delete(m[2])) out[kind][m[2]] = author;
    if (!want.created.size && !want.last.size) break;
  }
  return out;
}

/**
 * Who created a topic, { who, machine } by `<brain folder>\0<id>` (brainState). It does not change, so it is kept for the
 * run of the server and git looks only for a topic the board has not seen yet (P-079).
 */
const CREATOR_OF = new Map();

/** What the page gets of a knowledge record, by its kind: one shape for a record of the brain and of a repo. */
const SHAPE = {
  decision: (r) => ({ id: str(r.id || r.key).toUpperCase(), title: str(r.title || r.name), topic: str(r.data.topic), created: str(r.data.created), origin: str(r.origin), relates: r.relates_to, supersedes: asList(r.data.supersedes).map(str) }),
  memory: (r) => ({ id: r.key, type: str(r.type), title: r.description, created: str(r.data.created), updated: str(r.data.updated), origin: str(r.origin), relates: r.relates_to }),
  skill: (r) => ({ id: r.skillName || r.key, owner: r.owner, title: r.description, created: str(r.data.created), updated: str(r.data.updated) }),
};
/** The Markdown files of a folder (not deeper), and those beside a file but the file itself. */
const mdIn = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.md')).map((e) => path.join(dir, e.name)) : []);
const mdBeside = (file) => mdIn(path.dirname(file)).filter((f) => f !== file);
/** The principles and the rules of the workflow as refs: a reply cites them (P-063) and the board opens them by their file. */
function workflowRefs() {
  const refs = new Map();
  for (const [kind, dir] of [['principle', path.join(PLUGIN_ROOT, 'docs', 'principles')], ['rule', path.join(PLUGIN_ROOT, 'rules')]]) {
    try { for (const f of mdIn(dir)) refs.set(`workflow:${kind}:${path.basename(f, '.md')}`, f); } catch { /* no such folder */ }
  }
  return refs;
}

/** The repos of the domain of a brain: the projects the brain is the brain of. */
export const brainRepos = (b) => { try { return b.domainRoot ? domainRepos({ root: b.domainRoot }, b.dir) : []; } catch { return []; } };

/**
 * State of one brain: { brain, topics, notes, decisions, memory, skills, feed, refs }. `refs`: ref -> file the server may
 * give out. `brain.repos` are the projects of the domain; a record of a project has `repo` (the brain's own has none).
 * `pageHref(file)`: the address of an HTML file on this board (link.mjs pagePath); a snapshot without a server has none.
 */
export function brainState(b, { now = Date.now(), repos = brainRepos(b), pageHref = null } = {}) {
  const domain = b.domainRoot ? path.basename(b.domainRoot) : b.name;
  const refs = new Map();
  const ref = (kind, id, abs) => { const r = `${b.name}:${kind}:${id}`; refs.set(r, abs); return r; };
  const rec = (kind, r, id, repo = null) => ({ brain: b.name, domain, ...(repo ? { repo } : {}), ...SHAPE[kind](r), author: AUTHOR_OF.get(r.abs) || '', ref: ref(repo ? `${kind}@${repo}` : kind, id, r.abs) });
  const log = safe(() => brainLog(b.dir, { now }), { feed: [], act: [], topics: {}, last: null });
  const L = layoutOf(b.dir);
  // The operator of a machine (machineAuthor), one read of git a machine; `who` names none for this machine (its operator
  // reads the board). `machineOf`: the machine of an author, the first one (this one first) whose logs the author writes.
  const here = machineName();
  const nameAt = new Map();
  const author = (machine) => { if (!nameAt.has(machine)) nameAt.set(machine, safe(() => machineAuthor(b.dir, machine), '')); return nameAt.get(machine); };
  const who = (machine) => (sameMachine(machine) ? '' : author(machine));
  let byAuthor = null;
  const machineOf = (a) => {
    if (!byAuthor) {
      byAuthor = {};
      const machines = safe(() => subdirs(dataPath(b.dir, 'logs')).map((d) => path.basename(d)), []);
      for (const m of [here, ...machines.filter((m) => m !== here)]) { const x = m === here ? author(m) : who(m); if (x && !(x in byAuthor)) byAuthor[x] = m; }
    }
    return byAuthor[a] || '';
  };

  // A page a topic showed the operator: its work file (the newest state) while it is there (a result can come from the
  // work files of a topic that closed), else the result in the repo of the project.
  const pageOf = (t, name, r) => {
    if (!pageHref || !PAGE_FILE_RE.test(name)) return '';
    if (r?.from && fs.existsSync(path.join(b.dir, r.from))) return pageHref(path.join(b.dir, r.from));
    const dir = repos.find((x) => x.name === str(t.repos?.main || t.project))?.dir || b.dir;
    return pageHref(dataPath(dir, 'topics', t.id, name));
  };
  const createdBy = new Map();
  const topics = safe(() => readTopics(b.dir), []).map((t) => {
    if (t.created_by) createdBy.set(t.id, str(t.created_by));
    const done = sectionItems(t.handover, '## Hotové') || [];
    const results = t.results && typeof t.results === 'object' ? Object.entries(t.results) : [];
    return {
      key: `${b.name}/${t.id}`, brain: b.name, domain, id: t.id, main: isMainTopic(t),
      title: str(t.title), subject: str(t.subject), task: oneLine((sectionItems(t.handover, '## Zadanie') || []).join(' ') || t.task, 700),
      cls: str(t.class), kind: str(t.kind), mode: str(t.mode), project: str(t.project || t.repos?.main),
      state: str(t.turn?.state), alarmAt: iso(t.turn?.alarm_at), stuck: asList(t.turn?.stuck).map(str),
      created: iso(t.created), updated: iso(t.updated) || iso(t.created),
      // The text comes when a detail shows it (server.mjs /api/prompt): a prompt has up to 20 000 chars.
      prompt: !!(t.prompt && typeof t.prompt === 'object'),
      holder: t.holder?.thread ? { thread: str(t.holder.thread), machine: str(t.holder.machine), who: who(str(t.holder.machine)), mode: str(t.holder.mode), since: iso(t.holder.since) } : null,
      next: handoverNextStep(t.handover) || [], questions: handoverQuestions(t.handover) || [], tasks: handoverTasks(t.handover) || [],
      done: done.slice(-DONE_SHOWN).map((s) => oneLine(s, 260)), doneN: done.length,
      results: results.length, artifacts: results.map(([name, r]) => ({ name, url: str(r?.url), page: pageOf(t, name, r) })).filter((a) => a.url || a.page),
      act: log.topics[t.id] || null,
      ref: ref('handover', t.id, dataPath(b.dir, 'topics', t.id, L.handover)),
    };
  });
  // A free topic waits for the operator whose thread worked on it last: `last` { machine, who } is the machine of that
  // operator (the machine whose logs the author writes), so a topic released on another machine does not wait for the
  // reader of this board. An author of no known machine leaves `last` empty: the topic stays with the reader.
  // Who created a topic (`creator` { who, machine }, operator 2026-12-15): the author of its `topic create` commit, else (a
  // topic older than the history of its brain) the operator of its holder's machine when the holder is the thread that
  // created it (`created_by`). Both come from one git log (topicAuthors).
  const key = (t) => `${b.dir}\0${t.id}`;
  const free = topics.filter((t) => !t.holder && !t.main);
  const fresh = topics.filter((t) => !t.main && !CREATOR_OF.has(key(t)));
  const found = free.length || fresh.length ? safe(() => topicAuthors(b.dir, { created: fresh.map((t) => t.id), last: free.map((t) => t.id) }), null) : null;
  for (const t of free) {
    const a = found?.last[t.id];
    const m = a ? machineOf(a) : '';
    if (a) t.last = m ? { machine: m, who: m === here ? '' : a } : null;
  }
  for (const t of fresh) {
    const a = found?.created[t.id];
    const h = t.holder && createdBy.get(t.id) === t.holder.thread ? t.holder.machine : '';
    const c = a ? { who: a, machine: machineOf(a) } : h ? { who: author(h), machine: h } : null;
    if (c) CREATOR_OF.set(key(t), c);
  }
  for (const t of topics) t.creator = CREATOR_OF.get(key(t)) || null;

  const notes = [];
  // The posts of the nástenka are no notes: people read them, no thread processes them (scripts/notes.mjs BOARD_CHANNEL).
  const posts = [];
  if (hasData(b.dir, 'notes')) {
    for (const dir of safe(() => subdirs(dataPath(b.dir, 'notes')), [])) {
      const channel = path.basename(dir);
      for (const n of safe(() => readNotes(b.dir, channel), [])) {
        if (channel === BOARD_CHANNEL) {
          posts.push({ brain: b.name, domain, id: n.id, title: n.title, state: n.state, created: iso(n.created), closed: iso(n.data.closed), to: str(n.data.to) || 'all',
            from: str(n.data.from), form: str(n.data.form) || 'report', source: str(n.data.source), topic: str(n.data.topic), reason: oneLine(n.data.reason, 240), body: n.body.trim(),
            ref: ref('note', `${channel}/${n.id}`, path.join(b.dir, n.rel)) });
          continue;
        }
        notes.push({ brain: b.name, domain, channel, id: n.id, title: n.title, state: n.state, created: iso(n.created), updated: iso(n.data.updated), closed: iso(n.data.closed),
          topic: str(n.data.topic), reason: oneLine(n.data.reason, 240), preview: oneLine(n.body), ref: ref('note', `${channel}/${n.id}`, path.join(b.dir, n.rel)) });
      }
    }
  }

  const raw = { decision: safe(() => readDecisions(b.dir), []), memory: safe(() => readMemory(b.dir), []), skill: safe(() => readSkills(b.dir), []) };
  readAuthors(b.dir, Object.values(raw).flat());
  const decisions = raw.decision.map((r) => rec('decision', r, r.key));
  const memory = raw.memory.map((r) => rec('memory', r, r.key));
  const skills = raw.skill.map((r) => rec('skill', r, `${r.owner}/${r.skillName}`));
  const ruleRecs = safe(() => readRules(b.dir), []);
  const rules = ruleRecs.length;
  const counts = { topics: topics.filter((t) => !t.main).length, decisions: decisions.length, memory: memory.length, skills: skills.length, rules, notesOpen: notes.filter((n) => n.state === 'open').length };
  // The rules a reply may cite by their file, refs only (no record of the page): the text files beside a SKILL.md and the
  // rules of the brain.
  const rel = (abs) => toPosix(path.relative(b.dir, abs));
  for (const r of raw.skill) for (const f of safe(() => mdBeside(r.abs), [])) ref('skill-text', rel(f), f);
  for (const r of ruleRecs) ref('rule', rel(r.abs), r.abs);

  // The projects: the knowledge of the main checkout of each repo (a record a topic worktree changed is not merged yet:
  // `topic` of repoRecords), a skill by its SKILL.md (the text files beside it are parts of the skill).
  const into = { decision: decisions, memory, skill: skills };
  const projects = repos.map((p) => {
    const main = safe(() => repoRecords({ root: b.domainRoot }, p.name, b.dir), []).filter((r) => !('topic' in r));
    const own = main.filter((r) => r.kind !== 'skill' || path.basename(r.abs) === 'SKILL.md');
    readAuthors(p.dir, own.filter((r) => into[r.kind]));
    for (const r of own) if (into[r.kind]) into[r.kind].push(rec(r.kind, r, r.key, p.name));
    // The other Markdown knowledge of the repo (text files of a skill, rules, runbooks): a reply may cite it by its file.
    for (const r of main) if (!into[r.kind] && r.abs.endsWith('.md')) ref(`${r.kind}@${p.name}`, toPosix(path.relative(p.dir, r.abs)), r.abs);
    const n = (kind) => own.filter((r) => r.kind === kind).length;
    return { name: p.name, worktrees: safe(() => repoWorktrees({ root: b.domainRoot }, p.name).length, 0), counts: { decisions: n('decision'), memory: n('memory'), skills: n('skill'), rules: n('rule'), runbooks: n('runbook') } };
  });

  const brain = { name: b.name, domain, dir: b.dir, layout: safe(() => dataName(dataLayoutVersion(b.dir)), ''), last: log.last, act: log.act, repos: projects, counts };
  return { brain, topics, notes, posts, decisions, memory, skills, feed: log.feed.map((e) => ({ ...e, brain: b.name, domain })), refs };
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
export function createBoard({ root = null, env = process.env, pageHref = null } = {}) {
  const base = root ? path.resolve(root) : machineRoot(env);
  const parts = new Map();
  const flow = workflowRefs();
  let version = '';
  let body = null;
  // File -> ref of every ref, built at the first lookup after a brain was read again (realpath: the plugin and a brain can
  // be named through a link).
  let byFile = null;
  const refresh = ({ now = Date.now() } = {}) => {
    const brains = base ? domainBrains(base) : [];
    let changed = false;
    for (const name of [...parts.keys()]) if (!brains.some((b) => b.name === name)) { parts.delete(name); changed = true; byFile = null; }
    for (const b of brains) {
      const repos = brainRepos(b);
      const stamp = [brainStamp(b.dir), ...repos.map((r) => `${r.name}=${brainStamp(r.dir)}`)].join('|');
      const have = parts.get(b.name);
      // The activity strips are by day: a brain nobody wrote is read again when the day changes.
      const day = new Date(now).toDateString();
      if (have && have.stamp === stamp && have.day === day) continue;
      parts.set(b.name, { stamp, day, ...brainState(b, { now, repos, pageHref }) });
      changed = true;
      byFile = null;
    }
    if (!changed && body) return false;
    const all = [...parts.values()];
    const flat = (k) => all.flatMap((p) => p[k]);
    body = {
      machine: machineName(env), root: base,
      brains: all.map((p) => p.brain).sort((a, b) => a.domain.localeCompare(b.domain)),
      topics: flat('topics'), notes: flat('notes'), posts: flat('posts'), me: postReader(env), people: postNames(flat('posts'), env), decisions: flat('decisions'), memory: flat('memory'), skills: flat('skills'),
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
    file: (r) => { if (flow.has(r)) return flow.get(r); for (const p of parts.values()) if (p.refs.has(r)) return p.refs.get(r); return null; },
    /** The ref of a file the board lists (a link to a cited rule names the file); null for any other path. */
    refOf: (file) => {
      if (typeof file !== 'string' || !path.isAbsolute(file)) return null;
      if (!byFile) {
        byFile = new Map();
        for (const m of [flow, ...[...parts.values()].map((p) => p.refs)]) for (const [r, f] of m) byFile.set(realPathLoose(f), r);
      }
      return byFile.get(realPathLoose(file)) || null;
    },
  };
}
