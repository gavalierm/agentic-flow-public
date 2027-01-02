// Layout of a web page measured at the usual window sizes, before the operator sees a preview (operator 2026-12-24: "si
// neostatoval screenshoty, su tam CTA ktore sa prekryvaju"): overlapping text and buttons, controls covered by something
// else, text cut off or run out of its box, a page that scrolls sideways, a touch target under 44x44 on a phone, parts
// that jump while the page loads (operator 2026-12-31: every app shows the evidence of a visual change). The geometry is measured in the page itself, not in the picture; what it
// cannot judge (text on a photo, empty places, the look) is for the eye: two sheets of screenshots show it in two reads.
import fs from 'node:fs';
import path from 'node:path';
import { CRASH_RE, windowOf } from './browser.mjs';

export const SIZES = [[360, 640], [375, 667], [390, 844], [430, 932], [768, 1024], [1024, 768], [1280, 720], [1440, 900], [1920, 1080]];
/** The sheets: screenshots of these widths side by side. */
const SHEETS = { mobile: [360, 390, 768], desktop: [1024, 1440] };
// Without a changed part the whole page is new, so the sheets show all of it, in pieces side by side: a picture of its top
// only passed a mock-up that was broken 5000 px lower (report-38dcf041).
const WHOLE = { mobile: { width: 390, pieces: 4 }, desktop: { width: 1280, pieces: 2 } };
const PARALLEL = 3;
/** Cumulative layout shift up to this is good (web.dev/cls). */
export const SHIFT_GOOD = 0.1;
const SHEET_MAX_HEIGHT = 1800;
const READY_MS = 15000;

