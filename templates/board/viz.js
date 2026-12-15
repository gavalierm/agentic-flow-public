// Brain board, the drawings: activity strip, the brain of areas, bars by week, treemap of the disk, map of the
// knowledge. Each one returns markup (or draws a canvas) from the model; a mark that can be opened carries data-act.
const tip = (title, ...lines) => esc([title, ...lines.filter(Boolean)].join('\n'));

/* ---- icons ---- */
// A state or a kind is an icon, never a dot of a colour alone (operator 2026-12-08: "a dot as a state is a UX
// anti-pattern, every mark must be an icon one knows"). One set on one grid (16 × 16) with one line; the colour is the
// text colour of the place. A part with class `f` is filled.
const ICONS = {
  // lanes: waits for the operator, runs, waits for an event, done, stuck
  bell: '<path d="M8 2.2a3.8 3.8 0 0 0-3.8 3.8v2.7L2.8 11.2h10.4L11.8 8.7V6A3.8 3.8 0 0 0 8 2.2z"/><path d="M6.6 13.3a1.5 1.5 0 0 0 2.8 0"/>',
  play: '<path class="f" d="M5 3.2v9.6a.6.6 0 0 0 .9.5l7.6-4.8a.6.6 0 0 0 0-1L5.9 2.7a.6.6 0 0 0-.9.5z"/>',
  clock: '<circle cx="8" cy="8" r="5.8"/><path d="M8 4.8V8l2.2 1.5"/>',
  check: '<circle cx="8" cy="8" r="5.8"/><path d="M5.4 8.2l1.8 1.8 3.4-3.8"/>',
  alert: '<path d="M8 2.4l6 10.6H2z"/><path d="M8 6.4v3M8 11.2v.1"/>',
  // kinds of the knowledge: a decision (a signpost), the memory (a chip), a skill (a bolt), a note (a sheet)
  decision: '<path d="M8 2v12"/><path d="M8 3.2h4.2l1.6 1.7-1.6 1.7H8z"/><path d="M8 8.2H3.8L2.2 9.9l1.6 1.7H8z"/>',
  memory: '<rect x="4.2" y="4.2" width="7.6" height="7.6" rx="1.2"/><path d="M6.4 2v2.2M9.6 2v2.2M6.4 11.8V14M9.6 11.8V14M2 6.4h2.2M2 9.6h2.2M11.8 6.4H14M11.8 9.6H14"/>',
  skill: '<path d="M9.2 1.8L3.6 9h3.6l-.9 5.2L12.4 7H8.6z"/>',
  note: '<path d="M3.2 2.4h6.4l3.2 3.2v8H3.2z"/><path d="M9.6 2.4v3.2h3.2M5.6 8.6h4.8M5.6 11h3.2"/>',
  // a post of the nástenka (a pin)
  pin: '<path d="M5.8 2.2h4.4l-.7 3.9 2.6 2.7H3.9l2.6-2.7z"/><path d="M8 8.8V14"/>',
  // what a topic holds: a question, a task, the next step, its thread
  question: '<circle cx="8" cy="8" r="5.8"/><path d="M6.3 6.4a1.8 1.8 0 1 1 2.6 1.6c-.6.3-.9.7-.9 1.3M8 11.3v.1"/>',
  task: '<rect x="2.8" y="2.8" width="10.4" height="10.4" rx="2"/><path d="M5.4 8.2l1.8 1.8 3.4-3.8"/>',
  next: '<path d="M2.8 8h10.4M9.2 4l4 4-4 4"/>',
  plus: '<path d="M8 3v10M3 8h10"/>',
  chat: '<path d="M2.6 4.2a1.6 1.6 0 0 1 1.6-1.6h7.6a1.6 1.6 0 0 1 1.6 1.6v5a1.6 1.6 0 0 1-1.6 1.6H7.4l-2.8 2.6v-2.6h-.4a1.6 1.6 0 0 1-1.6-1.6z"/>',
  // things: a text, a list, a topic, a project, an author
  doc: '<rect x="3.2" y="2.2" width="9.6" height="11.6" rx="1.4"/><path d="M5.6 5.6h4.8M5.6 8h4.8M5.6 10.4h2.8"/>',
  list: '<path d="M5.8 4h7.4M5.8 8h7.4M5.8 12h7.4M2.8 4h.1M2.8 8h.1M2.8 12h.1"/>',
  hash: '<path d="M6.2 2.4L4.8 13.6M11.2 2.4L9.8 13.6M2.8 5.8h11M2.2 10.2h11"/>',
  folder: '<path d="M2.2 4.6a1.2 1.2 0 0 1 1.2-1.2h3l1.4 1.6h4.8a1.2 1.2 0 0 1 1.2 1.2v5.4a1.2 1.2 0 0 1-1.2 1.2H3.4a1.2 1.2 0 0 1-1.2-1.2z"/>',
  person: '<circle cx="8" cy="5.2" r="2.6"/><path d="M2.8 13.6a5.2 5.2 0 0 1 10.4 0"/>',
  machine: '<rect x="2" y="2.8" width="12" height="8.2" rx="1.2"/><path d="M5.6 13.6h4.8M8 11v2.6"/>',
  // views: the brain, the knowledge, the map, the disk, the events
  ring: '<circle cx="8" cy="8" r="5.6"/><circle class="f" cx="8" cy="8" r="1.9"/>',
  book: '<path d="M3.4 12.4V4a1.8 1.8 0 0 1 1.8-1.8h7.6v8.6H5a1.6 1.6 0 0 0 0 3.2h7.8"/>',
  graph: '<circle cx="4" cy="4.4" r="1.8"/><circle cx="12" cy="6" r="1.8"/><circle cx="6.4" cy="12" r="1.8"/><path d="M5.7 4.8l4.5.9M10.8 7.3L7.6 10.7M4.6 6.1l1.2 4.2"/>',
  disk: '<ellipse cx="8" cy="4.4" rx="5" ry="2.2"/><path d="M3 4.4v7.2c0 1.2 2.2 2.2 5 2.2s5-1 5-2.2V4.4M3 8c0 1.2 2.2 2.2 5 2.2s5-1 5-2.2"/>',
  pulse: '<path d="M1.8 8.4h2.8l1.8-4.6 3 8.6 1.9-4h2.9"/>',
  // classes of the disk scan: can go, waits for a decision, in use, to keep, the overhead
  trash: '<path d="M2.8 4.4h10.4M6.2 4.4V2.8h3.6v1.6M4.2 4.4l.7 8.4a1 1 0 0 0 1 .9h4.2a1 1 0 0 0 1-.9l.7-8.4"/>',
  funnel: '<path d="M2.4 3h11.2L9.4 8.4v4.2l-2.8 1.2V8.4z"/>',
  pen: '<path d="M2.6 13.4l.6-3 7.4-7.4 2.4 2.4-7.4 7.4zM9.4 4.2l2.4 2.4"/>',
  shield: '<path d="M8 2l5 1.8v4c0 3-2.1 5.2-5 6.2-2.9-1-5-3.2-5-6.2v-4z"/>',
  gear: '<circle cx="8" cy="8" r="4.2"/><circle cx="8" cy="8" r="1.5"/><path d="M8 1.6v2.2M8 12.2v2.2M1.6 8h2.2M12.2 8h2.2M3.5 3.5L5 5M11 11l1.5 1.5M3.5 12.5L5 11M11 5l1.5-1.5"/>',
  // the link to the server
  signal: '<circle class="f" cx="8" cy="8" r="1.6"/><path d="M4.9 11.1a4.4 4.4 0 0 1 0-6.2M11.1 4.9a4.4 4.4 0 0 1 0 6.2M2.9 13.1a7.2 7.2 0 0 1 0-10.2M13.1 2.9a7.2 7.2 0 0 1 0 10.2"/>',
  offline: '<circle class="f" cx="8" cy="8" r="1.6"/><path d="M4.9 11.1a4.4 4.4 0 0 1 0-6.2M11.1 4.9a4.4 4.4 0 0 1 0 6.2M2.4 2.4l11.2 11.2"/>',
};
/** An icon of the set: `cls` gives its colour (b-<lane>, k-<kind>, s-<class of the scan>), `title` the text under the pointer. */
const icon = (name, cls = '', title = '') => `<svg class="ic${cls ? ` ${cls}` : ''}" viewBox="0 0 16 16"${title ? '' : ' aria-hidden="true"'}>${title ? `<title>${esc(title)}</title>` : ''}${ICONS[name] || ICONS.next}</svg>`;
const laneIcon = (lane, title = '') => icon(LANE_ICON[lane], `b-${lane}`, title);
const kindIcon = (type, title = '') => icon(KIND_ICON[type] || 'doc', `k-${type}`, title);

