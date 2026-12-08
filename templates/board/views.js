// Brain board, the views: each one is a function of the model M and the page state S that returns markup. An element
// that does something carries data-act (app.js acts on it), an element of a list the keys walk carries data-nav.
// Every view shows the same brains (or the one brain of the page): `what` says which part of them and in what form.
const VIEWS = [
  { id: 'now', icon: 'ring', label: 'Mozog', key: '1', what: 'mapa brainu: jeho poznanie, projekty, disk a témy v pohybe' },
  { id: 'topics', icon: 'hash', label: 'Témy', key: '2', what: 'otvorené témy brainu ako zoznam' },
  { id: 'notes', icon: 'note', label: 'Zápisky', key: '3', what: 'zápisky brainu: poznámky pred spracovaním' },
  { id: 'know', icon: 'book', label: 'Poznanie', key: '4', what: 'rozhodnutia, pamäť a skilly brainu a jeho projektov ako zoznam s hľadaním' },
  { id: 'map', icon: 'graph', label: 'Mapa', key: '5', what: 'všetky záznamy a ich väzby: brain, projekty, témy, poznanie' },
  { id: 'scan', icon: 'disk', label: 'Sken disku', key: '6', what: 'súbory brainu a jeho projektov na disku podľa triedy' },
  { id: 'feed', icon: 'pulse', label: 'Udalosti', key: '7', what: 'zápisy do brainov za 14 dní' },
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
const selIs = (type, key) => S.sel && S.sel.type === type && S.sel.key === key;
const projTag = (domain) => (domain && !S.domain ? `<span class="tag proj-tag">${esc(domain)}</span>` : '');
const threadLine = (th) => (th ? `${THREAD_STATUS[th.status] || th.status || ''}${th.settled ? ' · vybavené' : ''}${th.snoozed ? ' · odložené' : ''}${th.archived ? ' · archivované' : ''}` : '');
// A thread opens in the app of T3 (`app`, no tab of the browser); with Shift, or with no such address, on the web (app.js goThread).
const threadGo = (th, label = 'vlákno →') => (th && th.link ? `<a class="go" href="${esc(th.app || th.link)}" data-web="${esc(th.link)}" target="_blank" rel="noopener noreferrer" title="${th.app ? 'Otvoriť vlákno v aplikácii T3 Code (o) · so Shiftom v prehliadači (O)' : 'Otvoriť vlákno v T3 Code (o)'}">${label}</a>` : '');

/** The lanes with their counts: the state of the brain and the legend of its colours in one row. */
function renderKpis() {
  const T = inDomain(M.topics, S.domain);
  const you = T.filter((t) => t.lane === 'you'), items = sumOf(queueOf(M, S.domain).map((t) => t.needs));
  const run = inDomain(M.running, S.domain).length, wait = T.filter((t) => t.lane === 'wait').length, idle = T.filter((t) => t.lane === 'idle' && !t.main).length;
  const k = (lane, n, label, title) => `<button class="kpi ${lane}${n ? '' : ' zero'}" data-act="lane" data-lane="${lane}" title="${esc(title)}">${icon(LANE_ICON[lane])}<b>${n}</b><span>${label}</span></button>`;
  return k('you', you.length, 'na tebe', `${plural(you.length, 'téma čaká', 'témy čakajú', 'tém čaká')} na teba, spolu ${plural(items, 'otázka alebo úloha', 'otázky a úlohy', 'otázok a úloh')}`)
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
  if (S.domain && (!nodes[0] || nodes[0].kind !== 'queue')) steps.push({ label: S.domain, color: (M.domains.find((d) => d.domain === S.domain) || {}).tint });
  for (const n of nodes) steps.push({ label: n.label, color: nodeColor(n) });
  return steps;
}
const nodeColor = (n) => (n.kind === 'kind' ? `var(--k-${n.k.id})` : n.kind === 'rec' ? `var(--k-${n.r.type})` : n.kind === 'topic' ? laneVar(n.t) : n.kind === 'repo' ? n.p.tint : 'var(--you)');
/**
 * The places beside the place of the page, in the order their parent shows them: { kind, keys, at, name(key) }.
 *   view   the lists (every view but the brain), in the order of the tabs
 *   brain  the brains, for the page of a brain
 *   node   the nodes of the same kind under the node before on the path (the records of a kind, of a topic, of a
 *          project or joined to a record; the topics of the queue, of a project or of the brain; the kinds; the projects)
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
  else if (n.kind === 'topic') keys = (up('queue') ? queueOf(M, null) : up('repo') ? [...p.p.topics].sort((a, b) => laneRank[a.lane] - laneRank[b.lane] || b.at - a.at) : openTopics(n.domain).sort((a, b) => b.at - a.at)).map((t) => t.key);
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
  const ups = behind.reverse().map((s, j) => ({ label: s.label, color: s.color, attrs: `data-act="up" data-n="${j + 1}"`, tip: tip(s.label, j ? 'Klikni: vynoriť sa až sem' : 'Klikni: späť o úroveň vyššie (Esc)') }));
  const { keys, at, name } = sides();
  const side = (dir) => (at >= 0 && keys[at + dir] !== undefined ? { label: name(keys[at + dir]), attrs: `data-act="side" data-dir="${dir}"`, tip: tip(name(keys[at + dir]), dir < 0 ? 'Predošlý na tejto úrovni (kláves ←)' : 'Ďalší na tejto úrovni (kláves →)') } : null);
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
  return `<div class="phead"><nav class="way" aria-label="Cesta späť">${way}</nav><div class="chead here" style="--c:${color};--r:21px"><span class="orb">${icon(v.icon)}</span><span class="ct"><b>${v.label}${n === '' ? '' : `<i>${n}</i>`}</b><span>${esc(sub)}</span></span></div></div>`;
}
/** How the page comes in (app.js placeMove): a dive from the small, a rise from the large, a step to the side from that side. */
const enterCls = () => (S.enter ? ` enter${S.rise ? ' rise' : S.slide ? (S.slide < 0 ? ' from-l' : ' from-r') : ''}` : '');
/** The buttons of the detail to the node before and after the node of the page, with its place among them; '' for a node alone. */
function sideNav() {
  const { keys, at, name } = sides();
  if (at < 0 || keys.length < 2) return '';
  const btn = (dir, word, text) => { const k = keys[at + dir]; return `<button class="sib" data-act="side" data-dir="${dir}"${k ? ` title="${esc(`${word}: ${name(k)} (kláves ${dir < 0 ? '←' : '→'})`)}"` : ' disabled'} aria-label="${word}">${text}</button>`; };
  return `<span class="sibs">${btn(-1, 'Predošlý', '‹<span> Predošlý</span>')}<span class="pos" title="Poradie medzi položkami tej istej úrovne">${at + 1} / ${keys.length}</span>${btn(1, 'Ďalší', '<span>Ďalší </span>›')}</span>`;
}
/** The top bar: a tab a view, and one choice of the project that every view shows. */
function renderTabs() {
  const you = queueOf(M, S.domain).length;
  return VIEWS.map((v) => `<button class="tab${S.view === v.id ? ' on' : ''}" data-act="view" data-view="${v.id}" title="${esc(v.label)} (kláves ${v.key}): ${esc(v.what)}${v.id === 'now' && you ? ` · ${plural(you, 'téma čaká', 'témy čakajú', 'tém čaká')} na teba` : ''}">${icon(v.icon)}<span>${v.label}</span>${v.id === 'now' && you ? `<span class="n">${you}</span>` : ''}</button>`).join('');
}
/** The menu of the brains: a row a brain with what moves in it; the first row is the whole brain. */
function renderPick() {
  const moving = LANES.filter((l) => l.id !== 'idle');
  const row = (domain, name, d, cls = '') => `<button class="pick-row${(S.domain || null) === domain ? ' on' : ''}${cls}" role="option" aria-selected="${(S.domain || null) === domain}" data-act="pickd" data-domain="${esc(domain || '')}" style="--c:${d.tint || TINT_ALL}">${icon('ring')}<span>${esc(name)}</span><span class="pips">${moving.filter((l) => d[l.id]).map((l) => `<b class="b-${l.id}" title="${l.label}">${icon(LANE_ICON[l.id])}${d[l.id]}</b>`).join('')}</span></button>`;
  const all = Object.fromEntries(moving.map((l) => [l.id, sumOf(M.domains.map((d) => d[l.id]))]));
  return `${row(null, 'Všetky brainy', all, ' all')}${M.domains.map((d) => row(d.domain, d.domain, d)).join('')}<div class="pick-foot"><kbd>[</kbd> <kbd>]</kbd> predošlý a ďalší · <kbd>0</kbd> všetky</div>`;
}

/* ---- Mozog ---- */
// The home view in three depths: the whole brain (an orb a project), a project (its topics by lane, its notes and
// knowledge) and deeper, node by node: a topic (what it holds for the operator), a kind of the knowledge, a record and
// its links. `S.trail` is the path of the nodes the operator dived into, `S.focus` its end.
const QUEUE = '@you';
const LEAF_CAP = 6;
/** The lane a topic shows: a stuck one first. Its colour and its icon come from it. */
const laneOf = (t) => (t.stuck.length ? 'stuck' : t.lane);
const laneVar = (t) => `var(--${laneOf(t)})`;
const laneRank = { you: 0, run: 1, wait: 2, idle: 3 };
const openTopics = (domain) => inDomain(M.topics, domain).filter((t) => !t.main || t.needs);
const plain = (x) => String(x).replace(/[`*]/g, '');
const needsText = (t) => plain(t.stuck[0] ? `! ${t.stuck[0]}` : t.questions[0] ? `? ${t.questions[0]}` : t.tasks[0] ? `» ${t.tasks[0]}` : t.next[0] ? `→ ${t.next[0]}` : stateLine(t, M.now));
/** A node of the brain a path can hold: the queue, a topic, a project (a repo of the brain), a kind of the knowledge (of the brain of the page), a record. */
function nodeOf(key) {
  if (key === QUEUE) return { kind: 'queue', label: 'Čaká na teba', domain: null };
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
const recLeaf = (r) => ({ text: r.name, icon: KIND_ICON[r.type], sub: r.desc, meta: r.type === 'note' ? ago(r.at, M.now) : r.name !== r.id && r.id.length <= 8 ? r.id : KTYPE[r.type].one, color: `var(--k-${r.type})`, attrs: r.type === 'note' ? `data-act="rec" data-ref="${esc(r.ref)}"` : `data-act="focus" data-key="r:${esc(r.ref)}"`, tip: tip(r.name, r.desc || r.id, r.author ? `autor: ${r.author}` : '', r.type === 'note' ? '' : 'Klikni: záznam a jeho väzby') });
const topicLeaf = (t) => ({ text: t.label, icon: LANE_ICON[laneOf(t)], meta: t.needs ? plural(t.needs, 'položka', 'položky', 'položiek') : ago(t.updated, M.now), color: laneVar(t), attrs: `data-act="focus" data-key="${esc(t.key)}"`, tip: tip(t.label, `${t.domain} · ${LANE[t.lane].label}`, needsText(t)) });
/** At most LEAF_CAP leaves and one leaf that opens the rest as a list. */
const capped = (leaves, moreAttrs, cap = LEAF_CAP) => (leaves.length > cap + 1 ? [...leaves.slice(0, cap), { text: `a ďalších ${leaves.length - cap} →`, icon: 'list', color: 'var(--text-3)', attrs: moreAttrs }] : leaves);
/** The disk scan of a brain (null before the first scan), and of it the items of one project: its data, the code is not measured. */
const scanOf = (domain) => (S.scan && S.scan.scan ? S.scan.scan.projects.find((p) => p.domain === domain) || null : null);
const repoItems = (p) => { const sc = scanOf(p.domain); return sc ? sc.items.filter((x) => x.r === p.name) : []; };
const kindCounts = (list) => KTYPES.map((k) => `${list.filter((r) => r.type === k.id).length} ${k.label.toLowerCase()}`).join(' · ');
/** The lane that leads a set of topics: who moves next in it. */
const leadLane = (T) => (['you', 'run', 'wait', 'idle'].find((l) => T.some((t) => t.lane === l)) || '');
/** A leaf of a project of the brain: a dive into its topics, its knowledge and its data. */
function repoLeaf(p) {
  const size = sumOf(repoItems(p).map((x) => x.b)), lead = leadLane(p.topics);
  const parts = [p.topics.length ? plural(p.topics.length, 'téma', 'témy', 'tém') : '', p.know.length ? plural(p.know.length, 'záznam', 'záznamy', 'záznamov') : '', size ? `dáta ${bytes(size)}` : ''].filter(Boolean);
  return { text: p.name, icon: lead && lead !== 'idle' ? LANE_ICON[lead] : 'folder', tint: p.tint, sub: [lead && lead !== 'idle' ? LANE[lead].short : '', ...parts].filter(Boolean).join(' · ') || 'bez otvorenej témy', color: lead && lead !== 'idle' ? `var(--${lead})` : 'var(--line-3)', attrs: `data-act="focus" data-key="${esc(p.key)}"`,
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
      flow: you ? 'in' : run ? 'out' : null, weight: sumOf(T.map((t) => t.needs)), attrs: `data-act="domain" data-domain="${esc(d.domain)}"`,
      tip: tip(d.domain, T.length ? `témy: ${LANES.map((l) => (n(l.id) ? `${n(l.id)} ${l.short}` : '')).filter(Boolean).join(' · ')}` : 'žiadna otvorená téma', parts.filter((p) => p.n).map((p) => `${p.n} ${p.label.toLowerCase()}`).join(' · '), d.repos.length ? `projekty: ${d.repos.map((p) => p.name).join(', ')}` : ''),
    };
  });
  const items = sumOf(queue.map((t) => t.needs));
  return brainOrbs({ W, H, nodes, center: { n: queue.length, icon: queue.length ? 'bell' : 'check', label: queue.length ? 'čaká na teba' : 'nič nečaká', color: queue.length ? 'var(--you)' : 'var(--idle)', attrs: `data-act="focus" data-key="${QUEUE}"`, tip: tip(queue.length ? `${plural(queue.length, 'téma čaká', 'témy čakajú', 'tém čaká')} na teba` : 'Nič nečaká', items ? plural(items, 'otázka alebo úloha', 'otázky a úlohy', 'otázok a úloh') : '', queue.length ? 'Klikni: čo presne čaká' : '') } });
}
function brainQueue(W, H) {
  const queue = queueOf(M, null);
  const branches = M.domains.map((d) => ({ d, T: queue.filter((t) => t.domain === d.domain) })).filter((x) => x.T.length).map(({ d, T }) => ({
    id: d.domain, label: d.domain, n: T.length, color: T.some((t) => t.stuck.length) ? 'var(--stuck)' : 'var(--you)', flow: 'in',
    leaves: capped(T.map(topicLeaf), `data-act="domain" data-domain="${esc(d.domain)}"`),
  }));
  return brainTree({ W, H, branches, nav: wayNav(), center: { title: 'Čaká na teba', icon: 'bell', sub: `${plural(queue.length, 'téma', 'témy', 'tém')} · ${plural(sumOf(queue.map((t) => t.needs)), 'položka', 'položky', 'položiek')}`, color: 'var(--you)', attrs: 'data-act="lane" data-lane="you"', tip: 'Otvoriť ako zoznam' } });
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
    return { id: k.id, icon: KIND_ICON[k.id], n: all.length, size: all.length, name: k.label, sub: fresh ? `+${fresh} za týždeň` : '', subColor: `var(--k-${k.id})`, color: `var(--k-${k.id})`, attrs: `data-act="focus" data-key="k:${k.id}"`, tip: tip(k.label, `${all.length} v braine${fresh ? ` · ${fresh} nových za týždeň` : ''}`, all.some((r) => r.repo) ? `z toho ${all.filter((r) => r.repo).length} v projektoch` : '', 'Klikni: najnovšie a najviac prepojené') };
  }).filter((l, i) => !i || l.size);
  const notes = inDomain(M.notes, domain).filter((n) => n.state === 'open').sort((a, b) => b.at - a.at);
  if (notes.length) lobes.push({ id: 'notes', icon: 'note', n: notes.length, size: notes.length, name: 'Zápisky', sub: `posledný ${ago(notes[0].at, M.now)}`, subColor: 'var(--text-2)', color: 'var(--k-note)', attrs: 'data-act="view" data-view="notes"', tip: tip('Zápisky', plural(notes.length, 'otvorený zápisok', 'otvorené zápisky', 'otvorených zápiskov'), 'Klikni: zoznam') });
  const made = (t) => M.know.filter((r) => r.type === 'decision' && r.brain === t.brain && r.topic === t.id).length;
  const leaf = (t) => {
    const have = made(t), pend = t.questions.length, you = t.lane === 'you';
    return { ...topicLeaf(t), meta: you ? '' : stateLine(t, M.now), sub: you ? needsText(t) : '', n: you ? t.needs : 0, have, pend,
      haveTip: tip(`${plural(have, 'rozhodnutie', 'rozhodnutia', 'rozhodnutí')} z tejto témy`, t.label, 'Klikni: téma a jej poznanie'),
      pendTip: tip(`${plural(pend, 'rozhodnutie čaká', 'rozhodnutia čakajú', 'rozhodnutí čaká')} na teba`, t.label, ...t.questions.slice(0, 2).map((q) => `? ${plain(q)}`)) };
  };
  const groups = LANES.filter((l) => l.id !== 'idle').map((l) => ({ id: l.id, label: l.label, hicon: LANE_ICON[l.id], color: `var(--${l.id})`, all: T.filter((t) => t.lane === l.id) })).filter((g) => g.all.length)
    .map((g) => ({ ...g, n: g.all.length, leaves: capped(g.all.map(leaf), `data-act="lane" data-lane="${g.id}"`, g.id === 'you' ? 7 : 5) }));
  const sum = topicsSum(T), idle = sum.idle;
  const quiet = idle ? [{ text: `${plural(idle, 'hotová', 'hotové', 'hotových')} →`, attrs: 'data-act="lane" data-lane="idle"', tip: tip('Hotové témy, ktoré ešte nie sú uzavreté') }] : [];
  const dom = M.domains.find((d) => d.domain === domain), disk = scanOf(domain);
  const side = [];
  if (dom && dom.repos.length) side.push({ id: 'repos', label: 'Projekty', color: 'var(--accent)', leaves: dom.repos.map(repoLeaf) });
  if (disk) {
    const size = (c) => sumOf(disk.items.filter((x) => !c || x.c === c).map((x) => x.b));
    side.push({ id: 'disk', label: 'Disk', n: bytes(size()), color: 'var(--text-2)', leaves: SCAN_CLASSES.filter((c) => size(c.id)).map((c) => ({ text: c.label, icon: c.icon, meta: bytes(size(c.id)), color: `var(--c-${c.id.toLowerCase()})`, attrs: `data-act="scanview" data-c="${c.id}"`, tip: tip(`${c.label}: ${c.verdict}`, c.what, 'Klikni: sken disku, táto trieda') })) });
  }
  const cap = { label: 'Poznanie', n: `${plural(know.length, 'záznam', 'záznamy', 'záznamov')} →`, attrs: 'data-act="know" data-type=""', tip: tip('Poznanie brainu', 'Rozhodnutia, pamäť a skilly brainu a jeho projektov.', 'Klikni: zoznam s hľadaním') };
  const head = { n: sum.n, name: 'Témy', sub: sum.sub, color: sum.moving ? 'var(--accent)' : 'var(--line-3)', attrs: 'data-act="view" data-view="topics"', tip: tip('Otvorené témy brainu', 'Klikni: všetky ako zoznam') };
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
    { id: 'topics', label: 'Otvorené témy', n: T.length, color: 'var(--accent)', leaves: capped(T.map(topicLeaf), 'data-act="view" data-view="topics"', 8) },
    { id: 'brain', label: `Poznanie v braine ${p.domain}`, n: shared.length, color: 'var(--text-2)', leaves: KTYPES.map((k) => ({ k, n: shared.filter((r) => r.type === k.id).length })).filter((x) => x.n).map(({ k, n }) => ({ text: k.label, icon: KIND_ICON[k.id], meta: String(n), color: `var(--k-${k.id})`, attrs: `data-act="know" data-type="${k.id}" data-q=""`, tip: tip(`${k.label} v braine ${p.domain}`, 'Záznamy uložené v braine domény, spoločné pre jej projekty.', 'Klikni: zoznam') })) },
    ...KTYPES.map((k) => ({ id: k.id, label: `${k.label} uložené v projekte`, n: p.counts[`${k.id === 'memory' ? k.id : `${k.id}s`}`], color: `var(--k-${k.id})`, leaves: capped(p.know.filter((r) => r.type === k.id).sort((a, b) => b.date - a.date).map(recLeaf), `data-act="know" data-type="${k.id}" data-q="${esc(p.name)}"`) })),
    { id: 'disk', label: 'Dáta na disku', n: bytes(sumOf(items.map((x) => x.b))), color: 'var(--text-2)', leaves: capped(items.map((x) => ({ text: x.g === p.name ? x.l : `${x.g}: ${x.l}`, icon: SCAN_CLASS[x.c].icon, meta: bytes(x.b), color: `var(--c-${x.c.toLowerCase()})`, attrs: `data-act="scan" data-key="${esc(scanKey(p.domain, x))}"`, tip: tip(`${x.g}: ${x.l}`, `${bytes(x.b)} · ${SCAN_CLASS[x.c].label} (${SCAN_CLASS[x.c].verdict})`, 'Klikni: čo je vnútri') })), 'data-act="scanview" data-c=""', 8) },
  ].filter((b) => b.leaves.length);
  if (!branches.length) branches.push({ id: 'none', label: 'Projekt', n: '', color: 'var(--text-3)', leaves: [{ text: 'Žiadna otvorená téma, žiadne vlastné poznanie. Záznamy projektu sú v braine.', icon: 'folder', lines: 2 }] });
  return brainTree({ W, H, branches, nav: wayNav(), center: { title: p.name, icon: 'folder', sub: `projekt brainu ${p.domain}${p.worktrees ? ` · ${plural(p.worktrees, 'worktree', 'worktree', 'worktree')}` : ''}`, color: lead && lead !== 'idle' ? `var(--${lead})` : 'var(--accent)', tip: tip(p.name, `projekt (repo) brainu ${p.domain}`, 'Kód projektu board nemeria ani nečíta.') } });
}
function brainTopic(t, W, H) {
  const cpl = leafChars(W);
  const open = `data-act="topic" data-key="${esc(t.key)}"`;
  const texts = (list, max = 3) => list.map((x) => { const text = plain(x); return { text, lines: Math.max(1, Math.min(max, Math.ceil(text.length / cpl))), attrs: open, tip: tip(text) }; });
  const th = t.thread;
  const know = M.know.filter((r) => r.brain === t.brain && r.topic === t.id).sort((a, b) => b.date - a.date);
  const notes = M.notes.filter((n) => n.brain === t.brain && n.topic === t.id).sort((a, b) => b.at - a.at);
  const branches = [
    { id: 'stuck', label: 'Zaseknuté', icon: 'alert', color: 'var(--stuck)', flow: 'in', leaves: texts(t.stuck) },
    { id: 'q', label: 'Otázky na teba', icon: 'question', color: 'var(--you)', flow: 'in', leaves: texts(t.questions) },
    { id: 't', label: 'Úlohy pre teba', icon: 'task', color: 'var(--you)', flow: 'in', leaves: texts(t.tasks) },
    { id: 'next', label: 'Ďalší krok', icon: 'next', color: 'var(--accent)', flow: t.running ? 'out' : null, leaves: texts(t.next, 2) },
    { id: 'thread', label: 'Vlákno', icon: 'chat', n: th ? THREAD_STATUS[th.status] || '' : '', color: 'var(--run)', flow: t.running ? 'out' : null, leaves: th && th.link ? [{ tag: 'a', text: th.title || th.id, meta: 'otvoriť →', attrs: `href="${esc(th.app || th.link)}" data-web="${esc(th.link)}" target="_blank" rel="noopener noreferrer"`, tip: tip('Otvoriť vlákno v aplikácii T3 Code', threadLine(th), 'So Shiftom v prehliadači') }] : [] },
    { id: 'know', label: 'Poznanie z témy', n: know.length, color: 'var(--k-decision)', leaves: capped(know.map(recLeaf), open, 5) },
    { id: 'notes', label: 'Zápisky témy', n: notes.length, color: 'var(--k-note)', leaves: capped(notes.map(recLeaf), open, 4) },
    { id: 'all', label: 'Záznam témy', icon: 'doc', n: '', color: 'var(--text-3)', leaves: [{ text: 'Stav, zadanie, hotové kroky a celý handover', meta: 'detail →', attrs: open }] },
  ].filter((b) => b.leaves.length);
  return brainTree({ W, H, branches, nav: wayNav(), center: { title: t.label, icon: LANE_ICON[laneOf(t)], sub: t.running ? 'vlákno beží' : LANE[t.lane].label, color: laneVar(t), attrs: open, tip: tip(t.label, t.title ? t.subject : '', 'Klikni: celý záznam témy') } });
}
/** A kind of the knowledge (decisions, memory, skills) of the brain: where to start, the newest and the most linked. */
function brainKind(k, W, H) {
  const all = inDomain(M.know, S.domain).filter((r) => r.type === k.id);
  const links = (r) => (M.linksOut.get(r.ref) || []).length + (M.linksIn.get(r.ref) || []).length;
  const list = `data-act="know" data-type="${k.id}"`, color = `var(--k-${k.id})`;
  // Who added the records: the author on every leaf, and a branch of the authors (a leaf opens the list of one author).
  const authors = knowAuthors(all);
  const by = (r, meta) => [meta, r.author].filter(Boolean).join(' · ');
  const branches = [
    { id: 'new', label: 'Najnovšie', color, leaves: [...all].sort((a, b) => b.date - a.date).slice(0, 8).map((r) => ({ ...recLeaf(r), meta: by(r, r.date ? ago(r.date, M.now) : '') })) },
    { id: 'hubs', label: 'Najviac prepojené', color, leaves: all.filter((r) => links(r) > 1).sort((a, b) => links(b) - links(a) || b.date - a.date).slice(0, 8).map((r) => ({ ...recLeaf(r), meta: by(r, plural(links(r), 'väzba', 'väzby', 'väzieb')) })) },
    { id: 'authors', label: authors.length === 1 ? 'Autor' : 'Autori', icon: 'person', n: authors.length, color: 'var(--text-2)', leaves: capped(authors.map((a) => ({ text: a, meta: plural(all.filter((r) => r.author === a).length, 'záznam', 'záznamy', 'záznamov'), color: 'var(--text-2)', attrs: `data-act="kauthor" data-author="${esc(a)}" data-type="${k.id}"`, tip: tip(a, `${k.label}, ktoré pridal tento autor`, 'Klikni: zoznam') })), list, 6) },
    { id: 'all', label: 'Všetko', icon: 'list', n: all.length, color: 'var(--text-3)', leaves: [{ text: `${k.label} ako zoznam s hľadaním`, meta: 'zoznam →', attrs: list }] },
  ].filter((b) => b.leaves.length);
  return brainTree({ W, H, branches, nav: wayNav(), center: { title: k.label, icon: KIND_ICON[k.id], sub: `${plural(all.length, 'záznam', 'záznamy', 'záznamov')}${S.domain ? ` · ${S.domain}` : ''}`, color, attrs: list, tip: 'Otvoriť ako zoznam' } });
}
/** A record of the knowledge and what it is joined to: a leaf is the next dive. */
function brainRecord(r, W, H) {
  const open = `data-act="rec" data-ref="${esc(r.ref)}"`, color = `var(--k-${r.type})`;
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
  return brainTree({ W, H, branches, nav: wayNav(), center: { title: r.name, icon: KIND_ICON[r.type], sub: `${(KTYPE[r.type] || { one: 'zápisok' }).one}${r.name === r.id ? '' : ` · ${r.id}`}`, color, attrs: open, tip: tip(r.name, r.desc || r.id, 'Klikni: celý text záznamu') } });
}
function viewNow() {
  const W = Math.max(300, main.clientWidth - 40), H = Math.max(W < 620 ? 600 : 380, main.clientHeight - 32 - 46);
  const n = S.focus ? nodeOf(S.focus) : null;
  const stage = !n ? (S.domain ? brainProject(S.domain, W, H) : brainAll(W, H)) : n.kind === 'queue' ? brainQueue(W, H) : n.kind === 'topic' ? brainTopic(n.t, W, H) : n.kind === 'repo' ? brainRepo(n.p, W, H) : n.kind === 'kind' ? brainKind(n.k, W, H) : brainRecord(n.r, W, H);
  // The way is in the stage (the nodes behind the page); the bar over it holds the key of the stage and the lanes.
  const hint = n ? 'Klik na list: hlbšie · uzol nad stredom: späť · <kbd>←</kbd> <kbd>→</kbd> vedľajší' : S.domain ? `${icon('question', 'b-you')}rozhodnutie čaká na teba · ${icon('decision')}téma už rozhodla · <kbd>←</kbd> <kbd>→</kbd> vedľajší brain` : `Brain je koláč svojich častí:${PARTS.map((p) => `<span>${icon(p.icon, `k-${p.id}`, p.label)}<i>${p.label.toLowerCase()}</i></span>`).join('')}`;
  return `<div class="stage-bar"><span class="hint${n || S.domain ? '' : ' key'}">${hint}</span><span class="spacer"></span><span class="kpis">${renderKpis()}</span></div>
    <div class="brain${enterCls()}" style="height:${stage.height}px">${stage.html}</div>`;
}

/* ---- Témy ---- */
function viewTopics() {
  const all = openTopics(S.domain);
  const rows = all.filter((t) => !S.lane || t.lane === S.lane);
  const free = inDomain(M.free, S.domain);
  const col = S.tsort.col, dir = S.tsort.dir;
  const val = { lane: (t) => laneRank[t.lane] * 1e15 - t.at, topic: (t) => fold(t.label), at: (t) => -t.at, needs: (t) => -t.needs, act: (t) => -t.actN, domain: (t) => fold(t.domain) }[col] || ((t) => -t.at);
  rows.sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * dir || b.at - a.at; });
  const th = (id, label, cls = '') => `<th class="${cls}${col === id ? ' on' : ''}" data-act="tsort" data-col="${id}">${label}${col === id ? (dir > 0 ? ' ↓' : ' ↑') : ''}</th>`;
  // A topic names its project when its brain has more than one.
  const multi = new Set(M.domains.filter((d) => d.repos.length > 1).map((d) => d.domain));
  const row = (t) => {
    const what = t.stuck[0] ? `! ${t.stuck[0]}` : t.questions[0] ? `? ${t.questions[0]}` : t.tasks[0] ? `» ${t.tasks[0]}` : t.next[0] ? `→ ${t.next[0]}` : '';
    return `<tr class="row${selIs('topic', t.key) ? ' sel' : ''}${S.flash.has(t.key) ? ' flash' : ''}" tabindex="0" data-act="topic" data-key="${esc(t.key)}" data-nav>
      <td>${laneIcon(laneOf(t), t.stuck.length ? 'Zaseknuté' : LANE[t.lane].label)}</td>
      ${S.domain ? '' : `<td class="nowrap">${esc(t.domain)}</td>`}
      <td><div class="id">${esc(t.id)}${t.main ? ' <span class="tag">main</span>' : ''}${t.project && multi.has(t.domain) ? ` <span class="tag" style="color:${repoTint(M, t.brain, t.project)}" title="projekt (repo) témy">${esc(t.project)}</span>` : ''}</div><div class="sub">${esc(t.title || t.subject)}</div></td>
      <td class="hide-s"><div class="sub" style="color:var(--${t.needs ? 'text' : 'text-2'})">${esc(what)}</div></td>
      <td class="num">${t.needs ? `<span class="b-you">${t.needs}</span>` : '<span class="dim">–</span>'}</td>
      <td class="num" title="${esc(stamp(t.updated))}">${ago(t.updated, M.now)}</td>
      <td class="hide-s">${spark(t.act, { w: 70, h: 14, color: `var(--${t.lane})` })}</td>
      <td class="nowrap hide-s"><span class="dim" style="font:11px var(--mono)">${esc(t.thread ? threadLine(t.thread) : stateLine(t, M.now))}</span></td></tr>`;
  };
  let body = '';
  if (col === 'lane' && !S.lane) for (const l of LANES) { const part = rows.filter((t) => t.lane === l.id); if (part.length) body += `<tr class="group-row"><td colspan="8">${laneIcon(l.id)}${esc(l.label)} <span>${part.length}</span></td></tr>${part.map(row).join('')}`; }
  else body = rows.map(row).join('');
  return `<div class="view-head">${placeHead('topics', topicsSum(all))}
      <button class="chip${S.lane ? '' : ' on'}" data-act="lane" data-lane="">všetky otvorené<b>${all.length}</b></button>
      ${LANES.map((l) => `<button class="chip${S.lane === l.id ? ' on' : ''}" data-act="lane" data-lane="${l.id}">${laneIcon(l.id)}${esc(l.label)}<b>${all.filter((t) => t.lane === l.id).length}</b></button>`).join('')}</div>
    <section class="panel">${rows.length ? `<table class="table"><thead><tr><th></th>${S.domain ? '' : th('domain', 'Brain')}${th('topic', 'Téma')}<th class="hide-s">Čo ďalej</th>${th('needs', 'Na tebe')}${th('at', 'Zmena')}${th('act', '14 dní', 'hide-s')}<th class="hide-s">Vlákno</th></tr></thead><tbody>${body}</tbody></table>` : '<div class="empty">Žiadna téma v tomto výbere.</div>'}</section>
    ${free.length && !S.lane ? `<section class="panel" style="margin-top:16px"><h3>Vlákna bez témy <span class="n">${free.length}</span><span class="right">nevybavené v T3</span></h3>${free.slice(0, 12).map((x) => `<div class="line">${x.status === 'running' ? laneIcon('run', 'beží') : icon('chat', 'dim')}${projTag(x.domain)}<span class="t" title="${esc(threadLine(x))}">${esc(x.title || x.id)}</span><span class="m">${ago(x.updated, M.now)}</span>${threadGo(x, '→')}</div>`).join('')}${free.length > 12 ? `<div class="empty">a ďalších ${free.length - 12}</div>` : ''}</section>` : ''}`;
}

/* ---- Zápisky ---- */
function viewNotes() {
  const all = inDomain(M.notes, S.domain);
  const n = (s) => all.filter((x) => x.state === s).length;
  const list = all.filter((x) => S.noteState === 'all' || x.state === S.noteState).sort((a, b) => b.at - a.at);
  const weeks = lastWeeks(M.now, 8);
  const channels = [...new Set(all.map((x) => `${x.domain}/${x.channel}`))].sort();
  const open = all.filter((x) => x.state === 'open');
  const ages = [['do 1 dňa', (d) => d <= DAY], ['do 7 dní', (d) => d > DAY && d <= 7 * DAY], ['do 30 dní', (d) => d > 7 * DAY && d <= 30 * DAY], ['staršie', (d) => d > 30 * DAY]].map(([label, f]) => [label, open.filter((x) => f(M.now - x.at)).length]);
  const maxAge = Math.max(1, ...ages.map((a) => a[1]));
  const states = [['open', 'Otvorené'], ['processed', 'Spracované'], ['rejected', 'Odmietnuté']];
  return `<div class="view-head">${placeHead('notes', { n: open.length, sub: open.length ? `posledný ${ago(Math.max(...open.map((x) => x.at)), M.now)}` : 'žiadny otvorený', color: 'var(--k-note)' })}${states.map(([id, label]) => `<button class="chip${S.noteState === id ? ' on' : ''}" data-act="notestate" data-state="${id}">${label}<b>${n(id)}</b></button>`).join('')}<button class="chip${S.noteState === 'all' ? ' on' : ''}" data-act="notestate" data-state="all">všetky<b>${all.length}</b></button></div>
    <div class="split">
      <div style="display:grid;gap:12px">
        <section class="panel"><h3>Príliv a odliv <span class="right">8 týždňov</span></h3><div class="panel-body chart">${weekBars({ weeks, series: [{ name: 'nové zápisky', color: 'var(--k-note)', values: weekCounts(all.map((x) => x.at), weeks) }, { name: 'uzavreté zápisky', color: 'var(--idle)', values: weekCounts(all.filter((x) => x.state !== 'open').map((x) => x.closedAt), weeks) }] })}</div>
          <div class="legend"><span>${icon('note', 'k-note')}nové</span><span>${icon('check', 'b-idle')}uzavreté</span></div></section>
        <section class="panel"><h3>Vek otvorených <span class="n">${open.length}</span></h3><div class="panel-body">${ages.map(([label, c]) => `<div class="bar" style="grid-template-columns:76px minmax(0,1fr) 28px;padding:3px 0"><span class="dim" style="font:11px var(--mono)">${label}</span><span class="stack"><i style="width:${(c / maxAge) * 100}%;background:${c ? 'var(--k-note)' : 'transparent'}"></i></span><span class="num">${c}</span></div>`).join('')}</div></section>
        <section class="panel"><h3>Kanály</h3><div class="panel-body">${channels.length ? `<table class="matrix"><tr><th>kanál</th><th>otv.</th><th>sprac.</th><th>odm.</th></tr>${channels.map((c) => { const mine = all.filter((x) => `${x.domain}/${x.channel}` === c); const k = (s) => mine.filter((x) => x.state === s).length; return `<tr><td>${esc(c)}</td><td>${k('open') ? `<span class="b-you">${k('open')}</span>` : 0}</td><td>${k('processed')}</td><td>${k('rejected')}</td></tr>`; }).join('')}</table>` : '<div class="empty">Žiadny kanál zápiskov.</div>'}</div></section>
      </div>
      <section class="panel"><h3>${S.noteState === 'all' ? 'Všetky' : states.find((s) => s[0] === S.noteState)[1]} <span class="n">${list.length}</span></h3>
        ${list.slice(0, 200).map((x) => `<div class="nitem${selIs('rec', x.ref) ? ' sel' : ''}" role="button" tabindex="0" data-act="rec" data-ref="${esc(x.ref)}" data-nav>
          <div class="card-top">${icon('note', x.state === 'open' ? 'k-note' : 'dim')}${projTag(x.domain)}<span class="title">${esc(x.title)}</span><span class="age" title="${esc(stamp(x.created))}">${ago(x.created, M.now)}</span></div>
          <div class="pv">${esc(x.state === 'open' ? x.preview : x.reason || x.preview)}</div>
          <div class="card-foot"><span class="tag">${esc(x.channel)}</span>${x.state === 'open' ? '' : `<span class="tag">${x.state === 'processed' ? 'spracované' : 'odmietnuté'}</span>`}${x.topic ? `<span class="th">téma ${esc(x.topic)}</span>` : ''}</div></div>`).join('') || '<div class="empty">Žiadny zápisok v tomto výbere.</div>'}</section>
    </div>`;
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
  return `<h3>${S.kq.trim() ? 'Nájdené' : 'Najnovšie'} <span class="n">${list.length}</span>${list.length > shown.length ? `<span class="right">prvých ${shown.length}</span>` : ''}</h3>`
    + (shown.map((r) => `<div class="line${selIs('rec', r.ref) ? ' sel' : ''}" role="button" tabindex="0" data-act="rec" data-ref="${esc(r.ref)}" data-nav style="${selIs('rec', r.ref) ? 'background:var(--panel-3)' : ''}">
        ${kindIcon(r.type, r.type === 'note' ? 'zápisok' : KTYPE[r.type].one)}${projTag(r.domain)}${r.repo ? `<span class="tag" style="color:${repoTint(M, r.brain, r.repo)}" title="záznam projektu (repa)">${esc(r.repo)}</span>` : ''}${recTexts(r, 'm key', 't', 30)}${authors && r.author ? `<span class="m" title="autor: kto záznam pridal">${esc(r.author)}</span>` : ''}<span class="m">${(r.date || r.at) ? dayMonth(r.date || r.at) : ''}</span></div>`).join('') || '<div class="empty">Nič nezodpovedá hľadaniu.</div>');
}
function viewKnow() {
  const all = inDomain(M.know, S.domain);
  const weeks = lastWeeks(M.now, 12);
  const created = (type) => weekCounts(all.filter((r) => r.type === type).map((r) => ms(r.created) || 0), weeks);
  const doms = M.domains.filter((d) => !S.domain || d.domain === S.domain);
  return `<div class="view-head">${placeHead('know', { n: all.length, sub: kindCounts(all) })}<button class="chip${S.ktype ? '' : ' on'}" data-act="ktype" data-type="">všetko<b>${all.length}</b></button>${KTYPES.map((k) => `<button class="chip${S.ktype === k.id ? ' on' : ''}" data-act="ktype" data-type="${k.id}">${kindIcon(k.id)}${k.label}<b>${all.filter((r) => r.type === k.id).length}</b></button>`).join('')}${S.kauthor ? `<button class="chip on" data-act="kauthor" data-author="${esc(S.kauthor)}" title="Zrušiť filter autora">autor ${esc(S.kauthor)} ×</button>` : ''}</div>
    <div class="split">
      <div style="display:grid;gap:12px">
        <input class="field" id="kq" type="text" autocomplete="off" spellcheck="false" placeholder="Filter: slová z názvu, kľúča, témy, autora…" value="${esc(S.kq)}">
        <section class="panel"><h3>Autori <span class="right">kto záznam pridal · klikni: filter</span></h3><div class="panel-body"><table class="matrix"><tr><th>autor</th>${KTYPES.map((k) => `<th>${k.label.toLowerCase()}</th>`).join('')}</tr>${knowAuthors(all).map((a) => `<tr${S.kauthor === a ? ' class="on"' : ''}><td><button data-act="kauthor" data-author="${esc(a)}" aria-pressed="${S.kauthor === a}">${esc(a)}</button></td>${KTYPES.map((k) => { const c = all.filter((r) => r.author === a && r.type === k.id).length; return `<td>${c ? `<button data-act="kauthor" data-author="${esc(a)}" data-type="${k.id}" title="${esc(`${a}: ${k.label.toLowerCase()}`)}">${c}</button>` : '<span class="dim">0</span>'}</td>`; }).join('')}</tr>`).join('') || '<tr><td class="dim">Git nepozná autora žiadneho záznamu.</td></tr>'}</table></div></section>
        <section class="panel"><h3>Prírastok <span class="right">nové záznamy, 12 týždňov</span></h3><div class="panel-body chart">${weekBars({ weeks, stacked: true, series: KTYPES.map((k) => ({ name: k.label.toLowerCase(), color: `var(--k-${k.id})`, values: created(k.id) })) })}</div>
          <div class="legend">${KTYPES.map((k) => `<span>${kindIcon(k.id)}${k.label.toLowerCase()}</span>`).join('')}</div></section>
        <section class="panel"><h3>Brainy a ich projekty <span class="right">↳ projekt s vlastným poznaním</span></h3><div class="panel-body"><table class="matrix"><tr><th>brain</th><th>rozh.</th><th>pamäť</th><th>skilly</th><th>pravidlá</th></tr>${doms.map((d) => [[esc(d.domain), d.counts], ...d.repos.filter((p) => p.know.length || p.counts.rules).map((p) => [`<span class="dim">↳</span> ${esc(p.name)}`, p.counts])].map(([name, c]) => `<tr><td>${name}</td><td>${c.decisions}</td><td>${c.memory}</td><td>${c.skills}</td><td>${c.rules}</td></tr>`).join('')).join('')}</table></div></section>
      </div>
      <section class="panel" id="k-results">${knowRows()}</section>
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
    add({ id: `t:${t.key}`, hub: `b:${t.brain}`, type: 'topic', label: t.id, sub: `${LANE[t.lane].label} · ${t.title || t.subject}`.slice(0, 150), r: 8, color: `--${t.lane}`, pick: { type: 'topic', key: t.key } });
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
  return `<div class="view-head">${placeHead('map', { sub: 'všetky záznamy a ich väzby' })}<div class="legend" style="padding:0"><span><i style="background:var(--panel-3);outline:1.5px solid var(--accent)"></i>brain (veľký) a projekt</span>${LANES.map((l) => `<span><i style="background:var(--${l.id})"></i>téma: ${esc(l.short)}</span>`).join('')}${KTYPES.map((k) => `<span><i class="sq" style="background:var(--k-${k.id})"></i>${k.one}</span>`).join('')}<span><i class="sq" style="background:var(--k-note)"></i>otvorený zápisok</span><span><i style="background:var(--line-3)"></i>uzavretá téma</span></div></div>
    <section class="panel"><div class="map-wrap"><canvas id="map-canvas"></canvas><div class="map-hint">ťahaj: posun · koliesko: priblíženie · klik: otvoriť · klik na brain: filter · klik na projekt: jeho témy a poznanie</div></div></section>`;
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
  if (!groups.length) return '<div class="empty">V tejto triede nič nie je.</div>';
  return `<div class="treemap${tall ? ' tall' : ''}">${squarify(groups, W, H).map((G) => {
    const { c, list, v } = G.item, head = !only && G.w > 190 * u && G.h > 110 * u, keep = only ? 60 : 14;
    const cells = list.slice(0, keep).map((i) => ({ v: i.b, i })), rest = list.slice(keep);
    if (rest.length) cells.push({ v: sumOf(rest.map((i) => i.b)), rest: rest.length });
    cells.sort((a, b) => b.v - a.v);
    const gh = G.h - (head ? 44 * u : 0);
    const body = squarify(cells, G.w, gh).map((r) => {
      const i = r.item.i, text = r.w > 70 * u && r.h > 26 * u, big = r.w > 150 * u && r.h > 54 * u;
      const box = `style="left:${pc(r.x, G.w)};top:${pc(r.y, gh)};width:${pc(r.w, G.w)};height:${pc(r.h, gh)}"`;
      if (!i) return `<div class="cell c-${c.id} rest${text ? '' : ' tiny'}" ${only ? '' : `role="button" tabindex="0" data-act="scanclass" data-c="${c.id}" `}${box} data-tip="${tip(`${c.label}: ďalších ${r.item.rest} položiek`, bytes(r.item.v), only ? '' : 'klik: ukázať iba túto triedu')}">${text ? `<b>+${r.item.rest} ďalších</b>${bytes(r.item.v)}` : ''}</div>`;
      const key = scanKey(domain, i);
      return `<div class="cell c-${c.id}${text ? '' : ' tiny'}${selIs('scan', key) ? ' sel' : ''}" role="button" tabindex="${text ? 0 : -1}" data-act="scan" data-key="${esc(key)}" ${box} data-tip="${tip(`${i.g}: ${i.l}`, `${bytes(i.b)}${i.n ? ` · ${plural(i.n, 'súbor', 'súbory', 'súborov')}` : ''} · ${c.label} (${c.verdict})`, i.why, i.act ? `krok: ${i.act}` : '', 'klik: čo je vnútri a čo s tým')}">${text ? `<b>${esc(i.g)}</b>${big ? `${esc(i.l)}<br>` : ''}${bytes(i.b)}` : ''}</div>`;
    }).join('');
    return `<div class="tm-group${head ? ' head' : ''}" style="left:${pc(G.x, W)};top:${pc(G.y, H)};width:${pc(G.w, W)};height:${pc(G.h, H)}">${head ? `<button class="tm-head" data-act="scanclass" data-c="${c.id}" title="${esc(c.what)} Klik: ukázať iba túto triedu.">${scanIcon(c.id)}<b>${c.label}</b><span>${bytes(v)} · ${c.verdict}</span></button>` : ''}<div class="tm-body">${body}</div></div>`;
  }).join('')}</div>`;
}
function viewScan() {
  const sc = S.scan && S.scan.scan;
  const again = BOARD.live ? `<button class="btn" data-act="rescan">${S.scan && S.scan.scanning ? 'skenujem…' : 'Skenovať znova'}</button>` : '';
  if (!sc) return `<div class="view-head">${placeHead('scan', { sub: 'súbory brainu na disku podľa triedy' })}${again}</div><section class="panel"><div class="empty">${S.scan && S.scan.scanning ? 'Sken disku beží…' : 'Sken disku ešte nebežal.'}</div></section>`;
  const projects = sc.projects.filter((p) => !S.domain || p.domain === S.domain).map((p) => {
    const by = {};
    for (const i of p.items) by[i.c] = (by[i.c] || 0) + i.b;
    return { ...p, by, total: sumOf(Object.values(by)) };
  }).sort((a, b) => b.total - a.total);
  const cur = projects.find((p) => p.domain === S.scanProj) || projects[0];
  const all = sumOf(projects.map((p) => p.total));
  const bars = projects.map((p) => `<button class="bar${cur && p.domain === cur.domain ? ' on' : ''}" data-act="scanproj" data-domain="${esc(p.domain)}"><span>${esc(p.domain)}</span>
      <span class="stack">${SCAN_CLASSES.map((c) => (p.by[c.id] ? `<i class="c-${c.id}" style="width:${((p.by[c.id] / p.total) * 100).toFixed(2)}%" data-tip="${tip(`${p.domain}: ${c.label}`, `${bytes(p.by[c.id])} (${Math.round((p.by[c.id] / p.total) * 100)} %) · ${c.verdict}`, c.what)}"></i>` : '')).join('')}</span><span class="num">${bytes(p.total)}</span></button>`).join('');
  let body = '<section class="panel"><div class="empty">Žiadne dáta.</div></section>';
  if (cur && cur.total) {
    const only = SCAN_CLASS[S.scanClass] && cur.by[S.scanClass] ? S.scanClass : null;
    const sorted = [...cur.items].sort((a, b) => b.b - a.b);
    const count = (id) => cur.items.filter((i) => i.c === id).length;
    // One bar of the whole project and its key below it: a part of the bar and a key show the class alone.
    const share = (id) => Math.round(((cur.by[id] || 0) / cur.total) * 100);
    const strip = SCAN_CLASSES.filter((c) => cur.by[c.id]).map((c) => `<button class="c-${c.id}${only && only !== c.id ? ' off' : ''}" style="flex-grow:${cur.by[c.id]}" data-act="scanclass" data-c="${c.id}" data-tip="${tip(`${c.label}: ${c.verdict}`, `${bytes(cur.by[c.id])} (${share(c.id)} %)`, c.what)}" aria-label="${c.label}"></button>`).join('');
    const keys = SCAN_CLASSES.map((c) => { const b = cur.by[c.id] || 0; return `<button class="sc-key${only === c.id ? ' on' : ''}${b ? '' : ' zero'}" style="--cc:var(--c-${c.id.toLowerCase()})" data-act="scanclass" data-c="${c.id}" data-tip="${tip(`${c.label}: ${c.verdict}`, c.what, only === c.id ? 'klik: ukázať všetky triedy' : 'klik: ukázať iba túto triedu')}"><span class="k">${scanIcon(c.id)}${c.label}</span><b>${bytes(b)}</b><span class="v">${c.verdict}</span><span class="n">${share(c.id)} % · ${plural(count(c.id), 'položka', 'položky', 'položiek')}</span></button>`; }).join('');
    const listed = sorted.filter((i) => (only ? i.c === only : i.c === 'B' || i.c === 'S'));
    const rows = listed.slice(0, 30).map((i) => { const key = scanKey(cur.domain, i); return `<div class="finding${selIs('scan', key) ? ' sel' : ''}" role="button" tabindex="0" data-act="scan" data-key="${esc(key)}" data-nav>${scanIcon(i.c, SCAN_CLASS[i.c].label)}<div><b>${esc(i.g)}</b><span class="fl">${esc(i.l)}</span><div class="why">${esc(i.why ? `${i.why[0].toUpperCase()}${i.why.slice(1)}.` : SCAN_CLASS[i.c].verdict)}${i.act ? ` Krok: ${esc(i.act)}.` : ''}</div></div><div class="size">${bytes(i.b)}</div></div>`; }).join('') || '<div class="empty">Nič na uvoľnenie ani na triáž.</div>';
    const mats = Object.entries(cur.mat || {}).sort((a, b) => b[1].b - a[1].b), mmax = Math.max(1, ...mats.map((m) => m[1].b));
    const mat = mats.map(([label, m]) => `<div class="bar" style="grid-template-columns:minmax(0,170px) minmax(0,1fr) 64px"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(label)}">${esc(label)}</span><span class="stack"><i style="width:${((m.b / mmax) * 100).toFixed(1)}%;background:var(--line-3)" data-tip="${tip(label, `${bytes(m.b)} · ${plural(m.n, 'súbor', 'súbory', 'súborov')}`)}"></i></span><span class="num">${bytes(m.b)}</span></div>`).join('')
      + (cur.exports ? `<div class="panel-body dim">${plural(cur.exports, 'plný export', 'plné exporty', 'plných exportov')}, ${plural(cur.backupDirs, 'priečinok záloh', 'priečinky záloh', 'priečinkov záloh')}, ${cur.oldExports} mimo záloh starších ako ${sc.coldDays} dní. Flow drží prvú a posledné ${cur.backupKeep} zálohy témy.</div>` : '');
    body = `<div class="sc-sum">
      <div class="sc-strip">${strip}</div><div class="sc-keys">${keys}</div></div>
    <div class="scan-grid">
      <section class="panel"><h3>${esc(cur.domain)}${only ? ` · ${SCAN_CLASS[only].label} <button class="chip on" data-act="scanclass" data-c="${only}">všetky triedy ×</button>` : ''} <span class="right">plocha = miesto na disku · klik na pole: detail</span></h3><div class="panel-body">${scanTree(cur.domain, cur.items, only)}</div></section>
      <div style="display:grid;gap:12px">
        <section class="panel"><h3>${only ? `${SCAN_CLASS[only].label} <span class="n">${listed.length}</span>` : `Na uvoľnenie a na triáž <span class="n">${listed.length}</span>`} <span class="right">od najväčšieho</span></h3>${rows}${listed.length > 30 ? `<div class="panel-body dim">a ${listed.length - 30} menších</div>` : ''}</section>
        ${mat ? `<section class="panel"><h3>Pracovné súbory podľa druhu</h3><div style="padding:6px 0">${mat}</div></section>` : ''}
      </div>
    </div>`;
  }
  return `<div class="view-head">${placeHead('scan', { n: bytes(all), sub: `sken ${stamp(sc.at)} (pred ${ago(sc.at, M.now)}) · ${sc.took} ms` })}<span class="spacer"></span>${again}</div>
    ${projects.length > 1 ? `<section class="panel" style="margin-bottom:16px"><h3>Brainy <span class="right">klik: vybrať brain · zloženie podľa triedy, veľkosť vpravo</span></h3><div style="padding:6px 0">${bars}</div></section>` : ''}
    ${body}`;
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
  const kv = [['veľkosť', `${bytes(i.b)} (${Math.round((i.b / total) * 100)} % brainu)`], i.r ? ['projekt', esc(i.r)] : null, i.n ? ['súbory', String(i.n)] : null, i.st ? ['stav témy', esc(i.st)] : null,
    i.p ? ['miesto', `<code>${esc(i.p)}</code>`] : null].filter(Boolean);
  return `<div class="d-head"><div class="row1">${scanIcon(i.c)}<span class="tag proj-tag">${esc(p.domain)}</span><span class="tag">${cls.label}</span><button class="d-close" data-act="close" title="Zavrieť detail (Esc)">Zavrieť ×</button></div>
      <h2>${esc(i.g)}</h2><div class="sub">${esc(i.l)}</div></div>
    <div class="d-sec"><div class="sc-pill" style="--cc:var(--c-${i.c.toLowerCase()})">${scanIcon(i.c)}${cls.label} · ${cls.verdict}</div><div>${esc(i.why ? `${i.why[0].toUpperCase()}${i.why.slice(1)}.` : cls.what)}</div>
      ${i.act ? `<div style="margin-top:6px"><b>Krok:</b> ${esc(i.act)}. <span class="dim">Board iba číta: krok urobí vlákno témy.</span></div>` : ''}</div>
    ${i.t ? `<div class="d-sec"><h4>Téma</h4><div class="thread"><div class="ti"><b>${esc(t ? (th ? th.title || t.holder.thread : t.holder ? 'Vlákno' : 'Tému nedrží žiadne vlákno') : 'Téma nie je medzi otvorenými')}</b><span>${esc(t ? (th ? `${threadLine(th)} · zmena pred ${ago(th.updated, M.now)}` : '') : i.t)}</span></div>${threadGo(th, 'Otvoriť vlákno →')}</div>
      ${t ? `<div style="margin-top:8px"><button class="btn" data-act="topic" data-key="${esc(t.key)}">Otvoriť tému: ${esc(t.label)}</button></div>` : ''}</div>` : ''}
    <div class="d-sec"><h4>Na disku</h4><dl class="kv">${kv.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl></div>
    ${mats.length ? `<div class="d-sec"><h4>Čo je vnútri</h4>${mats.map(([label, b]) => `<div class="bar" style="grid-template-columns:minmax(0,150px) minmax(0,1fr) 60px;padding:3px 0"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(label)}">${esc(label)}</span><span class="stack"><i class="c-${i.c}" style="width:${((b / mmax) * 100).toFixed(1)}%"></i></span><span class="num">${bytes(b)}</span></div>`).join('')}</div>` : ''}
    ${kin.length ? `<div class="d-sec"><h4>Ďalšie časti na disku (${esc(i.g)})</h4><div class="linklist">${kin.map((x) => `<button data-act="scan" data-key="${esc(scanKey(p.domain, x))}">${scanIcon(x.c, SCAN_CLASS[x.c].label)}<span class="id">${bytes(x.b)}</span><span class="tt">${esc(x.l)} · ${SCAN_CLASS[x.c].label}</span></button>`).join('')}</div></div>` : ''}`;
}

/* ---- Udalosti ---- */
const FEED_GROUPS = [['', 'všetko', null], ['topics', 'témy', ['handover', 'turn', 'create', 'done', 'result']], ['know', 'poznanie', ['decision', 'memory', 'skill', 'rule', 'source', 'person']], ['notes', 'zápisky', ['note']], ['other', 'iné', ['other']]];
function feedRow(e, compact = false) {
  const key = e.topic ? `${e.brain}/${e.topic}` : '';
  const open = key && M.byKey.has(key);
  return `<div class="ev${compact ? ' c' : ''}"${open ? ` role="button" tabindex="0" data-act="topic" data-key="${esc(key)}"` : ''} data-nav title="${esc(`${stamp(e.t * 1000)} · ${e.domain}`)}"><span class="tm">${clock(e.t * 1000)}</span>${compact ? '' : `<span class="kd">${esc(FEED_KIND[e.k] || e.k)}${e.n > 1 ? ` ×${e.n}` : ''}</span>`}
    <span class="tx">${S.domain || compact ? '' : `<span>${esc(e.domain)}</span> `}${compact ? `<span>${esc(FEED_KIND[e.k] || e.k)}</span> ` : ''}${e.topic ? `<b>${esc(e.topic)}</b> ` : ''}${esc(e.text)}</span></div>`;
}
function viewFeed() {
  const kinds = (FEED_GROUPS.find((g) => g[0] === (S.feedKind || '')) || FEED_GROUPS[0])[2];
  const list = inDomain(M.data.feed, S.domain).filter((e) => !kinds || kinds.includes(e.k));
  let day = '', body = '';
  for (const e of list) { const d = dayName(e.t * 1000, M.now); if (d !== day) { day = d; body += `<div class="feed-day">${d}</div>`; } body += feedRow(e); }
  return `<div class="view-head">${placeHead('feed', { n: list.length, sub: 'zápisy do brainov za 14 dní' })}${FEED_GROUPS.map(([id, label]) => `<button class="chip${(S.feedKind || '') === id ? ' on' : ''}" data-act="feedkind" data-kind="${id}">${label}</button>`).join('')}</div>
    <section class="panel" style="margin-bottom:16px"><h3>Zápisy do brainov <span class="right">14 dní, dnes vpravo</span></h3><div class="panel-body chart">${punchcard(M, { domain: S.domain })}</div></section>
    <section class="panel">${body || '<div class="empty">Žiadna udalosť.</div>'}</section>`;
}

/* ---- Detail ---- */
function textBlock(ref) {
  const t = S.text[ref];
  if (!BOARD.live) return '<div class="dim">Celý text záznamu je v živom boarde (snímka ho nenesie).</div>';
  if (!t || t === 'loading') return '<div class="dim">Čítam…</div>';
  if (t === 'error') return '<div class="dim">Záznam sa nepodarilo prečítať.</div>';
  const r = md(t.text);
  return `<div class="md">${r.html}</div>${t.cut ? '<div class="dim">Text je skrátený.</div>' : ''}`;
}
const recLink = (r) => `<button data-act="rec" data-ref="${esc(r.ref)}">${kindIcon(r.type)}${recTexts(r, 'id', 'tt', 26)}</button>`;
/** From the text of a thing into the brain: the thing as the centre, what it is joined to around it. */
const diveBtn = (key) => (S.view === 'now' && S.focus === key ? sideNav() : `<button class="d-dive" data-act="focus" data-key="${esc(key)}" title="Otvoriť v mozgu: čo s tým súvisí">v mozgu ↴</button>`);
function detailTopic(t) {
  const th = t.thread;
  const decisions = M.know.filter((r) => r.brain === t.brain && r.topic === t.id).sort((a, b) => b.date - a.date);
  const notes = M.notes.filter((n) => n.brain === t.brain && n.topic === t.id).sort((a, b) => b.at - a.at);
  const sec = (title, items, cls = '') => (items.length ? `<div class="d-sec ${cls}"><h4>${title}</h4><ul>${items.map((x) => `<li>${mdInline(x)}</li>`).join('')}</ul></div>` : '');
  return `<div class="d-head"><div class="row1">${laneIcon(laneOf(t))}<span class="tag proj-tag">${esc(t.domain)}</span><span class="tag">${esc(LANE[t.lane].label)}</span>${diveBtn(t.key)}<button class="d-close" data-act="close" title="Zavrieť detail (Esc)">Zavrieť ×</button></div>
      <h2>${escNb(t.label)}</h2><div class="sub">${esc(t.title ? t.subject : '')}</div></div>
    <div class="d-sec"><div class="thread"><div class="ti"><b>${esc(th ? th.title || t.holder.thread : t.holder ? 'Vlákno' : 'Tému nedrží žiadne vlákno')}</b><span>${esc(th ? `${threadLine(th)} · ${th.model || ''} · zmena pred ${ago(th.updated, M.now)}` : t.holder ? (S.threads === null ? 'čítam T3…' : t.holder.thread) : '')}</span></div>${threadGo(th, 'Otvoriť vlákno →')}</div></div>
    ${sec('Zaseknuté', t.stuck, 'bad')}${sec('Otázky na teba', t.questions, 'hot')}${sec('Úlohy pre teba', t.tasks, 'hot')}${sec('Ďalší krok', t.next)}
    <div class="d-sec"><h4>Stav</h4><dl class="kv"><dt>téma</dt><dd><code>${esc(t.id)}</code>${t.main ? ' (hlavná téma persony)' : ''}</dd><dt>ťah</dt><dd>${esc(t.state || '–')}${t.alarmAt ? ` · alarm ${esc(stamp(t.alarmAt))} (${t.missed ? 'zmeškaný' : ago(t.alarmAt, M.now)})` : ''}</dd>
      <dt>zmena</dt><dd>${esc(stamp(t.updated))} (pred ${ago(t.updated, M.now)})</dd><dt>vznik</dt><dd>${esc(stamp(t.created))}</dd>${t.project ? `<dt>projekt</dt><dd>${M.byRepo.has(`p:${t.brain}/${t.project}`) ? `<button data-act="focus" data-key="${esc(`p:${t.brain}/${t.project}`)}" style="color:var(--accent)">${esc(t.project)}</button>` : esc(t.project)}</dd>` : ''}
      <dt>druh</dt><dd>${esc([t.cls, t.kind, t.mode && t.mode !== 'off' ? `režim ${t.mode}` : ''].filter(Boolean).join(' · ') || '–')}</dd><dt>výsledky</dt><dd>${t.results}</dd><dt>14 dní</dt><dd>${spark(t.act, { w: 140, h: 16, color: `var(--${t.lane})` })} ${t.actN} zápisov</dd></dl></div>
    ${t.task ? `<div class="d-sec"><h4>Zadanie</h4><div>${mdInline(t.task)}</div></div>` : ''}
    ${t.artifacts.length ? `<div class="d-sec"><h4>Stránky a artefakty</h4><div class="linklist">${t.artifacts.map((a) => `<a href="${esc(/^https?:\/\//.test(a.url) ? a.url : '#')}" target="_blank" rel="noopener noreferrer"><span class="id">→</span><span class="tt">${esc(a.name)}</span></a>`).join('')}</div></div>` : ''}
    ${t.done.length ? `<div class="d-sec"><h4>Hotové${t.doneN > t.done.length ? ` (posledných ${t.done.length} z ${t.doneN})` : ''}</h4><ul>${t.done.map((x) => `<li>${mdInline(x)}</li>`).join('')}</ul></div>` : ''}
    ${decisions.length ? `<div class="d-sec"><h4>Poznanie z témy (${decisions.length})</h4><div class="linklist">${decisions.slice(0, 30).map(recLink).join('')}</div></div>` : ''}
    ${notes.length ? `<div class="d-sec"><h4>Zápisky témy (${notes.length})</h4><div class="linklist">${notes.slice(0, 20).map(recLink).join('')}</div></div>` : ''}
    <div class="d-sec"><h4>Handover</h4>${S.full[t.ref] ? textBlock(t.ref) : `<button class="btn" data-act="full" data-ref="${esc(t.ref)}">Zobraziť celý handover</button>`}</div>`;
}
function detailRec(r) {
  const out = M.linksOut.get(r.ref) || [], inn = M.linksIn.get(r.ref) || [];
  const isNote = r.type === 'note';
  const topicKey = r.topic ? `${r.brain}/${r.topic}` : '';
  const kv = [['kľúč', `<code>${esc(r.id)}</code>`], isNote ? ['kanál', esc(r.channel)] : null, isNote ? ['stav', esc({ open: 'otvorený', processed: 'spracovaný', rejected: 'odmietnutý' }[r.state] || r.state)] : null,
    r.created ? ['vznik', esc(isNote ? stamp(r.created) : r.created)] : null, !isNote && r.updated && r.updated !== r.created ? ['zmena', esc(r.updated)] : null, isNote && r.closed ? ['uzavretý', esc(stamp(r.closed))] : null,
    r.repo ? ['projekt', `<button data-act="focus" data-key="${esc(`p:${r.brain}/${r.repo}`)}" style="color:var(--accent)">${esc(r.repo)}</button> <span class="dim">(záznam je v repe)</span>`] : null,
    r.author ? ['autor', `<button data-act="kauthor" data-author="${esc(r.author)}" data-type="${esc(r.type)}" style="color:var(--accent)" title="Záznamy tohto autora">${esc(r.author)}</button> <span class="dim">(pridal záznam)</span>`] : null,
    r.origin ? ['pôvod', esc(r.origin)] : null, r.owner ? ['vlastník', esc(r.owner)] : null,
    r.topic ? ['téma', M.byKey.has(topicKey) ? `<button data-act="topic" data-key="${esc(topicKey)}" style="color:var(--accent)">${esc(r.topic)}</button>` : `${esc(r.topic)} <span class="dim">(uzavretá)</span>`] : null,
    isNote && r.reason ? ['dôvod', esc(r.reason)] : null].filter(Boolean);
  return `<div class="d-head"><div class="row1">${kindIcon(r.type)}<span class="tag proj-tag">${esc(r.domain)}</span><span class="tag">${esc(isNote ? 'zápisok' : KTYPE[r.type].one)}</span>${diveBtn(`r:${r.ref}`)}<button class="d-close" data-act="close" title="Zavrieť detail (Esc)">Zavrieť ×</button></div>
      <h2>${escNb(r.type === 'decision' ? `${r.id} · ${r.title}` : isNote ? r.title : r.id)}</h2><div class="sub">${escNb(r.type === 'decision' || isNote ? '' : r.title)}</div></div>
    <div class="d-sec"><dl class="kv">${kv.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl></div>
    ${out.length ? `<div class="d-sec"><h4>Odkazuje na (${out.length})</h4><div class="linklist">${out.map(recLink).join('')}</div></div>` : ''}
    ${inn.length ? `<div class="d-sec"><h4>Odkazujú naň (${inn.length})</h4><div class="linklist">${inn.map(recLink).join('')}</div></div>` : ''}
    <div class="d-sec"><h4>Text</h4>${!BOARD.live && isNote ? `<div>${esc(r.preview)}</div>` : textBlock(r.ref)}</div>`;
}
function renderDetail() {
  if (!S.sel) return '';
  if (S.sel.type === 'topic') { const t = M.byKey.get(S.sel.key); return t ? detailTopic(t) : ''; }
  if (S.sel.type === 'scan') return detailScan(S.sel.key);
  const r = M.byRef.get(S.sel.key);
  return r ? detailRec(r) : '';
}
const HELP = `<div class="help-box"><h3>Klávesy</h3><dl>
  <dt><kbd>1</kbd> až <kbd>7</kbd></dt><dd>pohľad: Mozog, Témy, Zápisky, Poznanie, Mapa, Sken disku, Udalosti</dd>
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