/** Runs in the page: the findings at the present window size. `at`: the changed part, whose touch targets are measured. */
function measure(at) {
  const out = new Set();
  const MIN = 4;
  const W = document.documentElement.clientWidth;
  const label = (e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ''}${[...e.classList].slice(0, 2).map((c) => `.${c}`).join('')} "${(e.innerText || e.value || e.getAttribute('aria-label') || e.alt || '').trim().replace(/\s+/g, ' ').slice(0, 40)}"`;
  const styles = new Map();
  const css = (e) => styles.get(e) || (styles.set(e, getComputedStyle(e)), styles.get(e));
  const chain = (e) => { const list = []; for (let n = e; n && n !== document.documentElement; n = n.parentElement) list.push(n); return list; };
  // A fixed or sticky part floats over the page by design: it is compared only with what lies in the same part.
  const layer = (e) => chain(e).find((n) => ['fixed', 'sticky'].includes(css(n).position)) || null;
  // A large panel with a solid background placed over the page (a drawer, a dialog in a mock-up) hides the text under it, so
  // the two do not mix; a control under it is still reported as covered (report-38dcf041).
  const solid = (s) => !/^(rgba\(|transparent)|\//.test(s.backgroundColor);
  const panel = (e) => chain(e).find((n) => { const s = css(n); if (s.position !== 'absolute' || !solid(s)) return false; const b = n.getBoundingClientRect(); return b.width * b.height > 60000; }) || null;
  // A huge aria-hidden text is a watermark; a small one (a chip) is as visible as any other.
  const seen = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true }) && !(e.closest('[aria-hidden="true"], [inert]') && parseFloat(css(e).fontSize) > 72) && chain(e).every((n) => Number(css(n).opacity) > 0.1);
  // The part of a rectangle its ancestors leave visible (overflow, a closed accordion, a carousel).
  const clip = (e, r) => {
    let b = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    let by = null;
    let slides = false;
    // An absolute part is clipped only from its containing block up: a static `overflow: hidden` between them lets it out.
    let free = false;
    for (let n = e; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      const s = css(n);
      if (free && s.position === 'static' && s.transform === 'none' && s.filter === 'none') continue;
      free = s.position === 'absolute';
      if (s.display === 'inline' || (s.overflowX === 'visible' && s.overflowY === 'visible')) { if (s.position === 'fixed') break; continue; }
      const p = n.getBoundingClientRect();
      const c = { left: Math.max(b.left, p.left), top: Math.max(b.top, p.top), right: Math.min(b.right, p.right), bottom: Math.min(b.bottom, p.bottom) };
      if (c.left > b.left + 2 || c.right < b.right - 2 || c.top > b.top + 2 || c.bottom < b.bottom - 2) {
        by ||= n;
        if (['auto', 'scroll'].includes(s.overflowX) || ['auto', 'scroll'].includes(s.overflowY) || (n !== e && n.scrollWidth > n.clientWidth * 1.4) || s.textOverflow === 'ellipsis' || s.webkitLineClamp !== 'none') slides = true;
      }
      b = c;
    }
    return { ...b, w: b.right - b.left, h: b.bottom - b.top, by, slides };
  };
  // A box whose edge is seen: a border, a shadow, or a background other than the one behind it.
  const behind = (n) => { for (let p = n.parentElement; p; p = p.parentElement) { const c = css(p).backgroundColor; if (!/^transparent$|, 0\)$/.test(c)) return c; } return 'rgb(255, 255, 255)'; };
  const edges = new Map();
  const edged = (n) => {
    if (!edges.has(n)) { const s = css(n); edges.set(n, s.display !== 'inline' && (['Top', 'Right', 'Bottom', 'Left'].some((k) => parseFloat(s[`border${k}Width`]) > 0 && !/^transparent$|, 0\)$/.test(s[`border${k}Color`])) || s.boxShadow !== 'none' || (!/^transparent$|, 0\)$/.test(s.backgroundColor) && s.backgroundColor !== behind(n)))); }
    return edges.get(n);
  };
  // The box that a text of its own flow runs out of, at the bottom or on the right: nothing clips it, so it is neither cut
  // nor over another text, and the eye sees it hang under the panel (report-141d2d8a). A part placed out of the flow (a
  // badge on a corner, an open menu) leaves the boxes around it by design.
  const runsOut = (e, g) => {
    for (let n = e; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      const s = css(n);
      if (s.overflowX !== 'visible' || s.overflowY !== 'visible') return null;
      const b = n.getBoundingClientRect();
      if (edged(n) && ((g.bottom > b.bottom + MIN && n.scrollHeight > n.clientHeight + MIN) || (g.right > b.right + MIN && n.scrollWidth > n.clientWidth + MIN))) return n;
      if (['absolute', 'fixed'].includes(s.position)) return null;
    }
    return null;
  };
  const items = [];
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const texts = new Map();
  for (let t = walk.nextNode(); t; t = walk.nextNode()) if (t.data.trim() && !['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'OPTION', 'TEXTAREA'].includes(t.parentElement?.tagName)) texts.set(t.parentElement, [...(texts.get(t.parentElement) || []), t]);
  const drawn = (s) => (s.backgroundColor !== 'rgba(0, 0, 0, 0)' && s.backgroundColor !== 'transparent') || s.backgroundImage !== 'none' || parseFloat(s.borderTopWidth) > 0;
  for (const [e, nodes] of texts) {
    if (e.closest('svg') || !seen(e)) continue;
    // The glyphs, not the line box: a tight line height is no overlap.
    const size = parseFloat(css(e).fontSize);
    for (const t of nodes) {
      const range = document.createRange();
      range.selectNodeContents(t);
      for (const r of range.getClientRects()) {
        if (r.width < 3 || r.height < 3) continue;
        const cut = Math.max(0, (r.height - size * 0.8) / 2);
        const g = { left: r.left, right: r.right, top: r.top + cut, bottom: r.bottom - cut };
        const v = clip(e, g);
        // Also a text that a scrolled part around the box shows only after scrolling: the box ends above it all the same.
        const box = v.slides || (v.w > 2 && v.h > 2) ? runsOut(e, g) : null;
        if (box) out.add(`runs out of its box: ${label(e)} out of ${label(box).split(' "')[0]}`);
        if (v.w <= 2 || v.h <= 2) continue;
        if (v.by && !v.slides && (v.w < g.right - g.left - MIN || v.h < g.bottom - g.top - MIN)) out.add(`text cut off: ${label(e)} by ${label(v.by).split(' "')[0]}`);
        if (!v.slides && !layer(e) && (r.right > W + 2 || r.left < -2)) out.add(`text outside the window: ${label(e)}`);
        items.push({ e, r: v });
      }
    }
  }
  const controls = [...document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [role=button]')].filter(seen);
  // A control or a label (a chip) takes its whole drawn box, not only its text.
  const boxes = new Set([...controls, ...[...texts.keys()].filter((e) => !e.closest('svg') && seen(e))]);
  for (const e of boxes) if (drawn(css(e)) && css(e).display !== 'inline') { const v = clip(e, e.getBoundingClientRect()); if (v.w > 2 && v.h > 2) items.push({ e, r: v, box: true }); }
  for (const i of items) i.layer = layer(i.e) || panel(i.e);
  items.sort((a, b) => a.r.top - b.r.top);
  for (let i = 0; i < items.length; i += 1) for (let j = i + 1; j < items.length && items[j].r.top < items[i].r.bottom - MIN; j += 1) {
    const [a, b] = [items[i], items[j]];
    if (a.e === b.e || a.layer !== b.layer || a.e.contains(b.e) || b.e.contains(a.e)) continue;
    // A large box is a card or a section, not a control or a label.
    if ((a.box || b.box) && [a, b].some((x) => x.box && x.r.w * x.r.h > 60000)) continue;
    if (Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > MIN && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > MIN) out.add(`overlap: ${[label(a.e), label(b.e)].sort().join(' x ')}`);
  }
  if (document.documentElement.scrollWidth > W + 1 && !['hidden', 'clip'].includes(css(document.documentElement).overflowX) && !['hidden', 'clip'].includes(css(document.body).overflowX)) out.add(`the page scrolls sideways: the content is wider than the window`);
  // A cookie bar or another floating part over a control of the first screen: a visitor meets the page like this.
  scrollTo({ top: 0, behavior: 'instant' });
  for (const e of controls) {
    const r = e.getBoundingClientRect();
    if (layer(e) || !drawn(css(e)) || r.width < 8 || r.height < 8 || r.top < 0 || r.bottom > innerHeight) continue;
    // The middle and the edges, inside the rounded corners: a bar over the arrow of a button counts too (report-de549cd0). A large card
    // counts by its middle; a floating part over the whole window is a dialog, meant to cover.
    const points = r.width * r.height > 60000 ? [[0.5, 0.5]] : [[0.5, 0.5], [0.08, 0.5], [0.92, 0.5], [0.5, 0.12], [0.5, 0.88]];
    const over = points.map(([x, y]) => document.elementFromPoint(r.left + r.width * x, r.top + r.height * y)).find((t) => { const f = t && !e.contains(t) && layer(t); if (!f) return false; const b = f.getBoundingClientRect(); return b.width * b.height < innerWidth * innerHeight * 0.9; });
    if (over) out.add(`first screen: ${label(e)} lies under the floating ${label(layer(over)).split(' "')[0]}`);
  }
  // An item of a horizontal menu broken into more lines, while another item of the same row has one (report-de549cd0).
  for (const menu of document.querySelectorAll('nav, header, [role=navigation]')) {
    if (menu.closest('footer')) continue;
    const links = [...menu.querySelectorAll('a[href], button')].filter((e) => seen(e) && e.closest('nav, header, [role=navigation]') === menu).map((e) => {
      const lines = Math.max(0, ...[e, ...e.querySelectorAll('*')].flatMap((n) => texts.get(n) || []).map((t) => { const g = document.createRange(); g.selectNodeContents(t); return new Set([...g.getClientRects()].filter((x) => x.width > 2).map((x) => Math.round(x.top))).size; }));
      return { e, lines, r: e.getBoundingClientRect() };
    }).filter((l) => l.lines);
    for (const l of links) {
      const row = links.filter((o) => o !== l && Math.min(o.r.bottom, l.r.bottom) > Math.max(o.r.top, l.r.top) && (o.r.right <= l.r.left + 1 || o.r.left >= l.r.right - 1));
      if (l.lines > 1 && row.length > 1 && row.some((o) => o.lines === 1)) out.add(`menu item in ${l.lines} lines: ${label(l.e)}`);
    }
  }
  // What a click meets in the middle of a control.
  for (const e of controls) {
    if (layer(e) || css(e).pointerEvents === 'none') continue;
    e.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = [...e.getClientRects()].find((x) => x.width > 2 && x.height > 2);
    if (!r) continue;
    const v = clip(e, r);
    if (v.w < 8 || v.h < 8) continue;
    const top = document.elementFromPoint((v.left + v.right) / 2, (v.top + v.bottom) / 2);
    if (!top || e.contains(top) || top.contains(e) || layer(top) || top.closest('label')?.control === e) continue;
    out.add(`covered: ${label(e)} by ${label(top)}`);
  }
  // A finger needs 44x44 (operator 2026-12-31): the area that takes the touch, so a larger ::after or a label counts. A link
  // inside a sentence has the size of its text by design.
  if (W <= 430) for (const e of controls) {
    if ((at && !e.closest(at)) || css(e).pointerEvents === 'none') continue;
    if (css(e).display === 'inline' && [...e.parentElement.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue;
    e.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = e.getBoundingClientRect();
    const v = clip(e, r);
    if (v.w < 8 || v.h < 8 || (r.width >= 43.5 && r.height >= 43.5)) continue;
    const takes = ([x, y]) => { const t = document.elementFromPoint((r.left + r.right) / 2 + x, (r.top + r.bottom) / 2 + y); return !!t && (e.contains(t) || t.closest('label')?.control === e || (!!layer(t) && layer(t) !== layer(e))); };
    if (![[-21, 0], [21, 0], [0, -21], [0, 21]].every(takes)) out.add(`touch target under 44x44: ${label(e)}`);
  }
  scrollTo({ top: 0, behavior: 'instant' });
  return [...out];
}

/** Runs in the page: { value, moved }, the cumulative layout shift of the load (its worst window of 5 s) and what moved. */
async function shifts() {
  const list = [];
  const o = new PerformanceObserver((l) => list.push(...l.getEntries()));
  o.observe({ type: 'layout-shift', buffered: true });
  await new Promise((r) => setTimeout(r, 50));
  o.disconnect();
  let value = 0; let sum = 0; let first = 0; let last = -1e9;
  const moved = new Set();
  for (const e of list) {
    if (e.hadRecentInput) continue;
    if (e.startTime - last > 1000 || e.startTime - first > 5000) { sum = 0; first = e.startTime; }
    last = e.startTime;
    sum += e.value;
    value = Math.max(value, sum);
    for (const s of e.sources || []) { const n = s.node?.nodeType === 1 ? s.node : s.node?.parentElement; if (n) moved.add(`${n.tagName.toLowerCase()}${n.id ? `#${n.id}` : ''}${[...n.classList].slice(0, 2).map((c) => `.${c}`).join('')}`); }
  }
  return { value, moved: [...moved].slice(0, 2) };
}

/**
 * Runs in the page: waits until the app is there, at most `limit` ms; true when it is. An idle network is not enough: an app
 * starts after it and takes its loading screen away later still, so the measure read the screen over the page (report-b9ff2404).
 * A loading screen is known by what it does: it takes the whole window, has no control of its own, and lies over the controls
 * of the page or the page has none yet. A page that never has one (a poster) looks the same: when its DOM stands still for
 * 5 s and nothing in it turns without end, the answer is 'still' and the caller says so (STILL_NOTE). `at`: the changed part,
 * which has to be drawn.
 */
async function ready(at, limit) {
  const controls = () => [...document.querySelectorAll('a[href], button, input:not([type=hidden]), select, textarea, [role=button]')].filter((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
  const hit = (x, y) => document.elementFromPoint(x, y);
  let changed = performance.now();
  const watch = new MutationObserver(() => { changed = performance.now(); });
  watch.observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
  const still = () => performance.now() - changed > 5000 && !document.querySelector('animate, animateTransform, animateMotion') && !document.getAnimations().some((a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations === Infinity);
  let covered = false;
  const loading = () => {
    covered = false;
    const [W, H] = [innerWidth, innerHeight];
    let n = hit(W / 2, H / 2);
    for (; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
      const b = n.getBoundingClientRect();
      if (['absolute', 'fixed'].includes(getComputedStyle(n).position) && b.width >= W * 0.9 && b.height >= H * 0.9) break;
    }
    if (!n || n === document.body || n === document.documentElement) return false;
    if (![[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]].every(([x, y]) => n.contains(hit(W * x, H * y)))) return false;
    const all = controls();
    if (all.some((e) => n.contains(e))) return false;
    covered = !all.length;
    return all.length ? all.some((e) => { const r = e.getBoundingClientRect(); return n.contains(hit((r.left + r.right) / 2, (r.top + r.bottom) / 2)); }) : !still();
  };
  const drawn = () => !at || (document.querySelector(at)?.getBoundingClientRect().height || 0) >= 1;
  try {
    for (const end = performance.now() + limit; performance.now() < end; await new Promise((r) => setTimeout(r, 100))) if (drawn() && !loading()) return covered ? 'still' : true;
    return false;
  } finally { watch.disconnect(); }
}

export const STILL_NOTE = 'one element without a control covers the whole window and stands still: look at the picture, a page like a poster is fine, a loading screen is not';

/**
 * Waits until the app is drawn and its loading screen is gone; false when it is not after `limit` ms. For every picture of a
 * page. An app that goes to another address meanwhile (its login) takes the waiting away with the old page: wait on the new one.
 */
export async function pageReady(page, at = null, limit = READY_MS) {
  for (const end = Date.now() + limit; ;) {
    try { return await page.evaluate(ready, at, Math.max(0, end - Date.now())); } catch (err) {
      if (!/context was destroyed|cannot find context/i.test(err.message) || Date.now() > end) throw err;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
}

/** Scrolls the page through once, so lazy images and parts that appear on scroll are there. */
async function reveal() {
  const step = Math.round(innerHeight * 0.8);
  for (let y = 0; y < Math.min(document.documentElement.scrollHeight, 40000); y += step) { scrollTo({ top: y, behavior: 'instant' }); await new Promise((r) => setTimeout(r, 90)); }
  await Promise.race([Promise.all([...document.images].filter((i) => !i.complete).map((i) => new Promise((r) => { i.onload = i.onerror = r; }))), new Promise((r) => setTimeout(r, 4000))]);
  scrollTo({ top: 0, behavior: 'instant' });
  await new Promise((r) => setTimeout(r, 300));
}

/**
 * Measures the pages: [{ url, findings: [{ text, sizes }], shift, sheets, errors }]. `at`: CSS selector of the changed part, the
 * sheets show it; without it they show the whole page. Screenshots go to `dir` (a new folder for each run: T3 draws a shown image from its file).
 */
export async function pageLayout(browser, urls, { dir, at = null, nav = {} }) {
  fs.mkdirSync(dir, { recursive: true });
  const result = urls.map((url) => ({ url, found: new Map(), shots: new Map(), errors: [], sheets: [], shift: 0 }));
  const jobs = result.flatMap((r) => SIZES.map((size) => ({ r, size })));
  let crashed = null;
  const worker = async () => {
    for (let job = jobs.shift(); job; job = jobs.shift()) {
      const { r, size: [width, height] } = job;
      const page = await browser.newPage();
      // A crashed page answers nothing: what waits for it would wait for ever.
      const crash = new Promise((_, fail) => { page.once('error', (err) => fail(err)); });
      crash.catch(() => {});
      const load = async () => {
        await page.setViewport(windowOf(width, height));
        const res = await page.goto(r.url, nav);
        if (res && res.status() >= 400) throw new Error(`HTTP ${res.status()}`);
        // A page that did not get ready (a wrong selector, a cover by design) gets the long wait once, not at every size.
        const got = await pageReady(page, at, r.notReady ? READY_MS / 5 : READY_MS);
        if (!got) r.notReady = true;
        if (got === 'still') r.still = true;
        // After the wait: with this style no spinner turns without end, and the wait knows a loading screen by that.
        // One pass, not only a short one: an endless animation (a flipping logo) would be measured at a random moment (report-96d6fd88).
        await page.addStyleTag({ content: '*,*::before,*::after{transition:none!important;animation-duration:.001s!important;animation-delay:0s!important;animation-iteration-count:1!important;scroll-behavior:auto!important}' });
        await page.evaluate(reveal);
        const shift = await page.evaluate(shifts);
        r.shift = Math.max(r.shift, shift.value);
        const found = await page.evaluate(measure, at);
        if (shift.value > SHIFT_GOOD) found.push(`the page jumps while it loads: ${shift.moved.join(', ') || 'unknown part'}`);
        for (const f of found) r.found.set(f, [...(r.found.get(f) || []), `${width}x${height}`]);
        const shot = (y, h) => page.screenshot({ encoding: 'base64', captureBeyondViewport: true, clip: { x: 0, y, width, height: h } });
        if (at && Object.values(SHEETS).flat().includes(width)) {
          const box = await page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { y: b.top + scrollY, height: b.height }; }, at);
          if (!box || box.height < 1) r.errors.push(`${width}x${height}: no visible ${at} on the page`);
          else r.shots.set(width, [await shot(Math.max(0, box.y - 40), Math.min(box.height + 80, SHEET_MAX_HEIGHT))]);
        } else if (!at && Object.values(WHOLE).some((w) => w.width === width)) {
          const full = await page.evaluate(() => document.documentElement.scrollHeight);
          const pieces = [];
          for (let y = 0; y < full; y += SHEET_MAX_HEIGHT) pieces.push(await shot(y, Math.min(full - y, SHEET_MAX_HEIGHT)));
          r.shots.set(width, pieces);
        }
      };
      try { await Promise.race([load(), crash]); } catch (err) {
        // The browser, not the page: the caller measures all again in another one (withBrowser).
        if (CRASH_RE.test(err.message)) { jobs.length = 0; crashed ||= err; } else r.errors.push(`${width}x${height}: ${String(err.message).split('\n')[0]}`);
      } finally { await Promise.race([page.close().catch(() => {}), new Promise((ok) => setTimeout(ok, 2000))]); }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  if (crashed) throw crashed;
  for (const [i, r] of result.entries()) for (const name of Object.keys(SHEETS)) {
    const { width, pieces } = WHOLE[name];
    const all = at ? SHEETS[name].filter((w) => r.shots.has(w)).map((w) => ({ w, text: `${w} px`, data: r.shots.get(w)[0] }))
      : (r.shots.get(width) || []).map((data, n) => ({ w: width, text: `${width} px, from ${n * SHEET_MAX_HEIGHT}`, data }));
    const per = at ? all.length : pieces;
    for (let n = 0; n < all.length; n += per) {
      const have = all.slice(n, n + per);
      const page = await browser.newPage();
      await page.setViewport({ width: have.reduce((a, c) => a + c.w + 12, 12), height: 400 });
      await page.setContent(`<body style="margin:0;padding:12px;background:#888;display:inline-flex;gap:12px;align-items:flex-start;font:14px sans-serif">${have.map((c) => `<div>${c.text}<br><img width="${c.w}" src="data:image/png;base64,${c.data}"></div>`).join('')}</body>`);
      const file = path.resolve(dir, `${String(i + 1).padStart(2, '0')}-${name}${all.length > per ? `-${n / per + 1}` : ''}.png`);
      await page.screenshot({ path: file, fullPage: true });
      await page.close();
      r.sheets.push(file);
    }
  }
  return result.map(({ url, found, errors, sheets, shift, still }) => ({ url, shift, still, findings: [...found].map(([text, sizes]) => ({ text, sizes })), errors, sheets }));
}
