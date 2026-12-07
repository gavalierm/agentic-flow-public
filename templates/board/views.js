// Brain board, the views: each one is a function of the model M and the page state S that returns markup. An element
// that does something carries data-act (app.js acts on it), an element of a list the keys walk carries data-nav.
const VIEWS = [
  { id: 'now', label: 'Mozog', key: '1' },
  { id: 'topics', label: 'Témy', key: '2' },
  { id: 'notes', label: 'Zápisky', key: '3' },
  { id: 'know', label: 'Poznanie', key: '4' },
  { id: 'map', label: 'Mapa', key: '5' },
  { id: 'scan', label: 'Sken disku', key: '6' },
  { id: 'feed', label: 'Udalosti', key: '7' },
];
const SCAN_CLASSES = [
  { id: 'V', label: 'cenné', what: 'poznanie brainu, zdroje a výstupy rep' },
  { id: 'L', label: 'živá práca', what: 'handover, výsledky a čerstvé pracovné súbory otvorených tém' },
  { id: 'S', label: 'pretriediť', what: 'čaká na rozhodnutie: studené pracovné súbory, výsledky hotových tém' },
  { id: 'B', label: 'balast', what: 'pracovné súbory hotových tém, worktree bez témy' },
  { id: 'O', label: 'prevádzka', what: 'história gitu, logy, stav stroja' },
];
const selIs = (type, key) => S.sel && S.sel.type === type && S.sel.key === key;
const projTag = (domain) => (domain && !S.domain ? `<span class="tag proj-tag">${esc(domain)}</span>` : '');
const threadLine = (th) => (th ? `${THREAD_STATUS[th.status] || th.status || ''}${th.settled ? ' · vybavené' : ''}${th.snoozed ? ' · odložené' : ''}${th.archived ? ' · archivované' : ''}` : '');
// A thread opens in the app of T3 (`app`, no tab of the browser); with Shift, or with no such address, on the web (app.js goThread).
const threadGo = (th, label = 'vlákno →') => (th && th.link ? `<a class="go" href="${esc(th.app || th.link)}" data-web="${esc(th.link)}" target="_blank" rel="noopener noreferrer" title="${th.app ? 'Otvoriť vlákno v aplikácii T3 Code (o) · so Shiftom v prehliadači (O)' : 'Otvoriť vlákno v T3 Code (o)'}">${label}</a>` : '');

function renderKpis() {
  const T = inDomain(M.topics, S.domain);
  const you = T.filter((t) => t.lane === 'you'), items = sumOf(queueOf(M, S.domain).map((t) => t.needs));
  const run = inDomain(M.running, S.domain).length, wait = T.filter((t) => t.lane === 'wait').length, idle = T.filter((t) => t.lane === 'idle' && !t.main).length;
  const notes = inDomain(M.notes, S.domain).filter((n) => n.state === 'open').length;
  const k = (cls, n, label, act, title) => `<button class="kpi ${cls}${n ? '' : ' zero'}" ${act} title="${esc(title)}"><b>${n}</b><span>${label}</span></button>`;
  return k('you', you.length, 'na tebe', 'data-act="lane" data-lane="you"', `${plural(you.length, 'téma čaká', 'témy čakajú', 'tém čaká')} na teba, spolu ${plural(items, 'otázka alebo úloha', 'otázky a úlohy', 'otázok a úloh')}`)
    + k('run', run, 'beží', 'data-act="lane" data-lane="run"', 'vlákna, ktoré teraz pracujú')
    + k('wait', wait, 'čaká', 'data-act="lane" data-lane="wait"', 'témy, ktoré čakajú na alarm alebo udalosť')
    + k('idle', idle, 'neuzavreté', 'data-act="lane" data-lane="idle"', 'témy s hotovým ťahom, ktoré nie sú uzavreté')
    + k('note', notes, 'zápisky', 'data-act="view" data-view="notes"', 'otvorené zápisky');
}

function renderRail() {
  const counts = { now: queueOf(M, S.domain).length, topics: inDomain(M.topics, S.domain).filter((t) => !t.main).length, notes: inDomain(M.notes, S.domain).filter((n) => n.state === 'open').length, know: inDomain(M.know, S.domain).length };
  const nav = VIEWS.map((v) => `<button class="nav${S.view === v.id ? ' on' : ''}" data-act="view" data-view="${v.id}"><span>${v.label}</span>${counts[v.id] !== undefined ? `<span class="n${v.id === 'now' && counts.now ? ' hot' : ''}">${counts[v.id]}</span>` : ''}<kbd class="hide-s">${v.key}</kbd></button>`).join('');
  const projects = M.domains.map((d) => `<button class="proj${S.domain === d.domain ? ' on' : ''}" data-act="domain" data-domain="${esc(d.domain)}" title="${esc(`${d.domain}: brain ${d.name}, ${d.counts.topics} tém, ${d.counts.decisions} rozhodnutí, ${d.counts.memory} pamäť, ${d.counts.skills} skillov`)}">
      <span class="name">${esc(d.domain)}</span><span class="badges">${d.you ? `<span class="b-you">${d.you}</span>` : d.run ? '<i class="dot run"></i>' : ''}</span></button>`).join('');
  return `<h4>Pohľady</h4>${nav}<h4>Projekty${S.domain ? ' · <button data-act="domain" data-domain="" style="color:var(--accent)">všetky</button>' : ''}</h4>${projects}
    <h4>Skratky</h4><button class="nav" data-act="help"><span>Klávesy</span><kbd>?</kbd></button>`;
}

