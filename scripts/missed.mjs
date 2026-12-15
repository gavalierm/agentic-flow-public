// What did I miss (operator 2026-12-14: the second operator of a shared brain asks where the valuable documents and
// artifacts of the other operator's threads are and wants to note them somewhere; "odpoveď na otázku Čo som zameškal:
// zoznam (nie artefakt), ktorý ho prevedie prácou, ktorá bola vykonaná"). The list goes topic by topic: who did it, what
// it was, the line of its verification and the links to its documents (vystupy/ of the project) and its artifacts.
// Triage (operator 2026-12-14, the first list had 61 topics on 204 lines: "nereálne, aby to človek prečítal a spracoval,
// musí to mať formu triáže"): the class of a topic says nothing (68 of 96 closed topics were web/code), what the reader
// does with it does. To read: a closed topic with a document a person reads (READABLE; scripts, backups and data are not
// read). In progress: the live topics of the other operator, a line each. Done: the rest as one line of titles.
//   - what was seen is one mark a repo, not a flag an item: every piece of work of the flow is a commit (brain: done,
//     results, decisions, skills; project: the outputs a closed topic left in vystupy/). The list reads `<mark>..<tip>` of
//     every brain and project of the machine and moves each mark to the tip it read: seen = listed. A mark is a commit,
//     not a time: a commit of another machine comes with a pull later than its own time, and a mark by time skips it;
//   - the first list of a repo reads the last FIRST_DAYS days; `since` lists a window again and moves no mark;
//   - the work of this machine's own git identity is left out (`all` keeps it): its reader did it or saw it in T3;
//   - the artifact url of a closed topic is in its record, which `done` removes: it is read from the record of the parent
//     of the done commit (git history), so nothing new is stored for the list;
//   - cost (P-079): one git log a repo and one git show a closed topic. Only a brain shared with another machine (logs of
//     another machine) is pulled first, under the brain lock (board/pull.mjs); a project repo is read at the tip of its
//     upstream as the flow last fetched it, never fetched here (a fetch beside a thread's fetch races on the refs). Work
//     not fetched yet is not lost: it is past the mark and comes in the next list.
import fs from 'node:fs';
import path from 'node:path';
import { git, readJson, writeJson, localTime } from './util.mjs';
import { BRAIN_COMMIT_TAG, machineName } from './config.mjs';
import { domainBrains, subdirs } from './stores.mjs';
import { layoutOf, dataPath, dataRel } from './layout.mjs';
import { listTopicRecords } from './topic-files.mjs';
import { localIdentity, sameIdentity } from './authors.mjs';
import { isMainTopic } from './comms.mjs';
import { QUESTION, WAITING, DONE } from './topic-state.mjs';
import { overviewRoot, FIRST_DAYS, markFile, readMarks } from './overview.mjs';
import { feedEvent, brainRepos, postReader, postNames } from './board/state.mjs';
import { openPosts, freshPosts } from './notes.mjs';
import { pullBrains } from './board/pull.mjs';

const SHOWN_KNOWLEDGE = 5;
/** Documents of one topic in the list (a topic of drafts published 18 pages; the first of a line is what a reader opens). */
const SHOWN_DOCS = 3;
const more = (list, shown) => (list.length > shown ? ` · … a ${list.length - shown} ďalších` : '');


const US = '\x1f';
const RS = '\x1e';
const iso = (ms) => new Date(ms).toISOString();
const oneLine = (s, n = 240) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };
const dayOf = (sec) => { const d = new Date(sec * 1000); return `${d.getDate()}. ${d.getMonth() + 1}.`; };
const tagged = (s) => String(s).startsWith(`${BRAIN_COMMIT_TAG} `);
const untag = (s) => (tagged(s) ? String(s).slice(BRAIN_COMMIT_TAG.length + 1) : String(s));

/** The tip a repo is read at: its upstream (a project: what the flow last fetched), else HEAD; null without a commit. */
export function repoTip(dir) {
  for (const ref of ['@{u}', 'HEAD']) {
    const r = git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], { cwd: dir });
    if (r.ok && r.stdout.trim()) return r.stdout.trim();
  }
  return null;
}

