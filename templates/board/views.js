// Brain board, the views: each one is a function of the model M and the page state S that returns markup. An element
// that does something carries data-act (app.js acts on it), an element of a list the keys walk carries data-nav.
// Every view shows the same brains (or the one brain of the page): `what` says which part of them and in what form.
// The first view is the one the page opens with (operator 2026-12-10: "I want to go simply through what waits for me;
// a child of 10 must understand it"): a plain list of what the agents want from the reader, no map.
const VIEWS = [
  { id: 'todo', icon: 'bell', label: 'Pre teba', key: '1', what: 'čo od teba chcú agenti: otázky a úlohy, každá s tlačidlom do vlákna' },
  { id: 'posts', icon: 'pin', label: 'Nástenka', key: '9', what: 'odkazy medzi operátormi: čo si chcete odovzdať' },
  { id: 'now', icon: 'ring', label: 'Mozog', key: '2', what: 'mapa brainu: jeho poznanie, projekty, disk a témy v pohybe' },
  { id: 'topics', icon: 'hash', label: 'Témy', key: '3', what: 'otvorené témy brainu ako zoznam' },
  { id: 'notes', icon: 'note', label: 'Zápisky', key: '4', what: 'zápisky brainu: poznámky pred spracovaním' },
  { id: 'know', icon: 'book', label: 'Poznanie', key: '5', what: 'rozhodnutia, pamäť a skilly brainu a jeho projektov ako zoznam s hľadaním' },
  { id: 'map', icon: 'graph', label: 'Mapa', key: '6', what: 'všetky záznamy a ich väzby: brain, projekty, témy, poznanie' },
  { id: 'scan', icon: 'disk', label: 'Sken disku', key: '7', what: 'súbory brainu a jeho projektov na disku podľa triedy' },
  { id: 'feed', icon: 'pulse', label: 'Udalosti', key: '8', what: 'zápisy do brainov za 14 dní' },
];
// The classes of the disk scan, in the order of what the operator does with them: what can go, what waits for a
// decision, what is in use, what to keep. `verdict` is the answer in two words, `what` says what is inside.
const SCAN_CLASSES = [
  { id: 'B', icon: 'trash', label: 'balast', verdict: 'dá sa uvoľniť', what: 'Pracovné súbory hotových tém a worktree bez témy. Zaniknú pri zavretí témy.' },
  { id: 'S', icon: 'funnel', label: 'triáž', verdict: 'čaká na rozhodnutie', what: 'Studené pracovné súbory otvorených tém, výsledky a worktree hotových tém, priečinky bez témy.' },
  { id: 'L', icon: 'pen', label: 'aktívna práca', verdict: 'nechať', what: 'Handover, výsledky, čerstvé pracovné súbory a worktree otvorených tém.' },
  { id: 'V', icon: 'shield', label: 'cenné', verdict: 'chrániť', what: 'Poznanie brainu, zdroje a výstupy rep.' },
  { id: 'O', icon: 'gear', label: 'prevádzka', verdict: 'réžia', what: 'História gitu, logy, zápisky, stav stroja.' },
];
const SCAN_CLASS = Object.fromEntries(SCAN_CLASSES.map((c) => [c.id, c]));
const scanIcon = (c, title = '') => icon(SCAN_CLASS[c].icon, `s-${c}`, title);
/** The key of a scan item in the selection and in the address: project, class, group, label. */
const scanKey = (domain, i) => [domain, i.c, i.g, i.l].join('|');
/** Why a scan item has its class, as a sentence; `or` for an item with no reason. */
const whyText = (i, or) => (i.why ? `${i.why[0].toUpperCase()}${i.why.slice(1)}.` : or);
const selIs = (type, key) => S.sel && S.sel.type === type && S.sel.key === key;
const projTag = (domain) => (domain && !S.domain ? brainTag(domain) : '');
const threadLine = (th) => (th ? `${THREAD_STATUS[th.status] || th.status || ''}${th.settled ? ' · vybavené' : ''}${th.snoozed ? ' · odložené' : ''}${th.archived ? ' · archivované' : ''}` : '');
/**
 * The thread the page can open: T3 opens no archived thread (operator 2026-12-15: "I clicked and nothing opened", a topic
 * held by a thread archived a month before). Its topic gets a new thread that takes it over instead (startGo, server.mjs /api/start).
 */
const openable = (th) => (th && th.link && !th.archived ? th : null);
/** A topic of this machine whose holder thread is archived: the board starts a thread that takes it over. */
const holderGone = (t) => !!(t.holder && t.thread && t.thread.archived && !t.away);
// A thread opens in the app of T3 (`app`, no tab of the browser); with Shift, or with no such address, on the web (app.js goThread).
const threadGo = (th, label = 'vlákno →', cls = 'go') => (openable(th) ? `<a class="${cls}" href="${esc(th.app || th.link)}" data-web="${esc(th.link)}" target="_blank" rel="noopener noreferrer" title="${th.app ? 'Otvoriť vlákno v aplikácii T3 Code (o) · so Shiftom v prehliadači (O)' : 'Otvoriť vlákno v T3 Code (o)'}">${label}</a>` : '');

/** The lanes with their counts: the state of the brain and the legend of its colours in one row. */
function renderKpis() {
  const T = inDomain(M.topics, S.domain);
  const you = T.filter((t) => t.lane === 'you'), away = T.filter((t) => t.lane === 'away'), items = sumOf(queueOf(M, S.domain).map((t) => t.needs));
  const run = inDomain(M.running, S.domain).length, wait = T.filter((t) => t.lane === 'wait').length, idle = T.filter((t) => t.lane === 'idle' && !t.main).length;
  const k = (lane, n, label, title) => `<button class="kpi ${lane}${n ? '' : ' zero'}" ${act('lane', { lane })} title="${esc(title)}">${icon(LANE_ICON[lane])}<b>${n}</b><span>${label}</span></button>`;
  return k('you', you.length, 'na tebe', `${plural(you.length, 'téma čaká', 'témy čakajú', 'tém čaká')} na teba, spolu ${plural(items, 'otázka alebo úloha', 'otázky a úlohy', 'otázok a úloh')}`)
    + (away.length ? k('away', away.length, 'inde', `${plural(away.length, 'téma čaká', 'témy čakajú', 'tém čaká')} na operátora iného stroja (${[...new Set(away.map(seat))].join(', ')}): vlákno je v jeho T3`) : '')
    + k('run', run, 'beží', 'vlákna, ktoré teraz pracujú')
    + k('wait', wait, 'čaká', 'témy, ktoré čakajú na alarm alebo udalosť')
    + k('idle', idle, 'neuzavreté', 'témy s hotovým ťahom, ktoré nie sú uzavreté');
}

/**
 * The way from the whole brain to the node of the page: Mozog, the brain, then the nodes the operator dived into
 * (S.trail). A list (a view that is not the brain) is one step deeper than the last of them. [{ label, color }]
 */
function pathSteps() {
  const nodes = S.trail.map((key) => nodeOf(key)).filter(Boolean);
  const steps = [{ label: 'Mozog', color: TINT_ALL }];
  if (S.domain) steps.push({ label: S.domain, color: (M.domains.find((d) => d.domain === S.domain) || {}).tint });
  for (const n of nodes) steps.push({ label: n.label, color: nodeColor(n) });
  return steps;
}
const nodeColor = (n) => (n.kind === 'kind' ? `var(--k-${n.k.id})` : n.kind === 'rec' ? `var(--k-${n.r.type})` : n.kind === 'topic' ? laneVar(n.t) : n.kind === 'repo' ? n.p.tint : 'var(--you)');
/**
 * The places beside the place of the page, in the order their parent shows them: { kind, keys, at, name(key) }.
 *   view   the lists (every view but the brain), in the order of the tabs
 *   brain  the brains, for the page of a brain
 *   node   the nodes of the same kind under the node before on the path (the records of a kind, of a topic, of a
 *          project or joined to a record; the topics of a project or of the brain; the kinds; the projects)
 */
function sides() {
  if (S.view !== 'now') { const keys = VIEWS.filter((v) => v.id !== 'now').map((v) => v.id); return { kind: 'view', keys, at: keys.indexOf(S.view), name: (id) => VIEWS.find((v) => v.id === id).label }; }
  const n = S.focus ? nodeOf(S.focus) : null;
  if (!n) { const keys = S.domain ? M.domains.map((d) => d.domain) : []; return { kind: 'brain', keys, at: keys.indexOf(S.domain), name: (d) => d }; }
  const p = S.trail.length > 1 ? nodeOf(S.trail[S.trail.length - 2]) : null;
  const up = (kind) => (p && p.kind === kind ? p : null);
  const byDate = (list) => [...list].sort((a, b) => b.date - a.date);
  let keys = [];
  if (n.kind === 'kind') keys = KTYPES.map((k) => `k:${k.id}`);
  else if (n.kind === 'repo') keys = (M.domains.find((d) => d.domain === n.domain) || { repos: [] }).repos.map((x) => x.key);
  else if (n.kind === 'topic') keys = (up('repo') ? [...p.p.topics].sort((a, b) => laneRank[a.lane] - laneRank[b.lane] || b.at - a.at) : openTopics(n.domain).sort((a, b) => b.at - a.at)).map((t) => t.key);
  else if (n.kind === 'rec') keys = (up('rec') ? [...(M.linksOut.get(p.r.ref) || []), ...(M.linksIn.get(p.r.ref) || [])] : byDate(up('topic') ? M.know.filter((r) => r.brain === p.t.brain && r.topic === p.t.id) : up('repo') ? p.p.know : inDomain(M.know, S.domain).filter((r) => r.type === n.r.type))).map((r) => `r:${r.ref}`);
  keys = [...new Set(keys)].filter((k) => nodeOf(k));
  return { kind: 'node', keys, at: keys.indexOf(S.focus), name: (k) => nodeOf(k).label };
}
/**
 * The way of the page as nodes in space, the same on every page (operator 2026-12-08: "not a web dashboard: you dive
 * into the brain and rise; the line to the node before is seen, back is a blurred node aside"): `ups` the nodes behind
 * the page, the nearest first (a click rises that many depths), `prev` and `next` the places beside it, `pos` its
 * place among them. The brain draws it in its stage (viz.js brainTree, brainLobes), a list in its head (placeHead).
 */
function wayNav() {
  const steps = pathSteps(), behind = S.view === 'now' ? steps.slice(0, -1) : steps;
  const ups = behind.reverse().map((s, j) => ({ label: s.label, color: s.color, attrs: act('up', { n: j + 1 }), tip: tip(s.label, j ? 'Klikni: vynoriť sa až sem' : 'Klikni: späť o úroveň vyššie (Esc)') }));
  const { keys, at, name } = sides();
  const side = (dir) => (at >= 0 && keys[at + dir] !== undefined ? { label: name(keys[at + dir]), attrs: act('side', { dir }), tip: tip(name(keys[at + dir]), dir < 0 ? 'Predošlý na tejto úrovni (kláves ←)' : 'Ďalší na tejto úrovni (kláves →)') } : null);
  return { ups, prev: side(-1), next: side(1), pos: at >= 0 && keys.length > 1 ? `${at + 1} / ${keys.length}` : '' };
}
/**
 * The head of a list: the same way as in the brain (the nodes behind the list, the farthest first, each nearer one
 * larger and sharper, and the line that runs into the list), then the list as the node of the page: its icon in an
 * orb, its name, `n` its count and `sub` what is in it.
 */