/** Activity strip: one bar a day, today last. */
function spark(arr, { w = 70, h = 14, color = 'var(--accent)' } = {}) {
  const a = arr && arr.length ? arr : [];
  if (!a.length) return `<svg class="spark" width="${w}" height="${h}" aria-hidden="true"></svg>`;
  const max = Math.max(1, ...a), bw = w / a.length;
  const bars = a.map((v, i) => {
    const bh = v ? Math.max(2, Math.round((v / max) * h)) : 1;
    return `<rect x="${(i * bw + 0.5).toFixed(1)}" y="${h - bh}" width="${Math.max(1, bw - 1.5).toFixed(1)}" height="${bh}" rx="1" fill="${v ? color : 'var(--line-2)'}"/>`;
  }).join('');
  return `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true">${bars}</svg>`;
}

/* ---- brain: areas joined by curved arrows (the home view) ---- */
const f1 = (v) => Math.round(v * 10) / 10;
/**
 * A curved arrow from the rim of circle `a` to the rim of circle `b` ({ x, y, r }): the path, the place of its head and
 * `at(t)`, the point of the curve at t (0 to 1).
 */
function curve(a, b, bend) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const mx = (a.x + b.x) / 2 - dy * bend, my = (a.y + b.y) / 2 + dx * bend;
  const rim = (p) => { const vx = mx - p.x, vy = my - p.y, l = Math.hypot(vx, vy) || 1; return { x: p.x + (vx / l) * p.r, y: p.y + (vy / l) * p.r }; };
  const s = rim(a), e = rim(b);
  return {
    d: `M${f1(s.x)} ${f1(s.y)}Q${f1(mx)} ${f1(my)} ${f1(e.x)} ${f1(e.y)}`, head: `translate(${f1(e.x)} ${f1(e.y)}) rotate(${f1(Math.atan2(e.y - my, e.x - mx) * 180 / Math.PI)})`,
    at: (t) => ({ x: (1 - t) * (1 - t) * s.x + 2 * (1 - t) * t * mx + t * t * e.x, y: (1 - t) * (1 - t) * s.y + 2 * (1 - t) * t * my + t * t * e.y }),
  };
}
/** The bends an arrow of the brain may take; the one that stays the farthest from the other areas wins. */
const BENDS = [.14, -.14, .06, -.06, .24, -.24, .02, -.02];
const HEAD = 'M1 0L-9 -5L-6.5 0L-9 5Z';
/**
 * One link of the brain: the line, the dots that flow along it (`flow`: 'fwd' to its end, 'rev' to its start) and the head.
 * `link` names the leaf the line belongs to (they light up together), `pend` draws a line of what is not joined yet.
 */
function linkPath(d, { color, width = 1.5, flow = null, head = null, i = 0, link = null, pend = false } = {}) {
  const of = link === null ? '' : ` data-l="${link}"`;
  if (pend) return `<path class="bp"${of} d="${d}" style="stroke:${color}"/>`;
  return `<path class="bl" pathLength="1"${of} d="${d}" style="stroke:${color};stroke-width:${width};--i:${i}"/>`
    + (flow ? `<path class="bf${flow === 'rev' ? ' rev' : ''}" d="${d}" style="stroke:${color};stroke-width:${Math.max(2, width + .5)}"/>` : '')
    + (head ? `<path class="bh" d="${HEAD}" transform="${head}" style="fill:${color}"/>` : '');
}

/** An area as an orb: its number inside, its name over it (operator 2026-12-08), under it `pips` what moves in it as icons with counts, `sub` a line of text and `note` what it holds (`icon` is before the name). */
/** Height of the lines under an orb: where an arrow down from it starts. */
/** Height of the name over an orb. */
const ORB_OVER = 32;
/** What an orb takes of the page, as boxes: the orb, its name over it and the lines under it (the width of a text from its letters). */
const orbBoxes = (o) => {
  const box = (w, y0, y1) => ({ x0: o.x - w, x1: o.x + w, y0: o.y + y0, y1: o.y + y1 });
  const under = Math.max(o.pips ? 50 : 0, (o.sub || '').length * 3.7, (o.note || '').length * 3.7);
  return [box(o.r + 6, -o.r - 6, o.r + 6), box(o.name.length * 4.3 + 8, -o.r - ORB_OVER, -o.r - 6), ...(under ? [box(under, o.r + 6, o.r + orbUnder(o))] : [])];
};
const orbUnder = (nd, sub = true) => 14 + (nd.pips ? 17 : 0) + (sub && nd.sub ? 16 : 0) + (sub && nd.note ? 16 : 0);
/**
 * The parts of a brain as a pie in the shape of a brain (operator 2026-12-08: "a number that says nothing is useless:
 * a pie, in a brain design, of all its parts"): a ring of lobes, a lobe a part ({ label, n, color }), its angle the
 * share of the part, its outer edge in folds. A part that is there is seen: it has PIE.min of the ring at least. The
 * gap between two lobes has the same width at both edges. `r` is the radius of the mark, `name` whose parts they are;
 * the middle is free for the state of the brain. A lobe says its part and share under the pointer.
 */