/** git log of `dir` with `args` as commits, newest first: [{ sha, t, name, email, subject, body }]. */
function logCommits(dir, args) {
  const r = git(['log', '--no-merges', `--format=%H${US}%ct${US}%an${US}%ae${US}%s${US}%b${RS}`, ...args, '--'], { cwd: dir, maxBuffer: 64 * 1024 * 1024 });
  if (!r.ok) return [];
  return r.stdout.split(RS).map((rec) => rec.replace(/^\s+/, '')).filter(Boolean).map((rec) => {
    const [sha, t, name, email, subject, body = ''] = rec.split(US);
    return { sha, t: Number(t), name, email, subject, body: body.trim() };
  });
}

/**
 * The commits of `dir` up to `tip`, newest first. From the mark when it is a commit of the repo, else from `since` (ms),
 * else from the time of the mark, else the last FIRST_DAYS days.
 */
export function repoCommits(dir, { tip, mark = null, since = null, now = Date.now() }) {
  const known = since === null && mark?.sha && git(['cat-file', '-e', `${mark.sha}^{commit}`], { cwd: dir }).ok;
  const from = since ?? (Date.parse(mark?.at || '') || now - FIRST_DAYS * 86400_000);
  return logCommits(dir, known ? [`${mark.sha}..${tip}`] : [`--since=${iso(from)}`, tip]);
}

