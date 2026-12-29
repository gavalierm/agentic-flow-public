// Brain board, the model of the page: what the views read, computed once from the state of the server, the threads of
// T3 and the clock. A topic gets one lane, the answer to "who moves next":
//   you   the operator of this machine: the turn ended with a question, or the handover holds a question, a task or a
//         stuck step, and the operator did not settle the thread in T3;
//   away  the operator of another machine: the same, but the thread of the topic is in the T3 of that machine. A brain
//         is shared by the machines of several operators, so such a topic does not wait for the reader of this board
//         (operator 2026-12-08: "the centre can mislead, it may wait for a thread on Štepán's machine");
//   run   the agent: the thread of the topic runs in T3 now;
//   wait  an event: the turn waits for an alarm (timer, mail, a background task);
//   idle  nobody: the turn is done and the topic is not closed, or no thread holds it and its alarm is past.
const LANES = [
  { id: 'you', label: 'Čaká na teba', short: 'na tebe' },
  { id: 'away', label: 'Čaká na inom stroji', short: 'inde' },
  { id: 'run', label: 'Beží', short: 'beží' },
  { id: 'wait', label: 'Čaká na udalosť', short: 'čaká' },
  { id: 'idle', label: 'Hotovo, neuzavreté', short: 'hotovo' },
];
const LANE = Object.fromEntries(LANES.map((l) => [l.id, l]));
// A state and a kind have an icon each (viz.js ICONS). The colour repeats what the icon says, it does not say it alone.
const LANE_ICON = { you: 'bell', away: 'person', run: 'play', wait: 'clock', idle: 'check', stuck: 'alert' };
const KIND_ICON = { decision: 'decision', memory: 'memory', skill: 'skill', note: 'note' };
const KTYPES = [
  { id: 'decision', label: 'Rozhodnutia', one: 'rozhodnutie' },
  { id: 'memory', label: 'Pamäť', one: 'pamäť' },
  { id: 'skill', label: 'Skilly', one: 'skill' },
];
/** The tints of the brains (the cyan of the whole brain is not one of them). */
const TINTS = ['#ff9a5c', '#f2c14e', '#b6d94c', '#5fd68b', '#3fd6c0', '#5fb0ff', '#8f9bff', '#b78bff', '#e37be0', '#ff8cc6', '#c9b28a'];
const TINT_ALL = '#35d0ff';
/** The colour names of a project icon in T3, in the shade T3 shows on a dark page: a brain with such a project takes it. */
const T3_TINT = {
  gray: '#9ca3af', red: '#f87171', orange: '#fb923c', amber: '#fbbf24', yellow: '#facc15', lime: '#a3e635', green: '#4ade80', emerald: '#34d399', teal: '#2dd4bf',
  cyan: '#22d3ee', sky: '#38bdf8', blue: '#60a5fa', indigo: '#818cf8', violet: '#a78bfa', purple: '#c084fc', fuchsia: '#e879f9', pink: '#f472b6', rose: '#fb7185',
};
const KTYPE = Object.fromEntries(KTYPES.map((k) => [k.id, k]));
const THREAD_STATUS = { running: 'beží', completed: 'ťah skončil', interrupted: 'prerušené', cancelled: 'zrušené', failed: 'zlyhalo' };
const FEED_KIND = { handover: 'handover', turn: 'ťah', create: 'nová téma', done: 'uzavreté', result: 'výsledok', decision: 'rozhodnutie', memory: 'pamäť', skill: 'skill', note: 'zápisok', source: 'zdroj', rule: 'pravidlo', person: 'osoba', other: 'iné' };
/** An alarm this late is missed: the turn waits and nothing woke it. */
const MISSED_MS = 10 * MIN;