const PIE = { out: .88, in: .44, fold: .4, bulge: .7, min: .07 };
function brainPie(parts, r, name) {
  const list = parts.filter((p) => p.n > 0), total = sumOf(list.map((p) => p.n));
  if (!total) return '';
  const raw = list.map((p) => Math.max(PIE.min, p.n / total)), sum = sumOf(raw);
  const ro = r * PIE.out, ri = r * PIE.in, line = Math.max(.8, r * .03), gap = list.length > 1 ? Math.max(1.4, r * .05) : 0;
  const at = (rad, a) => `${f1(r + Math.cos(a) * rad)} ${f1(r + Math.sin(a) * rad)}`;
  let a = -Math.PI / 2, lobes = '';
  list.forEach((p, i) => {
    const span = (raw[i] / sum) * 2 * Math.PI, a0 = a, a1 = a + span, mid = a + span / 2;
    a = a1;
    const o0 = a0 + Math.asin(gap / ro), o1 = a1 - Math.asin(gap / ro), i0 = Math.min(mid, a0 + Math.asin(gap / ri)), i1 = Math.max(mid, a1 - Math.asin(gap / ri));
    // The outer edge: a fold a PIE.fold of the angle, each one an arc with a smaller radius than the ring, so it bulges out.
    const folds = Math.max(1, Math.round((o1 - o0) / PIE.fold)), step = (o1 - o0) / folds, rb = f1(2 * ro * Math.sin(step / 2) * PIE.bulge);
    let d = `M${at(ro, o0)}`;
    for (let j = 1; j <= folds; j++) d += `A${rb} ${rb} 0 0 1 ${at(ro, o0 + step * j)}`;
    // The inner edge in two arcs: one arc of a whole ring has no direction.
    d += `L${at(ri, i1)}A${f1(ri)} ${f1(ri)} 0 0 0 ${at(ri, (i0 + i1) / 2)}A${f1(ri)} ${f1(ri)} 0 0 0 ${at(ri, i0)}Z`;
    lobes += `<path class="pl" style="color:${p.color}" stroke-width="${f1(line)}" d="${d}" data-tip="${tip(`${name}: ${p.label.toLowerCase()}`, `${p.n} z ${total} záznamov (${Math.max(1, Math.round((p.n / total) * 100))} %)`, 'Klikni: brain')}"/>`;
  });
  return `<svg class="pie" viewBox="0 0 ${f1(r * 2)} ${f1(r * 2)}" aria-hidden="true">${lobes}<circle class="ph" cx="${f1(r)}" cy="${f1(r)}" r="${f1(ri - gap - line)}"/></svg>`;
}
/** An area of the brain: an orb with its count, or (with `parts`) the pie of its parts with `mark`, the icon of its state, in the middle. */
function orbNode(nd, x, y, r, i, sub = true) {
  const pie = nd.parts ? brainPie(nd.parts, r, nd.name) : '';
  return `<div class="bnode" style="left:${f1(x)}px;top:${f1(y)}px;--i:${i}">
      <button class="area${nd.size ? '' : ' quiet'}" style="--r:${f1(r)}px;--c:${nd.color}${nd.tint ? `;--t:${nd.tint}` : ''}${nd.up ? `;--up:${nd.up}px` : ''}" ${nd.attrs} data-tip="${nd.tip}" data-nav>${pie ? `<span class="orb lobes">${pie}${nd.mark ? icon(nd.mark) : ''}</span>` : `<span class="orb"><b>${nd.n ?? ''}</b></span>`}<b class="oname">${nd.icon ? icon(nd.icon) : ''}${esc(nd.name)}</b><span class="olabel">${nd.pips ? `<span class="pips">${nd.pips}</span>` : ''}${nd.sub && sub ? `<span style="color:${nd.subColor}">${esc(nd.sub)}</span>` : ''}${nd.note && sub ? `<span class="onote">${esc(nd.note)}</span>` : ''}</span></button></div>`;
}
/** Height of a leaf: two lines with `sub`, else `lines` lines of the text. */
const leafHeight = (l) => (l.sub ? 46 : 12 + 19 * (l.lines || 1));
/** A group of leaves under its head (a branch of a node, a lane of topics): the gap under a leaf, the height of the head and of the group. */
const LEAF_GAP = 4, HEAD_H = 28;
const groupHeight = (g) => HEAD_H + g.leaves.reduce((s, l) => s + leafHeight(l) + LEAF_GAP, 0);
/** The head of a group: `mark` its icon, its name and its count; `right` it ends at its right edge. */
const groupHead = (g, { x, y, w, mark = '', right = false }) => `<div class="bhead${right ? ' r' : ''}" style="left:${f1(x)}px;top:${f1(y)}px;width:${f1(w)}px;--c:${g.color}">${mark ? icon(mark) : ''}<b>${esc(g.label)}</b><span>${g.n ?? g.leaves.length}</span></div>`;
/** A node with its name beside it (the topics of a brain, a list as the node of its page): `mark` the inside of its orb and `name` are markup. With `attrs` it is a button. */
const headNode = ({ mark, name, sub, style, attrs = '', cls = '' }) => { const el = attrs ? 'button' : 'div'; return `<${el} class="chead${cls}" style="${style}"${attrs ? ` ${attrs}` : ''}><span class="orb">${mark}</span><span class="ct"><b>${name}</b><span>${esc(sub)}</span></span></${el}>`; };
/** A stage of the brain: the lines, and over them the nodes (`html`). */
const stage = (W, height, links, html) => ({ height, html: `<svg class="blinks" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}" aria-hidden="true">${links}</svg>${html}` });
/**
 * A leaf of the brain: an icon and a text, no box (`icon` its name in ICONS, `sub` a line under the text, `n` a count after the text, `link` the
 * line it lights up with). `box` { x, top, width, height, right }: a leaf on the left side ends at `x`, its dot last.
 */
function leafMark(l, box, color, i, W) {
  const tagName = l.tag || 'button';
  const text = l.sub ? `<span class="lb"><span class="lt">${esc(l.text)}</span><span class="ls">${esc(l.sub)}</span></span>` : `<span class="lt" style="-webkit-line-clamp:${l.lines || 1}">${escNb(l.text)}</span>`;
  return `<${tagName} class="leaf${l.sub ? ' two' : ''}${box.right ? ' r' : ''}" style="${box.right ? `right:${f1(W - box.x)}` : `left:${f1(box.x)}`}px;top:${f1(box.top)}px;max-width:${f1(box.width)}px;height:${box.height}px;--c:${l.color || color};--i:${i}${l.tint ? `;--t:${l.tint}` : ''}" ${l.attrs || ''}${l.tip ? ` data-tip="${l.tip}"` : ''}${l.link === undefined ? '' : ` data-l="${l.link}"`} data-nav>${icon(l.icon || 'next')}${text}${l.n > 1 ? `<b class="ln">${l.n}</b>` : ''}${l.meta ? `<span class="lm">${esc(l.meta)}</span>` : ''}</${tagName}>`;
}

/**
 * The whole brain: the core in the middle, an area (a project) an orb around it, a small dot a topic of the area.
 *   center { n, label, icon, color, attrs, tip }
 *   nodes  [{ id, name, pips, note, n, size, color, flow, weight, attrs, tip }]
 * An area keeps its place for good (the place comes from its position in the list), so the eye learns where it is.
 */