/** The topic whose outputs a commit of a project repo moved to vystupy/ (done.mjs), or null. */
export const outputsTopic = (subject) => /^done --topic ([^\s:]+): outputs of the topic \(/.exec(untag(subject))?.[1] || null;

/** The files a commit added to the outputs of `dir` (the subject cuts its list at 200 characters): repo-relative paths. */
function outputFiles(dir, sha) {
  let rel = null;
  try { rel = dataRel(dir, 'outputs'); } catch { rel = null; }
  if (!rel) return [];
  const r = git(['show', '--format=', '--name-only', '-M', '--diff-filter=AMR', sha, '--', rel], { cwd: dir });
  return r.ok ? r.stdout.split('\n').map((l) => l.trim()).filter(Boolean) : [];
}

/** The full verification of a done commit: the body line `verified: …` (done.mjs), else the cut one of the subject. */
export function verifiedOf(commit) {
  const full = /^verified: (.+)$/m.exec(commit.body || '')?.[1];
  if (full) return full.trim();
  return /\(verified: (.*)\)\s*$/.exec(untag(commit.subject))?.[1]?.trim() || '';
}

/** The record of a topic as it was before its done commit (the record `done` removed): the object or null. */
function recordBefore(brainDir, sha, id) {
  const rel = `${dataRel(brainDir, 'topics', id)}/${layoutOf(brainDir).topicFile}`;
  const r = git(['show', `${sha}^:${rel}`], { cwd: brainDir });
  if (!r.ok) return null;
  try { return JSON.parse(r.stdout); } catch { return null; }
}

/**
 * The documents of a topic: [{ name, file, where, url }]. A closed topic: the outputs its done triage kept in vystupy/,
 * with the artifact of the same name (a page the triage let end was a step of the work, not a document). A live topic:
 * the pages it showed the operator (results with an artifact url, results.mjs), newest first, with the file in the
 * project repo of the topic (repoStore). The artifact of another account opens only when its author shared it; the file
 * in git opens for every operator of the brain.
 */
function documents(t, repos) {
  const rec = t.rec || {};
  const shown = Object.entries(rec.results || {}).filter(([, r]) => r?.url).sort(([, a], [, b]) => String(b.at || '').localeCompare(String(a.at || '')));
  const urls = new Map(shown.map(([n, r]) => [n, String(r.url)]));
  const docs = t.outputs.map((d) => ({ name: path.basename(d.rel), file: fs.existsSync(d.abs) ? d.abs : null, where: `${d.repo}/${d.rel}`, url: urls.get(path.basename(d.rel)) || null }));
  const named = new Set(docs.map((d) => d.name));
  const project = t.done ? null : repos.find((r) => r.name === (rec.repos?.main || rec.project));
  for (const [name, r] of t.done ? [] : shown) {
    if (named.has(name)) continue;
    let file = null;
    try { file = project ? path.join(project.dir, dataRel(project.dir, 'topics'), t.id, name) : null; } catch { file = null; }
    docs.push({ name, file: file && fs.existsSync(file) ? file : null, where: null, url: String(r.url) });
  }
  // One page published under several names is one document.
  const urlSeen = new Set();
  return docs.filter((d) => !d.url || (!urlSeen.has(d.url) && urlSeen.add(d.url)));
}

/** A brain is shared when its logs name a machine other than this one. */
const sharedBrain = (b, here) => { try { return subdirs(dataPath(b.dir, 'logs')).some((d) => path.basename(d) !== here); } catch { return false; } };

/**
 * The work of the others since the marks: { root, since, first, brains: [{ name, domain, topics, cancelled, decisions,
 * skills }], tips: { dir: sha }, pulled }. `since` (ms) reads a window and leaves the marks; `all` keeps the work of
 * this machine's own identity; `pull: false` reads the brains as they are (tests).
 */
export function missed({ root = null, ctx = null, since = null, all = false, pull = true, now = Date.now(), env = process.env } = {}) {
  const base = overviewRoot({ root, ctx, env });
  if (!base) return { root: null, brains: [], tips: {} };
  const brains = domainBrains(base);
  const here = machineName(env);
  const shared = brains.filter((b) => sharedBrain(b, here)).map((b) => b.dir);
  const pulled = pull && shared.length ? pullBrains(shared) : {};
  const marks = readMarks(env);
  const tips = {};
  let first = false;
  let oldest = null;
  const read = (dir) => {
    const tip = repoTip(dir);
    if (!tip) return { commits: [], me: null };
    tips[dir] = tip;
    const mark = marks[dir] || null;
    if (since === null && !mark) first = true;
    const at = since ?? (Date.parse(mark?.at || '') || now - FIRST_DAYS * 86400_000);
    if (oldest === null || at < oldest) oldest = at;
    return { commits: repoCommits(dir, { tip, mark, since, now }), me: localIdentity(dir), tip, mark: since === null ? mark : null, at };
  };
  // The nástenka goes first (operator 2026-12-15): the open posts for the reader, the ones that came after the mark in
  // full, the older ones as titles. `all` lists every open post.
  const reader = postReader(env);
  const posts = { fresh: [], older: [] };
  const theirs = (c, me) => all || !sameIdentity({ name: c.name, email: c.email }, me);

  const out = [];
  for (const b of brains) {
    const domain = b.domainRoot ? path.basename(b.domainRoot) : b.name;
    const topics = new Map();
    const topicOf = (id) => {
      if (!topics.has(id)) topics.set(id, { id, who: new Set(), others: false, t: 0, done: null, created: false, steps: 0, results: 0, outputs: [], rec: null });
      return topics.get(id);
    };
    const decisions = [];
    const skills = new Set();
    const { commits, me, tip, mark, at } = read(b.dir);
    let open = [], fresh = new Set();
    try { open = openPosts(b.dir, reader, { all }); fresh = new Set(freshPosts(b.dir, open, { mark, tip, at })); } catch { /* a broken post: the board names it */ }
    for (const n of open) (fresh.has(n) ? posts.fresh : posts.older).push({ domain, title: n.title, body: n.body.trim(), created: n.created, to: n.data.to || 'all', from: n.data.from || '', form: n.data.form || 'report', source: n.data.source || '' });
    for (const c of commits) {
      if (!tagged(c.subject)) continue;
      const ev = feedEvent(c.subject);
      if (!ev) continue;
      const mine = !theirs(c, me);
      if (ev.k === 'decision' && !mine) { decisions.push(oneLine(ev.text.split(';')[0], 70)); continue; }
      if (ev.k === 'skill' && !mine) { skills.add(ev.text.split(/\s/)[0]); continue; }
      if (!ev.topic || !['done', 'create', 'turn', 'handover', 'result'].includes(ev.k)) continue;
      const t = topicOf(ev.topic);
      if (!mine) { t.others = true; t.who.add(c.name); }
      else if (all) t.who.add(c.name);
      t.t = Math.max(t.t, c.t);
      // Newest first: the first done is the last close (a topic reopened under its id closes again).
      if (ev.k === 'done') t.done ||= { t: c.t, sha: c.sha, cancel: /^cancelled\b/.test(ev.text), verified: verifiedOf(c) };
      else if (ev.k === 'create') t.created = true;
      else if (ev.k === 'result') t.results += 1;
      else t.steps += 1;
    }
    // The documents a closed topic left in a project repo. Their commit can come in a later list than the done commit of
    // the brain (the project fetched later): the topic is then listed again with its documents, its record from the done
    // commit of the brain.
    const repos = brainRepos(b);
    for (const repo of repos) {
      const { commits: pc, me: pme } = read(repo.dir);
      for (const c of pc) {
        const id = tagged(c.subject) ? outputsTopic(c.subject) : null;
        if (!id || (!topics.has(id) && !theirs(c, pme))) continue;
        const t = topicOf(id);
        if (theirs(c, pme)) { t.others = true; t.who.add(c.name); }
        t.t = Math.max(t.t, c.t);
        if (!t.done) {
          const d = logCommits(b.dir, ['-1', '--fixed-strings', `--grep=done --topic ${id}:`])[0];
          if (d) t.done = { t: c.t, sha: d.sha, cancel: false, verified: verifiedOf(d) };
        }
        t.outputs.push(...outputFiles(repo.dir, c.sha).map((p) => ({ repo: repo.name, rel: p, abs: path.join(repo.dir, p) })));
      }
    }
    const live = new Map();
    try { for (const r of listTopicRecords(b.dir)) live.set(r.id, r.topic); } catch { /* a brain without topics */ }
    const shown = [...topics.values()].filter((t) => t.others || all).filter((t) => !isMainTopic({ ...(live.get(t.id) || {}), id: t.id }));
    for (const t of shown) {
      t.rec = live.get(t.id) || (t.done ? recordBefore(b.dir, t.done.sha, t.id) : null);
      t.docs = documents(t, repos);
    }
    shown.sort((x, y) => y.t - x.t);
    const cancelled = shown.filter((t) => t.done?.cancel);
    const kept = shown.filter((t) => !t.done?.cancel);
    if (!kept.length && !cancelled.length && !decisions.length && !skills.size) continue;
    // Every topic is listed: the marks move past all of them, and a topic cut from the list would count as seen unread
    // (the first list of 2026-12-14 cut 21 of 61 topics).
    out.push({ name: b.name, domain, topics: kept, cancelled, decisions, skills: [...skills] });
  }
  const shown = [...posts.fresh, ...posts.older];
  return { root: base, since: oldest, first, brains: out, posts, people: postNames(shown, env), tips, pulled };
}

/** The marks move to the tips the list read; a window of `since` moves none. */
export function moveMarks(res, { now = Date.now(), env = process.env } = {}) {
  const file = markFile(env);
  const data = readJson(file, null) || {};
  const marks = { ...(data.marks || {}) };
  for (const [dir, sha] of Object.entries(res.tips || {})) marks[dir] = { sha, at: iso(now) };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  writeJson(file, { ...data, marks });
}

const STATE_TEXT = { [QUESTION]: 'čaká na odpoveď', [WAITING]: 'čaká', [DONE]: 'hotová, čaká na uzavretie' };

/** One link of a document: the file in the clone, and its artifact when the topic published it. */
const docLink = (d) => (d.file ? `[${d.name}](${d.file})${d.url ? ` ([artefakt](${d.url}))` : ''}` : d.url ? `[${d.name}](${d.url}) (artefakt)` : `${d.name} (${d.where}, v klone ešte nie je: git pull)`);

/** A document a person reads (not a script, a backup or data). */
export const READABLE = /\.(md|html?|docx?|pdf|xlsx?|pptx?|odt)$/i;
const readable = (t) => (t.docs || []).filter((d) => READABLE.test(d.name));
const titleOf = (t, n = 80) => oneLine(t.rec?.title || t.rec?.subject || t.id, n);
const docsLine = (docs, n) => `${docs.slice(0, n).map(docLink).join(' · ')}${more(docs, n)}`;

/** The lines of the nástenka: the new posts in full (a quote as a quote), newest first; the older open ones as titles. */
function postLines(res) {
  const { fresh = [], older = [] } = res.posts || {};
  const name = (id) => (id === 'all' ? 'všetci' : res.people?.[id] || id || '?');
  const lines = [];
  if (fresh.length) {
    lines.push('', `**Nástenka: nové odkazy (${fresh.length})**`);
    for (const p of [...fresh].sort((x, y) => String(y.created).localeCompare(String(x.created)))) {
      const day = Date.parse(p.created || '') ? dayOf(Date.parse(p.created) / 1000) : '';
      lines.push(`- **${p.title}** · ${name(p.from)} → ${name(p.to)}${day ? ` · ${day}` : ''}${p.source ? ` · ${p.source}` : ''} · ${p.domain}`);
      for (const l of p.body.split('\n').filter((x) => x.trim())) lines.push(`  ${p.form === 'quote' ? '> ' : ''}${l.trim()}`);
    }
  }
  if (older.length) lines.push('', `**Na nástenke ďalej visí (${older.length})**: ${older.map((p) => oneLine(p.title, 80)).join(' · ')}`);
  return lines;
}

/** The list as Markdown lines for the operator, in triage (Slovak: the agent passes it on as it is). */
export function missedLines(res, { since = null } = {}) {
  const from = res.since ? localTime(res.since) : null;
  const head = since !== null ? `Práca od ${from}` : res.first ? `Práca za posledných ${FIRST_DAYS} dní (prvý výpis na tomto stroji)` : `Čo si zameškal od ${from}`;
  const board = postLines(res);
  if (!res.brains.length && !res.posts?.fresh.length) return [`${head}: nič nové.`, ...board];
  const lines = [`**${head}**`, ...board];
  for (const b of res.brains) {
    const live = b.topics.filter((t) => !t.done);
    const closed = b.topics.filter((t) => t.done);
    const toRead = closed.filter((t) => readable(t).length);
    const rest = closed.filter((t) => !readable(t).length);
    const who = [...new Set(b.topics.flatMap((t) => [...t.who]))].join(', ');
    lines.push('', `### ${b.domain}: ${b.topics.length} tém${who ? ` (${who})` : ''}`);
    if (toRead.length) {
      lines.push('', `**Na prečítanie (${toRead.length})**: hotové témy s dokumentom`);
      for (const t of toRead) lines.push(`- **${titleOf(t)}** · ${dayOf(t.done.t)}: ${docsLine(readable(t), SHOWN_DOCS)}`);
    }
    if (live.length) {
      lines.push('', `**Rozpracované (${live.length})**`);
      for (const t of live) {
        const docs = readable(t);
        lines.push(`- **${titleOf(t)}** · ${STATE_TEXT[t.rec?.turn?.state] || 'beží'}${docs.length ? `: ${docsLine(docs, 2)}` : ''}`);
      }
    }
    if (rest.length) lines.push('', `**Hotové bez dokumentu (${rest.length})**: ${rest.map((t) => titleOf(t, 60)).join(' · ')}`);
    const know = [
      b.decisions.length ? `${b.decisions.length} nových rozhodnutí` : '',
      b.skills.length ? `zmenené skilly ${b.skills.slice(0, SHOWN_KNOWLEDGE).join(', ')}${more(b.skills, SHOWN_KNOWLEDGE)}` : '',
      b.cancelled.length ? `zrušené ${b.cancelled.map((t) => titleOf(t, 60)).join(', ')}` : '',
    ].filter(Boolean);
    if (know.length) lines.push('', `**Ďalej**: ${know.join('; ')}`);
  }
  return lines;
}