function placeHead(id, { n = '', sub = '', color = 'var(--accent)' } = {}) {
  const v = VIEWS.find((x) => x.id === id), ups = wayNav().ups.slice(0, TREE.up.length);
  const way = ups.map((g, d) => `${ghostNode(g, { r: TREE.up[d], d: d + 1, cls: d ? ' far' : '' })}<i class="wl${d ? ' far' : ' flow'}" style="--c:${g.color || 'var(--text-3)'}"></i>`).reverse().join('');
  return `<div class="phead"><nav class="way" aria-label="Cesta späť">${way}</nav>${headNode({ mark: icon(v.icon), name: `${v.label}${n === '' ? '' : `<i>${n}</i>`}`, sub, style: `--c:${color};--r:21px`, cls: ' here' })}</div>`;
}
/** The head of a view: the head of its place and, after it, the filters of the list (`rest`, markup). */
const viewHead = (id, opts, rest = '') => `<div class="view-head">${placeHead(id, opts)}${rest}</div>`;
/** How the page comes in (app.js placeMove): a dive from the small, a rise from the large, a step to the side from that side. */
const enterCls = () => (S.enter ? ` enter${S.rise ? ' rise' : S.slide ? (S.slide < 0 ? ' from-l' : ' from-r') : ''}` : '');
/** The buttons of the detail to the node before and after the node of the page, with its place among them; '' for a node alone. */
function sideNav() {
  const { keys, at, name } = sides();
  if (at < 0 || keys.length < 2) return '';
  const btn = (dir, word, text) => { const k = keys[at + dir]; return `<button class="sib" ${act('side', { dir })}${k ? ` title="${esc(`${word}: ${name(k)} (kláves ${dir < 0 ? '←' : '→'})`)}"` : ' disabled'} aria-label="${word}">${text}</button>`; };
  return `<span class="sibs">${btn(-1, 'Predošlý', '‹<span> Predošlý</span>')}<span class="pos" title="Poradie medzi položkami tej istej úrovne">${at + 1} / ${keys.length}</span>${btn(1, 'Ďalší', '<span>Ďalší </span>›')}</span>`;
}
/** The top bar: a tab a view, and one choice of the project that every view shows. */
function renderTabs() {
  const you = S.threads === null ? 0 : queueOf(M, S.domain).length; // settled topics count until T3 threads load
  const posts = postsOpen(inDomain(M.posts, S.domain)).filter(postForMe).length;
  const n = { todo: [you, plural(you, 'téma čaká', 'témy čakajú', 'tém čaká')], posts: [posts, plural(posts, 'odkaz', 'odkazy', 'odkazov')] };
  return VIEWS.map((v) => { const [k, words] = n[v.id] || [0];
    return `<button class="tab${S.view === v.id ? ' on' : ''}${v.id === 'todo' ? ' lead' : ''}" ${act('view', { view: v.id })} title="${esc(v.label)} (kláves ${v.key}): ${esc(v.what)}${k ? ` · ${words} na teba` : ''}">${icon(v.icon)}<span>${v.label}</span>${k ? `<span class="n">${k}</span>` : ''}</button>`; }).join('');
}
/** The menu of the brains: a row a brain with what moves in it; the first row is the whole brain. */
function renderPick() {
  const moving = LANES.filter((l) => l.id !== 'idle');
  const row = (domain, name, d, cls = '') => `<button class="pick-row${(S.domain || null) === domain ? ' on' : ''}${cls}" role="option" aria-selected="${(S.domain || null) === domain}" ${act('pickd', { domain: domain || '' })} style="--c:${d.tint || TINT_ALL}">${icon('ring')}<span>${esc(name)}</span><span class="pips">${moving.filter((l) => d[l.id]).map((l) => `<b class="b-${l.id}" title="${l.label}">${icon(LANE_ICON[l.id])}${d[l.id]}</b>`).join('')}</span></button>`;
  const all = Object.fromEntries(moving.map((l) => [l.id, sumOf(M.domains.map((d) => d[l.id]))]));
  return `${row(null, 'Všetky brainy', all, ' all')}${M.domains.map((d) => row(d.domain, d.domain, d)).join('')}`;
}