/* ---- Mozog ---- */
// The home view in three depths: the whole brain (an orb a project), a project (its topics by lane, its notes and
// knowledge) and a topic (what it holds for the operator). `S.focus` is the opened topic, or QUEUE for the queue.
const QUEUE = '@you';
const LEAF_CAP = 6;
const laneVar = (t) => `var(--${t.stuck.length ? 'stuck' : t.lane})`;
const laneRank = { you: 0, run: 1, wait: 2, idle: 3 };
const openTopics = (domain) => inDomain(M.topics, domain).filter((t) => !t.main || t.needs);
const plain = (x) => String(x).replace(/[`*]/g, '');
const needsText = (t) => plain(t.stuck[0] ? `! ${t.stuck[0]}` : t.questions[0] ? `? ${t.questions[0]}` : t.tasks[0] ? `» ${t.tasks[0]}` : t.next[0] ? `→ ${t.next[0]}` : stateLine(t, M.now));
const topicLeaf = (t) => ({ text: t.label, meta: t.needs ? plural(t.needs, 'položka', 'položky', 'položiek') : ago(t.updated, M.now), color: laneVar(t), attrs: `data-act="focus" data-key="${esc(t.key)}"`, tip: tip(t.label, `${t.domain} · ${LANE[t.lane].label}`, needsText(t)) });
/** At most LEAF_CAP leaves and one leaf that opens the rest as a list. */
const capped = (leaves, moreAttrs, cap = LEAF_CAP) => (leaves.length > cap + 1 ? [...leaves.slice(0, cap), { text: `a ďalších ${leaves.length - cap} →`, color: 'var(--text-3)', attrs: moreAttrs }] : leaves);

function brainAll(W, H) {
  const queue = queueOf(M, null);
  const nodes = M.domains.map((d) => {
    const T = openTopics(d.domain).sort((a, b) => laneRank[a.lane] - laneRank[b.lane] || b.at - a.at);
    const n = (lane) => T.filter((t) => t.lane === lane).length;
    const you = n('you'), run = n('run'), wait = n('wait'), idle = n('idle');
    const lead = you ? ['you', plural(you, 'čaká na teba', 'čakajú na teba', 'čaká na teba')] : run ? ['run', `${run} beží`] : wait ? ['wait', `${wait} čaká na udalosť`] : idle ? ['idle', `${idle} neuzavreté`] : ['', ''];
    return {
      id: d.domain, name: d.domain, n: T.length || '', size: T.length, sub: lead[1], subColor: lead[0] ? `var(--${lead[0]})` : 'var(--text-3)', color: lead[0] ? `var(--${lead[0]})` : 'var(--line-3)',
      flow: you ? 'in' : run ? 'out' : null, weight: sumOf(T.map((t) => t.needs)), attrs: `data-act="domain" data-domain="${esc(d.domain)}"`,
      tip: tip(d.domain, T.length ? LANES.map((l) => (n(l.id) ? `${n(l.id)} ${l.short}` : '')).filter(Boolean).join(' · ') : 'žiadna otvorená téma', `${d.counts.decisions} rozhodnutí · ${d.counts.memory} pamäť · ${d.counts.skills} skillov`),
      sats: T.map((t) => ({ color: laneVar(t), pulse: t.running, attrs: `data-act="focus" data-key="${esc(t.key)}"`, tip: tip(t.label, LANE[t.lane].label, needsText(t)) })),
    };
  });
  const items = sumOf(queue.map((t) => t.needs));
  return { height: H, html: brainOrbs({ W, H, now: M.now, nodes, center: { n: queue.length, label: queue.length ? 'čaká na teba' : 'nič nečaká', color: queue.length ? 'var(--you)' : 'var(--idle)', attrs: `data-act="focus" data-key="${QUEUE}"`, tip: tip(queue.length ? `${plural(queue.length, 'téma čaká', 'témy čakajú', 'tém čaká')} na teba` : 'Nič nečaká', items ? plural(items, 'otázka alebo úloha', 'otázky a úlohy', 'otázok a úloh') : '', queue.length ? 'Klikni: čo presne čaká' : '') } }) };
}
function brainQueue(W, H) {
  const queue = queueOf(M, null);
  const branches = M.domains.map((d) => ({ d, T: queue.filter((t) => t.domain === d.domain) })).filter((x) => x.T.length).map(({ d, T }) => ({
    id: d.domain, label: d.domain, n: T.length, color: T.some((t) => t.stuck.length) ? 'var(--stuck)' : 'var(--you)', flow: 'in',
    leaves: capped(T.map(topicLeaf), `data-act="domain" data-domain="${esc(d.domain)}"`),
  }));
  return brainTree({ W, H, now: M.now, branches, center: { title: 'Čaká na teba', sub: `${plural(queue.length, 'téma', 'témy', 'tém')} · ${plural(sumOf(queue.map((t) => t.needs)), 'položka', 'položky', 'položiek')}`, color: 'var(--you)', attrs: 'data-act="lane" data-lane="you"', tip: 'Otvoriť ako zoznam' } });
}
function brainProject(domain, W, H) {
  const T = openTopics(domain).sort((a, b) => b.at - a.at);
  const branches = LANES.map((l) => ({ id: l.id, label: l.label, color: `var(--${l.id})`, flow: l.id === 'you' ? 'in' : l.id === 'run' ? 'out' : null, all: T.filter((t) => t.lane === l.id) }))
    .filter((b) => b.all.length).map((b) => ({ ...b, n: b.all.length, leaves: capped(b.all.map(topicLeaf), `data-act="lane" data-lane="${b.id}"`) }));
  const notes = inDomain(M.notes, domain).filter((n) => n.state === 'open').sort((a, b) => b.at - a.at);
  if (notes.length) branches.push({ id: 'notes', label: 'Zápisky', n: notes.length, color: 'var(--k-note)', leaves: capped(notes.map((n) => ({ text: n.title || n.preview || n.channel, meta: ago(n.at, M.now), attrs: `data-act="rec" data-ref="${esc(n.ref)}"`, tip: tip(n.title, n.channel, n.preview) })), 'data-act="view" data-view="notes"', 4) });
  const know = inDomain(M.know, domain);
  const kinds = KTYPES.map((k) => ({ k, n: know.filter((r) => r.type === k.id).length })).filter((x) => x.n);
  if (kinds.length) branches.push({ id: 'know', label: 'Poznanie', n: know.length, color: 'var(--k-decision)', leaves: kinds.map(({ k, n }) => ({ text: k.label, meta: String(n), color: `var(--k-${k.id})`, attrs: `data-act="know" data-type="${k.id}"` })) });
  const disk = S.scan && S.scan.scan ? S.scan.scan.projects.find((p) => p.domain === domain) : null;
  if (disk) {
    const size = (c) => sumOf(disk.items.filter((x) => !c || x.c === c).map((x) => x.b));
    branches.push({ id: 'disk', label: 'Disk', n: bytes(size()), color: 'var(--c-b)', leaves: [{ text: `balast ${bytes(size('B'))} · pretriediť ${bytes(size('S'))}`, meta: 'sken →', attrs: 'data-act="view" data-view="scan"' }] });
  }
  return brainTree({ W, H, now: M.now, branches, center: { title: domain, sub: T.length ? plural(T.length, 'otvorená téma', 'otvorené témy', 'otvorených tém') : 'žiadna otvorená téma', color: 'var(--accent)', attrs: 'data-act="view" data-view="topics"', tip: 'Otvoriť témy projektu ako zoznam' } });
}
function brainTopic(t, W, H) {
  const cpl = leafChars(W);
  const open = `data-act="topic" data-key="${esc(t.key)}"`;
  const texts = (list, max = 3) => list.map((x) => { const text = plain(x); return { text, lines: Math.max(1, Math.min(max, Math.ceil(text.length / cpl))), attrs: open, tip: tip(text) }; });
  const th = t.thread;
  const know = M.know.filter((r) => r.brain === t.brain && r.topic === t.id).sort((a, b) => b.date - a.date);
  const notes = M.notes.filter((n) => n.brain === t.brain && n.topic === t.id).sort((a, b) => b.at - a.at);
  const rec = (r) => ({ text: r.title || r.id, meta: r.type === 'note' ? ago(r.at, M.now) : KTYPE[r.type].one, color: `var(--k-${r.type})`, attrs: `data-act="rec" data-ref="${esc(r.ref)}"`, tip: tip(r.title, r.id) });
  const branches = [
    { id: 'stuck', label: 'Zaseknuté', color: 'var(--stuck)', flow: 'in', leaves: texts(t.stuck) },
    { id: 'q', label: 'Otázky na teba', color: 'var(--you)', flow: 'in', leaves: texts(t.questions) },
    { id: 't', label: 'Úlohy pre teba', color: 'var(--you)', flow: 'in', leaves: texts(t.tasks) },
    { id: 'next', label: 'Ďalší krok', color: 'var(--accent)', flow: t.running ? 'out' : null, leaves: texts(t.next, 2) },
    { id: 'thread', label: 'Vlákno', n: th ? THREAD_STATUS[th.status] || '' : '', color: 'var(--run)', flow: t.running ? 'out' : null, leaves: th && th.link ? [{ tag: 'a', text: th.title || th.id, meta: 'otvoriť →', attrs: `href="${esc(th.app || th.link)}" data-web="${esc(th.link)}" target="_blank" rel="noopener noreferrer"`, tip: tip('Otvoriť vlákno v aplikácii T3 Code', threadLine(th), 'So Shiftom v prehliadači') }] : [] },
    { id: 'know', label: 'Poznanie z témy', n: know.length, color: 'var(--k-decision)', leaves: capped(know.map(rec), open, 5) },
    { id: 'notes', label: 'Zápisky témy', n: notes.length, color: 'var(--k-note)', leaves: capped(notes.map(rec), open, 4) },
    { id: 'all', label: 'Záznam témy', n: '', color: 'var(--text-3)', leaves: [{ text: 'Stav, zadanie, hotové kroky a celý handover', meta: 'detail →', attrs: open }] },
  ].filter((b) => b.leaves.length);
  return brainTree({ W, H, now: M.now, branches, center: { title: t.label, sub: t.running ? 'vlákno beží' : LANE[t.lane].label, color: laneVar(t), attrs: open, tip: tip(t.label, t.title ? t.subject : '', 'Klikni: celý záznam témy') } });
}
function viewNow() {
  const W = Math.max(300, main.clientWidth - 40), H = Math.max(W < 620 ? 600 : 380, main.clientHeight - 32 - 46);
  const t = S.focus && S.focus !== QUEUE ? M.byKey.get(S.focus) : null;
  const stage = S.focus === QUEUE ? brainQueue(W, H) : t ? brainTopic(t, W, H) : S.domain ? brainProject(S.domain, W, H) : brainAll(W, H);
  const deep = S.focus === QUEUE || t || S.domain;
  const crumbs = `<button class="crumb" data-act="home"${deep ? '' : ' disabled'}>Mozog</button>${S.focus === QUEUE ? '<i>›</i><span class="crumb on">Čaká na teba</span>' : ''}
    ${S.focus !== QUEUE && S.domain ? `<i>›</i><button class="crumb${t ? '' : ' on'}" data-act="up"${t ? '' : ' disabled'}>${esc(S.domain)}</button>` : ''}${t ? `<i>›</i><span class="crumb on">${esc(t.label)}</span>` : ''}`;
  return `<div class="crumbs">${crumbs}${deep ? '<span class="hint"><kbd>Esc</kbd> o úroveň vyššie</span>' : '<span class="hint">Klikni na oblasť, ktorá ťa zaujíma</span>'}
      <span class="spacer"></span><span class="legend">${LANES.map((l) => `<span><i style="background:var(--${l.id})"></i>${esc(l.short)}</span>`).join('')}</span></div>
    <div class="brain${S.enter ? ' enter' : ''}" style="height:${stage.height}px">${stage.html}</div>`;
}

/* ---- Témy ---- */
function viewTopics() {
  const all = inDomain(M.topics, S.domain).filter((t) => !t.main || t.needs);
  const rows = all.filter((t) => !S.lane || t.lane === S.lane);
  const free = inDomain(M.free, S.domain);
  const col = S.tsort.col, dir = S.tsort.dir;
  const val = { lane: (t) => laneRank[t.lane] * 1e15 - t.at, topic: (t) => fold(t.label), at: (t) => -t.at, needs: (t) => -t.needs, act: (t) => -t.actN, domain: (t) => fold(t.domain) }[col] || ((t) => -t.at);
  rows.sort((a, b) => { const x = val(a), y = val(b); return (x < y ? -1 : x > y ? 1 : 0) * dir || b.at - a.at; });
  const th = (id, label, cls = '') => `<th class="${cls}${col === id ? ' on' : ''}" data-act="tsort" data-col="${id}">${label}${col === id ? (dir > 0 ? ' ↓' : ' ↑') : ''}</th>`;
  const row = (t) => {
    const what = t.stuck[0] ? `! ${t.stuck[0]}` : t.questions[0] ? `? ${t.questions[0]}` : t.tasks[0] ? `» ${t.tasks[0]}` : t.next[0] ? `→ ${t.next[0]}` : '';
    return `<tr class="row${selIs('topic', t.key) ? ' sel' : ''}${S.flash.has(t.key) ? ' flash' : ''}" tabindex="0" data-act="topic" data-key="${esc(t.key)}" data-nav>
      <td><i class="dot ${t.stuck.length ? 'stuck' : t.lane}" title="${esc(LANE[t.lane].label)}" style="display:inline-block;margin-top:4px"></i></td>
      ${S.domain ? '' : `<td class="nowrap">${esc(t.domain)}</td>`}
      <td><div class="id">${esc(t.id)}${t.main ? ' <span class="tag">main</span>' : ''}</div><div class="sub">${esc(t.title || t.subject)}</div></td>
      <td class="hide-s"><div class="sub" style="color:var(--${t.needs ? 'text' : 'text-2'})">${esc(what)}</div></td>
      <td class="num">${t.needs ? `<span class="b-you">${t.needs}</span>` : '<span class="dim">–</span>'}</td>
      <td class="num" title="${esc(stamp(t.updated))}">${ago(t.updated, M.now)}</td>
      <td class="hide-s">${spark(t.act, { w: 70, h: 14, color: `var(--${t.lane})` })}</td>
      <td class="nowrap hide-s"><span class="dim" style="font:11px var(--mono)">${esc(t.thread ? threadLine(t.thread) : stateLine(t, M.now))}</span></td></tr>`;
  };
  let body = '';
  if (col === 'lane' && !S.lane) for (const l of LANES) { const part = rows.filter((t) => t.lane === l.id); if (part.length) body += `<tr class="group-row"><td colspan="8"><span style="color:var(--${l.id})">●</span> ${esc(l.label)} · ${part.length}</td></tr>${part.map(row).join('')}`; }
  else body = rows.map(row).join('');
  return `<div class="view-head"><h2>Témy</h2>
      <button class="chip${S.lane ? '' : ' on'}" data-act="lane" data-lane="">všetky otvorené<b>${all.length}</b></button>
      ${LANES.map((l) => `<button class="chip${S.lane === l.id ? ' on' : ''}" data-act="lane" data-lane="${l.id}"><span style="color:var(--${l.id})">●</span> ${esc(l.label)}<b>${all.filter((t) => t.lane === l.id).length}</b></button>`).join('')}</div>
    <section class="panel">${rows.length ? `<table class="table"><thead><tr><th></th>${S.domain ? '' : th('domain', 'Projekt')}${th('topic', 'Téma')}<th class="hide-s">Čo ďalej</th>${th('needs', 'Na tebe')}${th('at', 'Zmena')}${th('act', '14 dní', 'hide-s')}<th class="hide-s">Vlákno</th></tr></thead><tbody>${body}</tbody></table>` : '<div class="empty">Žiadna téma v tomto výbere.</div>'}</section>
    ${free.length && !S.lane ? `<section class="panel" style="margin-top:16px"><h3>Vlákna bez témy <span class="n">${free.length}</span><span class="right">nevybavené v T3</span></h3>${free.slice(0, 12).map((x) => `<div class="line"><i class="dot${x.status === 'running' ? ' run' : ''}"></i>${projTag(x.domain)}<span class="t" title="${esc(threadLine(x))}">${esc(x.title || x.id)}</span><span class="m">${ago(x.updated, M.now)}</span>${threadGo(x, '→')}</div>`).join('')}${free.length > 12 ? `<div class="empty">a ďalších ${free.length - 12}</div>` : ''}</section>` : ''}`;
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
  return `<div class="view-head"><h2>Zápisky</h2>${states.map(([id, label]) => `<button class="chip${S.noteState === id ? ' on' : ''}" data-act="notestate" data-state="${id}">${label}<b>${n(id)}</b></button>`).join('')}<button class="chip${S.noteState === 'all' ? ' on' : ''}" data-act="notestate" data-state="all">všetky<b>${all.length}</b></button></div>
    <div class="split">
      <div style="display:grid;gap:12px">
        <section class="panel"><h3>Príliv a odliv <span class="right">8 týždňov</span></h3><div class="panel-body chart">${weekBars({ weeks, series: [{ name: 'nové zápisky', color: 'var(--k-note)', values: weekCounts(all.map((x) => x.at), weeks) }, { name: 'uzavreté zápisky', color: 'var(--idle)', values: weekCounts(all.filter((x) => x.state !== 'open').map((x) => x.closedAt), weeks) }] })}</div>
          <div class="legend"><span><i class="sq" style="background:var(--k-note)"></i>nové</span><span><i class="sq" style="background:var(--idle)"></i>uzavreté</span></div></section>
        <section class="panel"><h3>Vek otvorených <span class="n">${open.length}</span></h3><div class="panel-body">${ages.map(([label, c]) => `<div class="bar" style="grid-template-columns:76px minmax(0,1fr) 28px;padding:3px 0"><span class="dim" style="font:11px var(--mono)">${label}</span><span class="stack"><i style="width:${(c / maxAge) * 100}%;background:${c ? 'var(--k-note)' : 'transparent'}"></i></span><span class="num">${c}</span></div>`).join('')}</div></section>
        <section class="panel"><h3>Kanály</h3><div class="panel-body">${channels.length ? `<table class="matrix"><tr><th>kanál</th><th>otv.</th><th>sprac.</th><th>odm.</th></tr>${channels.map((c) => { const mine = all.filter((x) => `${x.domain}/${x.channel}` === c); const k = (s) => mine.filter((x) => x.state === s).length; return `<tr><td>${esc(c)}</td><td>${k('open') ? `<span class="b-you">${k('open')}</span>` : 0}</td><td>${k('processed')}</td><td>${k('rejected')}</td></tr>`; }).join('')}</table>` : '<div class="empty">Žiadny kanál zápiskov.</div>'}</div></section>
      </div>
      <section class="panel"><h3>${S.noteState === 'all' ? 'Všetky' : states.find((s) => s[0] === S.noteState)[1]} <span class="n">${list.length}</span></h3>
        ${list.slice(0, 200).map((x) => `<div class="nitem${selIs('rec', x.ref) ? ' sel' : ''}" role="button" tabindex="0" data-act="rec" data-ref="${esc(x.ref)}" data-nav>
          <div class="card-top"><i class="kdot note" style="${x.state === 'open' ? '' : 'background:var(--line-3)'}"></i>${projTag(x.domain)}<span class="title">${esc(x.title)}</span><span class="age" title="${esc(stamp(x.created))}">${ago(x.created, M.now)}</span></div>
          <div class="pv">${esc(x.state === 'open' ? x.preview : x.reason || x.preview)}</div>
          <div class="card-foot"><span class="tag">${esc(x.channel)}</span>${x.state === 'open' ? '' : `<span class="tag">${x.state === 'processed' ? 'spracované' : 'odmietnuté'}</span>`}${x.topic ? `<span class="th">téma ${esc(x.topic)}</span>` : ''}</div></div>`).join('') || '<div class="empty">Žiadny zápisok v tomto výbere.</div>'}</section>
    </div>`;
}

/* ---- Poznanie ---- */
function knowRows() {
  const match = matcher(S.kq);
  let list = inDomain(M.know, S.domain).filter((r) => (!S.ktype || r.type === S.ktype) && match(r.text));
  if (S.kq.trim() && !S.ktype) list = [...list, ...inDomain(M.notes, S.domain).filter((n) => match(n.text))];
  list.sort((a, b) => (b.date || b.at || 0) - (a.date || a.at || 0));
  const shown = list.slice(0, 160);
  return `<h3>${S.kq.trim() ? 'Nájdené' : 'Najnovšie'} <span class="n">${list.length}</span>${list.length > shown.length ? `<span class="right">prvých ${shown.length}</span>` : ''}</h3>`
    + (shown.map((r) => `<div class="line${selIs('rec', r.ref) ? ' sel' : ''}" role="button" tabindex="0" data-act="rec" data-ref="${esc(r.ref)}" data-nav style="${selIs('rec', r.ref) ? 'background:var(--panel-3)' : ''}">
        <i class="kdot ${r.type}" title="${esc(r.type === 'note' ? 'zápisok' : KTYPE[r.type].one)}"></i>${projTag(r.domain)}<span class="m" style="color:var(--text-2)">${esc(r.type === 'note' ? r.channel : r.id.length > 30 ? `${r.id.slice(0, 29)}…` : r.id)}</span><span class="t">${esc(r.title)}</span><span class="m">${(r.date || r.at) ? dayMonth(r.date || r.at) : ''}</span></div>`).join('') || '<div class="empty">Nič nezodpovedá hľadaniu.</div>');
}
function viewKnow() {
  const all = inDomain(M.know, S.domain);
  const weeks = lastWeeks(M.now, 12);
  const created = (type) => weekCounts(all.filter((r) => r.type === type).map((r) => ms(r.created) || 0), weeks);
  const doms = M.domains.filter((d) => !S.domain || d.domain === S.domain);
  return `<div class="view-head"><h2>Poznanie</h2><button class="chip${S.ktype ? '' : ' on'}" data-act="ktype" data-type="">všetko<b>${all.length}</b></button>${KTYPES.map((k) => `<button class="chip${S.ktype === k.id ? ' on' : ''}" data-act="ktype" data-type="${k.id}"><span style="color:var(--k-${k.id})">■</span> ${k.label}<b>${all.filter((r) => r.type === k.id).length}</b></button>`).join('')}</div>
    <div class="split">
      <div style="display:grid;gap:12px">
        <input class="field" id="kq" type="text" autocomplete="off" spellcheck="false" placeholder="Filter: slová z názvu, kľúča, témy…" value="${esc(S.kq)}">
        <section class="panel"><h3>Prírastok <span class="right">nové záznamy, 12 týždňov</span></h3><div class="panel-body chart">${weekBars({ weeks, stacked: true, series: KTYPES.map((k) => ({ name: k.label.toLowerCase(), color: `var(--k-${k.id})`, values: created(k.id) })) })}</div>
          <div class="legend">${KTYPES.map((k) => `<span><i class="sq" style="background:var(--k-${k.id})"></i>${k.label.toLowerCase()}</span>`).join('')}</div></section>
        <section class="panel"><h3>Projekty</h3><div class="panel-body"><table class="matrix"><tr><th>projekt</th><th>rozh.</th><th>pamäť</th><th>skilly</th><th>pravidlá</th></tr>${doms.map((d) => `<tr><td>${esc(d.domain)}</td><td>${d.counts.decisions}</td><td>${d.counts.memory}</td><td>${d.counts.skills}</td><td>${d.counts.rules}</td></tr>`).join('')}</table></div></section>
      </div>
      <section class="panel" id="k-results">${knowRows()}</section>
    </div>`;
}

/* ---- Mapa ---- */
function mapData(domain) {
  const nodes = [], edges = [], have = new Set();
  const add = (n) => { if (!have.has(n.id)) { have.add(n.id); nodes.push(n); } return n.id; };
  for (const d of M.domains) if (!domain || d.domain === domain) add({ id: `b:${d.name}`, type: 'brain', label: d.domain, sub: `${d.counts.topics} tém · ${d.counts.decisions} rozhodnutí · ${d.counts.memory} pamäť · ${d.counts.skills} skillov`, r: 13, color: '--panel-3', pick: { type: 'domain', key: d.domain } });
  for (const t of inDomain(M.topics, domain)) {
    if (t.main && !t.needs) continue;
    add({ id: `t:${t.key}`, hub: `b:${t.brain}`, type: 'topic', label: t.id, sub: `${LANE[t.lane].label} · ${t.title || t.subject}`.slice(0, 150), r: 8, color: `--${t.lane}`, pick: { type: 'topic', key: t.key } });
    edges.push({ a: `t:${t.key}`, b: `b:${t.brain}`, len: 92 });
  }
  const anchor = (r) => {
    if (!r.topic) return `b:${r.brain}`;
    if (have.has(`t:${r.brain}/${r.topic}`)) return `t:${r.brain}/${r.topic}`;
    // A topic that is closed keeps its records together: a small node of the closed topic.
    const id = add({ id: `c:${r.brain}/${r.topic}`, hub: `b:${r.brain}`, type: 'closed', label: r.topic, sub: 'uzavretá téma', r: 3, color: '--line-3' });
    if (!edges.some((e) => e.a === id)) edges.push({ a: id, b: `b:${r.brain}`, len: 78 });
    return id;
  };
  for (const r of inDomain(M.know, domain)) {
    const to = anchor(r);
    add({ id: `r:${r.ref}`, hub: `b:${r.brain}`, type: r.type, label: r.type === 'decision' ? `${r.id} ${r.title}` : r.id, sub: `${KTYPE[r.type].one} · ${r.title}`.slice(0, 150), r: 3.4, color: `--k-${r.type}`, pick: { type: 'rec', key: r.ref } });
    edges.push({ a: `r:${r.ref}`, b: to, len: to.startsWith('b:') ? (r.type === 'skill' ? 74 : 56) : 24 });
    for (const o of M.linksOut.get(r.ref) || []) edges.push({ a: `r:${r.ref}`, b: `r:${o.ref}`, len: 30 });
  }
  for (const n of inDomain(M.notes, domain).filter((x) => x.state === 'open')) {
    add({ id: `r:${n.ref}`, hub: `b:${n.brain}`, type: 'note', label: n.title, sub: `otvorený zápisok · ${n.channel}`, r: 3.4, color: '--k-note', pick: { type: 'rec', key: n.ref } });
    edges.push({ a: `r:${n.ref}`, b: anchor(n), len: 26 });
  }
  return { nodes, edges };
}
function viewMap() {
  return `<div class="view-head"><h2>Mapa</h2><div class="legend" style="padding:0">${LANES.map((l) => `<span><i style="background:var(--${l.id})"></i>téma: ${esc(l.short)}</span>`).join('')}${KTYPES.map((k) => `<span><i class="sq" style="background:var(--k-${k.id})"></i>${k.one}</span>`).join('')}<span><i class="sq" style="background:var(--k-note)"></i>otvorený zápisok</span><span><i style="background:var(--line-3)"></i>uzavretá téma</span></div></div>
    <section class="panel"><div class="map-wrap"><canvas id="map-canvas"></canvas><div class="map-hint">ťahaj: posun · koliesko: priblíženie · klik: otvoriť · klik na projekt: filter</div></div></section>`;
}

/* ---- Sken disku ---- */
function viewScan() {
  const sc = S.scan && S.scan.scan;
  const again = BOARD.live ? `<button class="btn" data-act="rescan">${S.scan && S.scan.scanning ? 'skenujem…' : 'Skenovať znova'}</button>` : '';
  if (!sc) return `<div class="view-head"><h2>Sken disku</h2>${again}</div><section class="panel"><div class="empty">${S.scan && S.scan.scanning ? 'Sken disku beží…' : 'Sken disku ešte nebežal.'}</div></section>`;
  const projects = sc.projects.filter((p) => !S.domain || p.domain === S.domain).map((p) => {
    const by = {};
    for (const i of p.items) by[i.c] = (by[i.c] || 0) + i.b;
    return { ...p, by, total: sumOf(Object.values(by)) };
  }).sort((a, b) => b.total - a.total);
  const cur = projects.find((p) => p.domain === S.scanProj) || projects[0];
  const tot = {};
  for (const p of projects) for (const c of SCAN_CLASSES) tot[c.id] = (tot[c.id] || 0) + (p.by[c.id] || 0);
  const all = sumOf(Object.values(tot));
  const bars = projects.map((p) => `<button class="bar${cur && p.domain === cur.domain ? ' on' : ''}" data-act="scanproj" data-domain="${esc(p.domain)}"><span>${esc(p.domain)}</span>
      <span class="stack">${SCAN_CLASSES.map((c) => (p.by[c.id] ? `<i class="c-${c.id}" style="width:${((p.by[c.id] / p.total) * 100).toFixed(2)}%" data-tip="${tip(`${p.domain}: ${c.label}`, `${bytes(p.by[c.id])} (${Math.round((p.by[c.id] / p.total) * 100)} %)`, c.what)}"></i>` : '')).join('')}</span><span class="num">${bytes(p.total)}</span></button>`).join('');
  let tree = '<div class="empty">Žiadne dáta.</div>', findings = '', mat = '';
  if (cur && cur.total) {
    const sorted = [...cur.items].sort((a, b) => b.b - a.b);
    const top = sorted.slice(0, 44), rest = sorted.slice(44);
    const cells = top.map((i) => ({ v: i.b, i }));
    for (const c of SCAN_CLASSES) { const b = sumOf(rest.filter((i) => i.c === c.id).map((i) => i.b)); if (b) cells.push({ v: b, i: { c: c.id, g: 'ostatné', l: c.label, b } }); }
    cells.sort((a, b) => b.v - a.v);
    tree = `<div class="treemap">${squarify(cells, 1600, 900).map((r) => { const i = r.item.i, big = r.w > 150 && r.h > 54; return `<div class="cell c-${i.c}${r.w > 70 && r.h > 26 ? '' : ' tiny'}" style="left:${(r.x / 16).toFixed(3)}%;top:${(r.y / 9).toFixed(3)}%;width:${(r.w / 16).toFixed(3)}%;height:${(r.h / 9).toFixed(3)}%" data-tip="${tip(`${i.g}: ${i.l}`, `${bytes(i.b)}${i.n ? ` · ${plural(i.n, 'súbor', 'súbory', 'súborov')}` : ''} · ${SCAN_CLASSES.find((c) => c.id === i.c).label}`, i.why, i.act ? `krok: ${i.act}` : '')}">${r.w > 70 && r.h > 26 ? `<b>${esc(i.g)}</b>${big ? `${esc(i.l)}<br>` : ''}${bytes(i.b)}` : ''}</div>`; }).join('')}</div>`;
    const found = sorted.filter((i) => i.c === 'B' || i.c === 'S');
    findings = found.slice(0, 16).map((i) => `<div class="finding"><i class="kdot c-${i.c}" style="margin-top:4px"></i><div><b>${esc(i.g)}</b> · ${esc(i.l)}<div class="why">${esc(i.why ? `${i.why[0].toUpperCase()}${i.why.slice(1)}.` : '')}${i.act ? ` Krok: ${esc(i.act)}.` : ''}</div></div><div class="size">${bytes(i.b)}</div></div>`).join('') || '<div class="empty">Nič na pretriedenie ani balast.</div>';
    const mats = Object.entries(cur.mat || {}).sort((a, b) => b[1].b - a[1].b), mmax = Math.max(1, ...mats.map((m) => m[1].b));
    mat = mats.map(([label, m]) => `<div class="bar" style="grid-template-columns:minmax(0,170px) minmax(0,1fr) 64px"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(label)}">${esc(label)}</span><span class="stack"><i style="width:${((m.b / mmax) * 100).toFixed(1)}%;background:var(--line-3)" data-tip="${tip(label, `${bytes(m.b)} · ${plural(m.n, 'súbor', 'súbory', 'súborov')}`)}"></i></span><span class="num">${bytes(m.b)}</span></div>`).join('')
      + (cur.exports ? `<div class="panel-body dim">${plural(cur.exports, 'plný export', 'plné exporty', 'plných exportov')}, ${plural(cur.backupDirs, 'priečinok záloh', 'priečinky záloh', 'priečinkov záloh')}, ${cur.oldExports} mimo záloh starších ako ${sc.coldDays} dní. Flow drží prvú a posledné ${cur.backupKeep} zálohy témy.</div>` : '');
  }
  return `<div class="view-head"><h2>Sken disku</h2><span class="dim" style="font:11px var(--mono)">sken ${stamp(sc.at)} (pred ${ago(sc.at, M.now)}) · ${bytes(all)} · ${sc.took} ms</span><span class="spacer"></span>${again}</div>
    <div class="scan-grid">
      <div style="display:grid;gap:12px">
        <section class="panel"><h3>Projekty <span class="right">zloženie podľa triedy, veľkosť vpravo</span></h3><div style="padding:6px 0">${bars}</div>
          <div class="legend">${SCAN_CLASSES.map((c) => `<span title="${esc(c.what)}"><i class="sq c-${c.id}"></i>${c.label} ${bytes(tot[c.id] || 0)}</span>`).join('')}</div></section>
        <section class="panel"><h3>${cur ? esc(cur.domain) : ''} <span class="right">plocha = miesto na disku</span></h3><div class="panel-body">${tree}</div></section>
      </div>
      <div style="display:grid;gap:12px">
        <section class="panel"><h3>Nálezy <span class="right">balast a pretriediť, od najväčšieho</span></h3>${findings}</section>
        ${mat ? `<section class="panel"><h3>Pracovné súbory podľa druhu</h3><div style="padding:6px 0">${mat}</div></section>` : ''}
      </div>
    </div>`;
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
  return `<div class="view-head"><h2>Udalosti</h2>${FEED_GROUPS.map(([id, label]) => `<button class="chip${(S.feedKind || '') === id ? ' on' : ''}" data-act="feedkind" data-kind="${id}">${label}</button>`).join('')}<span class="dim" style="font:11px var(--mono)">zápisy do brainov za 14 dní</span></div>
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
const recLink = (r) => `<button data-act="rec" data-ref="${esc(r.ref)}"><i class="kdot ${r.type}"></i><span class="id">${esc(r.type === 'note' ? r.channel : r.id.length > 26 ? `${r.id.slice(0, 25)}…` : r.id)}</span><span class="tt">${esc(r.title)}</span></button>`;
function detailTopic(t) {
  const th = t.thread;
  const decisions = M.know.filter((r) => r.brain === t.brain && r.topic === t.id).sort((a, b) => b.date - a.date);
  const notes = M.notes.filter((n) => n.brain === t.brain && n.topic === t.id).sort((a, b) => b.at - a.at);
  const sec = (title, items, cls = '') => (items.length ? `<div class="d-sec ${cls}"><h4>${title}</h4><ul>${items.map((x) => `<li>${mdInline(x)}</li>`).join('')}</ul></div>` : '');
  return `<div class="d-head"><div class="row1"><i class="dot ${t.stuck.length ? 'stuck' : t.lane}"></i><span class="tag proj-tag">${esc(t.domain)}</span><span class="tag">${esc(LANE[t.lane].label)}</span><button class="d-close" data-act="close" title="Zavrieť (Esc)">Esc ×</button></div>
      <h2>${esc(t.label)}</h2><div class="sub">${esc(t.title ? t.subject : '')}</div></div>
    <div class="d-sec"><div class="thread"><div class="ti"><b>${esc(th ? th.title || t.holder.thread : t.holder ? 'Vlákno' : 'Tému nedrží žiadne vlákno')}</b><span>${esc(th ? `${threadLine(th)} · ${th.model || ''} · zmena pred ${ago(th.updated, M.now)}` : t.holder ? (S.threads === null ? 'čítam T3…' : t.holder.thread) : '')}</span></div>${threadGo(th, 'Otvoriť vlákno →')}</div></div>
    ${sec('Zaseknuté', t.stuck, 'bad')}${sec('Otázky na teba', t.questions, 'hot')}${sec('Úlohy pre teba', t.tasks, 'hot')}${sec('Ďalší krok', t.next)}
    <div class="d-sec"><h4>Stav</h4><dl class="kv"><dt>téma</dt><dd><code>${esc(t.id)}</code>${t.main ? ' (hlavná téma persony)' : ''}</dd><dt>ťah</dt><dd>${esc(t.state || '–')}${t.alarmAt ? ` · alarm ${esc(stamp(t.alarmAt))} (${t.missed ? 'zmeškaný' : ago(t.alarmAt, M.now)})` : ''}</dd>
      <dt>zmena</dt><dd>${esc(stamp(t.updated))} (pred ${ago(t.updated, M.now)})</dd><dt>vznik</dt><dd>${esc(stamp(t.created))}</dd>${t.project ? `<dt>repo</dt><dd>${esc(t.project)}</dd>` : ''}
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
    r.origin ? ['pôvod', esc(r.origin)] : null, r.owner ? ['vlastník', esc(r.owner)] : null,
    r.topic ? ['téma', M.byKey.has(topicKey) ? `<button data-act="topic" data-key="${esc(topicKey)}" style="color:var(--accent)">${esc(r.topic)}</button>` : `${esc(r.topic)} <span class="dim">(uzavretá)</span>`] : null,
    isNote && r.reason ? ['dôvod', esc(r.reason)] : null].filter(Boolean);
  return `<div class="d-head"><div class="row1"><i class="kdot ${r.type}"></i><span class="tag proj-tag">${esc(r.domain)}</span><span class="tag">${esc(isNote ? 'zápisok' : KTYPE[r.type].one)}</span><button class="d-close" data-act="close" title="Zavrieť (Esc)">Esc ×</button></div>
      <h2>${esc(r.type === 'decision' ? `${r.id} · ${r.title}` : isNote ? r.title : r.id)}</h2><div class="sub">${esc(r.type === 'decision' || isNote ? '' : r.title)}</div></div>
    <div class="d-sec"><dl class="kv">${kv.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl></div>
    ${out.length ? `<div class="d-sec"><h4>Odkazuje na (${out.length})</h4><div class="linklist">${out.map(recLink).join('')}</div></div>` : ''}
    ${inn.length ? `<div class="d-sec"><h4>Odkazujú naň (${inn.length})</h4><div class="linklist">${inn.map(recLink).join('')}</div></div>` : ''}
    <div class="d-sec"><h4>Text</h4>${!BOARD.live && isNote ? `<div>${esc(r.preview)}</div>` : textBlock(r.ref)}</div>`;
}
function renderDetail() {
  if (!S.sel) return '';
  if (S.sel.type === 'topic') { const t = M.byKey.get(S.sel.key); return t ? detailTopic(t) : ''; }
  const r = M.byRef.get(S.sel.key);
  return r ? detailRec(r) : '';
}
const HELP = `<div class="help-box"><h3>Klávesy</h3><dl>
  <dt><kbd>1</kbd> až <kbd>7</kbd></dt><dd>pohľad: Mozog, Témy, Zápisky, Poznanie, Mapa, Sken disku, Udalosti</dd>
  <dt>klik v mozgu</dt><dd>oblasť (projekt) otvorí jeho témy, bodka alebo list otvorí tému, stred otvorí, čo čaká na teba</dd>
  <dt><kbd>/</kbd> <kbd>Ctrl</kbd>+<kbd>K</kbd></dt><dd>hľadať a skočiť na tému, záznam, projekt alebo pohľad</dd>
  <dt><kbd>j</kbd> <kbd>k</kbd> <kbd>↓</kbd> <kbd>↑</kbd></dt><dd>ďalšia a predošlá položka zoznamu</dd>
  <dt><kbd>Enter</kbd></dt><dd>otvoriť detail položky</dd>
  <dt><kbd>o</kbd></dt><dd>otvoriť vlákno vybranej témy v aplikácii T3 Code</dd>
  <dt><kbd>O</kbd></dt><dd>otvoriť vlákno v prehliadači (aj Shift a klik)</dd>
  <dt><kbd>[</kbd> <kbd>]</kbd></dt><dd>predošlý a ďalší projekt; <kbd>0</kbd> všetky projekty</dd>
  <dt><kbd>Esc</kbd></dt><dd>zavrieť detail alebo okno; v mozgu o úroveň vyššie</dd>
  <dt><kbd>?</kbd></dt><dd>tento prehľad</dd></dl></div>`;