function brainOrbs({ W, H: pageH, center, nodes }) {
  const small = W < 620, n = nodes.length;
  const k = Math.max(.6, Math.min(1.08, Math.min(W, pageH) / 700));
  // The middle holds an icon, a number and a line of text: it is not smaller than they need.
  const rc = Math.max(46, 66 * k), maxR = 54 * k;
  // A narrow page has no room for a ring of names: the middle is on top and the areas go down under it,
  // left and right in turn (the page scrolls).
  const PITCH = 70, top = rc * 2 + 80;
  const H = small ? Math.max(pageH, top + (n - 1) * PITCH + maxR + 70) : pageH;
  const cx = W / 2, cy = small ? rc + 18 : H / 2 - 8;
  const rx = Math.max(rc + 60, W / 2 - maxR - 50), ry = Math.max(rc + 70, H / 2 - maxR - 56);
  const two = n > 6;
  const placed = nodes.map((nd, i) => {
    // `size` is the number of the records of the brain: the radius grows with its root.
    const r = nd.size ? Math.min(maxR, (24 + 2.1 * Math.sqrt(nd.size)) * k) : 21 * k;
    if (small) return { ...nd, r, x: cx + (i % 2 ? 1 : -1) * W * .24, y: top + i * PITCH };
    const a = -Math.PI / 2 + ((i + .5) / n) * 2 * Math.PI + ((hash32(nd.id) % 100) / 100 - .5) * (Math.PI / n) * .5;
    const f = two ? (i % 2 ? .64 : 1) : .88;
    return { ...nd, r, x: cx + Math.cos(a) * rx * f, y: cy + Math.sin(a) * ry * f };
  });
  let links = '', html = '';
  placed.forEach((nd, i) => {
    const { x, y, r } = nd;
    let c;
    if (small) {
      // The areas of a narrow page join one trunk under the middle: no line goes across a name.
      const sx = x + (x < cx ? r + 8 : -r - 8), ey = cy + rc + 8, jy = Math.max(ey, y - 44), into = nd.flow === 'in';
      const turn = `Q${f1(cx)} ${f1(y)} `;
      c = into ? { d: `M${f1(sx)} ${f1(y)}${turn}${f1(cx)} ${f1(jy)}L${f1(cx)} ${f1(ey)}`, head: `translate(${f1(cx)} ${f1(ey)}) rotate(-90)` }
        : { d: `M${f1(cx)} ${f1(ey)}L${f1(cx)} ${f1(jy)}${turn}${f1(sx)} ${f1(y)}`, head: `translate(${f1(sx)} ${f1(y)}) rotate(${x < cx ? 180 : 0})` };
    } else {
      // The name is over the orb and its counts under it: an arrow that goes down starts under the counts, one that goes up over the name, not across them.
      const down = cy - y > Math.abs(cx - x), up = y - cy > Math.abs(cx - x);
      const core = { x: cx, y: cy, r: rc + 6 }, orb = down ? { x, y: y + r + orbUnder(nd), r: 3 } : up ? { x, y: y - r - ORB_OVER, r: 3 } : { x, y, r: r + 8 };
      // An arrow goes around the other areas: of the bends it may take, the one the farthest from their orbs, names and counts.
      const others = placed.filter((o) => o !== nd).flatMap(orbBoxes);
      const free = (cv) => Math.min(...[.1, .2, .3, .4, .5, .6, .7, .8, .9].map((t) => { const p = cv.at(t); return Math.min(...others.map((o) => Math.hypot(Math.max(o.x0 - p.x, 0, p.x - o.x1), Math.max(o.y0 - p.y, 0, p.y - o.y1)))); }));
      c = BENDS.map((bend) => (nd.flow === 'in' ? curve(orb, core, bend) : curve(core, orb, bend))).map((cv, j) => ({ cv, score: Math.min(22, free(cv)) - j * .01 })).sort((p, q) => q.score - p.score)[0].cv;
    }
    links += linkPath(c.d, { color: nd.color, width: Math.min(4, 1.2 + (nd.weight || 0) * .35), flow: nd.flow ? 'fwd' : null, head: nd.flow ? c.head : null, i });
    html += orbNode(nd, x, y, r, i + 1, !small);
  });
  return stage(W, H, links, `<div class="bnode" style="left:${f1(cx)}px;top:${f1(cy)}px;--i:0"><button class="core" style="--r:${f1(rc)}px;--c:${center.color}" ${center.attrs} data-tip="${center.tip}">${center.icon ? icon(center.icon) : ''}<b>${center.n}</b><span>${esc(center.label)}</span></button></div>${html}`);
}

/**
 * One area of the brain opened as a tree: the area in the middle, its branches to both sides, a leaf a thing to open.
 *   center   { title, sub, icon, color, attrs, tip }
 *   branches [{ id, label, color, flow, icon (of a leaf with none), leaves: [{ text, meta, icon, color, lines, attrs, tip, tag }] }]
 * A narrow page gets one column: the area on top, the branches under it. Returns { html, height }.
 *   nav      the way through the brain as nodes in space, over the area (operator 2026-12-08: "you dive into the brain
 *            and rise; the line to the node before is seen, back is a blurred node aside"):
 *            { ups: [{ label, color, attrs, tip }] the nodes of the path, the nearest first: each one farther, smaller
 *              and more blurred, and the line from the nearest into the area is the way the page came;
 *              prev, next: { label, attrs, tip } the nodes beside the area under the same node; pos: '3 / 29' }
 */
const TREE = { narrowW: 820, core: 216, hub: 58, twig: 34, leafMax: 420, navH: 64, up: [15, 10, 7] };
/** A node of the way through the tree: `side` has its name under it, a node of the path beside it. `d` is how far it is. */
const ghostNode = (g, { x, y, r, d = 0, side = '', pos = '', i = 0, tight = false, cls = '' }) => `<button class="ghost${side ? ` side ${side}` : ''}${tight ? ' tight' : ''}${x === undefined ? ' inline' : ''}${cls}" style="${x === undefined ? '' : `left:${f1(x)}px;top:${f1(y)}px;`}--r:${r}px;--d:${d};--c:${g.color || 'var(--text-3)'};--i:${i}" ${g.attrs} data-tip="${g.tip || ''}"><i></i><span class="gl"><b>${esc(side === 'prev' ? `‹ ${g.label}` : side === 'next' ? `${g.label} ›` : g.label)}</b>${pos ? `<span>${esc(pos)}</span>` : ''}</span></button>`;
/** Width of a leaf of the tree on a page `W` wide, and about how many letters one line of it holds. */
const leafWidth = (W) => (W < TREE.narrowW ? W - 26 - 30 - 8 : Math.min(TREE.leafMax, W / 2 - TREE.core / 2 - TREE.hub - TREE.twig - 10));
const leafChars = (W, meta = 0) => Math.max(16, Math.floor((leafWidth(W) - 46 - meta) / 6.9));
function brainTree({ W, H, center, branches, nav = null }) {
  const narrow = W < TREE.narrowW;
  const GROUP = 26, CW = narrow ? W - 8 : TREE.core, CH = narrow ? 76 : 144;
  // The branches go to the two sides in their order, each to the shorter side: the first one (the most urgent) is top right.
  const sides = narrow ? [branches, []] : [[], []];
  const high = [0, 0];
  if (!narrow) for (const b of branches) { const s = high[0] <= high[1] ? 0 : 1; sides[s].push(b); high[s] += groupHeight(b) + GROUP; }
  else high[0] = branches.reduce((s, b) => s + groupHeight(b) + GROUP, 0);
  // A narrow page keeps a row over the area for the nodes of the way.
  const way = nav && nav.ups.length ? nav : null, y0 = narrow && way ? TREE.navH : 0;
  const height = Math.max(H, (narrow ? CH + 40 + y0 : 0) + Math.max(high[0], high[1]) + 30);
  const cx = narrow ? 4 + CW / 2 : W / 2, cy = narrow ? 8 + y0 + CH / 2 : height / 2;
  const HUB = narrow ? 0 : TREE.hub, TWIG = narrow ? 30 : TREE.twig;
  const lw = leafWidth(W);
  let links = '', html = '', i = 0;
  sides.forEach((list, side) => {
    const dir = side === 0 ? 1 : -1;
    const hx = narrow ? 26 : cx + dir * (CW / 2 + HUB);
    const lx = narrow ? hx + TWIG : hx + dir * TWIG;
    let y = narrow ? CH + 36 + y0 : Math.max(14, cy - (high[side] - GROUP) / 2);
    for (const b of list) {
      const top = y;
      y += HEAD_H;
      const rows = b.leaves.map((l) => { const at = y; y += leafHeight(l) + LEAF_GAP; return { l, y: at, h: leafHeight(l) }; });
      const hy = narrow ? top + HEAD_H / 2 : rows.length ? (rows[0].y + rows[rows.length - 1].y + rows[rows.length - 1].h) / 2 : top + HEAD_H / 2;
      const sx = narrow ? hx : cx + dir * (CW / 2 - 2), sy = narrow ? 8 + y0 + CH : cy;
      const trunk = narrow ? `M${hx} ${sy}L${hx} ${f1(hy)}` : `M${f1(sx)} ${f1(sy)}C${f1(sx + dir * HUB * .55)} ${f1(sy)} ${f1(hx - dir * HUB * .55)} ${f1(hy)} ${f1(hx)} ${f1(hy)}`;
      links += linkPath(trunk, { color: b.color, width: 2, flow: b.flow === 'in' ? 'rev' : b.flow === 'out' ? 'fwd' : null, i: i++ });
      for (const r of rows) {
        const ly = r.y + r.h / 2;
        links += linkPath(narrow ? `M${hx} ${f1(hy)}C${hx} ${f1(ly)} ${hx + 6} ${f1(ly)} ${lx} ${f1(ly)}` : `M${f1(hx)} ${f1(hy)}C${f1(hx + dir * TWIG * .6)} ${f1(hy)} ${f1(lx - dir * TWIG * .6)} ${f1(ly)} ${f1(lx)} ${f1(ly)}`, { color: b.color, width: 1.2, i: i++ });
        html += leafMark({ ...r.l, icon: r.l.icon || b.icon }, { x: lx, top: r.y, width: lw, height: r.h, right: dir < 0 }, b.color, i, W);
      }
      html += `<div class="bhub" style="left:${f1(hx)}px;top:${f1(hy)}px;--c:${b.color}"></div>${groupHead(b, { x: dir > 0 ? lx : lx - lw, y: top, w: lw, mark: b.icon, right: dir < 0 })}`;
      y += GROUP;
    }
  });
  if (way) {
    // The node the page came from is over the area, a little aside; the nodes before it go on up and away, the nodes
    // beside the area hang on it. The free column over the area holds them: the branches are at its two sides.
    const top = cy - CH / 2, faint = (c, p) => `color-mix(in srgb, ${c} ${p}%, transparent)`;
    const col = (g) => g.color || 'var(--text-3)';
    const ups = narrow ? [{ x: 22, y: 24 }] : [{ x: cx - 40, y: top - 100 }, { x: cx - 96, y: top - 152 }, { x: cx - 138, y: top - 196 }].filter((p, d) => p.y - TREE.up[d] >= 12);
    const p1 = ups[0], r1 = TREE.up[0];
    way.ups.slice(0, ups.length).forEach((g, d) => {
      const p = ups[d], r = TREE.up[d];
      if (d) { const q = ups[d - 1]; links += linkPath(`M${f1(p.x)} ${f1(p.y)}C${f1(p.x)} ${f1(q.y - 12)} ${f1(q.x - 20)} ${f1(q.y)} ${f1(q.x)} ${f1(q.y)}`, { color: faint(col(g), 46 - d * 10), width: 1.4, i: i++ }); }
      html += ghostNode(g, { x: p.x, y: p.y, r, d: d + 1, pos: d ? '' : way.pos, i: i++, tight: narrow });
    });
    // The way the page came: from the node before into the area.
    links += linkPath(narrow ? `M${p1.x} ${p1.y}L${p1.x} ${f1(top)}` : `M${f1(p1.x)} ${f1(p1.y)}C${f1(p1.x)} ${f1(p1.y + 62)} ${f1(cx)} ${f1(top - 58)} ${f1(cx)} ${f1(top + 2)}`, { color: col(way.ups[0]), width: 2.2, flow: 'fwd', i: i++ });
    const sides = narrow ? { prev: { x: W - 112, y: 20 }, next: { x: W - 42, y: 20 } } : { prev: { x: cx - 122, y: top - 46 }, next: { x: cx + 116, y: top - 54 } };
    for (const k of ['prev', 'next']) {
      const g = way[k], p = sides[k];
      if (!g) continue;
      if (!narrow) links += linkPath(`M${f1(p1.x)} ${f1(p1.y)}C${f1(p1.x + (p.x - p1.x) * .2)} ${f1(p.y)} ${f1(p1.x + (p.x - p1.x) * .7)} ${f1(p.y - 8)} ${f1(p.x)} ${f1(p.y)}`, { color: faint(center.color, 38), width: 1.2, i: i++ });
      html += ghostNode({ ...g, color: center.color }, { x: p.x, y: p.y, r: narrow ? 6 : 7, d: 1, side: k, i: i++, tight: narrow });
    }
  }
  const core = `<div class="bnode" style="left:${f1(cx)}px;top:${f1(cy)}px;--i:0"><button class="tcore${narrow ? ' flat' : ''}" style="width:${CW}px;height:${CH}px;--c:${center.color}" ${center.attrs || ''}${center.tip ? ` data-tip="${center.tip}"` : ''}>${center.icon ? icon(center.icon) : ''}<b>${escNb(center.title)}</b>${center.sub ? `<span>${escNb(center.sub)}</span>` : ''}</button></div>`;
  return stage(W, height, links, core + html);
}

