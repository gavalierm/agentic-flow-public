// Brain board, the page: its state S, the link to the server (events, with a poll as the fallback), the keys and the
// search. The page only reads: every request is a GET with the token of the board.
const S = {
  view: 'todo', started: {}, domain: null, sel: null, lane: null, tsort: { col: 'lane', dir: 1 }, noteState: 'open', notePile: null, postState: 'open', ktype: null, kauthor: null, kq: '', feedKind: null, scanProj: null, scanClass: null, trail: [], enter: false, rise: false, slide: 0,
  /** The node of the brain the page is in: the end of the path `trail` (views.js nodeOf). */
  get focus() { return this.trail[this.trail.length - 1] || null; },
  data: null, threads: null, colors: {}, scan: null, text: {}, full: {}, shares: [], flash: new Set(), live: 'wait', changed: 0, tv: 0,
};
let M = null;
let map = null, mapKey = '', shownView = '', placeKey = '', brainKey = '', brainDepth = 0, stageSize = '';
/** The side of the last step to a place of the same level (-1 before, 1 after): the page comes in from that side. */
let sideDir = 0;
const main = $('#main'), detail = $('#detail');

/* ---- server ---- */
const api = (path) => `${path}${path.includes('?') ? '&' : '?'}k=${encodeURIComponent(BOARD.k || '')}`;
async function getJson(path, etag = null) {
  const res = await fetch(api(path), { headers: etag ? { 'if-none-match': `"${etag}"` } : {}, cache: 'no-store' });
  if (res.status === 304) return null;
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}
async function loadState() {
  const data = await getJson('api/state', S.data ? S.data.version : null);
  if (!data || (S.data && data.version === S.data.version)) return;
  if (S.data) {
    const before = new Map(S.data.topics.map((t) => [t.key, t.updated]));
    S.flash = new Set(data.topics.filter((t) => before.get(t.key) !== t.updated).map((t) => t.key));
    setTimeout(() => { S.flash = new Set(); }, 2600);
  }
  S.data = data; S.changed = Date.now();
  rebuild();
}
async function loadThreads() { const r = await getJson('api/threads'); if (!r) return; if (r.version || !r.enabled) { S.threads = r.threads || {}; S.colors = r.colors || {}; S.tv += 1; rebuild(); } }
async function loadShares() { const r = await getJson('api/shares'); if (r) { S.shares = r.shares; if (M) renderSide(); } }
async function loadScan() { const r = await getJson('api/scan'); if (r) { S.scan = r; if (S.view === 'scan' || S.view === 'now' || (S.sel && S.sel.type === 'scan')) render(); } }
/** The reader of notes draws again once, after the texts it asked for came (one note a fetch, several at once). */
let textTimer = 0;
const textMain = () => { clearTimeout(textTimer); textTimer = setTimeout(renderMain, 30); };
/** One text the page asks for once: `S.text[k]` is 'loading', then the answer (or 'error'); `done(answer)` draws it. */
function fetchText(k, url, done) {
  if (!BOARD.live || (S.text[k] && S.text[k] !== 'error')) return;
  S.text[k] = 'loading';
  getJson(url).then((r) => { S.text[k] = r; return r; }, () => { S.text[k] = 'error'; return null; }).then(done);
}
function loadText(ref) { fetchText(ref, `api/text?ref=${encodeURIComponent(ref)}`, () => { renderSide(); if (S.view === 'notes') textMain(); }); }
/** A rule a reply cites (P-061): the address names its file and the board answers with the ref of that file. */
function loadFile(key) {
  const { file } = fileKey(key);
  // The state may come after the text: the detail is drawn with it then (renderSide drops a choice it cannot draw).
  fetchText(`file:${file}`, `api/text?file=${encodeURIComponent(file)}`, (r) => { if (r && r.ref) S.text[r.ref] = r; if (M) renderSide(); });
}
/** The first prompt of a topic (operator 2026-12-16), also of a closed one: `S.text['prompt:<brain>/<id>']`. */
function promptKey(brain, id) { return `prompt:${brain}/${id}`; }
function loadPrompt(brain, id) { fetchText(promptKey(brain, id), `api/prompt?brain=${encodeURIComponent(brain)}&topic=${encodeURIComponent(id)}`, () => renderSide()); }
let es = null, hiddenTimer = 0;
function connect() {
  if (!BOARD.live || es) return;
  es = new EventSource(api('api/events'));
  const on = (name, fn) => es.addEventListener(name, () => { setLive('on'); fn().catch(() => {}); });
  on('hello', () => Promise.all([loadState(), loadThreads(), loadScan(), loadShares()]));
  on('state', loadState); on('threads', loadThreads); on('scan', loadScan);
  es.onopen = () => setLive('on');
  es.onerror = () => setLive('off');
}
function disconnect() { if (es) { es.close(); es = null; } }
function setLive(v) { if (S.live !== v) { S.live = v; renderLive(); } }
function renderLive() {
  const el = $('#live'), snap = !BOARD.live;
  el.className = `live ${snap ? 'snap' : S.live}`;
  put('#live-ic', icon(snap ? 'clock' : S.live === 'off' ? 'offline' : 'signal'));
  $('#live-text').textContent = snap ? `snímka ${S.data ? stamp(S.data.at) : ''}` : S.live === 'on' ? `LIVE${S.changed ? ` · zmena ${ago(S.changed)}` : ''}` : S.live === 'off' ? 'bez spojenia' : 'pripájam…';
  el.title = snap ? 'Snímka stavu: nemení sa. Živý board spustí `board.mjs start`.' : 'Board číta brainy naživo, kým stránku vidíš: zmena brainu príde do 2 sekúnd, vlákna T3 raz za 3 minúty. Skrytá alebo zavretá stránka nič nečíta.';
}

