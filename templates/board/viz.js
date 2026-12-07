// Brain board, the drawings: activity strip, radar of the open work, bars by week, treemap of the disk, map of the
// knowledge. Each one returns markup (or draws a canvas) from the model; a mark that can be opened carries data-act.
const tip = (title, ...lines) => esc([title, ...lines.filter(Boolean)].join('\n'));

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

/**
 * Radar of the open work: a ring a lane (the closer to the centre, the more the topic needs the operator), a sector a
 * project (a repo when one project is chosen), a dot a topic (its size: commits of the last 14 days).
 */
function radar(M, { domain = null, sel = null } = {}) {
  const S = 600, C = S / 2, RIM = 264;
  const rings = [{ id: 'you', r0: 60, r1: 150 }, { id: 'run', r0: 150, r1: 188 }, { id: 'wait', r0: 188, r1: 226 }, { id: 'idle', r0: 226, r1: RIM }];
  const topics = M.topics.filter((t) => (!domain || t.domain === domain) && (!t.main || t.needs));
  const sectorOf = (t) => (domain ? t.project || 'bez repa' : t.domain);
  const names = [...new Set(topics.map(sectorOf))].sort((a, b) => a.localeCompare(b));
  const total = topics.length || 1;
  // A sector is as wide as its share of the topics, never narrower than MIN_A (a project with one topic stays readable).
  const MIN_A = names.length > 1 ? Math.min(0.5, (2 * Math.PI) / names.length) : 2 * Math.PI;
  const raw = names.map((n) => Math.max(MIN_A, (topics.filter((t) => sectorOf(t) === n).length / total) * 2 * Math.PI));
  const scale = (2 * Math.PI) / (sumOf(raw) || 1);
  let a0 = -Math.PI / 2;
  const sectors = names.map((name, i) => { const s = { name, a0, a1: a0 + raw[i] * scale }; a0 = s.a1; return s; });
  const pt = (r, a) => [C + r * Math.cos(a), C + r * Math.sin(a)];
  const xy = (r, a) => pt(r, a).map((v) => v.toFixed(1)).join(' ');
  const out = [];
  out.push(`<defs><radialGradient id="rg" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="rgba(53,208,255,.16)"/><stop offset="1" stop-color="rgba(53,208,255,0)"/></radialGradient>
    <linearGradient id="sw" gradientUnits="userSpaceOnUse" x1="${C}" y1="${C}" x2="${C + RIM}" y2="${C}"><stop offset="0" stop-color="rgba(53,208,255,0)"/><stop offset="1" stop-color="rgba(53,208,255,.55)"/></linearGradient></defs>`);
  out.push(`<circle cx="${C}" cy="${C}" r="${RIM}" fill="url(#rg)"/>`);
  for (const r of rings) out.push(`<circle cx="${C}" cy="${C}" r="${r.r1}" fill="none" stroke="var(--line-2)" stroke-width="1"/>`);
  out.push(`<g class="sweep" style="transform-origin:${C}px ${C}px"><path d="M${C} ${C} L${C + RIM} ${C}" stroke="url(#sw)" stroke-width="1.5"/></g>`);
  if (sectors.length > 1) for (const s of sectors) out.push(`<path d="M${xy(60, s.a0)} L${xy(RIM + 4, s.a0)}" stroke="var(--line-2)" stroke-width="1"/>`);
  out.push(`<circle cx="${C}" cy="${C}" r="60" fill="var(--panel)" stroke="var(--${topics.some((t) => t.lane === 'you') ? 'you' : 'line-3'})" stroke-width="1.5"/>`);
  // The name of a sector follows the rim; in the lower half the arc runs the other way, so the text is never upside down.
  sectors.forEach((s, i) => {
    const one = sectors.length === 1, b0 = one ? -Math.PI * 0.8 : s.a0, b1 = one ? -Math.PI * 0.2 : s.a1, mid = (b0 + b1) / 2;
    const low = Math.sin(mid) > 0.02, r = low ? RIM + 21 : RIM + 9, big = b1 - b0 > Math.PI ? 1 : 0;
    const n = topics.filter((t) => sectorOf(t) === s.name).length, max = Math.max(3, Math.floor(((b1 - b0) * r) / 8.6) - 3);
    const label = s.name.length > max ? `${s.name.slice(0, max - 1)}…` : s.name;
    out.push(`<path id="rs${i}" fill="none" d="${low ? `M${xy(r, b1)} A${r} ${r} 0 ${big} 0 ${xy(r, b0)}` : `M${xy(r, b0)} A${r} ${r} 0 ${big} 1 ${xy(r, b1)}`}"/>`);
    out.push(`<text class="rlabel"${domain ? '' : ` data-act="domain" data-domain="${esc(s.name)}"`}><textPath href="#rs${i}" startOffset="50%" text-anchor="middle">${esc(label)} <tspan class="rcount">${n}</tspan></textPath></text>`);
  });
  for (const r of rings) out.push(`<text x="${C + 5}" y="${C - r.r1 + 12}" class="rring" fill="var(--${r.id})">${esc(LANE[r.id].short)}</text>`);
  const GAP = 23;
  for (const s of sectors) {
    for (const r of rings) {
      const cell = topics.filter((t) => sectorOf(t) === s.name && t.lane === r.id).sort((a, b) => b.at - a.at);
      if (!cell.length) continue;
      // Rows of dots from the outer edge of the ring, where an arc has the most room; a row holds what its arc fits.
      const padA = sectors.length > 1 ? Math.min(0.1, (s.a1 - s.a0) * 0.14) : 0;
      const rowsMax = Math.max(1, Math.floor((r.r1 - r.r0 - 26) / GAP) + 1);
      const rowR = (row) => (rowsMax === 1 ? (r.r0 + r.r1) / 2 : r.r1 - 14 - row * ((r.r1 - r.r0 - 28) / (rowsMax - 1)));
      const cap = (row) => Math.max(1, Math.floor(((s.a1 - s.a0 - 2 * padA) * rowR(row)) / GAP));
      let i = 0;
      for (let row = 0; row < rowsMax && i < cell.length; row++) {
        const take = row === rowsMax - 1 ? cell.length - i : Math.min(cap(row), cell.length - i);
        for (let k = 0; k < take; k++, i++) {
          const t = cell[i];
          const [x, y] = pt(rowR(row), s.a0 + padA + ((k + 0.5) / take) * (s.a1 - s.a0 - 2 * padA)).map((v) => v.toFixed(1));
          const rad = Math.min(9.5, 5.5 + Math.sqrt(t.actN) * 0.5);
          const lines = [`${t.domain} · ${t.id}`, `${LANE[t.lane].label} · ${stateLine(t, M.now)}`, t.stuck[0] ? `! ${t.stuck[0]}` : t.questions[0] ? `? ${t.questions[0]}` : t.next[0] ? `→ ${t.next[0]}` : '', `zmena pred ${ago(t.updated, M.now)}`];
          out.push(`<g class="rd" data-act="topic" data-key="${esc(t.key)}" data-tip="${tip(t.label, ...lines)}">`
            + (t.running ? `<circle cx="${x}" cy="${y}" r="${(rad + 4.5).toFixed(1)}" fill="none" stroke="var(--run)" class="rpulse"/>` : '')
            + (sel === t.key ? `<circle cx="${x}" cy="${y}" r="${(rad + 5).toFixed(1)}" fill="none" stroke="#fff" stroke-width="1.5"/>` : '')
            + `<circle cx="${x}" cy="${y}" r="${rad.toFixed(1)}" fill="var(--${t.lane})" stroke="${t.stuck.length ? 'var(--stuck)' : 'var(--bg)'}" stroke-width="${t.stuck.length ? 3 : 2}"/></g>`);
        }
      }
    }
  }
  const you = topics.filter((t) => t.lane === 'you'), items = sumOf(you.map((t) => t.needs));
  out.push(`<text x="${C}" y="${C + 10}" text-anchor="middle" class="rnum" fill="var(--${you.length ? 'you' : 'text-3'})">${you.length}</text>`);
  out.push(`<text x="${C}" y="${C + 29}" text-anchor="middle" class="rsub">${you.length === 1 ? 'téma čaká' : you.length >= 2 && you.length <= 4 ? 'témy čakajú' : 'tém čaká'}</text>`);
  out.push(`<text x="${C}" y="${C - 30}" text-anchor="middle" class="rsub">${items ? plural(items, 'položka', 'položky', 'položiek') : 'na teba'}</text>`);
  return `<svg viewBox="-2 -2 ${S + 4} ${S + 4}" role="img" aria-label="Radar otvorenej práce">${out.join('')}</svg>`;
}