/**
 * A project: the lobes of its knowledge (an orb a kind, as large as it holds) and beside them the work in motion, a leaf
 * a topic. A leaf is joined to the lobe it feeds (the first lobe): a full dot inside the rim is what the topic already
 * put there, a hollow ring outside the rim is what waits for the operator before it gets in.
 *   lobes  [{ id, n, size, name, sub, subColor, color, attrs, tip, sats }]
 *   groups [{ id, label, n, color, leaves: [{ ...leaf, have, pend, haveTip, pendTip }] }]
 *   head   { n, name, sub, color, attrs, tip }  the orb over the leaves: what they are
 *   quiet  [{ text, attrs, tip }]  what the page only names; `calm` the text of a project with nothing in motion
 *   side   groups of what the brain is made of (its projects, its disk): a column of their own on the left of a wide
 *          page, else under the leaves of the work
 *   cap    { label, n, attrs, tip }  the name of the lobes as a whole, over them
 *   nav    the way to this page (see brainTree): the node before is over the lobes, joined to the nearest one
 * A narrow page gets the lobes in a row and the leaves under them, without the lines. Returns { html, height }.
 */
const LOBE = { pad: 30, at: [0, -140, 130, 180, 90, -90], ring: 15, name: 20, nameR: 50, sub: 18, subR: 40, cap: 26, nav: 46, sideW: 370, threeW: 1080 };
function brainLobes({ W, H, lobes, groups, head, quiet = [], calm = '', side = [], cap = null, nav = null }) {
  const narrow = W < TREE.narrowW, three = side.length > 0 && W >= LOBE.threeW;
  const up = nav && nav.ups.length ? nav.ups[0] : null, navH = up ? LOBE.nav : 0;
  const GROUP = 20, TOP_H = 74, capH = cap ? LOBE.cap : 0;
  const groupH = (g) => groupHeight(g) + GROUP;
  const lw = narrow ? W - 8 : Math.max(250, Math.min(460, W * .32));
  const sw = three ? Math.max(220, Math.min(300, W * .2)) : 0, sideH = three ? sumOf(side.map(groupH)) - GROUP : 0;
  const colH = sumOf((three ? groups : [...groups, ...side]).map(groupH)) + (groups.length ? 0 : 44) + (quiet.length ? 30 : 0) + TOP_H;
  const nmax = Math.max(1, ...lobes.map((l) => l.size));
  const part = (l) => (l.size ? Math.max(.36, Math.sqrt(l.size / nmax)) : .28);
  // The first lobe has a ring of what waits for the operator around it: its name is over the ring.
  if (!narrow && lobes.length && groups.some((g) => g.leaves.some((l) => l.pend))) lobes = [{ ...lobes[0], up: LOBE.ring }, ...lobes.slice(1)];
  let placed, x0 = 4, top, height, capAt = { x: 4, y: navH }, upAt = { x: 22, y: 22 }, sideAt = null;
  if (narrow) {
    const R = Math.min(50, W / (lobes.length * 2.5));
    placed = lobes.map((l, j) => ({ ...l, r: R * part(l), x: (W / lobes.length) * (j + .5), y: 20 + navH + capH + R }));
    top = 2 * R + 20 + navH + capH + 64; height = top + colH + 20;
  } else {
    height = Math.max(H, colH + 30, sideH + 30); top = Math.max(14, (height - colH) / 2); x0 = W - lw - 8;
    // The lobes have the zone between the column of the side groups and the leaves of the work.
    const left = three ? sw + 16 : 0, xr = x0 - Math.max(80, Math.min(140, W * .08)), zw = xr - 12 - left;
    // The first lobe faces the leaves; the others go around it to fixed sides and move out until they are free.
    const lay = (R) => {
      const out = [];
      lobes.forEach((l, j) => {
        const r = R * part(l), a = LOBE.at[j % LOBE.at.length] * Math.PI / 180;
        let d = j ? out[0].r + r + LOBE.pad : 0, p;
        // A lobe is free when it is off the other orbs and its orb and theirs are off the texts of the other (a name is
        // over its orb, a line of text under it).
        const texts = (q) => [{ y: q.y - q.r - LOBE.name, r: LOBE.nameR }, ...(q.sub ? [{ y: q.y + q.r + LOBE.sub, r: LOBE.subR }] : [])];
        const off = (orb, q) => texts(q).some((t) => Math.hypot(orb.x - q.x, orb.y - t.y) < orb.r + t.r);
        const hit = (o) => Math.hypot(p.x - o.x, p.y - o.y) < o.r + r + LOBE.pad || off(p, o) || off(o, p);
        do { p = { ...l, r, x: Math.cos(a) * d, y: Math.sin(a) * d }; d += 12; } while (out.some(hit));
        out.push(p);
      });
      const box = { x1: Math.min(...out.map((p) => p.x - p.r)) - 8, x2: Math.max(...out.map((p) => p.x + p.r)) + LOBE.ring + 12, y1: Math.min(...out.map((p) => p.y - p.r)) - ORB_OVER - capH - navH, y2: Math.max(...out.map((p) => p.y + p.r)) + 34 };
      return { out, box, w: box.x2 - box.x1, h: box.y2 - box.y1 };
    };
    let R = 128, L = lay(R);
    for (let k = 0; k < 3 && (L.w > zw || L.h > height - 8); k++) { R = Math.max(30, R * Math.min(zw / L.w, (height - 8) / L.h) * .97); L = lay(R); }
    // The lobes sit in the middle of their zone, yet not far from the leaves they are joined to.
    const dx = Math.max(12 + left + (zw - L.w) / 2, xr - 170 - L.w) - L.box.x1, dy = (height - L.h) / 2 - L.box.y1;
    placed = L.out.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy }));
    // The node before is over the name of the lobes; the name moves aside, so the line of the way passes it.
    capAt = { x: L.box.x1 + dx + 2 + (up ? 34 : 0), y: L.box.y1 + dy + navH };
    upAt = { x: L.box.x1 + dx + 17, y: L.box.y1 + dy + 20 };
    // The brains beside this one are in the row of the node before, when the lobes are wide enough to hold them.
    if (L.w >= LOBE.sideW) sideAt = { prev: { x: upAt.x + 150, y: upAt.y - 6 }, next: { x: upAt.x + 284, y: upAt.y - 6 } };
  }
  let links = '', marks = '', i = 0, y = top + TOP_H;
  if (up && !narrow) {
    // The way goes into the nearest lobe: a line to the nearest rim meets no other lobe.
    const near = placed.reduce((a, p) => (Math.hypot(p.x - upAt.x, p.y - upAt.y) - p.r < Math.hypot(a.x - upAt.x, a.y - upAt.y) - a.r ? p : a));
    const far = Math.hypot(near.x - upAt.x, near.y - upAt.y), ux = (upAt.x - near.x) / far, uy = (upAt.y - near.y) / far;
    const e = { x: near.x + ux * (near.r + 3), y: near.y + uy * (near.r + 3) }, len = far - near.r;
    links += linkPath(`M${f1(upAt.x)} ${f1(upAt.y)}C${f1(upAt.x)} ${f1(upAt.y + Math.min(48, len * .4))} ${f1(e.x + ux * len * .3)} ${f1(e.y + uy * len * .3)} ${f1(e.x)} ${f1(e.y)}`, { color: up.color || 'var(--text-3)', width: 2.2, flow: 'fwd', i: 0 });
  }
  let html = headNode({ mark: `<b>${head.n}</b>`, name: esc(head.name), sub: head.sub, style: `left:${f1(x0)}px;top:${f1(top)}px;max-width:${f1(lw)}px;--c:${head.color};--r:26px`, attrs: `${head.attrs} data-tip="${head.tip}" data-nav` });
  if (up) html += ghostNode(up, { x: upAt.x, y: upAt.y, r: TREE.up[0], d: 1, pos: sideAt ? nav.pos : '', tight: narrow });
  if (up && sideAt) for (const k of ['prev', 'next']) if (nav[k]) html += ghostNode({ ...nav[k], color: 'var(--accent)' }, { x: sideAt[k].x, y: sideAt[k].y, r: 7, d: 1, side: k });
  if (cap) html += `<button class="bhead bcap" style="left:${f1(capAt.x)}px;top:${f1(capAt.y)}px;--c:${cap.color || 'var(--text-2)'}" ${cap.attrs} data-tip="${cap.tip}"><b>${esc(cap.label)}</b><span>${esc(cap.n)}</span></button>`;
  const joined = [];
  /** A group at `x`, `w` wide, from `y` down; a leaf of the work (`join`) is joined to the first lobe. */
  const group = (g, x, w, join) => {
    html += groupHead(g, { x, y, w, mark: g.hicon });
    y += HEAD_H;
    for (const l of g.leaves) {
      const h = leafHeight(l), link = join && (l.have || l.pend) ? joined.length : undefined;
      if (link !== undefined) joined.push({ l, x: x + 1, y: y + (l.sub ? 14 : h / 2), color: l.color || g.color });
      html += leafMark({ ...l, icon: l.icon || g.icon, link: narrow ? undefined : link }, { x, top: y, width: w, height: h }, g.color, ++i, W);
      y += h + LEAF_GAP;
    }
    y += GROUP;
  };
  for (const g of groups) group(g, x0, lw, true);
  if (!groups.length) { html += `<div class="bcalm" style="left:${f1(x0)}px;top:${f1(y)}px;width:${f1(lw)}px">${esc(calm)}</div>`; y += 44; }
  if (quiet.length) { html += `<div class="bquiet" style="left:${f1(x0)}px;top:${f1(y)}px;width:${f1(lw)}px">${quiet.map((q) => `<button ${q.attrs}${q.tip ? ` data-tip="${q.tip}"` : ''}>${esc(q.text)}</button>`).join('')}</div>`; y += 30; }
  if (three) y = Math.max(14, (height - sideH) / 2);
  for (const g of side) group(g, three ? 4 : x0, three ? sw : lw, false);
  if (!narrow && joined.length) {
    // The leaves keep their order around the rim, so their lines do not cross.
    const lobe = placed[0], m = joined.length, step = Math.min(.3, 2.1 / m);
    const a0 = Math.max(-.5, Math.min(.5, Math.atan2(joined.reduce((s, j) => s + j.y, 0) / m - lobe.y, x0 - lobe.x)));
    if (joined.some((j) => j.l.pend)) links += `<circle class="borbit" cx="${f1(lobe.x)}" cy="${f1(lobe.y)}" r="${f1(lobe.r + LOBE.ring)}"/>`;
    joined.forEach((j, k) => {
      const a = a0 + (k - (m - 1) / 2) * step, cos = Math.cos(a), sin = Math.sin(a);
      const at = (r) => ({ x: lobe.x + cos * r, y: lobe.y + sin * r });
      const e = at(lobe.r + (j.l.pend ? LOBE.ring : 3)), far = (j.x - e.x) * .45;
      links += linkPath(`M${f1(j.x)} ${f1(j.y)}C${f1(j.x - far)} ${f1(j.y)} ${f1(e.x + cos * far)} ${f1(e.y + sin * far)} ${f1(e.x)} ${f1(e.y)}`, { color: j.l.pend ? 'var(--you)' : j.color, width: 1.3, i: k, link: k, pend: !!j.l.pend });
      if (j.l.have) { const p = at(lobe.r - 11); marks += `<button class="kin" style="left:${f1(p.x)}px;top:${f1(p.y)}px;--c:${j.color}" ${j.l.attrs} data-l="${k}" data-tip="${j.l.haveTip}" aria-label="${j.l.haveTip}">${icon('decision')}</button>`; }
      if (j.l.pend) marks += `<button class="pend" style="left:${f1(e.x)}px;top:${f1(e.y)}px" ${j.l.attrs} data-l="${k}" data-tip="${j.l.pendTip}" aria-label="${j.l.pendTip}">${icon('question')}</button>`;
    });
  }
  return stage(W, height, links, placed.map((p, j) => orbNode(p, p.x, p.y, p.r, j, !narrow)).join('') + marks + html);
}

