// Brain board, the parts of a page: one function for each part that repeats (a panel, a chip, a tag, a row of a meter,
// a section of the detail). A view puts them together and writes no markup of a part itself; the look of a part is in
// board.css under the same class. A text argument is escaped here, an argument named as markup is put in as it is.

/** The attributes of a mark that runs an action of the page (`ACTIONS` in app.js): its name and its data. */
const act = (name, data = {}) => `data-act="${name}"${Object.entries(data).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('')}`;
const attr = (name, value) => (value ? ` ${name}="${esc(value)}"` : '');

/** A tag: a short word about a row (a state, a channel, a project). `color` tints it. */
const tag = (text, { cls = '', color = '', title = '' } = {}) => `<span class="tag${cls ? ` ${cls}` : ''}"${color ? ` style="color:${color}"` : ''}${attr('title', title)}>${esc(text)}</span>`;
/** The tag of the brain a thing is in. */
const brainTag = (domain) => tag(domain, { cls: 'proj-tag' });
/** A chip: one choice of a filter over a list. `label` is markup, `n` the count of the choice. */
const chip = (label, attrs, { on = false, n = null, title = '' } = {}) => `<button class="chip${on ? ' on' : ''}" ${attrs}${attr('title', title)}>${label}${n === null ? '' : `<b>${n}</b>`}</button>`;
const empty = (text) => `<div class="empty">${text}</div>`;

/** The head of a panel: `title` (markup), `n` its count, `right` a note at the far end. */
const panelHead = (title, { n = null, right = '' } = {}) => `<h3>${title}${n === null ? '' : ` <span class="n">${n}</span>`}${right ? ` <span class="right">${right}</span>` : ''}</h3>`;
/** A panel: a box of a view. Without `title` it has no head. */
const panel = (body, { title = '', n = null, right = '', id = '' } = {}) => `<section class="panel"${attr('id', id)}>${title ? panelHead(title, { n, right }) : ''}${body}</section>`;
/** The padded inside of a panel: `chart` a chart, `rows` rows that reach the edge, `dim` a quiet note. */
const inset = (body, cls = '') => `<div class="panel-body${cls ? ` ${cls}` : ''}">${body}</div>`;
/** The key of a chart: an item is markup (an icon or a `swatch` and a word). */
const legend = (items) => `<div class="legend">${items.map((x) => `<span>${x}</span>`).join('')}</div>`;
const swatch = (color, { sq = false, ring = '' } = {}) => `<i${sq ? ' class="sq"' : ''} style="background:${color}${ring ? `;outline:1.5px solid ${ring}` : ''}"></i>`;
/**
 * A small table of numbers: `head` the names of the columns, a row is its cells (markup) or { cells, on } for the
 * chosen row; `none` is the one row of a table with no rows.
 */
const matrix = (head, rows, none = '') => `<table class="matrix"><tr>${head.map((h) => `<th>${h}</th>`).join('')}</tr>${rows.map((r) => `<tr${r.on ? ' class="on"' : ''}>${(r.cells || r).map((c) => `<td>${c}</td>`).join('')}</tr>`).join('') || (none ? `<tr><td class="dim">${none}</td></tr>` : '')}</table>`;
/**
 * A row of a meter: a name, a bar and a number. `parts` are the parts of the bar: { w (per cent), cls, color, tip }.
 * `cls`: `slim` a short name and a small number, `wide` a long name (a file kind), `in` the row is in a padded box.
 * With `attrs` the row is a button.
 */
function meter(label, parts, value, { cls = '', attrs = '' } = {}) {
  const el = attrs ? 'button' : 'div';
  const bar = parts.map((p) => `<i${p.cls ? ` class="${p.cls}"` : ''} style="width:${p.w}%${p.color ? `;background:${p.color}` : ''}"${p.tip ? ` data-tip="${p.tip}"` : ''}></i>`).join('');
  return `<${el} class="bar${cls ? ` ${cls}` : ''}"${attrs ? ` ${attrs}` : ''}><span title="${esc(label)}">${esc(label)}</span><span class="stack">${bar}</span><span class="num">${value}</span></${el}>`;
}
/** Pairs of a name and a value (markup); a pair that is null is left out. */
const kv = (pairs) => `<dl class="kv">${pairs.filter(Boolean).map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>`;

/* ---- The detail ---- */
/** The head of the detail: `mark` the icon of the thing, `tags`, `dive` the way into the brain (all markup), then its name and one line under it. */
const detailHead = ({ mark, tags, dive = '', title, sub = '' }) => `<div class="d-head"><div class="row1">${mark}${tags}${dive}<button class="d-close" ${act('close')} title="Zavrieť detail (Esc)">Zavrieť ×</button></div><h2>${title}</h2><div class="sub">${sub}</div></div>`;
/** A section of the detail. `cls`: `hot` it waits for the reader, `away` for the operator of another machine, `bad` it is stuck. */
const dSec = (body, { title = '', cls = '' } = {}) => `<div class="d-sec${cls ? ` ${cls}` : ''}">${title ? `<h4>${title}</h4>` : ''}${body}</div>`;
/** A section with a list of texts (Markdown in a line); '' for no text. */
const dTexts = (title, texts, cls = '') => (texts.length ? dSec(`<ul>${texts.map((x) => `<li>${mdInline(x)}</li>`).join('')}</ul>`, { title, cls }) : '');
/** A section with links to other things (each one markup of a button or of an anchor); '' for no link. */
const dLinks = (title, links) => (links.length ? dSec(`<div class="linklist">${links.join('')}</div>`, { title }) : '');
/** The thread of a topic: its name, one line about it and the way into it (markup). */
const threadBox = (title, sub, go) => `<div class="thread"><div class="ti"><b>${esc(title)}</b><span>${esc(sub)}</span></div>${go}</div>`;