/* ---- Mozog ---- */
// The map of the brain in three depths: the whole brain (an orb a project), a project (its topics by lane, its notes and
// knowledge) and deeper, node by node: a topic (what it holds for the operator), a kind of the knowledge, a record and
// its links. `S.trail` is the path of the nodes the operator dived into, `S.focus` its end. What waits for the operator
// is the list of the view Pre teba, not a node of the map.
const LEAF_CAP = 6;
/** The lane a topic shows: a stuck one first. Its colour and its icon come from it. */
const laneOf = (t) => (t.stuck.length ? 'stuck' : t.lane);
const laneVar = (t) => `var(--${laneOf(t)})`;
const laneRank = { you: 0, run: 1, away: 2, wait: 3, idle: 4 };
/** Whom a topic waits for: the reader of the board, or the operator of the machine its thread is at (else the machine). */
const whom = (t) => (t.away ? t.place.who || t.place.machine : 'teba');
/** The machine of a topic of another operator and who works at it. */
const seat = (t) => `${t.place.machine}${t.place.who ? ` · ${t.place.who}` : ''}`;
/** The lane of a topic in words; a topic of another machine names whom it waits for. */
const laneText = (t) => (t.lane === 'away' ? `Čaká na ${whom(t)}` : LANE[t.lane].label);
/** The name of a lane over its topics: the lane of another machine names its operator when all of them wait for one. */
const laneHead = (l, T) => { const who = l.id === 'away' ? [...new Set(T.map(whom))] : []; return who.length === 1 ? `Čaká na ${who[0]}` : l.label; };
/** The colour of what a topic asks: the reader's, or the one of another machine. */
const askVar = (t) => `var(--${t.away ? 'away' : 'you'})`;
const openTopics = (domain) => inDomain(M.topics, domain).filter((t) => !t.main || t.needs);
const plain = (x) => String(x).replace(/[`*]/g, '');
/** What a topic holds next, the most pressing first: where it is stuck, a question, a task, its next step; '' for none. */
const nextStep = (t) => (t.stuck[0] ? `! ${t.stuck[0]}` : t.questions[0] ? `? ${t.questions[0]}` : t.tasks[0] ? `» ${t.tasks[0]}` : t.next[0] ? `→ ${t.next[0]}` : '');
const needsText = (t) => plain(nextStep(t) || stateLine(t, M.now));
/** The name of the thread that holds a topic. */
const threadName = (t) => (t.thread ? t.thread.title || t.holder.thread : t.holder ? 'Vlákno' : 'Tému nedrží žiadne vlákno');
/** A node of the brain a path can hold: a topic, a project (a repo of the brain), a kind of the knowledge (of the brain of the page), a record. */
function nodeOf(key) {
  if (key.startsWith('p:')) { const p = M.byRepo.get(key); return p ? { kind: 'repo', p, label: p.name, domain: p.domain } : null; }
  if (key.startsWith('k:')) { const k = KTYPE[key.slice(2)]; return k ? { kind: 'kind', k, label: k.label } : null; }
  if (key.startsWith('r:')) { const r = M.byRef.get(key.slice(2)); return r ? { kind: 'rec', r, label: r.name, short: r.id, domain: r.domain } : null; }
  const t = M.byKey.get(key);
  return t ? { kind: 'topic', t, label: t.label, domain: t.domain } : null;
}
/** The texts of a record in a row: its key (at most `max` letters) and its title; a record known by its name (a skill) has the name and, dimmed, its description. */
const recTexts = (r, keyCls, textCls, max) => (r.name === r.id
  ? `<span class="${textCls}"><b>${esc(r.name)}</b>${r.desc ? ` <span class="dim">${esc(r.desc)}</span>` : ''}</span>`
  : `<span class="${keyCls}">${esc(r.type === 'note' ? r.channel : r.id.length > max ? `${r.id.slice(0, max - 1)}…` : r.id)}</span><span class="${textCls}">${esc(r.title)}</span>`);
/** A leaf of a record: a dive into the record and its links (a note has no links, it opens its text). */
const recLeaf = (r) => ({ text: r.name, icon: KIND_ICON[r.type], sub: r.desc, meta: r.type === 'note' ? ago(r.at, M.now) : r.name !== r.id && r.id.length <= 8 ? r.id : KTYPE[r.type].one, color: `var(--k-${r.type})`, attrs: r.type === 'note' ? act('rec', { ref: r.ref }) : act('focus', { key: `r:${r.ref}` }), tip: tip(r.name, r.desc || r.id, r.author ? `autor: ${r.author}` : '', r.type === 'note' ? '' : 'Klikni: záznam a jeho väzby') });
const topicLeaf = (t) => ({ text: t.label, icon: LANE_ICON[laneOf(t)], meta: t.needs ? plural(t.needs, 'položka', 'položky', 'položiek') : ago(t.updated, M.now), color: laneVar(t), attrs: act('focus', { key: t.key }), tip: tip(t.label, `${t.domain} · ${LANE[t.lane].label}`, needsText(t)) });
/** At most LEAF_CAP leaves and one leaf that opens the rest as a list. */
const capped = (leaves, moreAttrs, cap = LEAF_CAP) => (leaves.length > cap + 1 ? [...leaves.slice(0, cap), { text: `a ďalších ${leaves.length - cap} →`, icon: 'list', color: 'var(--text-3)', attrs: moreAttrs }] : leaves);
/** The disk scan of a brain (null before the first scan), and of it the items of one project: its data, the code is not measured. */
const scanOf = (domain) => (S.scan && S.scan.scan ? S.scan.scan.projects.find((p) => p.domain === domain) || null : null);
const repoItems = (p) => { const sc = scanOf(p.domain); return sc ? sc.items.filter((x) => x.r === p.name) : []; };
const kindCounts = (list) => KTYPES.map((k) => `${list.filter((r) => r.type === k.id).length} ${k.label.toLowerCase()}`).join(' · ');
/** The lane that leads a set of topics: who moves next in it. */
const leadLane = (T) => (['you', 'run', 'away', 'wait', 'idle'].find((l) => T.some((t) => t.lane === l)) || '');
/** A leaf of a project of the brain: a dive into its topics, its knowledge and its data. */
function repoLeaf(p) {
  const size = sumOf(repoItems(p).map((x) => x.b)), lead = leadLane(p.topics);
  const parts = [p.topics.length ? plural(p.topics.length, 'téma', 'témy', 'tém') : '', p.know.length ? plural(p.know.length, 'záznam', 'záznamy', 'záznamov') : '', size ? `dáta ${bytes(size)}` : ''].filter(Boolean);
  return { text: p.name, icon: lead && lead !== 'idle' ? LANE_ICON[lead] : 'folder', tint: p.tint, sub: [lead && lead !== 'idle' ? LANE[lead].short : '', ...parts].filter(Boolean).join(' · ') || 'bez otvorenej témy', color: lead && lead !== 'idle' ? `var(--${lead})` : 'var(--line-3)', attrs: act('focus', { key: p.key }),
    tip: tip(p.name, `projekt (repo) brainu ${p.domain}`, p.know.length ? `vlastné poznanie: ${kindCounts(p.know)}` : 'vlastné poznanie nemá, jeho záznamy sú v braine', p.worktrees ? plural(p.worktrees, 'worktree témy', 'worktree tém', 'worktree tém') : '', 'Klikni: témy, poznanie a dáta projektu') };
}

/**
 * The parts of a brain, for its pie on the page of the whole brain: its knowledge by kind, its open notes and its open
 * topics. The order is fixed and is not the order of KTYPES: two parts beside each other have colours that differ
 * also for a colour-blind eye (checked 2026-12-08; skill and note beside each other do not).
 */
const PARTS = [{ id: 'decision', icon: KIND_ICON.decision }, { id: 'skill', icon: KIND_ICON.skill }, { id: 'memory', icon: KIND_ICON.memory }, { id: 'note', icon: KIND_ICON.note, label: 'Zápisky' }, { id: 'topic', icon: 'hash', label: 'Témy' }]
  .map((p) => ({ ...p, label: p.label || KTYPE[p.id].label, color: `var(--k-${p.id})` }));
function brainParts(domain, topics) {
  const know = inDomain(M.know, domain), n = { note: inDomain(M.notes, domain).filter((x) => x.state === 'open').length, topic: topics.length };
  return PARTS.map((p) => ({ ...p, n: n[p.id] ?? know.filter((r) => r.type === p.id).length }));
}
/** The open topics of a place in a number and a line: what its head shows in the brain and over the list. */
function topicsSum(T) {
  const idle = T.filter((t) => t.lane === 'idle').length, moving = T.length - idle;
  return { n: T.length, moving, idle, sub: T.length ? `${moving} v pohybe${idle ? ` · ${plural(idle, 'hotová', 'hotové', 'hotových')}` : ''}` : 'žiadna otvorená' };
}
function brainAll(W, H) {
  const queue = queueOf(M, null);
  const nodes = M.domains.map((d) => {
    const T = openTopics(d.domain).sort((a, b) => laneRank[a.lane] - laneRank[b.lane] || b.at - a.at);
    const n = (lane) => T.filter((t) => t.lane === lane).length;
    const you = n('you'), run = n('run'), lead = leadLane(T), parts = brainParts(d.domain, T);
    return {
      id: d.domain, name: d.domain, tint: d.tint, parts, size: sumOf(parts.map((p) => p.n)), mark: LANE_ICON[lead] || 'check', pips: LANES.filter((l) => n(l.id)).map((l) => `<i class="b-${l.id}">${icon(LANE_ICON[l.id])}${n(l.id)}</i>`).join(''), color: lead ? `var(--${lead})` : 'var(--line-3)',
      note: d.repos.length ? plural(d.repos.length, 'projekt', 'projekty', 'projektov') : '',
      flow: you ? 'in' : run ? 'out' : null, weight: sumOf(T.filter((t) => !t.away).map((t) => t.needs)), attrs: act('domain', { domain: d.domain }),
      tip: tip(d.domain, T.length ? `témy: ${LANES.map((l) => (n(l.id) ? `${n(l.id)} ${l.short}` : '')).filter(Boolean).join(' · ')}` : 'žiadna otvorená téma', parts.filter((p) => p.n).map((p) => `${p.n} ${p.label.toLowerCase()}`).join(' · '), d.repos.length ? `projekty: ${d.repos.map((p) => p.name).join(', ')}` : ''),
    };
  });
  const items = sumOf(queue.map((t) => t.needs)), away = M.topics.filter((t) => t.lane === 'away').length;
  return brainOrbs({ W, H, nodes, center: { n: queue.length, icon: queue.length ? 'bell' : 'check', label: queue.length ? 'čaká na teba' : 'nič nečaká', color: queue.length ? 'var(--you)' : 'var(--idle)', attrs: act('view', { view: 'todo' }), tip: tip(queue.length ? `${plural(queue.length, 'téma čaká', 'témy čakajú', 'tém čaká')} na teba` : 'Nič nečaká', items ? plural(items, 'otázka alebo úloha', 'otázky a úlohy', 'otázok a úloh') : '', away ? `${plural(away, 'ďalšia téma čaká', 'ďalšie témy čakajú', 'ďalších tém čaká')} na operátora iného stroja` : '', 'Klikni: zoznam, čo od teba chcú') } });
}
/**
 * A brain (the brain of one domain): its knowledge as lobes, on one side what it is made of (its projects, the repos
 * of the domain, and its disk), on the other the topics in motion. A question of a topic is a decision that is not made
 * yet: it waits outside the lobe of the decisions, the decisions the topic already made are inside.
 */
function brainProject(domain, W, H) {
  const T = openTopics(domain).sort((a, b) => b.at - a.at);
  const know = inDomain(M.know, domain), week = M.now - 7 * DAY;
  const lobes = KTYPES.map((k) => {
    const all = know.filter((r) => r.type === k.id), fresh = all.filter((r) => r.date > week).length;
    return { id: k.id, icon: KIND_ICON[k.id], n: all.length, size: all.length, name: k.label, sub: fresh ? `+${fresh} za týždeň` : '', subColor: `var(--k-${k.id})`, color: `var(--k-${k.id})`, attrs: act('focus', { key: `k:${k.id}` }), tip: tip(k.label, `${all.length} v braine${fresh ? ` · ${fresh} nových za týždeň` : ''}`, all.some((r) => r.repo) ? `z toho ${all.filter((r) => r.repo).length} v projektoch` : '', 'Klikni: najnovšie a najviac prepojené') };
  }).filter((l, i) => !i || l.size);
  const notes = inDomain(M.notes, domain).filter((n) => n.state === 'open').sort((a, b) => b.at - a.at);
  if (notes.length) lobes.push({ id: 'notes', icon: 'note', n: notes.length, size: notes.length, name: 'Zápisky', sub: `posledný ${ago(notes[0].at, M.now)}`, subColor: 'var(--text-2)', color: 'var(--k-note)', attrs: act('view', { view: 'notes' }), tip: tip('Zápisky', plural(notes.length, 'otvorený zápisok', 'otvorené zápisky', 'otvorených zápiskov'), 'Klikni: zoznam') });
  const made = (t) => M.know.filter((r) => r.type === 'decision' && r.brain === t.brain && r.topic === t.id).length;
  const leaf = (t) => {
    // A question of a topic of another machine is not the reader's: it has no mark on the lobe of the decisions.
    const have = made(t), pend = t.away ? 0 : t.questions.length, you = t.lane === 'you' || t.lane === 'away';
    return { ...topicLeaf(t), meta: you ? '' : stateLine(t, M.now), sub: you ? needsText(t) : '', n: you ? t.needs : 0, have, pend,
      haveTip: tip(`${plural(have, 'rozhodnutie', 'rozhodnutia', 'rozhodnutí')} z tejto témy`, t.label, 'Klikni: téma a jej poznanie'),
      pendTip: tip(`${plural(pend, 'rozhodnutie čaká', 'rozhodnutia čakajú', 'rozhodnutí čaká')} na teba`, t.label, ...t.questions.slice(0, 2).map((q) => `? ${plain(q)}`)) };
  };
  const groups = LANES.filter((l) => l.id !== 'idle').map((l) => ({ id: l.id, hicon: LANE_ICON[l.id], color: `var(--${l.id})`, all: T.filter((t) => t.lane === l.id) })).filter((g) => g.all.length)
    .map((g) => ({ ...g, label: laneHead(LANE[g.id], g.all), n: g.all.length, leaves: capped(g.all.map(leaf), act('lane', { lane: g.id }), g.id === 'you' ? 7 : 5) }));
  const sum = topicsSum(T), idle = sum.idle;
  const quiet = idle ? [{ text: `${plural(idle, 'hotová', 'hotové', 'hotových')} →`, attrs: act('lane', { lane: 'idle' }), tip: tip('Hotové témy, ktoré ešte nie sú uzavreté') }] : [];
  const dom = M.domains.find((d) => d.domain === domain), disk = scanOf(domain);
  const side = [];
  if (dom && dom.repos.length) side.push({ id: 'repos', label: 'Projekty', color: 'var(--accent)', leaves: dom.repos.map(repoLeaf) });
  if (disk) {
    const size = (c) => sumOf(disk.items.filter((x) => !c || x.c === c).map((x) => x.b));
    side.push({ id: 'disk', label: 'Disk', n: bytes(size()), color: 'var(--text-2)', leaves: SCAN_CLASSES.filter((c) => size(c.id)).map((c) => ({ text: c.label, icon: c.icon, meta: bytes(size(c.id)), color: `var(--c-${c.id.toLowerCase()})`, attrs: act('scanview', { c: c.id }), tip: tip(`${c.label}: ${c.verdict}`, c.what, 'Klikni: sken disku, táto trieda') })) });
  }
  const cap = { label: 'Poznanie', n: `${plural(know.length, 'záznam', 'záznamy', 'záznamov')} →`, attrs: act('know', { type: '' }), tip: tip('Poznanie brainu', 'Rozhodnutia, pamäť a skilly brainu a jeho projektov.', 'Klikni: zoznam s hľadaním') };
  const head = { n: sum.n, name: 'Témy', sub: sum.sub, color: sum.moving ? 'var(--accent)' : 'var(--line-3)', attrs: act('view', { view: 'topics' }), tip: tip('Otvorené témy brainu', 'Klikni: všetky ako zoznam') };
  return brainLobes({ W, H, lobes, groups, quiet, head, side, cap, nav: wayNav(), calm: 'Nič nie je v pohybe.' });
}
/** A project of a brain (a repo of its domain): its open topics, the knowledge it keeps in itself, its data on the disk. */
function brainRepo(p, W, H) {
  const T = [...p.topics].sort((a, b) => laneRank[a.lane] - laneRank[b.lane] || b.at - a.at);
  const items = repoItems(p).sort((a, b) => b.b - a.b), lead = leadLane(T);
  // Most of the knowledge about a project is in the brain of its domain: the repo keeps only what was saved into it.
  // Both are shown, else "Rozhodnutia projektu 1" reads as "the project has one decision" (operator 2026-12-07).
  const shared = M.know.filter((r) => r.brain === p.brain && !r.repo);
  const branches = [
    { id: 'topics', label: 'Otvorené témy', n: T.length, color: 'var(--accent)', leaves: capped(T.map(topicLeaf), act('view', { view: 'topics' }), 8) },
    { id: 'brain', label: `Poznanie v braine ${p.domain}`, n: shared.length, color: 'var(--text-2)', leaves: KTYPES.map((k) => ({ k, n: shared.filter((r) => r.type === k.id).length })).filter((x) => x.n).map(({ k, n }) => ({ text: k.label, icon: KIND_ICON[k.id], meta: String(n), color: `var(--k-${k.id})`, attrs: act('know', { type: k.id, q: '' }), tip: tip(`${k.label} v braine ${p.domain}`, 'Záznamy uložené v braine domény, spoločné pre jej projekty.', 'Klikni: zoznam') })) },
    ...KTYPES.map((k) => ({ id: k.id, label: `${k.label} uložené v projekte`, n: p.counts[`${k.id === 'memory' ? k.id : `${k.id}s`}`], color: `var(--k-${k.id})`, leaves: capped(p.know.filter((r) => r.type === k.id).sort((a, b) => b.date - a.date).map(recLeaf), act('know', { type: k.id, q: p.name })) })),
    { id: 'disk', label: 'Dáta na disku', n: bytes(sumOf(items.map((x) => x.b))), color: 'var(--text-2)', leaves: capped(items.map((x) => ({ text: x.g === p.name ? x.l : `${x.g}: ${x.l}`, icon: SCAN_CLASS[x.c].icon, meta: bytes(x.b), color: `var(--c-${x.c.toLowerCase()})`, attrs: act('scan', { key: scanKey(p.domain, x) }), tip: tip(`${x.g}: ${x.l}`, `${bytes(x.b)} · ${SCAN_CLASS[x.c].label} (${SCAN_CLASS[x.c].verdict})`, 'Klikni: čo je vnútri') })), act('scanview', { c: '' }), 8) },
  ].filter((b) => b.leaves.length);
  if (!branches.length) branches.push({ id: 'none', label: 'Projekt', n: '', color: 'var(--text-3)', leaves: [{ text: 'Žiadna otvorená téma ani vlastné poznanie', icon: 'folder' }] });
  return brainTree({ W, H, branches, nav: wayNav(), center: { title: p.name, icon: 'folder', sub: `projekt brainu ${p.domain}${p.worktrees ? ` · ${plural(p.worktrees, 'worktree', 'worktree', 'worktree')}` : ''}`, color: lead && lead !== 'idle' ? `var(--${lead})` : 'var(--accent)', tip: tip(p.name, `projekt (repo) brainu ${p.domain}`, 'Kód projektu board nemeria ani nečíta.') } });
}
function brainTopic(t, W, H) {
  const cpl = leafChars(W);
  const open = act('topic', { key: t.key });
  const texts = (list, max = 3) => list.map((x) => { const text = plain(x); return { text, lines: Math.max(1, Math.min(max, Math.ceil(text.length / cpl))), attrs: open, tip: tip(text) }; });
  const th = t.thread;
  const know = M.know.filter((r) => r.brain === t.brain && r.topic === t.id).sort((a, b) => b.date - a.date);
  const notes = M.notes.filter((n) => n.brain === t.brain && n.topic === t.id).sort((a, b) => b.at - a.at);
  const branches = [
    { id: 'stuck', label: 'Zaseknuté', icon: 'alert', color: 'var(--stuck)', flow: 'in', leaves: texts(t.stuck) },
    { id: 'q', label: `Otázky na ${whom(t)}`, icon: 'question', color: askVar(t), flow: 'in', leaves: texts(t.questions) },
    { id: 't', label: `Úlohy pre ${whom(t)}`, icon: 'task', color: askVar(t), flow: 'in', leaves: texts(t.tasks) },
    { id: 'next', label: 'Ďalší krok', icon: 'next', color: 'var(--accent)', flow: t.running ? 'out' : null, leaves: texts(t.next, 2) },
    { id: 'thread', label: 'Vlákno', icon: 'chat', n: th ? THREAD_STATUS[th.status] || '' : '', color: 'var(--run)', flow: t.running ? 'out' : null, leaves: openable(th) ? [{ tag: 'a', text: th.title || th.id, meta: 'otvoriť →', attrs: `href="${esc(th.app || th.link)}" data-web="${esc(th.link)}" target="_blank" rel="noopener noreferrer"`, tip: tip('Otvoriť vlákno v aplikácii T3 Code', threadLine(th), 'So Shiftom v prehliadači') }] : [] },
    { id: 'know', label: 'Poznanie z témy', n: know.length, color: 'var(--k-decision)', leaves: capped(know.map(recLeaf), open, 5) },
    { id: 'notes', label: 'Zápisky témy', n: notes.length, color: 'var(--k-note)', leaves: capped(notes.map(recLeaf), open, 4) },
    { id: 'all', label: 'Záznam témy', icon: 'doc', n: '', color: 'var(--text-3)', leaves: [{ text: 'Stav, zadanie, hotové kroky a celý handover', meta: 'detail →', attrs: open }] },
  ].filter((b) => b.leaves.length);
  return brainTree({ W, H, branches, nav: wayNav(), center: { title: t.label, icon: LANE_ICON[laneOf(t)], sub: t.running ? 'vlákno beží' : laneText(t), color: laneVar(t), attrs: open, tip: tip(t.label, t.title ? t.subject : '', 'Klikni: celý záznam témy') } });
}
/** A kind of the knowledge (decisions, memory, skills) of the brain: where to start, the newest and the most linked. */
function brainKind(k, W, H) {
  const all = inDomain(M.know, S.domain).filter((r) => r.type === k.id);
  const links = (r) => (M.linksOut.get(r.ref) || []).length + (M.linksIn.get(r.ref) || []).length;
  const list = act('know', { type: k.id }), color = `var(--k-${k.id})`;
  // Who added the records: the author on every leaf, and a branch of the authors (a leaf opens the list of one author).
  const authors = knowAuthors(all);
  const by = (r, meta) => [meta, r.author].filter(Boolean).join(' · ');
  const branches = [
    { id: 'new', label: 'Najnovšie', color, leaves: [...all].sort((a, b) => b.date - a.date).slice(0, 8).map((r) => ({ ...recLeaf(r), meta: by(r, r.date ? ago(r.date, M.now) : '') })) },
    { id: 'hubs', label: 'Najviac prepojené', color, leaves: all.filter((r) => links(r) > 1).sort((a, b) => links(b) - links(a) || b.date - a.date).slice(0, 8).map((r) => ({ ...recLeaf(r), meta: by(r, plural(links(r), 'väzba', 'väzby', 'väzieb')) })) },
    { id: 'authors', label: authors.length === 1 ? 'Autor' : 'Autori', icon: 'person', n: authors.length, color: 'var(--text-2)', leaves: capped(authors.map((a) => ({ text: a, meta: plural(all.filter((r) => r.author === a).length, 'záznam', 'záznamy', 'záznamov'), color: 'var(--text-2)', attrs: act('kauthor', { author: a, type: k.id }), tip: tip(a, `${k.label}, ktoré pridal tento autor`, 'Klikni: zoznam') })), list, 6) },
    { id: 'all', label: 'Všetko', icon: 'list', n: all.length, color: 'var(--text-3)', leaves: [{ text: `${k.label} ako zoznam s hľadaním`, meta: 'zoznam →', attrs: list }] },
  ].filter((b) => b.leaves.length);
  return brainTree({ W, H, branches, nav: wayNav(), center: { title: k.label, icon: KIND_ICON[k.id], sub: `${plural(all.length, 'záznam', 'záznamy', 'záznamov')}${S.domain ? ` · ${S.domain}` : ''}`, color, attrs: list, tip: 'Otvoriť ako zoznam' } });
}
/** A record of the knowledge and what it is joined to: a leaf is the next dive. */
function brainRecord(r, W, H) {
  const open = act('rec', { ref: r.ref }), color = `var(--k-${r.type})`;
  const out = M.linksOut.get(r.ref) || [], inn = M.linksIn.get(r.ref) || [];
  const t = r.topic ? M.byKey.get(`${r.brain}/${r.topic}`) : null;
  const near = r.topic ? M.know.filter((x) => x !== r && x.brain === r.brain && x.topic === r.topic && !out.includes(x) && !inn.includes(x)).sort((a, b) => b.date - a.date) : [];
  const branches = [
    { id: 'out', label: 'Nadväzuje na', n: out.length, color, flow: 'out', leaves: capped(out.map(recLeaf), open, 8) },
    { id: 'in', label: 'Odkazujú naň', n: inn.length, color, flow: 'in', leaves: capped(inn.map(recLeaf), open, 8) },
    { id: 'topic', label: 'Téma', color: t ? laneVar(t) : color, leaves: t ? [topicLeaf(t)] : [] },
    { id: 'near', label: 'Z tej istej témy', n: near.length, color: 'var(--k-decision)', leaves: capped(near.map(recLeaf), open, 5) },
    { id: 'text', label: 'Záznam', icon: 'doc', n: '', color: 'var(--text-3)', leaves: [{ text: 'Celý text záznamu', meta: 'detail →', attrs: open }] },
  ].filter((b) => b.leaves.length);
  return brainTree({ W, H, branches, nav: wayNav(), center: { title: r.name, icon: KIND_ICON[r.type], sub: r.type === 'note' ? `zápisok · ${stamp(r.created)}` : `${KTYPE[r.type].one}${r.name === r.id ? '' : ` · ${r.id}`}`, color, attrs: open, tip: tip(r.name, r.desc || r.id, 'Klikni: celý text záznamu') } });
}
function viewNow() {
  const W = Math.max(300, main.clientWidth - 40), H = Math.max(W < 620 ? 600 : 380, main.clientHeight - 32 - 46);
  const n = S.focus ? nodeOf(S.focus) : null;
  const stage = !n ? (S.domain ? brainProject(S.domain, W, H) : brainAll(W, H)) : n.kind === 'topic' ? brainTopic(n.t, W, H) : n.kind === 'repo' ? brainRepo(n.p, W, H) : n.kind === 'kind' ? brainKind(n.k, W, H) : brainRecord(n.r, W, H);
  // The way is in the stage (the nodes behind the page); the bar over it holds the key of the stage and the lanes.
  const hint = n ? '' : S.domain ? `${icon('question', 'b-you')}rozhodnutie čaká na teba · ${icon('decision')}téma už rozhodla` : `${PARTS.map((p) => `<span>${icon(p.icon, `k-${p.id}`, p.label)}<i>${p.label.toLowerCase()}</i></span>`).join('')}`;
  return `<div class="stage-bar"><span class="hint${n || S.domain ? '' : ' key'}">${hint}</span><span class="spacer"></span><span class="kpis">${renderKpis()}</span></div>
    <div class="brain${enterCls()}" style="height:${stage.height}px">${stage.html}</div>`;
}

/* ---- Pre teba ---- */
// What the agents want from the reader, as a list a child reads (operator 2026-12-10): a card a topic, its asks in
// plain words (unanswered questions, unsolved tasks: operator 2026-12-11, a state, not an order), the age of the wait and one button into the thread where the answer goes.
// The next step of the agent is not here: it is not the reader's work. The rest of the topics is one sentence a lane.
const ASKS = [
  { id: 'stuck', icon: 'alert', cls: 'bad', head: (n) => `Agent sa zasekol. Pomôž mu${n > 1 ? ` (${n})` : ''}` },
  { id: 'questions', icon: 'question', cls: '', head: (n) => plural(n, 'nezodpovedaná otázka', 'nezodpovedané otázky', 'nezodpovedaných otázok') },
  { id: 'tasks', icon: 'task', cls: 'task', head: (n) => plural(n, 'nevyriešená úloha', 'nevyriešené úlohy', 'nevyriešených úloh') },
];
/**
 * The actions of a row, one column of one width (operator 2026-12-10: a fixed place, not a patch): the thread of the topic
 * (a held topic whose thread the board has not read and a topic without one get a button that opens or starts it,
 * server.mjs /api/start), under it "Viac o téme" and "Skartovať" (/api/discard) side by side.
 * `S.started[key]`: what this page did, { busy: kind } while T3 works, then the thread and `discard` once it got the instruction.
 * Each action has its colour and icon (operator 2026-12-11: "all are yellow, I do not know which one starts and which
 * one opens"): answer a question yellow (the colour of what waits for the reader), open a thread blue, start a new one
 * green, discard red.
 */
function todoActs(t) {
  const st = S.started[t.key] || {};
  const th = openable(t.thread) || (st.link ? st : null);
  const answer = !!(t.questions.length || t.stuck.length);
  const go = th
    ? threadGo(th, answer ? `${icon('chat')}Odpovedať vo vlákne` : `${icon('next')}Otvoriť vlákno`, `todo-go ${answer ? 'answer' : 'open'}`)
    : startGo(t, 'todo-go');
  const drop = st.discard
    ? `<span class="btn todo-drop done">${icon('trash')}Pokyn poslaný</span>`
    : `<button class="btn todo-drop" ${st.busy ? 'disabled' : act('discard', { key: t.key })}>${icon('trash')}${st.busy === 'discard' ? 'Posielam…' : 'Skartovať'}</button>`;
  return `<div class="todo-acts">${go}<div class="todo-more"><button class="btn" ${act('topic', { key: t.key })}>${icon('doc')}Viac o téme</button>${drop}</div></div>`;
}
/**
 * The button that asks the board for the thread of a topic (server.mjs /api/start): opens the holder the page has not read,
 * starts a thread for a free topic, and one that takes the topic over from an archived holder (holderGone).
 */
function startGo(t, cls) {
  const st = S.started[t.key] || {};
  const open = t.holder && !holderGone(t);
  const label = st.busy === 'start' ? (open ? 'Otváram…' : 'Zakladám…') : open ? 'Otvoriť vlákno' : holderGone(t) ? 'Obnoviť vlákno' : 'Založiť vlákno';
  return `<button class="${cls} ${open ? 'open' : 'new'}" ${st.busy ? 'disabled' : act('start', { key: t.key })} title="${holderGone(t) ? 'Vlákno témy je v T3 archivované a neotvorí sa: nové vlákno tému prevezme' : ''}">${icon(open ? 'next' : 'plus')}${label}</button>`;
}
/**
 * Who created a topic and where its thread is (operator 2026-12-15: "I must have them at once, not search for them"):
 * [{ icon, label, value, title }]. The creator is a git author (state.mjs topicAuthors), the place the machine of the holder,
 * else of the operator who worked on the free topic last.
 */
const originOf = (t) => [
  { icon: 'person', label: 'Založil', value: t.creator ? t.creator.who || t.creator.machine : '–', title: t.creator ? `Tému založil ${t.creator.who}${t.creator.machine ? ` na stroji ${t.creator.machine}` : ''}` : 'Git nepozná, kto tému založil' },
  t.holder ? { icon: 'machine', label: 'Beží na', value: seat(t), title: `Vlákno témy je v T3 stroja ${t.holder.machine}` }
    : { icon: 'machine', label: t.place ? 'Voľná, naposledy na' : 'Voľná', value: t.place ? seat(t) : 'žiadne vlákno', title: 'Tému nedrží žiadne vlákno' },
];
const originLine = (t) => `<div class="todo-who">${originOf(t).map((o) => `<span title="${esc(o.title)}">${icon(o.icon)}${esc(o.label)} <b>${esc(o.value)}</b></span>`).join('')}</div>`;
/** One row: the topic and how long it waits, the asks, the actions; the three columns start on one line. */
function todoCard(t) {
  const asks = ASKS.filter((a) => t[a.id].length).map((a) => `<div class="todo-ask${a.cls ? ` ${a.cls}` : ''}">${icon(a.icon)}<b>${a.head(t[a.id].length)}</b></div><ol>${t[a.id].map((x) => `<li>${mdInline(x)}</li>`).join('')}</ol>`).join('');
  const where = [t.domain, t.project && t.project !== t.brain ? t.project : ''].filter(Boolean).join(' · ');
  const late = t.missed ? `<div class="todo-ask bad">${icon('clock')}<b>Agent zmeškal budík pred ${span(M.now - ms(t.alarmAt))}</b></div>` : '';
  return `<article class="todo-card${t.stuck.length ? ' bad' : ''}${selIs('topic', t.key) ? ' sel' : ''}" tabindex="0" data-nav ${act('topic', { key: t.key })}>
    <div class="todo-head"><h3>${escNb(t.label)}</h3>${originLine(t)}<span class="todo-meta" title="${esc(stamp(t.updated))}">čaká ${waitWords(M.now - t.at)}</span>${where ? `<span class="todo-meta">${esc(where)}</span>` : ''}</div>
    <div class="todo-body">${late}${asks || late || `<div class="todo-ask">${icon('question')}<b>Agent čaká na tvoju odpoveď</b></div><p class="todo-subj">${mdInline(t.subject || t.task || '')}</p>`}</div>
    ${todoActs(t)}</article>`;
}
function viewTodo() {
  // Before the threads of T3 come, a topic whose thread the operator settled still counts: the list waits for them.
  if (S.threads === null) return viewHead('todo') + '<div class="todo-hero"><span>Zisťujem, čo na teba čaká…</span></div>';
  const queue = queueOf(M, S.domain);
  const T = inDomain(M.topics, S.domain).filter((t) => !t.main);
  const n = (lane) => T.filter((t) => t.lane === lane && !queue.includes(t)).length;
  const away = T.filter((t) => t.lane === 'away');
  const who = [...new Set(away.map(whom))].join(', ');
  const rest = [
    ['run', inDomain(M.running, S.domain).length, (k) => `${plural(k, 'téma', 'témy', 'tém')} práve ${k === 1 ? 'robí' : 'robia'} agent${k === 1 ? '' : 'i'}`],
    ['away', away.length, (k) => `${plural(k, 'téma čaká', 'témy čakajú', 'tém čaká')} na ${esc(who)}, nie na teba`],
    ['wait', n('wait'), (k) => `${plural(k, 'téma čaká', 'témy čakajú', 'tém čaká')} na budík alebo poštu`],
    ['idle', n('idle'), (k) => `${plural(k, 'téma je hotová', 'témy sú hotové', 'tém je hotových')}, uzavrú sa samy`],
  ].filter(([, k]) => k).map(([lane, k, text]) => `<button class="todo-rest" ${act('lane', { lane })}>${laneIcon(lane)}<span>${text(k)}</span><i>→</i></button>`).join('');
  const hero = queue.length
    ? `<div class="todo-hero"><b>${plural(queue.length, 'téma čaká', 'témy čakajú', 'tém čaká')} na teba</b></div>`
    : `<div class="todo-hero ok"><b>${icon('check')}Nič od teba nechcú</b></div>`;
  return viewHead('todo', { n: queue.length }) + hero
    + (queue.length ? `<div class="todo-list">${queue.map(todoCard).join('')}</div>` : '')
    + (rest ? panel(`<div class="panel-body rows">${rest}</div>`, { title: 'Ostatné témy' }) : '');
}

/* ---- Témy ---- */
function viewTopics() {
  const all = openTopics(S.domain);
  const rows = all.filter((t) => !S.lane || t.lane === S.lane);
  const free = inDomain(M.free, S.domain);
  const col = S.tsort.col, dir = S.tsort.dir;
  const val = { lane: (t) => laneRank[t.lane] * 1e15 - t.at, topic: (t) => fold(t.label), at: (t) => -t.at, needs: (t) => -t.needs, act: (t) => -t.actN, domain: (t) => fold(t.domain) }[col] || ((t) => -t.at);
  rows.sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * dir || b.at - a.at; });
  const th = (id, label, cls = '') => `<th class="${cls}${col === id ? ' on' : ''}" ${act('tsort', { col: id })}>${label}${col === id ? (dir > 0 ? ' ↓' : ' ↑') : ''}</th>`;
  // A topic names its project when its brain has more than one.
  const multi = new Set(M.domains.filter((d) => d.repos.length > 1).map((d) => d.domain));
  const row = (t) => `<tr class="row${selIs('topic', t.key) ? ' sel' : ''}${S.flash.has(t.key) ? ' flash' : ''}" tabindex="0" ${act('topic', { key: t.key })} data-nav>
      <td>${laneIcon(laneOf(t), t.stuck.length ? 'Zaseknuté' : laneText(t))}</td>
      ${S.domain ? '' : `<td class="nowrap">${esc(t.domain)}</td>`}
      <td><div class="id">${esc(t.id)}${t.main ? ` ${tag('main')}` : ''}${t.project && multi.has(t.domain) ? ` ${tag(t.project, { color: repoTint(M, t.brain, t.project), title: 'projekt (repo) témy' })}` : ''}</div><div class="sub">${esc(t.title || t.subject)}</div></td>
      <td class="nowrap">${originOf(t).map((o, i) => `<div class="${i ? 'sub' : ''}" title="${esc(o.title)}">${esc(o.value)}</div>`).join('')}</td>
      <td class="hide-s"><div class="sub" style="color:var(--${t.needs ? 'text' : 'text-2'})">${esc(nextStep(t))}</div></td>
      <td class="num">${t.needs ? `<span class="b-${t.away ? 'away' : 'you'}">${t.needs}</span>` : '<span class="dim">–</span>'}</td>
      <td class="num" title="${esc(stamp(t.updated))}">${ago(t.updated, M.now)}</td>
      <td class="hide-s">${spark(t.act, { w: 70, h: 14, color: `var(--${t.lane})` })}</td>
      <td class="nowrap hide-s"><span class="dim mono">${esc(t.thread ? threadLine(t.thread) : stateLine(t, M.now))}</span></td></tr>`;
  let body = '';
  if (col === 'lane' && !S.lane) for (const l of LANES) { const part = rows.filter((t) => t.lane === l.id); if (part.length) body += `<tr class="group-row"><td colspan="9">${laneIcon(l.id)}${esc(laneHead(l, part))} <span>${part.length}</span></td></tr>${part.map(row).join('')}`; }
  else body = rows.map(row).join('');
  return viewHead('topics', topicsSum(all), chip('všetky otvorené', act('lane', { lane: '' }), { on: !S.lane, n: all.length }) + LANES.map((l) => chip(`${laneIcon(l.id)}${esc(l.label)}`, act('lane', { lane: l.id }), { on: S.lane === l.id, n: all.filter((t) => t.lane === l.id).length })).join(''))
    + panel(rows.length ? `<table class="table"><thead><tr><th></th>${S.domain ? '' : th('domain', 'Brain')}${th('topic', 'Téma')}<th title="Kto tému založil · stroj, na ktorom beží">Založil · stroj</th><th class="hide-s">Čo ďalej</th>${th('needs', 'Položky')}${th('at', 'Zmena')}${th('act', '14 dní', 'hide-s')}<th class="hide-s">Vlákno</th></tr></thead><tbody>${body}</tbody></table>` : empty('Žiadna téma v tomto výbere.'))
    + (free.length && !S.lane ? panel(`${free.slice(0, 12).map((x) => `<div class="line">${x.status === 'running' ? laneIcon('run', 'beží') : icon('chat', 'dim')}${projTag(x.domain)}<span class="t" title="${esc(threadLine(x))}">${esc(x.title || x.id)}</span><span class="m">${ago(x.updated, M.now)}</span>${threadGo(x, '→')}</div>`).join('')}${free.length > 12 ? empty(`a ďalších ${free.length - 12}`) : ''}`, { title: 'Vlákna bez témy', n: free.length, right: 'nevybavené v T3' }) : '');
}

/* ---- Zápisky ---- */
// A reader of notes (operator 2026-12-15: "I want to choose a topic, read a note in peace and understand it, not a wall
// of characters where I do not see where a note starts and ends"): on the left the topics of the notes by channel, the
// largest first, the notes with no topic last; on the right the notes of the chosen topic, one card a note with its whole
// text. Processing is only on the operator's order (save.mjs note): the button of a topic gives the order to a new thread
// of the brain (server.mjs /api/notes); a whole channel has no button (operator 2026-12-15: "a dangerous button").
function notePiles(list) {
  const by = new Map();
  for (const x of list) { const k = x.topic || ''; if (!by.has(k)) by.set(k, []); by.get(k).push(x); }
  return [...by].map(([topic, notes]) => ({ topic, notes: notes.sort((a, b) => a.at - b.at), at: Math.max(...notes.map((x) => x.at)) }))
    .sort((a, b) => (!a.topic - !b.topic) || b.notes.length - a.notes.length || b.at - a.at);
}
/** The button that orders the processing of the open notes of one topic; a whole channel has none (server.mjs /api/notes). */
function notesGo(brain, channel, topic, n) {
  const st = S.started[`notes:${brain}/${channel}/${topic}`] || {};
  const label = st.busy ? 'Zakladám…' : st.link ? 'Otvoriť vlákno' : `Spracovať ${plural(n, 'zápisok', 'zápisky', 'zápiskov')}`;
  return `<button class="nbtn" ${st.busy ? 'disabled' : act('notes', { brain, channel, topic })} title="Nové vlákno brainu dostane pokyn spracovať otvorené zápisky tejto témy">${icon(st.link ? 'next' : 'play')}${label}</button>`;
}
const pileName = (brain, topic) => { const t = topic ? M.byKey.get(`${brain}/${topic}`) : null; return { t, name: topic ? (t ? t.label : humanId(topic)) : 'Bez témy' }; };
const STATE_WORD = { open: 'otvorený', processed: 'spracovaný', rejected: 'odmietnutý' };
/**
 * A note an agent wrote as one line, `1) … 2) … 3) …`: one item a line, for the list of md(). Only numbers that go 1, 2,
 * 3 in order split a line, so a number in brackets inside a sentence stays.
 */
function splitSteps(text) {
  return String(text).split('\n').map((line) => {
    const at = [];
    for (const m of line.matchAll(/(^|\s)(\d{1,2})\)\s/g)) if (Number(m[2]) === at.length + 1) at.push(m.index + m[1].length);
    if (at.length < 2) return line;
    return [line.slice(0, at[0]).trim(), ...at.map((a, i) => line.slice(a, at[i + 1]).trim())].filter(Boolean).join('\n');
  }).join('\n');
}
/** One note to read: its title, when it came, its whole text (the preview until the text comes) and why it was closed. */
function noteCard(x, i, n) {
  if (BOARD.live) loadText(x.ref);
  const t = S.text[x.ref];
  const body = t && typeof t === 'object' ? md(splitSteps(t.text)).html : `<p>${esc(x.preview)}</p>`;
  return `<article class="nread${selIs('rec', x.ref) ? ' sel' : ''}">
    <div class="nread-n">${n > 1 ? `${i + 1} / ${n}` : ''}</div>
    <h3>${esc(x.title)}</h3>
    <div class="nmeta"><span title="${esc(stamp(x.created))}">${esc(stamp(x.created))} · pred ${ago(x.created, M.now)}</span>${x.state === 'open' ? '' : tag(STATE_WORD[x.state])}<button ${act('rec', { ref: x.ref })}>detail</button></div>
    <div class="md nbody">${body}</div>
    ${x.state !== 'open' && x.reason ? `<div class="nreason"><b>${x.state === 'processed' ? 'Spracované' : 'Odmietnuté'}:</b> ${mdInline(x.reason)}</div>` : ''}</article>`;
}
function viewNotes() {
  const all = inDomain(M.notes, S.domain);
  const n = (s) => all.filter((x) => x.state === s).length;
  const list = all.filter((x) => S.noteState === 'all' || x.state === S.noteState);
  const open = all.filter((x) => x.state === 'open');
  const states = [['open', 'Otvorené'], ['processed', 'Spracované'], ['rejected', 'Odmietnuté'], ['all', 'všetky']];
  const by = new Map();
  for (const x of list) { const k = `${x.brain}\n${x.channel}`; if (!by.has(k)) by.set(k, []); by.get(k).push(x); }
  const chans = [...by.values()].sort((a, b) => b.length - a.length).map((xs) => ({ ...xs[0], n: xs.length, piles: notePiles(xs).map((p) => ({ ...p, key: `${xs[0].brain}/${xs[0].channel}/${p.topic}` })) }));
  const piles = chans.flatMap((c) => c.piles.map((p) => ({ ...p, c })));
  const cur = piles.find((p) => p.key === S.notePile) || piles[0] || null;
  const head = viewHead('notes', { n: open.length, sub: open.length ? `posledný ${ago(Math.max(...open.map((x) => x.at)), M.now)}` : 'žiadny otvorený', color: 'var(--k-note)' }, states.map(([id, label]) => chip(label, act('notestate', { state: id }), { on: S.noteState === id, n: id === 'all' ? all.length : n(id) })).join(''));
  if (!cur) return head + panel(empty('Žiadny zápisok v tomto výbere.'));
  const side = chans.map((c) => `<div class="nchan"><div class="nchan-h">${projTag(c.domain)}<span>${esc(c.channel)}</span><span class="n">${c.n}</span></div>
      ${c.piles.map((p) => `<button class="ntopic${p.key === cur.key ? ' on' : ''}" ${act('npile', { key: p.key })} data-nav><span class="nt">${esc(pileName(c.brain, p.topic).name)}</span><span class="n">${p.notes.length}</span><span class="age">${ago(p.at, M.now)}</span></button>`).join('')}</div>`).join('');
  const { t, name } = pileName(cur.c.brain, cur.topic);
  const openHere = cur.notes.filter((x) => x.state === 'open').length;
  const reader = `<section class="panel nreader"><div class="nreader-h">
      <div><h2>${esc(name)}</h2><div class="nmeta">${projTag(cur.c.domain)}kanál ${esc(cur.c.channel)} · ${plural(cur.notes.length, 'zápisok', 'zápisky', 'zápiskov')}${t ? ` · <button ${act('topic', { key: t.key })}>téma ${esc(t.id)} →</button>` : cur.topic ? ` · téma ${esc(cur.topic)} (uzavretá)` : ''}</div></div>
      ${openHere ? notesGo(cur.c.brain, cur.c.channel, cur.topic, openHere) : ''}</div>
    ${cur.notes.map((x, i) => noteCard(x, i, cur.notes.length)).join('')}</section>`;
  return `${head}<div class="nlayout"><nav class="panel ntopics">${side}</nav>${reader}</div>`;
}

/* ---- Nástenka ---- */
// The posts between the operators (operator 2026-12-15: "things we want to hand over to each other, an index, short and
// clear"): the newest first, the ones for the reader before the others. A post stays open until an agent takes it down
// on the order of the operator (save.mjs note nastenka --state processed); the board only shows.
const personName = (id) => (id === 'all' ? 'všetci' : M.people[id] || humanId(id || '?'));
/** A post for the reader: to all or to the reader, from somebody else. With no reader known every post is for the reader. */
const postForMe = (x) => !M.me || ((x.to === 'all' || x.to === M.me) && x.from !== M.me);
const postsOpen = (all) => all.filter((x) => x.state === 'open');
function postCard(x) {
  const t = x.topic ? M.byKey.get(`${x.brain}/${x.topic}`) : null;
  const text = md(x.body || '').html;
  return `<article class="nread post${postForMe(x) ? ' for-me' : ''}">
    <h3>${esc(x.title)}</h3>
    <div class="nmeta">${projTag(x.domain)}<span>${esc(personName(x.from))} → ${esc(personName(x.to))}</span><span>${esc(x.source)}</span><span>${x.form === 'quote' ? 'citát' : 'report'}</span><span title="${esc(stamp(x.created))}">pred ${ago(x.created, M.now)}</span>${t ? `<button ${act('topic', { key: t.key })}>téma ${esc(t.id)} →</button>` : x.topic ? `<span>téma ${esc(x.topic)}</span>` : ''}${x.state === 'open' ? '' : tag('zložené')}</div>
    <div class="md nbody">${x.form === 'quote' ? `<blockquote>${text}</blockquote>` : text}</div>
    ${x.state !== 'open' && x.reason ? `<div class="nreason"><b>Zložené:</b> ${mdInline(x.reason)}</div>` : ''}</article>`;
}
function viewPosts() {
  const all = inDomain(M.posts, S.domain);
  const open = postsOpen(all), down = all.filter((x) => x.state !== 'open');
  const list = S.postState === 'all' ? all : S.postState === 'down' ? down : open;
  const rows = [...list.filter(postForMe), ...list.filter((x) => !postForMe(x))];
  const states = [['open', 'Otvorené', open.length], ['down', 'Zložené', down.length], ['all', 'všetky', all.length]];
  const head = viewHead('posts', { n: open.length, sub: open.length ? `posledný ${ago(Math.max(...open.map((x) => x.at)), M.now)}` : 'nič otvorené', color: 'var(--accent)' }, states.map(([id, label, n]) => chip(label, act('poststate', { state: id }), { on: S.postState === id, n })).join(''));
  if (!rows.length) return head + panel(empty(S.postState === 'open' ? 'Na nástenke nič nie je. Odkaz pridá agent na pokyn „daj na nástenku …“.' : 'Žiadny odkaz v tomto výbere.'));
  return `${head}<section class="panel nreader">${rows.map(postCard).join('')}</section>`;
}

/* ---- Poznanie ---- */
/** The authors of the records, the one with the most records first. */
function knowAuthors(recs) {
  const n = new Map();
  for (const r of recs) if (r.author) n.set(r.author, (n.get(r.author) || 0) + 1);
  return [...n.keys()].sort((a, b) => n.get(b) - n.get(a) || a.localeCompare(b));
}
function knowRows() {
  const match = matcher(S.kq);
  const all = inDomain(M.know, S.domain);
  let list = all.filter((r) => (!S.ktype || r.type === S.ktype) && (!S.kauthor || r.author === S.kauthor) && match(r.text));
  // A note has no author.
  if (S.kq.trim() && !S.ktype && !S.kauthor) list = [...list, ...inDomain(M.notes, S.domain).filter((n) => match(n.text))];
  // The author is on every row but in the list of one author.
  const authors = !S.kauthor;
  list.sort((a, b) => (b.date || b.at || 0) - (a.date || a.at || 0));
  const shown = list.slice(0, 160);
  return panelHead(S.kq.trim() ? 'Nájdené' : 'Najnovšie', { n: list.length, right: list.length > shown.length ? `prvých ${shown.length}` : '' })
    + (shown.map((r) => `<div class="line${selIs('rec', r.ref) ? ' sel' : ''}" role="button" tabindex="0" ${act('rec', { ref: r.ref })} data-nav>
        ${kindIcon(r.type, r.type === 'note' ? 'zápisok' : KTYPE[r.type].one)}${projTag(r.domain)}${r.repo ? tag(r.repo, { color: repoTint(M, r.brain, r.repo), title: 'záznam projektu (repa)' }) : ''}${recTexts(r, 'm key', 't', 30)}${authors && r.author ? `<span class="m" title="autor: kto záznam pridal">${esc(r.author)}</span>` : ''}<span class="m">${(r.date || r.at) ? dayMonth(r.date || r.at) : ''}</span></div>`).join('') || empty('Nič nezodpovedá hľadaniu.'));
}
function viewKnow() {
  const all = inDomain(M.know, S.domain);
  const weeks = lastWeeks(M.now, 12);
  const created = (type) => weekCounts(all.filter((r) => r.type === type).map((r) => ms(r.created) || 0), weeks);
  const doms = M.domains.filter((d) => !S.domain || d.domain === S.domain);
  const chips = chip('všetko', act('ktype', { type: '' }), { on: !S.ktype, n: all.length }) + KTYPES.map((k) => chip(`${kindIcon(k.id)}${k.label}`, act('ktype', { type: k.id }), { on: S.ktype === k.id, n: all.filter((r) => r.type === k.id).length })).join('')
    + (S.kauthor ? chip(`autor ${esc(S.kauthor)} ×`, act('kauthor', { author: S.kauthor }), { on: true, title: 'Zrušiť filter autora' }) : '');
  const authors = knowAuthors(all).map((a) => ({ on: S.kauthor === a, cells: [`<button ${act('kauthor', { author: a })} aria-pressed="${S.kauthor === a}">${esc(a)}</button>`,
    ...KTYPES.map((k) => { const c = all.filter((r) => r.author === a && r.type === k.id).length; return c ? `<button ${act('kauthor', { author: a, type: k.id })} title="${esc(`${a}: ${k.label.toLowerCase()}`)}">${c}</button>` : '<span class="dim">0</span>'; })] }));
  const homes = doms.flatMap((d) => [[esc(d.domain), d.counts], ...d.repos.filter((p) => p.know.length || p.counts.rules).map((p) => [`<span class="dim">↳</span> ${esc(p.name)}`, p.counts])]).map(([name, c]) => [name, c.decisions, c.memory, c.skills, c.rules]);
  return `${viewHead('know', { n: all.length, sub: kindCounts(all) }, chips)}
    <div class="split">
      <div class="col">
        <input class="field" id="kq" type="text" autocomplete="off" spellcheck="false" placeholder="Filter: slová z názvu, kľúča, témy, autora…" value="${esc(S.kq)}">
        ${panel(inset(matrix(['autor', ...KTYPES.map((k) => k.label.toLowerCase())], authors, 'Git nepozná autora žiadneho záznamu.')), { title: 'Autori' })}
        ${panel(inset(weekBars({ weeks, stacked: true, series: KTYPES.map((k) => ({ name: k.label.toLowerCase(), color: `var(--k-${k.id})`, values: created(k.id) })) }), 'chart') + legend(KTYPES.map((k) => `${kindIcon(k.id)}${k.label.toLowerCase()}`)), { title: 'Prírastok', right: 'nové záznamy, 12 týždňov' })}
        ${panel(inset(matrix(['brain', 'rozh.', 'pamäť', 'skilly', 'prav.'], homes)), { title: 'Brainy a ich projekty', right: '↳ projekt s vlastným poznaním' })}
      </div>
      ${panel(knowRows(), { id: 'k-results' })}
    </div>`;
}

/* ---- Mapa ---- */
function mapData(domain) {
  const nodes = [], edges = [], have = new Set();
  const add = (n) => { if (!have.has(n.id)) { have.add(n.id); nodes.push(n); } return n.id; };
  for (const d of M.domains) {
    if (domain && d.domain !== domain) continue;
    add({ id: `b:${d.name}`, type: 'brain', label: d.domain, sub: `${d.counts.topics} tém · ${kindCounts(inDomain(M.know, d.domain))}${d.repos.length ? ` · ${plural(d.repos.length, 'projekt', 'projekty', 'projektov')}` : ''}`, r: 13, color: '--panel-3', tint: d.tint, pick: { type: 'domain', key: d.domain } });
    // A project hangs on its brain; its topics and its own records hang on it.
    for (const p of d.repos) { add({ id: p.key, hub: `b:${d.name}`, type: 'repo', label: p.name, sub: `projekt · ${plural(p.topics.length, 'téma', 'témy', 'tém')} · ${plural(p.know.length, 'záznam', 'záznamy', 'záznamov')}`, r: 8.5, color: '--panel-3', tint: p.tint, pick: { type: 'focus', key: p.key } }); edges.push({ a: p.key, b: `b:${d.name}`, len: 104 }); }
  }
  /** The node a thing of project `repo` hangs on: the project, else the brain. */
  const home = (brain, repo) => (repo && have.has(`p:${brain}/${repo}`) ? `p:${brain}/${repo}` : `b:${brain}`);
  for (const t of inDomain(M.topics, domain)) {
    if (t.main && !t.needs) continue;
    const up = home(t.brain, t.project);
    add({ id: `t:${t.key}`, hub: `b:${t.brain}`, type: 'topic', label: t.id, sub: `${laneText(t)} · ${t.title || t.subject}`.slice(0, 150), r: 8, color: `--${t.lane}`, pick: { type: 'topic', key: t.key } });
    edges.push({ a: `t:${t.key}`, b: up, len: up.startsWith('p:') ? 64 : 92 });
  }
  const anchor = (r) => {
    if (!r.topic) return home(r.brain, r.repo);
    if (have.has(`t:${r.brain}/${r.topic}`)) return `t:${r.brain}/${r.topic}`;
    // A topic that is closed keeps its records together: a small node of the closed topic.
    const id = add({ id: `c:${r.brain}/${r.topic}`, hub: `b:${r.brain}`, type: 'closed', label: r.topic, sub: 'uzavretá téma', r: 3, color: '--line-3' });
    if (!edges.some((e) => e.a === id)) edges.push({ a: id, b: home(r.brain, r.repo), len: 78 });
    return id;
  };
  for (const r of inDomain(M.know, domain)) {
    const to = anchor(r);
    add({ id: `r:${r.ref}`, hub: `b:${r.brain}`, type: r.type, label: r.type === 'decision' ? `${r.id} ${r.title}` : r.id, sub: `${KTYPE[r.type].one} · ${r.title}`.slice(0, 150), r: 3.4, color: `--k-${r.type}`, pick: { type: 'rec', key: r.ref } });
    edges.push({ a: `r:${r.ref}`, b: to, len: to.startsWith('b:') ? (r.type === 'skill' ? 74 : 56) : to.startsWith('p:') ? 40 : 24 });
    for (const o of M.linksOut.get(r.ref) || []) edges.push({ a: `r:${r.ref}`, b: `r:${o.ref}`, len: 30 });
  }
  for (const n of inDomain(M.notes, domain).filter((x) => x.state === 'open')) {
    add({ id: `r:${n.ref}`, hub: `b:${n.brain}`, type: 'note', label: n.title, sub: `otvorený zápisok · ${n.channel}`, r: 3.4, color: '--k-note', pick: { type: 'rec', key: n.ref } });
    edges.push({ a: `r:${n.ref}`, b: anchor(n), len: 26 });
  }
  return { nodes, edges };
}
function viewMap() {
  const key = [`${swatch('var(--panel-3)', { ring: 'var(--accent)' })}brain (veľký) a projekt`, ...LANES.map((l) => `${swatch(`var(--${l.id})`)}téma: ${esc(l.short)}`), ...KTYPES.map((k) => `${swatch(`var(--k-${k.id})`, { sq: true })}${k.one}`), `${swatch('var(--k-note)', { sq: true })}otvorený zápisok`, `${swatch('var(--line-3)')}uzavretá téma`];
  return viewHead('map', {}, legend(key))
    + panel('<div class="map-wrap"><canvas id="map-canvas"></canvas></div>');
}

/* ---- Sken disku ---- */
/**
 * The treemap of one project: the classes are its areas (each with its name and size), the items are the cells of an
 * area, so the place of a cell says its class and the colour only repeats it. With `only` it is one class, in more detail.
 * A cell opens the detail of its item; the name of an area and its cell of the rest show the class alone.
 */
function scanTree(domain, items, only) {
  // The units of the layout are the units of the widest page; a narrow page gets a tall map and larger units.
  const tall = main.clientWidth < 700, W = tall ? 900 : 1600, H = tall ? 1200 : 900, u = tall ? 1.6 : 1;
  const pc = (v, of) => `${((v / of) * 100).toFixed(3)}%`;
  const groups = SCAN_CLASSES.filter((c) => !only || c.id === only).map((c) => { const list = items.filter((i) => i.c === c.id).sort((a, b) => b.b - a.b); return { c, list, v: sumOf(list.map((i) => i.b)) }; }).filter((g) => g.v).sort((a, b) => b.v - a.v);
  if (!groups.length) return empty('V tejto triede nič nie je.');
  return `<div class="treemap${tall ? ' tall' : ''}">${squarify(groups, W, H).map((G) => {
    const { c, list, v } = G.item, head = !only && G.w > 190 * u && G.h > 110 * u, keep = only ? 60 : 14;
    const cells = list.slice(0, keep).map((i) => ({ v: i.b, i })), rest = list.slice(keep);
    if (rest.length) cells.push({ v: sumOf(rest.map((i) => i.b)), rest: rest.length });
    cells.sort((a, b) => b.v - a.v);
    const gh = G.h - (head ? 44 * u : 0);
    const body = squarify(cells, G.w, gh).map((r) => {
      const i = r.item.i, text = r.w > 70 * u && r.h > 26 * u, big = r.w > 150 * u && r.h > 54 * u;
      const box = `style="left:${pc(r.x, G.w)};top:${pc(r.y, gh)};width:${pc(r.w, G.w)};height:${pc(r.h, gh)}"`;
      if (!i) return `<div class="cell c-${c.id} rest${text ? '' : ' tiny'}" ${only ? '' : `role="button" tabindex="0" ${act('scanclass', { c: c.id })} `}${box} data-tip="${tip(`${c.label}: ďalších ${r.item.rest} položiek`, bytes(r.item.v), only ? '' : 'klik: ukázať iba túto triedu')}">${text ? `<b>+${r.item.rest} ďalších</b>${bytes(r.item.v)}` : ''}</div>`;
      const key = scanKey(domain, i);
      return `<div class="cell c-${c.id}${text ? '' : ' tiny'}${selIs('scan', key) ? ' sel' : ''}" role="button" tabindex="${text ? 0 : -1}" ${act('scan', { key })} ${box} data-tip="${tip(`${i.g}: ${i.l}`, `${bytes(i.b)}${i.n ? ` · ${plural(i.n, 'súbor', 'súbory', 'súborov')}` : ''} · ${c.label} (${c.verdict})`, i.why, i.act ? `krok: ${i.act}` : '', 'klik: čo je vnútri a čo s tým')}">${text ? `<b>${esc(i.g)}</b>${big ? `${esc(i.l)}<br>` : ''}${bytes(i.b)}` : ''}</div>`;
    }).join('');
    return `<div class="tm-group${head ? ' head' : ''}" style="left:${pc(G.x, W)};top:${pc(G.y, H)};width:${pc(G.w, W)};height:${pc(G.h, H)}">${head ? `<button class="tm-head" ${act('scanclass', { c: c.id })} title="${esc(c.what)} Klik: ukázať iba túto triedu.">${scanIcon(c.id)}<b>${c.label}</b><span>${bytes(v)} · ${c.verdict}</span></button>` : ''}<div class="tm-body">${body}</div></div>`;
  }).join('')}</div>`;
}
function viewScan() {
  const sc = S.scan && S.scan.scan;
  const again = BOARD.live ? `<button class="btn" ${act('rescan')}>${S.scan && S.scan.scanning ? 'skenujem…' : 'Skenovať znova'}</button>` : '';
  if (!sc) return viewHead('scan', {}, again) + panel(empty(S.scan && S.scan.scanning ? 'Sken disku beží…' : 'Sken disku ešte nebežal.'));
  const projects = sc.projects.filter((p) => !S.domain || p.domain === S.domain).map((p) => {
    const by = {};
    for (const i of p.items) by[i.c] = (by[i.c] || 0) + i.b;
    return { ...p, by, total: sumOf(Object.values(by)) };
  }).sort((a, b) => b.total - a.total);
  const cur = projects.find((p) => p.domain === S.scanProj) || projects[0];
  const all = sumOf(projects.map((p) => p.total));
  const bars = projects.map((p) => meter(p.domain, SCAN_CLASSES.filter((c) => p.by[c.id]).map((c) => ({ cls: `c-${c.id}`, w: ((p.by[c.id] / p.total) * 100).toFixed(2), tip: tip(`${p.domain}: ${c.label}`, `${bytes(p.by[c.id])} (${Math.round((p.by[c.id] / p.total) * 100)} %) · ${c.verdict}`, c.what) })), bytes(p.total), { cls: cur && p.domain === cur.domain ? 'on' : '', attrs: act('scanproj', { domain: p.domain }) })).join('');
  let body = panel(empty('Žiadne dáta.'));
  if (cur && cur.total) {
    const only = SCAN_CLASS[S.scanClass] && cur.by[S.scanClass] ? S.scanClass : null;
    const sorted = [...cur.items].sort((a, b) => b.b - a.b);
    const count = (id) => cur.items.filter((i) => i.c === id).length;
    // One bar of the whole project and its key below it: a part of the bar and a key show the class alone.
    const share = (id) => Math.round(((cur.by[id] || 0) / cur.total) * 100);
    const strip = SCAN_CLASSES.filter((c) => cur.by[c.id]).map((c) => `<button class="c-${c.id}${only && only !== c.id ? ' off' : ''}" style="flex-grow:${cur.by[c.id]}" ${act('scanclass', { c: c.id })} data-tip="${tip(`${c.label}: ${c.verdict}`, `${bytes(cur.by[c.id])} (${share(c.id)} %)`, c.what)}" aria-label="${c.label}"></button>`).join('');
    const keys = SCAN_CLASSES.map((c) => { const b = cur.by[c.id] || 0; return `<button class="sc-key${only === c.id ? ' on' : ''}${b ? '' : ' zero'}" style="--cc:var(--c-${c.id.toLowerCase()})" ${act('scanclass', { c: c.id })} data-tip="${tip(`${c.label}: ${c.verdict}`, c.what, only === c.id ? 'klik: ukázať všetky triedy' : 'klik: ukázať iba túto triedu')}"><span class="k">${scanIcon(c.id)}${c.label}</span><b>${bytes(b)}</b><span class="v">${c.verdict}</span><span class="n">${share(c.id)} % · ${plural(count(c.id), 'položka', 'položky', 'položiek')}</span></button>`; }).join('');
    const listed = sorted.filter((i) => (only ? i.c === only : i.c === 'B' || i.c === 'S'));
    const rows = listed.slice(0, 30).map((i) => { const key = scanKey(cur.domain, i); return `<div class="finding${selIs('scan', key) ? ' sel' : ''}" role="button" tabindex="0" ${act('scan', { key })} data-nav>${scanIcon(i.c, SCAN_CLASS[i.c].label)}<div><b>${esc(i.g)}</b><span class="fl">${esc(i.l)}</span><div class="why">${esc(whyText(i, SCAN_CLASS[i.c].verdict))}${i.act ? ` Krok: ${esc(i.act)}.` : ''}</div></div><div class="size">${bytes(i.b)}</div></div>`; }).join('') || empty('Nič na uvoľnenie ani na triáž.');
    const mats = Object.entries(cur.mat || {}).sort((a, b) => b[1].b - a[1].b), mmax = Math.max(1, ...mats.map((m) => m[1].b));
    const mat = mats.map(([label, m]) => meter(label, [{ w: ((m.b / mmax) * 100).toFixed(1), color: 'var(--line-3)', tip: tip(label, `${bytes(m.b)} · ${plural(m.n, 'súbor', 'súbory', 'súborov')}`) }], bytes(m.b), { cls: 'wide' })).join('')
      + (cur.exports ? inset(`${plural(cur.exports, 'plný export', 'plné exporty', 'plných exportov')}, ${plural(cur.backupDirs, 'priečinok záloh', 'priečinky záloh', 'priečinkov záloh')}, ${cur.oldExports} mimo záloh starších ako ${sc.coldDays} dní. Flow drží prvú a posledné ${cur.backupKeep} zálohy témy.`, 'dim') : '');
    body = `<div class="sc-sum">
      <div class="sc-strip">${strip}</div><div class="sc-keys">${keys}</div></div>
    <div class="scan-grid">
      ${panel(inset(scanTree(cur.domain, cur.items, only)), { title: `${esc(cur.domain)}${only ? ` · ${SCAN_CLASS[only].label} ${chip('všetky triedy ×', act('scanclass', { c: only }), { on: true })}` : ''}`, right: 'plocha = miesto na disku' })}
      <div class="col">
        ${panel(`${rows}${listed.length > 30 ? inset(`a ${listed.length - 30} menších`, 'dim') : ''}`, { title: only ? SCAN_CLASS[only].label : 'Na uvoľnenie a na triáž', n: listed.length })}
        ${mat ? panel(inset(mat, 'rows'), { title: 'Pracovné súbory podľa druhu' }) : ''}
      </div>
    </div>`;
  }
  return viewHead('scan', { n: bytes(all), sub: `sken ${stamp(sc.at)} (pred ${ago(sc.at, M.now)})` }, `<span class="spacer"></span>${again}`)
    + (projects.length > 1 ? panel(inset(bars, 'rows'), { title: 'Brainy' }) : '')
    + body;
}
/** The detail of a scan item: what it is, what to do with it and who does it, where it is, what is inside. The board only reads. */
function detailScan(key) {
  const [domain, c, g, l] = key.split('|');
  const sc = S.scan && S.scan.scan, p = sc && sc.projects.find((x) => x.domain === domain);
  const i = p && p.items.find((x) => x.c === c && x.g === g && x.l === l);
  if (!i) return '';
  const cls = SCAN_CLASS[i.c], total = sumOf(p.items.map((x) => x.b));
  const t = i.t ? M.byKey.get(`${p.brain}/${i.t}`) : null, th = t && t.thread;
  const mats = i.mat || [], mmax = Math.max(1, ...mats.map((m) => m[1]));
  const kin = p.items.filter((x) => x.g === i.g && x !== i).sort((a, b) => b.b - a.b);
  const facts = [['veľkosť', `${bytes(i.b)} (${Math.round((i.b / total) * 100)} % brainu)`], i.r ? ['projekt', esc(i.r)] : null, i.n ? ['súbory', String(i.n)] : null, i.st ? ['stav témy', esc(i.st)] : null,
    i.p ? ['miesto', `<code>${esc(i.p)}</code>`] : null];
  return detailHead({ mark: scanIcon(i.c), tags: brainTag(p.domain) + tag(cls.label), title: esc(i.g), sub: esc(i.l) })
    + dSec(`<div class="sc-pill" style="--cc:var(--c-${i.c.toLowerCase()})">${scanIcon(i.c)}${cls.label} · ${cls.verdict}</div><div>${esc(whyText(i, cls.what))}</div>${i.act ? `<div class="more"><b>Krok:</b> ${esc(i.act)}. <span class="dim">Board iba číta: krok urobí vlákno témy.</span></div>` : ''}`)
    + (i.t ? dSec(`${threadBox(t ? threadName(t) : 'Téma nie je medzi otvorenými', t ? (th ? `${threadLine(th)} · zmena pred ${ago(th.updated, M.now)}` : '') : i.t, threadGo(th, 'Otvoriť vlákno →'))}${t ? `<div class="more"><button class="btn" ${act('topic', { key: t.key })}>Otvoriť tému: ${esc(t.label)}</button></div>` : ''}`, { title: 'Téma' }) : '')
    + dSec(kv(facts), { title: 'Na disku' })
    + (mats.length ? dSec(mats.map(([label, b]) => meter(label, [{ w: ((b / mmax) * 100).toFixed(1), cls: `c-${i.c}` }], bytes(b), { cls: 'wide in' })).join(''), { title: 'Čo je vnútri' }) : '')
    + dLinks(`Ďalšie časti na disku (${esc(i.g)})`, kin.map((x) => `<button ${act('scan', { key: scanKey(p.domain, x) })}>${scanIcon(x.c, SCAN_CLASS[x.c].label)}<span class="id">${bytes(x.b)}</span><span class="tt">${esc(x.l)} · ${SCAN_CLASS[x.c].label}</span></button>`));
}

/* ---- Udalosti ---- */
const FEED_GROUPS = [['', 'všetko', null], ['topics', 'témy', ['handover', 'turn', 'create', 'done', 'result']], ['know', 'poznanie', ['decision', 'memory', 'skill', 'rule', 'source', 'person']], ['notes', 'zápisky', ['note']], ['other', 'iné', ['other']]];
function feedRow(e, compact = false) {
  const key = e.topic ? `${e.brain}/${e.topic}` : '';
  const open = key && M.byKey.has(key);
  return `<div class="ev${compact ? ' c' : ''}"${open ? ` role="button" tabindex="0" ${act('topic', { key })}` : ''} data-nav title="${esc(`${stamp(e.t * 1000)} · ${e.domain}`)}"><span class="tm">${clock(e.t * 1000)}</span>${compact ? '' : `<span class="kd">${esc(FEED_KIND[e.k] || e.k)}${e.n > 1 ? ` ×${e.n}` : ''}</span>`}
    <span class="tx">${S.domain || compact ? '' : `<span>${esc(e.domain)}</span> `}${compact ? `<span>${esc(FEED_KIND[e.k] || e.k)}</span> ` : ''}${e.topic ? `<b>${esc(e.topic)}</b> ` : ''}${esc(e.text)}</span></div>`;
}
function viewFeed() {
  const kinds = (FEED_GROUPS.find((g) => g[0] === (S.feedKind || '')) || FEED_GROUPS[0])[2];
  const list = inDomain(M.data.feed, S.domain).filter((e) => !kinds || kinds.includes(e.k));
  let day = '', body = '';
  for (const e of list) { const d = dayName(e.t * 1000, M.now); if (d !== day) { day = d; body += `<div class="feed-day">${d}</div>`; } body += feedRow(e); }
  return viewHead('feed', { n: list.length }, FEED_GROUPS.map(([id, label]) => chip(label, act('feedkind', { kind: id }), { on: (S.feedKind || '') === id })).join(''))
    + panel(inset(punchcard(M, { domain: S.domain }), 'chart'), { title: 'Zápisy do brainov', right: '14 dní' })
    + panel(body || empty('Žiadna udalosť.'));
}

/* ---- Detail ---- */
/** The live share of a page (`page`) or a record (`ref`), or undefined. */
const shareOf = (d) => S.shares.find((s) => (d.page ? s.page === d.page : s.ref === d.ref));
/** The buttons that share a page or a record by a link; none in a snapshot. */
function shareBtns(d) {
  if (!BOARD.live) return '';
  const s = shareOf(d);
  return `<button class="btn" ${act('share', d)} title="Odkaz, ktorý bez prihlásenia ukáže iba tento súbor">${s ? 'Kopírovať odkaz' : 'Zdieľať'}</button>`
    + (s ? `<button class="btn" ${act('unshare', { id: s.id })} title="Platí do ${esc(dayMonth(s.until))}">Zrušiť odkaz</button>` : '');
}
function textBlock(ref) {
  const t = S.text[ref];
  if (!BOARD.live) return '<div class="dim">Celý text záznamu je v živom boarde (snímka ho nenesie).</div>';
  if (!t || t === 'loading') return '<div class="dim">Čítam…</div>';
  if (t === 'error') return '<div class="dim">Záznam sa nepodarilo prečítať.</div>';
  const r = md(t.text);
  return `${ref.startsWith('file:') ? '' : `<div class="share">${shareBtns({ ref })}</div>`}<div class="md">${r.html}</div>${t.cut ? '<div class="dim">Text je skrátený.</div>' : ''}`;
}
/**
 * The first prompt of a topic (topic.mjs topicPrompt, operator 2026-12-16) and the prompt of its create when it is another
 * one (the first prompt asked, the create came turns later after a consent). A topic before 2026-12-16 has none.
 */
function promptBlock(brain, id) {
  if (!BOARD.live) return '<div class="dim">Prompt je v živom boarde (snímka ho nenesie).</div>';
  const p = S.text[promptKey(brain, id)];
  if (!p || p === 'loading') return '<div class="dim">Čítam…</div>';
  if (p === 'error') return '<div class="dim">Prompt sa nepodarilo prečítať.</div>';
  if (!p.prompt) return `<div class="dim">${p.found ? 'Téma prvý prompt nemá: vznikla pred 16. 12. 2026, alebo ju založila pošta či budík, nie prompt operátora.' : 'Tému brain nepozná.'}</div>`;
  const one = (x) => (x.text == null ? `<div class="dim">Prompt sa neuložil: ${esc(x.withheld || 'neznámy dôvod')}.</div>` : `<div class="md">${md(x.text).html}</div>`);
  const head = (label, x) => `<div class="dim">${label}${esc(stamp(x.at))}</div>`;
  return head('', p.prompt) + one(p.prompt) + (p.prompt.create ? `<div class="more">${head('Prompt pri založení témy · ', p.prompt.create)}${one(p.prompt.create)}</div>` : '');
}
const recLink = (r) => `<button ${act('rec', { ref: r.ref })}>${kindIcon(r.type)}${recTexts(r, 'id', 'tt', 26)}</button>`;
/** From the text of a thing into the brain: the thing as the centre, what it is joined to around it. */
const diveBtn = (key) => (S.view === 'now' && S.focus === key ? sideNav() : `<button class="d-dive" ${act('focus', { key })} title="Otvoriť v mozgu: čo s tým súvisí">v mozgu ↴</button>`);
function detailTopic(t) {
  const th = t.thread;
  if (t.prompt && !S.text[promptKey(t.brain, t.id)]) loadPrompt(t.brain, t.id); // once: an error is not asked again in a loop of drawings
  const know = M.know.filter((r) => r.brain === t.brain && r.topic === t.id).sort((a, b) => b.date - a.date);
  const notes = M.notes.filter((n) => n.brain === t.brain && n.topic === t.id).sort((a, b) => b.at - a.at);
  const repo = `p:${t.brain}/${t.project}`;
  const facts = [['téma', `<code>${esc(t.id)}</code>${t.main ? ' (hlavná téma persony)' : ''}`], ['ťah', `${esc(t.state || '–')}${t.alarmAt ? ` · alarm ${esc(stamp(t.alarmAt))} (${t.missed ? 'zmeškaný' : ago(t.alarmAt, M.now)})` : ''}`],
    ['zmena', `${esc(stamp(t.updated))} (pred ${ago(t.updated, M.now)})`], ['vznik', esc(stamp(t.created))], t.project ? ['projekt', M.byRepo.has(repo) ? `<button ${act('focus', { key: repo })}>${esc(t.project)}</button>` : esc(t.project)] : null,
    ['druh', esc([t.cls, t.kind, t.mode && t.mode !== 'off' ? `režim ${t.mode}` : ''].filter(Boolean).join(' · ') || '–')], ['výsledky', t.results], ['14 dní', `${spark(t.act, { w: 140, h: 16, color: `var(--${t.lane})` })} ${t.actN} zápisov`]];
  return detailHead({ mark: laneIcon(laneOf(t)), tags: brainTag(t.domain) + tag(laneText(t)), dive: diveBtn(t.key), title: escNb(t.label), sub: esc(t.title ? t.subject : '') })
    + dSec(originLine(t))
    + dSec(threadBox(threadName(t), th ? `${threadLine(th)} · ${th.model || ''} · zmena pred ${ago(th.updated, M.now)}` : t.away ? (t.holder ? `v T3 stroja ${seat(t)}: otvor ho tam` : `voľná, naposledy na stroji ${seat(t)}`) : t.holder ? (S.threads === null ? 'čítam T3…' : t.holder.thread) : '', threadGo(th, 'Otvoriť vlákno →') || (holderGone(t) ? startGo(t, 'go') : '')))
    + dTexts('Zaseknuté', t.stuck, 'bad') + dTexts(`Otázky na ${esc(whom(t))}`, t.questions, t.away ? 'away' : 'hot') + dTexts(`Úlohy pre ${esc(whom(t))}`, t.tasks, t.away ? 'away' : 'hot') + dTexts('Ďalší krok', t.next)
    + dSec(kv(facts), { title: 'Stav' })
    + (t.prompt ? dSec(promptBlock(t.brain, t.id), { title: 'Prvý prompt' }) : '')
    + (t.task ? dSec(`<div>${mdInline(t.task)}</div>`, { title: 'Zadanie' }) : '')
    + dLinks('Stránky a artefakty', t.artifacts.flatMap((a) => [[a.page, a.name, /^\/page\//], [a.url, `${a.name} (claude.ai)`, /^https?:\/\//]].filter(([href, , ok]) => ok.test(href || '')).map(([href, text]) => `<div class="share"><a href="${esc(href)}" target="_blank" rel="noopener noreferrer"><span class="id">→</span><span class="tt">${esc(text)}</span></a>${href === a.page ? shareBtns({ page: href }) : ''}</div>`)))
    + dTexts(`Hotové${t.doneN > t.done.length ? ` (posledných ${t.done.length} z ${t.doneN})` : ''}`, t.done)
    + dLinks(`Poznanie z témy (${know.length})`, know.slice(0, 30).map(recLink))
    + dLinks(`Zápisky témy (${notes.length})`, notes.slice(0, 20).map(recLink))
    + dSec(S.full[t.ref] ? textBlock(t.ref) : `<button class="btn" ${act('full', { ref: t.ref })}>Zobraziť celý handover</button>`, { title: 'Handover' });
}
function detailRec(r) {
  const out = M.linksOut.get(r.ref) || [], inn = M.linksIn.get(r.ref) || [];
  const isNote = r.type === 'note';
  const topicKey = r.topic ? `${r.brain}/${r.topic}` : '';
  const facts = [['kľúč', `<code>${esc(r.id)}</code>`], isNote ? ['kanál', esc(r.channel)] : null, isNote ? ['stav', esc({ open: 'otvorený', processed: 'spracovaný', rejected: 'odmietnutý' }[r.state] || r.state)] : null,
    r.created ? ['vznik', esc(isNote ? stamp(r.created) : r.created)] : null, !isNote && r.updated && r.updated !== r.created ? ['zmena', esc(r.updated)] : null, isNote && r.closed ? ['uzavretý', esc(stamp(r.closed))] : null,
    r.repo ? ['projekt', `<button ${act('focus', { key: `p:${r.brain}/${r.repo}` })}>${esc(r.repo)}</button> <span class="dim">(záznam je v repe)</span>`] : null,
    r.author ? ['autor', `<button ${act('kauthor', { author: r.author, type: r.type })} title="Záznamy tohto autora">${esc(r.author)}</button> <span class="dim">(pridal záznam)</span>`] : null,
    r.origin ? ['pôvod', esc(r.origin)] : null, r.owner ? ['vlastník', esc(r.owner)] : null,
    r.topic ? ['téma', M.byKey.has(topicKey) ? `<button ${act('topic', { key: topicKey })}>${esc(r.topic)}</button>` : `${esc(r.topic)} <span class="dim">(uzavretá)</span>`] : null,
    isNote && r.reason ? ['dôvod', esc(r.reason)] : null];
  return detailHead({ mark: kindIcon(r.type), tags: brainTag(r.domain) + tag(isNote ? 'zápisok' : KTYPE[r.type].one), dive: diveBtn(`r:${r.ref}`), title: escNb(r.type === 'decision' ? `${r.id} · ${r.title}` : isNote ? r.title : r.id), sub: escNb(r.type === 'decision' || isNote ? '' : r.title) })
    + dSec(kv(facts))
    // The prompt that started the topic of the record, on a click: a closed topic is read from git (server.mjs /api/prompt).
    + (r.topic ? dSec(S.full[promptKey(r.brain, r.topic)] ? promptBlock(r.brain, r.topic) : `<button class="btn" ${act('prompt', { brain: r.brain, topic: r.topic })}>Zobraziť prvý prompt témy</button>`, { title: 'Prvý prompt témy' }) : '')
    + dLinks(`Odkazuje na (${out.length})`, out.map(recLink)) + dLinks(`Odkazujú naň (${inn.length})`, inn.map(recLink))
    + dSec(!BOARD.live && isNote ? `<div>${esc(r.preview)}</div>` : textBlock(r.ref), { title: 'Text' });
}
/** `<file>` or `<file>:<line>`: the key of a cited rule in the address of the page. */
const fileKey = (key) => { const m = /^(.*?)(?::(\d+))?$/.exec(String(key)); return { file: m[1], line: Number(m[2]) || 0 }; };
/**
 * A rule a reply cites by its file (P-061): a record of the board shows as the record; any other file the board lists
 * (a text file of a skill, a rule, a principle of the workflow) with its cited line above the text.
 */
function detailFile(key) {
  const { file, line } = fileKey(key);
  const t = S.text[`file:${file}`];
  const r = t && t.ref ? M.byRef.get(t.ref) : null;
  if (r) return detailRec(r);
  const at = line && t && typeof t.text === 'string' ? t.text.split('\n')[line - 1] || '' : '';
  return detailHead({ mark: kindIcon('rule'), tags: tag('pravidlo'), title: escNb(file.split('/').pop()), sub: esc(file) })
    + (at.trim() ? dSec(`<div class="md">${md(at).html}</div>`, { title: `Riadok ${line}`, cls: 'hot' }) : '')
    + dSec(t === 'error' ? '<div class="dim">Tento súbor board neukazuje: nie je to pravidlo ani záznam brainu tohto stroja.</div>' : textBlock(`file:${file}`), { title: 'Text' });
}
function renderDetail() {
  if (!S.sel) return '';
  if (S.sel.type === 'file') return detailFile(S.sel.key);
  if (S.sel.type === 'topic') { const t = M.byKey.get(S.sel.key); return t ? detailTopic(t) : ''; }
  if (S.sel.type === 'scan') return detailScan(S.sel.key);
  const r = M.byRef.get(S.sel.key);
  return r ? detailRec(r) : '';
}
const HELP = `<div class="help-box"><h3>Klávesy</h3><dl>
  <dt><kbd>1</kbd> až <kbd>${VIEWS.length}</kbd></dt><dd>pohľad: ${[...VIEWS].sort((a, b) => a.key - b.key).map((v) => `${v.key} ${v.label}`).join(', ')}</dd>
  <dt>slová</dt><dd><b>brain</b> je brain jednej domény: drží poznanie, témy a zápisky pre všetky jej repá; <b>projekt</b> je jedno repo domény, môže mať vlastné poznanie (<code>.brain/</code> v repe); <b>poznanie</b> sú rozhodnutia, pamäť a skilly</dd>
  <dt>ikony stavu</dt><dd class="ic-key">${LANES.map((l) => `<span>${laneIcon(l.id)}${l.label.toLowerCase()}</span>`).join('')}<span>${laneIcon('stuck')}zaseknuté</span></dd>
  <dt>ikony poznania</dt><dd class="ic-key">${KTYPES.map((k) => `<span>${kindIcon(k.id)}${k.one}</span>`).join('')}<span>${kindIcon('note')}zápisok</span><span>${icon('question', 'b-you')}otázka na teba</span><span>${icon('task', 'b-you')}úloha pre teba</span></dd>
  <dt>koláč brainu</dt><dd>na úvodnej stránke je každý brain prstenec lalokov: lalok je časť brainu a jeho šírka je podiel časti na záznamoch brainu; veľkosť prstenca rastie s počtom záznamov; ikona v strede je stav tém brainu</dd>
  <dt>časti brainu</dt><dd class="ic-key">${PARTS.map((p) => `<span>${icon(p.icon, `k-${p.id}`)}${p.label.toLowerCase()}</span>`).join('')}</dd>
  <dt>klik v mozgu</dt><dd>ponor o úroveň hlbšie: brain, projekt, téma, druh poznania, záznam a jeho väzby; stred otvorí detail alebo zoznam</dd>
  <dt>brain</dt><dd>gule sú poznanie brainu a jeho projektov, vľavo sú projekty a disk, vpravo témy v pohybe; otáznik mimo gule Rozhodnutia je otázka, ktorá čaká na tvoje rozhodnutie, smerovník v guli sú rozhodnutia, ktoré téma už urobila</dd>
  <dt>cesta späť</dt><dd>rovnaká na každej stránke: rozmazaný uzol vľavo hore je miesto, z ktorého si prišiel, a linka z neho vedie do stránky; klik naň ťa vynorí. Za ním sa do diaľky zmenšujú vyššie úrovne, klik sa vynorí až tam. V mozgu je cesta nad stredom, v zozname v jeho hlavičke</dd>
  <dt><kbd>←</kbd> <kbd>→</kbd></dt><dd>predošlé a ďalšie miesto tej istej úrovne (ďalší záznam, téma, brain alebo zoznam), bez návratu hore; v mozgu sú to menšie uzly po stranách</dd>
  <dt><kbd>/</kbd> <kbd>Ctrl</kbd>+<kbd>K</kbd></dt><dd>hľadať a skočiť na tému, záznam, brain, projekt alebo pohľad</dd>
  <dt><kbd>j</kbd> <kbd>k</kbd> <kbd>↓</kbd> <kbd>↑</kbd></dt><dd>ďalšia a predošlá položka zoznamu</dd>
  <dt><kbd>Enter</kbd></dt><dd>otvoriť detail položky</dd>
  <dt><kbd>o</kbd></dt><dd>otvoriť vlákno vybranej témy v aplikácii T3 Code</dd>
  <dt><kbd>O</kbd></dt><dd>otvoriť vlákno v prehliadači (aj Shift a klik)</dd>
  <dt><kbd>[</kbd> <kbd>]</kbd></dt><dd>predošlý a ďalší brain; <kbd>0</kbd> všetky brainy</dd>
  <dt><kbd>Esc</kbd></dt><dd>zavrieť detail alebo okno; inak o úroveň vyššie (zo zoznamu späť do mozgu, na miesto, kde si bol), rovnako Späť v prehliadači</dd>
  <dt><kbd>?</kbd></dt><dd>tento prehľad</dd></dl></div>`;