/** Commits of the brains by day: a row a project, a cell a day, the darker the more commits (one hue). */
function punchcard(M, { domain = null } = {}) {
  const rows = M.domains.filter((d) => d.actN > 0 && (!domain || d.domain === domain));
  if (!rows.length) return empty('Za 14 dní žiadny zápis do brainu.');
  const days = rows[0].act.length, max = Math.max(1, ...rows.flatMap((r) => r.act)), today = dayStart(M.now);
  const at = (d) => today - (days - 1 - d) * DAY;
  // A grid of the page, not a drawing: the cells take the width of the panel and the text keeps its size.
  const body = rows.map((r) => `<span class="pn" title="${esc(r.domain)}">${esc(r.domain)}</span>${r.act.map((v, d) => `<i style="--v:${v ? Math.round(18 + 82 * Math.sqrt(v / max)) : 0}%" data-tip="${tip(r.domain, `${dayName(at(d), M.now)}: ${plural(v, 'zápis', 'zápisy', 'zápisov')} do brainu`)}"></i>`).join('')}<span class="num">${r.actN}</span>`).join('');
  const foot = rows[0].act.map((_, d) => { const wd = new Date(at(d)).getDay(); return `<span class="pd${wd === 0 || wd === 6 ? ' off' : ''}">${new Date(at(d)).getDate()}</span>`; }).join('');
  return `<div class="punch" style="--days:${days}" role="img" aria-label="Zápisy do brainov za 14 dní">${body}<span></span>${foot}</div>`;
}