/* ---- render ---- */
function rebuild() { if (!S.data) return; M = buildModel(S.data, S.threads || {}, Date.now(), S.colors); render(); }
function selNode() { return !S.sel ? null : S.sel.type === 'topic' ? `t:${S.sel.key}` : S.sel.type === 'rec' ? `r:${S.sel.key}` : null; }
/**
 * How the page comes in, the same for every place (the brain and the lists): only when the place changed, not with
 * every new state of the server. A deeper place comes in from the small (a dive), a place back up from the large (a
 * rise: to a smaller depth of the brain, or from a list back to the node it was opened from), a place beside from its
 * side (a node, a brain or a list of the same level). A node that is gone (a closed topic) leaves the path.
 */
function placeMove() {
  const list = S.view !== 'now', wasList = shownView !== '' && shownView !== 'now';
  if (!list) S.trail = S.trail.filter(nodeOf);
  const key = list ? `v:${S.view}` : `${S.domain}|${S.trail.join('>')}`, depth = (S.domain ? 1 : 0) + S.trail.length;
  S.enter = key !== placeKey;
  if (S.enter) {
    const order = (id) => VIEWS.findIndex((v) => v.id === id);
    S.rise = !list && (wasList ? key === brainKey : shownView === 'now' && depth < brainDepth);
    S.slide = list ? (wasList ? Math.sign(order(S.view) - order(shownView)) : 0) : shownView === 'now' ? sideDir : 0;
  }
  sideDir = 0; placeKey = key;
  if (!list) { brainKey = key; brainDepth = depth; stageSize = `${main.clientWidth}x${main.clientHeight}`; }
}
function renderMain() {
  placeMove();
  if (S.view === 'map') {
    const key = `${S.data.version}|${S.domain}|${S.tv}`;
    if (mapKey !== key || !$('#map-canvas')) {
      if (map) map.destroy();
      // The map measures its canvas on the page: it comes in with no change of size (`flat`).
      main.innerHTML = `<div class="place${S.enter ? ' enter flat' : ''}">${viewMap()}</div>`;
      map = createMap($('#map-canvas'), { ...mapData(S.domain), selected: selNode(), onPick: (n) => (n.pick.type === 'domain' ? setDomain(n.pick.key) : n.pick.type === 'focus' ? dive(n.pick.key) : select(n.pick.type, n.pick.key)) });
      mapKey = key;
    } else map.select(selNode());
    shownView = 'map';
    return;
  }
  if (map) { map.destroy(); map = null; mapKey = ''; }
  const active = document.activeElement, keep = active && active.id && main.contains(active) ? { id: active.id, a: active.selectionStart, b: active.selectionEnd } : null;
  const top = shownView === S.view ? main.scrollTop : 0;
  $('#tip').hidden = true;
  const html = { todo: viewTodo, now: viewNow, topics: viewTopics, notes: viewNotes, posts: viewPosts, know: viewKnow, scan: viewScan, feed: viewFeed }[S.view]();
  main.innerHTML = S.view === 'now' ? html : `<div class="place${enterCls()}">${html}</div>`;
  main.scrollTop = top;
  shownView = S.view;
  if (keep) { const el = document.getElementById(keep.id); if (el) { el.focus(); try { el.setSelectionRange(keep.a, keep.b); } catch { /* not a text field */ } } }
}
function renderSide() {
  const html = M ? renderDetail() : '';
  // A scan item stays chosen while the scan is on its way (the address of the page can name one).
  if (!html && S.sel && !(S.sel.type === 'scan' && !(S.scan && S.scan.scan))) S.sel = null;
  const top = detail.dataset.key === (S.sel ? `${S.sel.type}:${S.sel.key}` : '') ? detail.scrollTop : 0;
  detail.hidden = !html;
  detail.innerHTML = html;
  detail.dataset.key = S.sel ? `${S.sel.type}:${S.sel.key}` : '';
  detail.scrollTop = top;
}
const written = new Map();
function put(sel, html) { if (written.get(sel) !== html) { $(sel).innerHTML = html; written.set(sel, html); } }
function render() {
  if (!M) return;
  $('#brand').title = `Celý mozog: všetky brainy (stroj ${M.data.machine || ''})`;
  // The top bar is written only when it changes: a new render would close the open list of brains and move the tabs back.
  put('#tabs', renderTabs());
  put('#pick-menu', renderPick());
  $('#pick-name').textContent = S.domain || 'Všetky brainy';
  put('#pick-ic', icon('ring'));
  // The chosen brain is the title of the page: every view shows only that brain, and the operator must see it.
  $('#pick').classList.toggle('on', !!S.domain);
  const brainTint = (M.domains.find((d) => d.domain === S.domain) || {}).tint || '';
  // Inside a project of the brain (its node or one of its topics) the page takes the colour of the project.
  const at = S.view === 'now' && S.focus ? nodeOf(S.focus) : null;
  const tint = (at && (at.kind === 'repo' ? at.p.tint : at.kind === 'topic' ? repoTint(M, at.t.brain, at.t.project) : '')) || brainTint;
  const root = document.documentElement;
  if (tint) root.style.setProperty('--accent', tint); else root.style.removeProperty('--accent');
  root.classList.toggle('scoped', !!brainTint);
  document.body.dataset.brain = brainTint ? S.domain : '';
  const favicon = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="15" fill="#060a0f"/><circle cx="32" cy="32" r="17" fill="none" stroke="${tint || TINT_ALL}" stroke-width="6"/><circle cx="32" cy="32" r="5.5" fill="${tint || TINT_ALL}"/></svg>`)}`;
  if ($('#icon').getAttribute('href') !== favicon) $('#icon').setAttribute('href', favicon);
  const you = S.threads === null ? 0 : queueOf(M, null).length; // settled topics count until T3 threads load
  document.title = `${you ? `(${you}) ` : ''}${S.domain ? `${S.domain} · ` : ''}Brain board`;
  renderLive();
  renderMain();
  renderSide();
}

