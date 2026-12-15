'use strict';
// Brain board, page helpers: escaping, time, sizes, a small Markdown reader. Every text of a brain passes esc() before
// it reaches the DOM: a note or a handover is data, never markup.
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/**
 * A name with hyphens (a key, the name of a skill or of a topic, a date) stays in one piece: a line breaks between
 * words, never at a hyphen (operator 2026-12-08). The hyphen stays a hyphen, so a copied name is the name. An address
 * and a path may break (a long one would lose its end). nbWords takes escaped text without tags.
 */
const nbWords = (escaped) => escaped.replace(/[^\s<>]*[^\s<>-]-[^\s<>-][^\s<>]*/g, (w) => (w.includes('/') ? w : `<span class="nb">${w}</span>`));
const escNb = (v) => nbWords(esc(v));
const fold = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const hash32 = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
const sumOf = (a) => (a || []).reduce((x, y) => x + y, 0);
const plural = (n, one, few, many) => `${n} ${n === 1 ? one : n >= 2 && n <= 4 ? few : many}`;

const MIN = 60e3, HOUR = 3600e3, DAY = 864e5;
const ms = (t) => (t === null || t === undefined || t === '' ? NaN : typeof t === 'number' ? t : Date.parse(t));
function span(d) {
  if (d < 90e3) return 'teraz';
  if (d < HOUR) return `${Math.round(d / MIN)} min`;
  if (d < 2 * DAY) return `${Math.round(d / HOUR)} h`;
  if (d < 60 * DAY) return `${Math.round(d / DAY)} d`;
  return `${Math.round(d / (30 * DAY))} mes.`;
}
/** A span in words a child reads: "menej ako hodinu", "5 hodín", "3 dni". */
function waitWords(d) {
  if (d < HOUR) return 'menej ako hodinu';
  if (d < DAY) return plural(Math.round(d / HOUR), 'hodinu', 'hodiny', 'hodín');
  return plural(Math.round(d / DAY), 'deň', 'dni', 'dní');
}
/** Age of a time: "5 min", "3 d"; a time in the future: "o 2 h". */
function ago(t, now = Date.now()) { const v = ms(t); if (Number.isNaN(v)) return '–'; return v > now ? `o ${span(v - now)}` : span(now - v); }
const pad2 = (n) => String(n).padStart(2, '0');
const clock = (t) => { const d = new Date(ms(t)); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const dayMonth = (t) => { const d = new Date(ms(t)); return `${d.getDate()}. ${d.getMonth() + 1}.`; };
const stamp = (t) => (Number.isNaN(ms(t)) ? '–' : `${dayMonth(t)} ${clock(t)}`);
const dayStart = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
function dayName(t, now = Date.now()) {
  const diff = Math.round((dayStart(now) - dayStart(ms(t))) / DAY);
  if (diff === 0) return 'dnes';
  if (diff === 1) return 'včera';
  return `${['ne', 'po', 'ut', 'st', 'št', 'pi', 'so'][new Date(ms(t)).getDay()]} ${dayMonth(t)}`;
}
/** Start of the week (Monday) of a time. */
const weekStart = (t) => { const d = new Date(dayStart(t)); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.getTime(); };
function bytes(n) {
  const num = (v, d) => v.toFixed(d).replace('.', ',');
  if (!(n > 0)) return '0';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} kB`;
  if (n < 1024 * 1024 * 1024) return `${num(n / 1048576, n < 10 * 1048576 ? 1 : 0)} MB`;
  return `${num(n / 1073741824, 1)} GB`;
}

/** Inline Markdown of one escaped line: code, bold, links to http(s) only. */
function mdInline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>')
    // The text between the tags: a name with hyphens in one piece.
    .split(/(<[^>]+>)/).map((part, i) => (i % 2 ? part : nbWords(part))).join('');
}
/** A record of a brain (Markdown with a front matter) as HTML: { meta: [[key, value]], html }. */
function md(src) {
  let text = String(src || '').replace(/\r\n/g, '\n');
  const meta = [];
  const fm = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (fm) {
    text = text.slice(fm[0].length);
    for (const line of fm[1].split('\n')) { const m = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(line); if (m) meta.push([m[1], m[2]]); else if (meta.length && line.trim()) meta[meta.length - 1][1] += ` ${line.trim()}`; }
  }
  const out = [];
  const lines = text.split('\n');
  let para = [], list = null, quote = [], table = [];
  const flush = () => {
    if (para.length) { out.push(`<p>${para.map(mdInline).join('<br>')}</p>`); para = []; }
    if (list) { out.push(`<${list.tag}>${list.items.map((i) => `<li>${i}</li>`).join('')}</${list.tag}>`); list = null; }
    if (quote.length) { out.push(`<blockquote>${quote.map(mdInline).join('<br>')}</blockquote>`); quote = []; }
    if (table.length) {
      const rows = table.filter((r) => !/^\|?\s*:?-{2,}/.test(r)).map((r) => r.replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
      out.push(`<table>${rows.map((r, i) => `<tr>${r.map((c) => (i === 0 ? `<th>${mdInline(c)}</th>` : `<td>${mdInline(c)}</td>`)).join('')}</tr>`).join('')}</table>`);
      table = [];
    }
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if (/^\s*```/.test(line)) {
      flush();
      const code = [];
      for (i += 1; i < lines.length && !/^\s*```/.test(lines[i]); i++) code.push(lines[i]);
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
    } else if ((m = /^(#{1,6})\s+(.*)$/.exec(line))) { flush(); out.push(`<h${Math.min(4, m[1].length)}>${mdInline(m[2])}</h${Math.min(4, m[1].length)}>`); }
    else if ((m = /^\s*(?:[-*+]|(\d+)[.)](?!\s*\d{1,2}\.))\s+(.*)$/.exec(line))) {
      const tag = m[1] ? 'ol' : 'ul';
      if (para.length || quote.length || table.length || (list && list.tag !== tag)) flush();
      (list ||= { tag, items: [] }).items.push(mdInline(m[2]).replace(/^\[ \]/, '☐').replace(/^\[x\]/i, '☑'));
    } else if (list && /^\s{2,}\S/.test(line)) list.items[list.items.length - 1] += `<br>${mdInline(line.trim())}`;
    else if (/^\s*>/.test(line)) { if (para.length || list || table.length) flush(); quote.push(line.replace(/^\s*>\s?/, '')); }
    else if (/^\s*\|.*\|\s*$/.test(line)) { if (para.length || list || quote.length) flush(); table.push(line.trim()); }
    else if (!line.trim()) flush();
    else { if (list || quote.length || table.length) flush(); para.push(line); }
  }
  flush();
  return { meta, html: out.join('') };
}