/** Bars by week: series [{ name, color, values }], grouped side by side or stacked. Hover names the bar. */
function weekBars({ weeks, series, stacked = false, h = 112 }) {
  const W = 300, PL = 24, PB = 15, PT = 6, n = weeks.length, bw = (W - PL) / n;
  const tops = weeks.map((_, i) => (stacked ? sumOf(series.map((s) => s.values[i])) : Math.max(...series.map((s) => s.values[i]))));
  const max = Math.max(1, ...tops), y = (v) => PT + (h - PT - PB) * (1 - v / max);
  const out = [`<line x1="${PL}" x2="${W}" y1="${y(0)}" y2="${y(0)}" stroke="var(--line-2)"/>`, `<line x1="${PL}" x2="${W}" y1="${y(max)}" y2="${y(max)}" stroke="var(--line)" stroke-dasharray="2 3"/>`,
    `<text x="${PL - 5}" y="${y(max) + 4}" text-anchor="end" class="axis">${max}</text>`, `<text x="${PL - 5}" y="${y(0) + 3}" text-anchor="end" class="axis">0</text>`];
  weeks.forEach((w, i) => {
    const x0 = PL + i * bw;
    if ((n - 1 - i) % (n > 8 ? 3 : 2) === 0) out.push(`<text x="${x0 + bw / 2}" y="${h - 3}" text-anchor="middle" class="axis">${dayMonth(w)}</text>`);
    let acc = 0;
    series.forEach((s, k) => {
      const v = s.values[i];
      if (!v) return;
      const inner = bw - 6, wBar = stacked ? Math.min(16, inner) : Math.min(9, inner / series.length - 1);
      const x = stacked ? x0 + (bw - wBar) / 2 : x0 + (bw - series.length * (wBar + 2)) / 2 + k * (wBar + 2);
      const yTop = y(acc + v), yBot = y(acc) - (stacked && acc ? 2 : 0);
      out.push(`<rect x="${x.toFixed(1)}" y="${yTop.toFixed(1)}" width="${wBar.toFixed(1)}" height="${Math.max(1, yBot - yTop).toFixed(1)}" rx="2" fill="${s.color}" data-tip="${tip(`týždeň od ${dayMonth(w)}`, `${s.name}: ${v}`)}"/>`);
      if (stacked) acc += v;
    });
  });
  return `<svg viewBox="0 0 ${W} ${h}" role="img">${out.join('')}</svg>`;
}
/** The last `n` weeks as their Monday starts, the current one last. */
function lastWeeks(now, n) { const w0 = weekStart(now); return Array.from({ length: n }, (_, i) => w0 - (n - 1 - i) * 7 * DAY); }
function weekCounts(times, weeks) { const out = weeks.map(() => 0); for (const t of times) { if (!t) continue; const i = weeks.indexOf(weekStart(t)); if (i !== -1) out[i] += 1; } return out; }

/** Squarified treemap: items [{ v }] (largest first) into the box; [{ item, x, y, w, h }]. */
function squarify(items, W, H) {
  const out = [];
  const total = sumOf(items.map((i) => i.v));
  if (!total) return out;
  let rest = items.map((i) => ({ i, a: (i.v / total) * W * H }));
  let x = 0, y = 0, w = W, h = H;
  const worst = (row, sum, side) => { const mx = Math.max(...row.map((r) => r.a)), mn = Math.min(...row.map((r) => r.a)); return Math.max((side * side * mx) / (sum * sum), (sum * sum) / (side * side * mn)); };
  while (rest.length) {
    const side = Math.min(w, h);
    const row = [rest[0]];
    let sum = rest[0].a, k = 1;
    while (k < rest.length && worst([...row, rest[k]], sum + rest[k].a, side) <= worst(row, sum, side)) { row.push(rest[k]); sum += rest[k].a; k += 1; }
    const thick = sum / side;
    let off = 0;
    for (const r of row) {
      const len = r.a / thick;
      out.push(w >= h ? { item: r.i, x, y: y + off, w: thick, h: len } : { item: r.i, x: x + off, y, w: len, h: thick });
      off += len;
    }
    if (w >= h) { x += thick; w -= thick; } else { y += thick; h -= thick; }
    rest = rest.slice(row.length);
  }
  return out;
}

/**
 * Map of the knowledge on a canvas: nodes pull along their links and push each other apart until the picture rests.
 * Drag moves the view, the wheel zooms, a click opens the node. Returns { destroy }.
 */
