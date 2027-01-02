// ttl: 2027-01-23
// Operator 2026-12-24: a preview with overlapping buttons was shown. The measurement finds the known defects and is silent
// on the usual patterns that only look like them (sticky menu, a card that is one link, a closed accordion, tight headings).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { findBrowser } from '../scripts/browser.mjs';
import { PLUGIN_ROOT, setup } from './helpers.mjs';

const BAD = `<!doctype html><style>body{margin:0;font:18px sans-serif}.h{position:relative;height:300px}.a,.b{position:absolute;top:100px;background:#06c;color:#fff;padding:12px 24px}.a{left:20px}.b{left:200px}.o{overflow:hidden;width:200px;white-space:nowrap}.w{width:900px}.cov{position:relative}.cov i{position:absolute;inset:0}.chip{position:absolute;top:210px;left:20px;background:#fc0;padding:8px}.bar{position:fixed;z-index:9;top:90px;left:180px;width:30px;height:200px;background:#000}nav{display:flex;gap:9px}nav a{width:70px}.under{position:absolute;top:235px;left:20px;margin:0}</style><div id=late style=height:400px></div><script>addEventListener('load',()=>setTimeout(()=>{late.style.height=0},50))</script>
<nav><a href=#m>One</a><a href=#n>Two</a><a href=#o>Three long words</a></nav><div class=bar></div><div class=h><a class=a href=#1>Call us now today</a><a class=b href=#2>Second</a><span class=chip aria-hidden=true>Customer</span><p class=under>A sentence</p></div><p class=o>A very long text that does not fit in there</p><div class=w>wide</div><div class=cov><button>Covered</button><i></i></div>`;
const GOOD = `<!doctype html><style>body{margin:0;font:18px/1 sans-serif}header{position:sticky;top:0;background:#fff}.card{position:relative;padding:20px;border:1px solid}.card a::after{content:"";position:absolute;inset:0}.acc{height:0;overflow:hidden}h1{line-height:.9;font-size:60px}.flip{position:relative;height:20px;overflow:hidden}.flip div{position:absolute;top:0;animation:f 15s infinite}.flip p{margin:0;height:20px}header a{display:inline-block;padding:16px}button{min-width:48px;height:48px}.ico{position:relative;width:20px;min-width:0;height:20px;margin:20px;padding:0}.ico::after{content:'';position:absolute;inset:-14px}@keyframes f{to{top:-60px}}</style><div class=flip><div><p>One</p><p>Two</p><p>Three</p></div></div>
<header><a href=#>Menu</a> <a href=#1>Shop</a> <a href=#2>About us</a></header><h1>A big heading of more lines of text</h1><div class=card><h2>Card</h2><p>Text <a href=#x>the whole card is one link that wraps in a small window</a></p></div><div class=acc><p>Closed</p></div><p>Below it</p><button>OK</button><br><button class=ico aria-label=Close>x</button>`;

// report-b9ff2404: the loading screen of an app lay over the page while it was measured.
const SLOW = `<!doctype html><style>body{margin:0;font:18px sans-serif}button{min-width:48px;height:48px}#load{position:absolute;inset:0;background:#123;color:#fff}</style><h1>Band</h1><button>Follow</button><div id=load>Connecting</div><script>setTimeout(()=>load.remove(),2500)</script>`;

test('layout: finds overlap, covered button, cut-off text and sideways scroll; no finding on a sound page', { skip: !findBrowser().path && 'no browser on this machine' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'layout-'));
  try {
    for (const [n, html] of Object.entries({ bad: BAD, good: GOOD, slow: SLOW })) fs.writeFileSync(path.join(dir, `${n}.html`), html);
    const r = spawnSync(process.execPath, [path.join(PLUGIN_ROOT, 'bin/browser.mjs'), 'layout', path.join(dir, 'bad.html'), path.join(dir, 'good.html'), path.join(dir, 'slow.html'), '--out', path.join(dir, 'out')], { encoding: 'utf8' });
    assert.equal(r.status, 1, r.stderr);
    const [bad, good, slow] = r.stdout.split(/^## /m).slice(1);
    assert.match(bad, /overlap: a\.a "Call us now today" x a\.b "Second"/);
    assert.match(bad, /overlap: .*"A sentence".*"Customer"/);
    assert.match(bad, /covered: button "Covered" by i/);
    assert.match(bad, /first screen: a\.a .*under the floating div\.bar/);
    assert.match(bad, /menu item in \d lines: a "Three long words"/);
    assert.match(bad, /text cut off: p\.o/);
    assert.match(bad, /scrolls sideways.*360x640/);
    // Operator 2026-12-31: the evidence of a visual change holds the touch targets and the shift of the layout.
    assert.match(bad, /touch target under 44x44: button "Covered" \[(?:(?:360x640|375x667|390x844|430x932) ?){4}\]/);
    assert.match(bad, /the page jumps while it loads: [^\n]*\n/);
    assert.match(good, /layout shift while loading: 0\.0/);
    assert.match(good, /no findings at 9 window sizes/);
    assert.match(slow, /no findings at 9 window sizes/);
    assert.equal(fs.readdirSync(path.join(dir, 'out')).length, 6);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// The same loading screen in a picture (2027-01-01): `layout` waited for it, a script of the agent did not. And a
// server has no mouse: every width was drawn as a touch screen.
test('a script of run waits for the loading screen too; a desktop window has a mouse, a phone window has touch', { skip: !findBrowser().path && 'no browser on this machine' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shot-'));
  try {
    const [page, script] = [path.join(dir, 'slow.html'), path.join(dir, 's.mjs')];
    fs.writeFileSync(page, SLOW);
    fs.writeFileSync(script, `export default async ({ page, args, ready, windowOf }) => {
  const seen = [];
  for (const [w, h] of [[390, 844], [1280, 800]]) {
    await page.setViewport(windowOf(w, h)); await page.goto(args[0]); await ready(page);
    seen.push(await page.evaluate(() => [Boolean(document.getElementById('load')), matchMedia('(hover: hover)').matches]));
  }
  return JSON.stringify(seen);
};`);
    const r = spawnSync(process.execPath, [path.join(PLUGIN_ROOT, 'bin/browser.mjs'), 'run', script, pathToFileURL(page).href], { encoding: 'utf8' });
    assert.equal(r.stdout.trim(), '[[false,false],[false,true]]', r.stderr);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the first change of a file with the look of an app names the evidence once per context; other files and work files do not', () => {
  const fx = setup();
  try {
    const edit = (rel) => fx.hook('post-tool-use.mjs', { hook_event_name: 'PostToolUse', tool_name: 'Edit', tool_input: { file_path: path.join(fx.root, rel) }, tool_response: {} });
    const said = (rel) => JSON.stringify(edit(rel)).includes('workflow:web');
    assert.deepEqual(['app/src/a.mjs', 'app/src/List.svelte', 'app/src/app.css'].map(said), [false, true, false]);
  } finally { fx.cleanup(); }
});