/** The name of a topic with no title, as words: `synteza-meranie` is "Synteza meranie". */
const humanId = (id) => { const w = String(id).replace(/[-_]+/g, ' ').trim(); return w ? w[0].toUpperCase() + w.slice(1) : String(id); };
function buildModel(data, threads, now, colors) {
  const th = threads || {};
  const topics = data.topics.map((t) => {
    const thread = t.holder ? th[t.holder.thread] || null : null;
    const running = !!thread && thread.status === 'running' && !thread.archived;
    // The operator settled the holder thread in T3 (operator 2026-12-09: "the board shows a thread I settled among the
    // tasks"): the settle is the operator's word that the topic waits for nothing of them, also with questions left in
    // its handover (auto-close.mjs closes such a topic). A new turn takes the settle away in T3.
    const settled = !running && thread?.settled === true;
    const needs = settled ? 0 : t.questions.length + t.tasks.length + t.stuck.length;
    const alarm = ms(t.alarmAt);
    const late = t.state === 'čakám' && !Number.isNaN(alarm) && alarm < now - MISSED_MS;
    // A missed alarm waits for the operator only while a thread holds the topic: its thread did not wake, the operator
    // nudges it. A released topic has no thread the alarm could wake, so it waits for nobody (report-4065b1d6,
    // 2026-12-10: a released topic with an old alarm stood in "Pre teba" and its thread found nothing to do).
    const missed = late && !!t.holder;
    // The machine the topic belongs to: its holder's, else (a free topic) the one of the operator who worked on it last
    // (state.mjs lastWorkers; operator 2026-12-11: a topic released on another machine is not the reader's).
    const place = t.holder || t.last || null;
    const away = !!place?.machine && !!data.machine && place.machine !== data.machine;
    let lane = 'idle';
    if (running) lane = 'run';
    else if (!settled && (t.state === 'otázka' || (needs && t.state !== 'hotovo') || missed)) lane = away ? 'away' : 'you';
    else if (t.state === 'čakám' && !(late && (settled || !t.holder))) lane = 'wait';
    return { ...t, thread, running, settled, needs, missed, place, away, lane, label: t.title || humanId(t.id), at: ms(t.updated) || 0, actN: sumOf(t.act), text: fold(`${t.id} ${t.title} ${t.subject} ${t.domain} ${t.project}`) };
  });
  const byKey = new Map(topics.map((t) => [t.key, t]));
  // The domain of a T3 project: the one whose topics its threads hold.
  const projectDomain = {};
  for (const t of topics) if (t.thread?.project) projectDomain[t.thread.project] = t.domain;
  const free = Object.values(th).filter((x) => !x.held && !x.settled && !x.archived).map((x) => ({ ...x, domain: projectDomain[x.project] || '', at: ms(x.updated) || 0 })).sort((a, b) => b.at - a.at);
  const running = [...topics.filter((t) => t.running).map((t) => ({ kind: 'topic', topic: t, thread: t.thread, domain: t.domain })), ...free.filter((x) => x.status === 'running').map((x) => ({ kind: 'thread', thread: x, domain: x.domain }))];

  const know = [
    ...data.decisions.map((r) => ({ ...r, type: 'decision', date: ms(r.created) || 0 })),
    ...data.memory.map((r) => ({ ...r, type: 'memory', date: ms(r.updated || r.created) || 0 })),
    ...data.skills.map((r) => ({ ...r, type: 'skill', date: ms(r.updated || r.created) || 0 })),
  ];
  const byRef = new Map(know.map((r) => [r.ref, r]));
  // A record of a project (a repo of the domain) has `repo`; the brain's own has ''. An id is one of its store.
  for (const r of know) r.repo = r.repo || '';
  const byId = new Map(know.map((r) => [`${r.brain}|${r.repo}|${fold(r.id)}`, r]));
  // Links of the knowledge: `relates` names a record by its id (a path of a file is no record): one of the same store,
  // else one of the brain.
  const linksOut = new Map(), linksIn = new Map();
  for (const r of know) {
    // The heading of a record and the line under it. A skill is known by its name: its description (when to use it)
    // is the lesser line. Another record is known by its title.
    r.name = r.type === 'skill' ? r.id : r.title || r.id;
    r.desc = r.type === 'skill' ? r.title || '' : '';
    // The author of a record: who added it (the name of the author of the first commit of its file, state.mjs).
    r.author = r.author || '';
    r.text = fold(`${r.id} ${r.title} ${r.topic || ''} ${r.domain} ${r.repo} ${r.author} ${r.type === 'memory' ? r.type : ''}`);
    for (const raw of [...(r.relates || []), ...(r.supersedes || [])]) {
      const id = fold(String(raw).replace(/\.md$/, '').split('/').pop());
      const to = byId.get(`${r.brain}|${r.repo}|${id}`) || byId.get(`${r.brain}||${id}`);
      if (!to || to === r) continue;
      (linksOut.get(r.ref) || linksOut.set(r.ref, []).get(r.ref)).push(to);
      (linksIn.get(to.ref) || linksIn.set(to.ref, []).get(to.ref)).push(r);
    }
  }
  const notes = data.notes.map((n) => ({ ...n, type: 'note', name: n.title || n.id, desc: '', at: ms(n.created) || 0, closedAt: ms(n.closed || n.updated) || 0, text: fold(`${n.title} ${n.channel} ${n.topic} ${n.domain} ${n.preview}`) }));
  for (const n of notes) byRef.set(n.ref, n);
  // The posts of the Nástenka (notes/nastenka): short texts between the operators, newest first (scripts/notes.mjs BOARD_CHANNEL).
  const posts = (data.posts || []).map((n) => ({ ...n, at: ms(n.created) || 0, closedAt: ms(n.closed) || 0 })).sort((a, b) => b.at - a.at);

  const domains = data.brains.map((b) => {
    const mine = topics.filter((t) => t.brain === b.name);
    const count = (lane) => mine.filter((t) => t.lane === lane && !t.main).length;
    // A project of the brain: a repo of its domain with its open topics and the knowledge it keeps in itself.
    const repos = (b.repos || []).map((p) => ({ ...p, key: `p:${b.name}/${p.name}`, brain: b.name, domain: b.domain, topics: mine.filter((t) => t.project === p.name && (!t.main || t.needs)), know: know.filter((r) => r.brain === b.name && r.repo === p.name) }));
    return { ...b, repos, you: mine.filter((t) => t.lane === 'you').length, run: count('run'), wait: count('wait'), idle: count('idle'), stuck: mine.filter((t) => t.stuck.length).length, actN: sumOf(b.act) };
  });
  const byRepo = new Map(domains.flatMap((d) => d.repos.map((p) => [p.key, p])));
  // A brain gets the tint of its name; two names of one tint: the second one takes the next free tint.
  const used = new Set();
  for (const d of [...domains].sort((a, b) => hash32(a.domain) - hash32(b.domain) || a.domain.localeCompare(b.domain))) {
    let i = hash32(d.domain) % TINTS.length;
    while (used.has(i) && used.size < TINTS.length) i = (i + 1) % TINTS.length;
    used.add(i); d.tint = TINTS[i];
  }
  // The colour of T3 goes before the tint of the name (operator 2026-12-07). In T3 a colour belongs to a project, which is
  // the whole domain (operator 2026-12-21): its repos take the colour of the brain; a repo with a project of its own keeps
  // the colour of that one. A brain takes the colour of the project of T3 of its domain, else of the project whose threads hold most of its topics.
  const C = colors || {};
  const held = {};
  for (const t of topics) { const p = t.thread?.project; if (p && T3_TINT[C[p]]) (held[t.domain] ||= {})[p] = (held[t.domain][p] || 0) + 1; }
  for (const d of domains) {
    const [top] = Object.entries(held[d.domain] || {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    d.tint = T3_TINT[C[`b:${d.name}`]] || (top && T3_TINT[C[top[0]]]) || d.tint;
    for (const p of d.repos) p.tint = T3_TINT[C[p.key]] || d.tint;
  }
  return { now, data, topics, byKey, free, running, know, byRef, linksOut, linksIn, notes, posts, me: data.me || null, people: data.people || {}, domains, byRepo };
}

/**
 * The topics that hold something for the operator of this machine, the one that waits longest first (operator
 * 2026-12-10: "an old one grows older while I do not tend to it"). The age alone orders them: a stuck one is red, not first.
 */
function queueOf(M, domain) {
  return M.topics.filter((t) => (!domain || t.domain === domain) && !t.away && (t.lane === 'you' || t.needs > 0))
    .sort((a, b) => a.at - b.at || a.key.localeCompare(b.key));
}
/** The tint of a project (a repo) of a brain; '' when the brain has no such project. */
const repoTint = (M, brain, repo) => (repo && M.byRepo.get(`p:${brain}/${repo}`) || {}).tint || '';
const inDomain = (list, domain) => (domain ? list.filter((x) => x.domain === domain) : list);
/** Every word of the query is in the folded text. */
function matcher(q) { const words = fold(q).split(/\s+/).filter(Boolean); return (text) => words.every((w) => text.includes(w)); }
const stateLine = (t, now) => {
  if (t.running) return 'vlákno beží';
  if (t.missed) return `zmeškaný alarm pred ${span(now - ms(t.alarmAt))}`;
  if (t.state === 'čakám') return t.alarmAt ? `alarm ${ago(t.alarmAt, now)}` : 'čaká bez alarmu';
  return t.state || '–';
};