function createMap(canvas, { nodes, edges, onPick, selected = null }) {
  const ctx = canvas.getContext('2d');
  const css = getComputedStyle(document.documentElement);
  const col = (v) => css.getPropertyValue(v).trim();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const links = edges.map((e) => ({ a: byId.get(e.a), b: byId.get(e.b), len: e.len || 46 })).filter((e) => e.a && e.b);
  const near = new Map(nodes.map((n) => [n, new Set()]));
  for (const e of links) { near.get(e.a).add(e.b); near.get(e.b).add(e.a); }
  const rank = { brain: 3, repo: 2.5, topic: 2 };
  const drawn = [...nodes].sort((x, y) => (rank[x.type] || 0) - (rank[y.type] || 0));
  const hubs = nodes.filter((n) => n.type === 'brain');
  hubs.forEach((n, i) => { const a = (i / hubs.length) * 2 * Math.PI; n.x = Math.cos(a) * 330; n.y = Math.sin(a) * 330; });
  for (const n of nodes) {
    if (n.type === 'brain') continue;
    const hub = byId.get(n.hub), r = hash32(n.id);
    n.x = (hub ? hub.x : 0) + ((r % 200) - 100) * 0.9;
    n.y = (hub ? hub.y : 0) + (((r >>> 8) % 200) - 100) * 0.9;
  }
  for (const n of nodes) { n.vx = 0; n.vy = 0; }
  let k = 1, tx = 0, ty = 0, alpha = 1, raf = 0, hover = null, drag = null, moved = false, dead = false, fitted = false;
  let W = 0, H = 0;
  const size = () => { const r = canvas.getBoundingClientRect(), d = window.devicePixelRatio || 1; W = r.width; H = r.height; canvas.width = Math.round(W * d); canvas.height = Math.round(H * d); ctx.setTransform(d, 0, 0, d, 0, 0); };
  const fit = () => {
    if (!nodes.length || !W) return;
    const xs = nodes.map((n) => n.x), ys = nodes.map((n) => n.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    k = Math.min(2.2, 0.92 * Math.min(W / (x1 - x0 + 80), H / (y1 - y0 + 80)));
    tx = W / 2 - ((x0 + x1) / 2) * k; ty = H / 2 - ((y0 + y1) / 2) * k;
  };
  const step = () => {
    const N = nodes.length;
    for (let i = 0; i < N; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < N; j++) {
        const b = nodes[j];
        let dx = b.x - a.x, dy = b.y - a.y;
        let d2 = dx * dx + dy * dy;
        if (d2 > 48400) continue;
        if (d2 < 1) { dx = ((i * 7 + j) % 5) - 2 || 1; dy = ((i + j * 3) % 5) - 2 || 1; d2 = dx * dx + dy * dy; }
        const f = ((a.type === 'brain' || b.type === 'brain' ? 900 : 260) / d2) * alpha;
        a.vx -= dx * f; a.vy -= dy * f; b.vx += dx * f; b.vy += dy * f;
      }
    }
    for (const e of links) {
      const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, d = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = ((d - e.len) / d) * 0.09 * alpha;
      e.a.vx += dx * f; e.a.vy += dy * f; e.b.vx -= dx * f; e.b.vy -= dy * f;
    }
    for (const n of nodes) {
      n.vx -= n.x * 0.0016 * alpha; n.vy -= n.y * 0.0016 * alpha;
      n.vx *= 0.82; n.vy *= 0.82;
      if (n !== drag?.node) { n.x += Math.max(-30, Math.min(30, n.vx)); n.y += Math.max(-30, Math.min(30, n.vy)); }
    }
    alpha *= 0.988;
  };
  const draw = () => {
    ctx.clearRect(0, 0, W, H);
    ctx.save();
    ctx.translate(tx, ty); ctx.scale(k, k);
    const focus = hover || byId.get(selected) || null, around = focus ? near.get(focus) : null;
    ctx.lineWidth = 1 / k;
    for (const e of links) {
      const on = focus && (e.a === focus || e.b === focus);
      ctx.strokeStyle = on ? 'rgba(53,208,255,.85)' : focus ? 'rgba(90,120,150,.10)' : 'rgba(90,120,150,.28)';
      ctx.beginPath(); ctx.moveTo(e.a.x, e.a.y); ctx.lineTo(e.b.x, e.b.y); ctx.stroke();
    }
    for (const n of drawn) {
      const dim = focus && n !== focus && !around.has(n);
      ctx.globalAlpha = dim ? 0.22 : 1;
      ctx.fillStyle = n.color.startsWith('--') ? col(n.color) : n.color;
      ctx.beginPath(); ctx.arc(n.x, n.y, n.r, 0, 2 * Math.PI); ctx.fill();
      if (n.type === 'brain' || n.type === 'repo' || n.type === 'topic') { ctx.lineWidth = (n.type === 'brain' ? 2 : 1.5) / k; ctx.strokeStyle = n.type === 'topic' ? col('--bg') : n.tint || col('--accent'); ctx.stroke(); }
      if (n.id === selected) { ctx.lineWidth = 2 / k; ctx.strokeStyle = '#fff'; ctx.beginPath(); ctx.arc(n.x, n.y, n.r + 3 / k, 0, 2 * Math.PI); ctx.stroke(); }
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'center';
    for (const n of nodes) {
      const show = n.type === 'brain' || n.type === 'repo' || n === focus || (around && around.has(n) && around.size < 40) || n.type === 'topic' || k > 2.4;
      if (!show) continue;
      const fs = (n.type === 'brain' ? 13 : 11) / k;
      ctx.font = `${n.type === 'brain' || n.type === 'repo' ? '600 ' : ''}${fs}px ${col('--mono')}`;
      const label = n.label.length > 34 ? `${n.label.slice(0, 33)}…` : n.label;
      ctx.lineWidth = 3 / k; ctx.strokeStyle = col('--bg'); ctx.strokeText(label, n.x, n.y + n.r + fs + 1 / k);
      ctx.fillStyle = n.type === 'brain' || n.type === 'repo' || n === focus ? col('--text') : col('--text-2');
      ctx.fillText(label, n.x, n.y + n.r + fs + 1 / k);
    }
    ctx.restore();
  };
  const loop = () => {
    raf = 0;
    if (dead) return;
    if (alpha > 0.02) { step(); step(); if (!fitted && !moved) fit(); if (alpha <= 0.02) fitted = true; }
    draw();
    if (alpha > 0.02 || drag) raf = requestAnimationFrame(loop);
  };
  const kick = () => { if (!raf && !dead) raf = requestAnimationFrame(loop); };
  const world = (ev) => { const r = canvas.getBoundingClientRect(); return [(ev.clientX - r.left - tx) / k, (ev.clientY - r.top - ty) / k]; };
  const pick = (ev) => { const [x, y] = world(ev); let best = null, bd = Infinity; for (const n of nodes) { const d = Math.hypot(n.x - x, n.y - y) - n.r; if (d < 6 / k && d < bd) { best = n; bd = d; } } return best; };
  const onDown = (ev) => { const node = pick(ev); drag = { x: ev.clientX, y: ev.clientY, node, moved: false }; canvas.classList.add('drag'); canvas.setPointerCapture(ev.pointerId); };
  const onMove = (ev) => {
    if (drag) {
      const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
      if (drag.moved) {
        if (drag.node) { const [x, y] = world(ev); drag.node.x = x; drag.node.y = y; alpha = Math.max(alpha, 0.25); }
        else { tx += dx; ty += dy; moved = true; }
        drag.x = ev.clientX; drag.y = ev.clientY;
      }
      kick();
      return;
    }
    const n = pick(ev);
    if (n !== hover) { hover = n; canvas.style.cursor = n ? 'pointer' : ''; showTip(n ? [n.label, n.sub || ''].filter(Boolean).join('\n') : null, ev); kick(); } else if (n) showTip([n.label, n.sub || ''].filter(Boolean).join('\n'), ev);
  };
  const onUp = (ev) => { const d = drag; drag = null; canvas.classList.remove('drag'); if (d && !d.moved && d.node && d.node.pick) onPick(d.node); kick(); try { canvas.releasePointerCapture(ev.pointerId); } catch { /* released */ } };
  const onWheel = (ev) => { ev.preventDefault(); const r = canvas.getBoundingClientRect(), mx = ev.clientX - r.left, my = ev.clientY - r.top, f = Math.exp(-ev.deltaY * 0.0015), nk = Math.max(0.15, Math.min(6, k * f)); tx = mx - ((mx - tx) / k) * nk; ty = my - ((my - ty) / k) * nk; k = nk; moved = true; kick(); };
  const onLeave = () => { if (hover) { hover = null; showTip(null); kick(); } };
  canvas.addEventListener('pointerdown', onDown); canvas.addEventListener('pointermove', onMove); canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('wheel', onWheel, { passive: false }); canvas.addEventListener('pointerleave', onLeave);
  const ro = new ResizeObserver(() => { size(); if (!moved) fit(); kick(); });
  ro.observe(canvas);
  size();
  // The picture is settled before the first frame: the page shows a map, not its birth.
  for (let i = 0; i < 140; i++) step();
  fit();
  kick();
  return { destroy: () => { dead = true; cancelAnimationFrame(raf); ro.disconnect(); showTip(null); }, select: (id) => { selected = id; kick(); } };
}