/** Commits of the brains by day: a row a project, a cell a day, the darker the more commits (one hue). */
function punchcard(M, { domain = null } = {}) {
  const rows = M.domains.filter((d) => d.actN > 0 && (!domain || d.domain === domain));
  if (!rows.length) return '<div class="empty">Za 14 dní žiadny zápis do brainu.</div>';
  const days = rows[0].act.length, LW = 104, CW = 26, CH = 18, W = LW + days * CW + 46, H = rows.length * CH + 22;
  const max = Math.max(1, ...rows.flatMap((r) => r.act));
  const today = dayStart(M.now);
  const out = [];
  for (let d = 0; d < days; d++) {
    const t = today - (days - 1 - d) * DAY, wd = new Date(t).getDay();
    out.push(`<text x="${LW + d * CW + CW / 2}" y="${H - 5}" text-anchor="middle" class="axis"${wd === 0 || wd === 6 ? ' opacity=".5"' : ''}>${new Date(t).getDate()}</text>`);
  }
  rows.forEach((r, i) => {
    out.push(`<text x="0" y="${i * CH + 13}" class="axis" style="font-size:11px;fill:var(--text-2)">${esc(r.domain)}</text>`);
    r.act.forEach((v, d) => {
      const t = today - (days - 1 - d) * DAY;
      out.push(`<rect x="${LW + d * CW + 1}" y="${i * CH + 1}" width="${CW - 2}" height="${CH - 2}" rx="2" fill="${v ? 'var(--accent)' : 'var(--panel-2)'}" fill-opacity="${v ? (0.18 + 0.82 * Math.sqrt(v / max)).toFixed(2) : 1}" data-tip="${tip(r.domain, `${dayName(t, M.now)}: ${plural(v, 'zápis', 'zápisy', 'zápisov')} do brainu`)}"/>`);
    });
    out.push(`<text x="${W}" y="${i * CH + 13}" text-anchor="end" class="axis" style="fill:var(--text-2)">${r.actN}</text>`);
  });
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Zápisy do brainov za 14 dní">${out.join('')}</svg>`;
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
  const rank = { brain: 3, topic: 2 };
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
      if (n.type === 'brain' || n.type === 'topic') { ctx.lineWidth = (n.type === 'brain' ? 2 : 1.5) / k; ctx.strokeStyle = n.type === 'brain' ? col('--accent') : col('--bg'); ctx.stroke(); }
      if (n.id === selected) { ctx.lineWidth = 2 / k; ctx.strokeStyle = '#fff'; ctx.beginPath(); ctx.arc(n.x, n.y, n.r + 3 / k, 0, 2 * Math.PI); ctx.stroke(); }
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = 'center';
    for (const n of nodes) {
      const show = n.type === 'brain' || n === focus || (around && around.has(n) && around.size < 40) || n.type === 'topic' || k > 2.4;
      if (!show) continue;
      const fs = (n.type === 'brain' ? 13 : 11) / k;
      ctx.font = `${n.type === 'brain' ? '600 ' : ''}${fs}px ${col('--mono')}`;
      const label = n.label.length > 34 ? `${n.label.slice(0, 33)}…` : n.label;
      ctx.lineWidth = 3 / k; ctx.strokeStyle = col('--bg'); ctx.strokeText(label, n.x, n.y + n.r + fs + 1 / k);
      ctx.fillStyle = n.type === 'brain' || n === focus ? col('--text') : col('--text-2');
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