/* ---- navigation ---- */
/** The state of the page as the hash of its address. */
function hashOf() {
  const p = new URLSearchParams();
  p.set('v', S.view);
  if (S.domain) p.set('d', S.domain);
  if (S.lane) p.set('l', S.lane);
  for (const key of S.trail) p.append('f', key);
  if (S.sel) p.set('s', `${S.sel.type}:${S.sel.key}`);
  return `#${p.toString()}`;
}
/** The state of the page goes to the address. A dive (`push`) adds a step of the history, so Back of the browser goes up again. */
function writeHash(push = false) {
  const next = hashOf();
  if (location.hash === next) return;
  if (push) history.pushState({ prev: location.hash }, '', next); else history.replaceState(history.state, '', next);
}
function readHash() {
  const p = new URLSearchParams((BOARD.hash || location.hash).replace(/^#/, ''));
  if (VIEWS.some((v) => v.id === p.get('v'))) S.view = p.get('v');
  S.domain = p.get('d') || null;
  S.lane = LANE[p.get('l')] ? p.get('l') : null;
  S.trail = p.getAll('f');
  const s = p.get('s'), i = s ? s.indexOf(':') : -1;
  S.sel = i > 0 ? { type: s.slice(0, i), key: s.slice(i + 1) } : null;
  if (S.sel && S.sel.type === 'rec') loadText(S.sel.key);
  if (S.sel && S.sel.type === 'file') loadFile(S.sel.key);
}
function setView(v) { S.view = v; writeHash(true); render(); main.focus({ preventScroll: true }); }
function setDomain(d) { S.domain = d && S.domain !== d ? d : null; S.scanProj = null; S.trail = []; writeHash(!!S.domain); render(); }
/**
 * The node at the end of the path sets the page: its project is the project of the page (the queue has none), and a
 * record shows its text beside its links when the page has room for the two (the detail is not laid over the brain).
 */
function trailDomain() {
  const n = S.focus ? nodeOf(S.focus) : null;
  if (n && n.domain !== undefined) S.domain = n.domain;
  return n;
}
function trailTop() {
  const n = trailDomain();
  S.sel = n && n.kind === 'rec' && getComputedStyle(detail).position !== 'absolute' ? { type: 'rec', key: n.r.ref } : null;
  if (S.sel) loadText(S.sel.key);
}
/**
 * Dive into a node of the brain (views.js nodeOf): it goes to the end of the path. A node that is on the path cuts the
 * path back to it. A dive from a list, or to another project, starts a new path. A record opens with its text beside it.
 */
function dive(key) {
  const n = nodeOf(key);
  if (!n) return;
  if (S.view !== 'now' || (n.domain !== undefined && n.domain !== S.domain)) S.trail = [];
  const at = S.trail.indexOf(key);
  S.trail = at >= 0 ? S.trail.slice(0, at + 1) : [...S.trail, key];
  S.view = 'now';
  trailTop();
  writeHash(true); render();
}
/** To the whole brain: every brain, no node. */
function brainTop() { S.domain = null; S.trail = []; S.view = 'now'; S.sel = null; S.scanProj = null; writeHash(); render(); }
/**
 * `n` depths up (a node of the way rises to itself): from a list back to the brain, from a node to the node before it,
 * from a brain to the whole brain; false at the top.
 */
function goUp(n = 1) {
  let moved = false;
  for (let k = 0; k < n; k++) {
    if (S.view !== 'now') S.view = 'now';
    else if (S.trail.length) S.trail = S.trail.slice(0, -1);
    else if (S.domain) { S.domain = null; S.scanProj = null; }
    else break;
    // The node the path ends at now sets the brain of the page: the next step up starts from it.
    trailDomain();
    moved = true;
  }
  if (!moved) return false;
  trailTop();
  // When the dive made a step of the history, the step up is the step back: Esc and Back of the browser then agree.
  if (history.state && history.state.prev === hashOf()) history.back(); else writeHash();
  render();
  return true;
}
/**
 * A step to the place beside the place of the page (views.js sides): the next list, the next brain, or the next node
 * under the same node. The path keeps its depth, so the way up stays; the detail that was open for a node opens for
 * the next one. False when there is no place on that side.
 */
function stepSide(dir) {
  const { kind, keys, at } = sides(), key = keys[at + dir];
  if (at < 0 || key === undefined) return false;
  if (kind === 'view') { setView(key); return true; }
  sideDir = dir;
  if (kind === 'brain') { S.domain = key; S.scanProj = null; S.sel = null; writeHash(); render(); return true; }
  const open = S.sel && S.focus === (S.sel.type === 'rec' ? `r:${S.sel.key}` : S.sel.key);
  S.trail = [...S.trail.slice(0, -1), key];
  trailTop();
  const n = nodeOf(key);
  if (open && !S.sel && n.kind === 'rec') { S.sel = { type: 'rec', key: n.r.ref }; loadText(n.r.ref); }
  if (open && n.kind === 'topic') S.sel = { type: 'topic', key };
  writeHash(); render();
  return true;
}
function select(type, key) {
  S.sel = type ? { type, key } : null;
  if (type === 'rec') loadText(key);
  writeHash();
  renderMain(); renderSide();
}
/** How long the app of T3 has to take the focus before the page offers the web address. */
const APP_WAIT_MS = 2000;
/**
 * Open a thread of T3: in its app by `app` (the page stays, no tab opens), on the web by `web` when asked or when the
 * thread has no app address. A device with no app for the scheme does nothing with it and the page keeps the focus:
 * then the page offers the web address.
 */
function goThread(app, web, onWeb) {
  if (!web) return;
  if (onWeb || !app || app === web) { window.open(web, '_blank', 'noopener'); return; }
  let left = false;
  const mark = () => { left = true; };
  window.addEventListener('blur', mark, { once: true });
  setTimeout(() => {
    window.removeEventListener('blur', mark);
    if (left || document.hidden) return;
    const el = $('#err');
    el.className = 'err info';
    el.innerHTML = `Aplikácia T3 Code sa neotvorila. <a href="${esc(web)}" target="_blank" rel="noopener noreferrer">Otvoriť vlákno v prehliadači →</a>`;
    el.hidden = false;
  }, APP_WAIT_MS);
  location.href = app;
}
function openThread(onWeb) {
  const t = S.sel && S.sel.type === 'topic' ? M.byKey.get(S.sel.key) : null;
  if (t && openable(t.thread)) goThread(t.thread.app, t.thread.link, onWeb);
  else if (t && holderGone(t)) topicPost('start', t.key);
}
function moveCursor(step) {
  const items = $$('[data-nav]', main);
  if (!items.length) return;
  const at = items.findIndex((el) => el.classList.contains('sel') || el === document.activeElement);
  const next = items[Math.max(0, Math.min(items.length - 1, at === -1 ? (step > 0 ? 0 : items.length - 1) : at + step))];
  const act = next.dataset.act, key = next.dataset.key || next.dataset.ref;
  if (act === 'topic' || act === 'rec') { select(act, key); const el = $$('[data-nav]', main).find((x) => (x.dataset.key || x.dataset.ref) === key); if (el) el.scrollIntoView({ block: 'nearest' }); } else { next.focus(); next.scrollIntoView({ block: 'nearest' }); }
}
function stepDomain(step) {
  const names = [null, ...M.domains.map((d) => d.domain)];
  const next = names[(names.indexOf(S.domain) + step + names.length) % names.length];
  // From a brain to the brain beside it the page comes in from that side, like a step to a node beside.
  if (S.view === 'now' && S.domain && next && !S.trail.length) sideDir = step;
  S.domain = next; S.scanProj = null; S.trail = []; writeHash(); render();
}

/* ---- actions ---- */
const ACTIONS = {
  view: (d) => setView(d.view),
  domain: (d) => setDomain(d.domain),
  topic: (d) => select('topic', d.key),
  rec: (d) => select('rec', d.ref),
  close: () => select(null),
  lane: (d) => { S.lane = d.lane || null; S.view = 'topics'; writeHash(true); render(); },
  tsort: (d) => { S.tsort = { col: d.col, dir: S.tsort.col === d.col ? -S.tsort.dir : 1 }; renderMain(); },
  focus: (d) => dive(d.key),
  home: () => brainTop(),
  up: (d) => goUp(Number(d.n) || 1),
  side: (d) => stepSide(Number(d.dir)),
  know: (d) => { S.ktype = d.type || null; if (d.q !== undefined) S.kq = d.q; setView('know'); },
  notestate: (d) => { S.noteState = d.state; renderMain(); },
  poststate: (d) => { S.postState = d.state; renderMain(); },
  ktype: (d) => { S.ktype = d.type || null; renderMain(); },
  // The records of one author: the name alone switches the filter on and off, a count (or the detail of a record) also sets the kind.
  kauthor: (d) => { if (d.type === undefined) S.kauthor = S.kauthor === d.author ? null : d.author || null; else { S.kauthor = d.author || null; S.ktype = d.type || null; } if (S.view === 'know') renderMain(); else setView('know'); },
  feedkind: (d) => { S.feedKind = d.kind || null; renderMain(); },
  scanproj: (d) => { S.scanProj = d.domain; renderMain(); },
  scanclass: (d) => { S.scanClass = S.scanClass === d.c ? null : d.c; renderMain(); },
  scanview: (d) => { S.scanClass = d.c || null; setView('scan'); },
  scan: (d) => select('scan', d.key),
  rescan: () => { if (S.scan) S.scan.scanning = true; renderMain(); getJson('api/scan?run=1').catch(() => {}); },
  full: (d) => { S.full[d.ref] = true; loadText(d.ref); renderSide(); },
  prompt: (d) => { S.full[promptKey(d.brain, d.topic)] = true; loadPrompt(d.brain, d.topic); renderSide(); },
  pick: () => togglePick(),
  // setDomain turns the same project off: the menu sets a project only when it is another one.
  pickd: (d) => { togglePick(false); const dom = d.domain || null; if (dom !== S.domain) setDomain(dom); },
  help: () => toggleHelp(true),
  palette: () => openPalette(),
  start: (d) => topicPost('start', d.key),
  discard: (d) => topicPost('discard', d.key),
  notes: (d) => notesPost(d),
  share: (d) => sharePost(d),
  unshare: (d) => sharePost({ revoke: d.id }),
  npile: (d) => { S.notePile = d.key; renderMain(); const r = $('.nreader'); if (r) r.scrollIntoView({ block: 'start' }); },
};
/**
 * The two writes of the page (server.mjs topicPost): `start` opens the thread of the topic, or T3 starts one in the
 * project of the topic; `discard` gives the thread the operator's instruction to cancel the topic (operator 2026-12-10).
 * When T3 takes nothing, the prompt goes to the clipboard and the page says where to paste it.
 */
const DISCARD_ASK = (label) => `Skartovať tému „${label}“?\n\nVlákno témy dostane tvoj pokyn a tému zruší: otázky a úlohy zaniknú, výsledky sa nezlúčia. História ostane v gite.`;
async function topicPost(kind, key) {
  const st = S.started[key];
  if (st && (st.busy || (kind === 'discard' && st.discard))) return;
  if (kind === 'start' && st && st.link) { goThread(st.app, st.link, false); return; }
  const t = M.topics.find((x) => x.key === key);
  if (kind === 'discard' && !window.confirm(DISCARD_ASK(t ? t.label : key))) return;
  S.started[key] = { ...st, busy: kind };
  renderMain();
  const r = await postJson(`api/${kind}`, { key });
  const el = $('#err');
  if (r && r.ok) {
    S.started[key] = { ...st, ...(r.link ? r : {}), discard: kind === 'discard' };
    renderMain();
    if (kind === 'start') { goThread(r.app, r.link, false); return; }
    el.className = 'err info';
    el.textContent = 'Pokyn je vo vlákne témy. Vlákno ju zruší a téma zmizne z boardu.';
    el.hidden = false;
    return;
  }
  if (st) S.started[key] = st; else delete S.started[key];
  renderMain();
  postFailed(r, `Zaber tému ${key.split('/').pop()}`);
}
/** A write of the page (server.mjs postBody): its JSON answer, or null when the board did not answer. */
async function postJson(path, body) {
  try {
    const res = await fetch(api(path), { method: 'POST', headers: { 'content-type': 'application/json', 'x-board-k': BOARD.k || '' }, body: JSON.stringify(body) });
    return res.ok ? await res.json() : null;
  } catch { return null; }
}
/**
 * The order of the operator to process notes (server.mjs /api/notes, operator 2026-12-15): a new thread of the brain
 * gets it and opens; a second click opens the same thread.
 */
async function notesPost(d) {
  const key = `notes:${d.brain}/${d.channel}/${d.topic || ''}`;
  const st = S.started[key];
  if (st && st.busy) return;
  if (st && st.link) { goThread(st.app, st.link, false); return; }
  S.started[key] = { busy: 'notes' };
  renderMain();
  const r = await postJson('api/notes', { brain: d.brain, channel: d.channel, topic: d.topic || '' });
  if (r && r.ok) { S.started[key] = r; renderMain(); goThread(r.app, r.link, false); return; }
  delete S.started[key];
  renderMain();
  if (r && !r.prompt) { const el = $('#err'); el.className = 'err info'; el.textContent = r.why; el.hidden = false; return; }
  postFailed(r, '');
}
/**
 * The link of one page or record for a person without access to the board (server.mjs /api/share): the link goes to the
 * clipboard, the line at the bottom says what it does. `revoke`: the link ends.
 */
async function sharePost(d) {
  const have = d.revoke ? null : shareOf(d);
  if (d.revoke && !window.confirm('Zrušiť odkaz?\n\nKto ho má, súbor už neotvorí.')) return;
  const r = have ? { ok: true, ...have } : await postJson('api/share', d.revoke ? { revoke: d.revoke } : { page: d.page, ref: d.ref });
  if (r && r.shares) { S.shares = r.shares; renderSide(); }
  const el = $('#err');
  let text = r && r.ok ? 'Odkaz je zrušený.' : (r && r.why) || 'Board neodpovedal, skús to znova.';
  if (r && r.link) {
    let copied = false;
    try { await navigator.clipboard.writeText(r.link); copied = true; } catch { /* no clipboard: the page shows the link */ }
    text = `${copied ? 'Odkaz je skopírovaný' : 'Skopíruj odkaz'}: ${r.link} Kto ho má, uvidí iba tento súbor, do ${dayMonth(r.until)}`
      + `${r.personal ? ' Pozor: v súbore sú osobné údaje.' : ''}${r.open === false ? ' Pozor: odkaz zatiaľ pýta prihlásenie, neposielaj ho.' : ''}`;
  }
  el.className = 'err info';
  el.textContent = text;
  el.hidden = false;
}
/** A write T3 did not take: the prompt goes to the clipboard and the page says where to paste it. */
async function postFailed(r, fallback) {
  const el = $('#err');
  const prompt = (r && r.prompt) || fallback;
  let copied = false;
  try { await navigator.clipboard.writeText(prompt); copied = true; } catch { /* no clipboard: the page shows the prompt */ }
  const where = r && r.link ? 'Otváram vlákno témy, vlož ho tam' : `V T3 otvor nové vlákno${r && r.project ? ` v projekte <b>${esc(r.project)}</b>` : ''} a vlož ho`;
  el.className = 'err info';
  el.innerHTML = `${esc((r && r.why) || 'Board s T3 nehovorí.')} ${copied ? 'Prompt je skopírovaný' : 'Skopíruj prompt'}: <code>${esc(prompt)}</code>. ${where}.`;
  el.hidden = false;
  if (r && r.link) goThread(r.app, r.link, false);
}
/** The menu of the brains under the name of the chosen one. */
const pickMenu = $('#pick-menu');
function togglePick(on = pickMenu.hidden) { pickMenu.hidden = !on; $('#pick-btn').setAttribute('aria-expanded', String(on)); }
document.addEventListener('click', (ev) => {
  if (!pickMenu.hidden && !ev.target.closest('#pick')) togglePick(false);
  const go = ev.target.closest('a[data-web]');
  if (go) { ev.preventDefault(); goThread(go.getAttribute('href'), go.dataset.web, ev.shiftKey); return; }
  if (ev.target.closest('a[href]')) return;
  const el = ev.target.closest('[data-act]');
  if (el && ACTIONS[el.dataset.act]) { ev.preventDefault(); ACTIONS[el.dataset.act](el.dataset); return; }
  if (ev.target.id === 'palette') closePalette();
  if (ev.target.id === 'help') toggleHelp(false);
  if (ev.target.closest('#err')) $('#err').hidden = true;
});
$('#open-palette').addEventListener('click', () => openPalette());
main.addEventListener('input', (ev) => { if (ev.target.id === 'kq') { S.kq = ev.target.value; $('#k-results').innerHTML = knowRows(); } });

/* ---- tooltip ---- */
const tipEl = $('#tip');
function showTip(text, ev) {
  if (!text) { tipEl.hidden = true; return; }
  const [head, ...rest] = String(text).split('\n');
  tipEl.innerHTML = `<b>${escNb(head)}</b>${rest.map((l) => `<span>${escNb(l.length > 170 ? `${l.slice(0, 169)}…` : l)}</span>`).join('<br>')}`;
  tipEl.hidden = false;
  const r = tipEl.getBoundingClientRect();
  tipEl.style.left = `${Math.max(6, Math.min(window.innerWidth - r.width - 6, ev.clientX + 14))}px`;
  tipEl.style.top = `${ev.clientY + 18 + r.height > window.innerHeight ? Math.max(6, ev.clientY - r.height - 12) : ev.clientY + 18}px`;
}
// A leaf of the brain, its line and its marks on the lobe light up together.
main.addEventListener('mouseover', (ev) => {
  const el = ev.target.closest('[data-l]');
  if (el && el.classList.contains('hot')) return;
  for (const x of main.querySelectorAll('.hot')) x.classList.remove('hot');
  if (el) for (const x of main.querySelectorAll(`[data-l="${el.dataset.l}"]`)) x.classList.add('hot');
});
document.addEventListener('mousemove', (ev) => {
  if (ev.target && ev.target.id === 'map-canvas') return;
  const el = ev.target.closest ? ev.target.closest('[data-tip]') : null;
  showTip(el ? el.dataset.tip : null, ev);
});

/* ---- palette ---- */
const palette = $('#palette'), pInput = $('#palette-input'), pList = $('#palette-list');
let pItems = [], pAt = 0;
function paletteItems(q) {
  const match = matcher(q), out = [];
  const add = (kind, mark, title, sub, run, text) => { if (!q.trim() || match(text)) out.push({ kind, mark, title, sub, run }); };
  for (const v of VIEWS) add('pohľad', icon(v.icon, 'dim'), v.label, `kláves ${v.key}`, () => setView(v.id), fold(`${v.label} pohlad`));
  for (const d of M.domains) add('brain', icon('ring', 'dim'), d.domain, `${d.counts.topics} tém${d.repos.length ? ` · ${plural(d.repos.length, 'projekt', 'projekty', 'projektov')}` : ''}`, () => { if (S.domain !== d.domain) setDomain(d.domain); }, fold(`${d.domain} brain domena ${d.name}`));
  for (const p of M.byRepo.values()) add('projekt', icon('folder', 'dim'), p.name, `${p.domain} · ${plural(p.topics.length, 'téma', 'témy', 'tém')}`, () => dive(p.key), fold(`${p.name} projekt repo ${p.domain}`));
  const topics = q.trim() ? M.topics : queueOf(M, S.domain);
  for (const t of topics) add('téma', laneIcon(t.stuck.length ? 'stuck' : t.lane), t.title ? `${t.id} · ${t.label}` : t.id, `${t.domain} · ${LANE[t.lane].short}`, () => select('topic', t.key), t.text);
  if (q.trim()) {
    for (const r of M.know) add(KTYPE[r.type].one, kindIcon(r.type), r.type === 'decision' ? `${r.id} · ${r.title}` : r.id, r.domain, () => select('rec', r.ref), r.text);
    for (const n of M.notes) add('zápisok', kindIcon('note'), n.title, `${n.domain} · ${n.channel}`, () => select('rec', n.ref), n.text);
    for (const p of M.posts) add('nástenka', icon('pin', 'dim'), p.title, `${p.domain} · ${personName(p.from)} → ${personName(p.to)}`, () => setView('posts'), fold(`${p.title} ${p.body} ${p.domain}`));
  }
  return out.slice(0, 60);
}
function renderPalette() {
  pItems = paletteItems(pInput.value);
  pAt = Math.max(0, Math.min(pAt, pItems.length - 1));
  pList.innerHTML = pItems.map((p, i) => `<button class="pi${i === pAt ? ' on' : ''}" data-i="${i}">${p.mark}<span class="t">${esc(p.title)}</span><span class="k">${esc(p.sub)} · ${esc(p.kind)}</span></button>`).join('') || empty('Nič nenájdené.');
  const on = $('.pi.on', pList);
  if (on) on.scrollIntoView({ block: 'nearest' });
}
function openPalette() { if (!M) return; palette.hidden = false; pInput.value = ''; pAt = 0; renderPalette(); pInput.focus(); }
function closePalette() { palette.hidden = true; }
function runPalette(i) { const p = pItems[i]; closePalette(); if (p) p.run(); }
pInput.addEventListener('input', () => { pAt = 0; renderPalette(); });
pList.addEventListener('click', (ev) => { const el = ev.target.closest('.pi'); if (el) runPalette(Number(el.dataset.i)); });
function toggleHelp(on) { const el = $('#help'); el.innerHTML = HELP; el.hidden = !on; }

/* ---- keys ---- */
document.addEventListener('keydown', (ev) => {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(ev.target.tagName);
  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'k') { ev.preventDefault(); openPalette(); return; }
  if (!palette.hidden) {
    if (ev.key === 'Escape') closePalette();
    else if (ev.key === 'ArrowDown') { ev.preventDefault(); pAt += 1; renderPalette(); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); pAt -= 1; renderPalette(); }
    else if (ev.key === 'Enter') { ev.preventDefault(); runPalette(pAt); }
    return;
  }
  if (ev.key === 'Escape') { if (!pickMenu.hidden) togglePick(false); else if (!$('#help').hidden) toggleHelp(false); else if (typing) ev.target.blur(); else if (S.sel && !(S.view === 'now' && S.focus === `r:${S.sel.key}`)) select(null); else goUp(); return; }
  if (typing || ev.ctrlKey || ev.metaKey || ev.altKey || !M) return;
  if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches('[role="button"], tr[data-act]')) { ev.preventDefault(); ev.target.click(); return; }
  const view = VIEWS.find((v) => v.key === ev.key);
  if (view) { setView(view.id); return; }
  if (ev.key === '/') { ev.preventDefault(); openPalette(); }
  else if (ev.key === '?') toggleHelp($('#help').hidden);
  else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') { if (stepSide(ev.key === 'ArrowLeft' ? -1 : 1)) ev.preventDefault(); }
  else if (ev.key === 'j' || ev.key === 'ArrowDown') { ev.preventDefault(); moveCursor(1); }
  else if (ev.key === 'k' || ev.key === 'ArrowUp') { ev.preventDefault(); moveCursor(-1); }
  else if (ev.key === 'o' || ev.key === 'O') openThread(ev.key === 'O');
  else if (ev.key === ']') stepDomain(1);
  else if (ev.key === '[') stepDomain(-1);
  else if (ev.key === '0') { S.domain = null; S.trail = []; writeHash(); render(); }
});

/* ---- start ---- */
window.addEventListener('error', (ev) => { const el = $('#err'); el.className = 'err'; el.textContent = `Chyba stránky: ${ev.message} (${String(ev.filename || '').split('/').pop()}:${ev.lineno})`; el.hidden = false; });
window.addEventListener('hashchange', () => { readHash(); render(); });
// The brain is drawn for the size of its stage: draw it again when the stage changes (the window, the detail panel).
new ResizeObserver(() => { if (M && S.view === 'now' && stageSize !== `${main.clientWidth}x${main.clientHeight}`) renderMain(); }).observe(main);
document.addEventListener('visibilitychange', () => {
  clearTimeout(hiddenTimer);
  // A hidden page stops the stream after a minute, so the server reads T3 and the disk only for a page somebody sees.
  if (document.hidden) hiddenTimer = setTimeout(disconnect, 60e3);
  else if (BOARD.live && !es) { connect(); loadState().catch(() => {}); }
});
// The ages on the page move with the clock.
setInterval(() => { if (!M || !palette.hidden || document.hidden) return; if (/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) { renderLive(); return; } M = buildModel(S.data, S.threads || {}, Date.now(), S.colors); render(); }, 30e3);
// The page asks for the state while somebody sees it, and its ask is what makes the server look at the brains (the
// server has no timer of its own: no page, no read; operator 2026-12-07). One ask at a time: a slow answer is not
// followed by a second ask. An unchanged state answers with no body (etag). The threads and the scan come by the
// stream; when a proxy cut the stream, the threads are asked for here.
const ASK_MS = 2000;
let asking = false, asks = 0;
setInterval(() => {
  if (!BOARD.live || document.hidden || asking) return;
  asking = true; asks += 1;
  const cut = (!es || es.readyState !== 1) && asks % 8 === 0;
  loadState().then(() => (cut ? loadThreads() : null)).catch(() => {}).then(() => { asking = false; });
}, ASK_MS);
readHash();
if (BOARD.live) {
  loadState().then(() => { connect(); }).catch((err) => { setLive('off'); $('#main').innerHTML = empty(`Board neodpovedá: ${esc(err.message)}`); connect(); });
} else {
  S.data = BOARD.state; S.threads = BOARD.threads || {}; S.colors = BOARD.colors || {}; S.scan = { scanning: false, scan: BOARD.scan || null };
  rebuild();
}
