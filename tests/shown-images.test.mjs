// ttl: 2027-03-13
// operator 2026-12-13 (T3 0.1.16, mobile): T3 draws an image a thread showed from its file each time; a thread removed the
// folder of shown screenshots and wrote a new run into it, so the phone showed "Image unavailable" and later newer images
// under the older message. A shown image is recorded; a shell command that removes or overwrites it is refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './helpers.mjs';
import { readThreadState } from '../scripts/config.mjs';
import { textImages } from '../scripts/shown-images.mjs';
import { PLUGIN_ROOT } from '../scripts/util.mjs';

test('an image the thread showed in T3 stays: rm -rf of its folder and an overwrite are refused, other folders pass', () => {
  const fx = setup();
  try {
    const t3 = { env: { T3CODE_THREAD_ID: fx.thread } };
    const v6 = path.join(fx.project, 'shots', 'v6');
    const v5 = path.join(fx.project, 'shots', 'v5');
    for (const d of [v5, v6]) { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'm-4a.jpg'), 'x'); }
    fx.hook('post-tool-use.mjs', { hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: 'shots/v6/m-4a.jpg' }, tool_response: {} }, t3);
    assert.deepEqual(readThreadState(fx.brain, fx.thread).shown_images, [path.join(v6, 'm-4a.jpg')]);
    const bash = (command) => fx.hook('pre-tool-use.mjs', { tool_name: 'Bash', tool_input: { command } }, t3).json.hookSpecificOutput || {};
    let r = bash('cd shots && rm -rf v6 && node story6.mjs src v6');
    assert.equal(r.permissionDecision, 'deny');
    assert.match(r.permissionDecisionReason, /showed in T3 \(shots\/v6\/m-4a\.jpg\).*new folder/);
    assert.equal(bash('cp /dev/null shots/v6/m-4a.jpg').permissionDecision, 'deny');
    assert.doesNotMatch(bash('rm -rf shots/v5').permissionDecisionReason || '', /showed in T3/);
    // report-aac01f34: the lock of that refusal holds the shown images only, not the flow tool the call ran (save.mjs and
    // timer.mjs, the ways of the refusal, were refused as a bypass) nor the run into a new folder.
    const bin = path.join(PLUGIN_ROOT, 'bin');
    assert.equal(bash(`cd shots && rm -rf v6 && node ${bin}/browser.mjs run x.mjs v6`).permissionDecision, 'deny');
    assert.doesNotMatch(bash(`cd shots && sed -i s/a/b/ x.mjs && node ${bin}/browser.mjs run x.mjs v7`).permissionDecisionReason || '', /bypass/);
    assert.doesNotMatch(bash(`node ${bin}/save.mjs handover alpha --next "x" 2>&1 | tail -3; ls ${bin}/`).permissionDecisionReason || '', /bypass/);
    assert.equal(bash('cd shots && sed -i s/a/b/ x.mjs && rm v6/m-4a.jpg').permissionDecision, 'deny');
    // The final text embeds an image: Stop records it too.
    fx.hook('stop.mjs', { hook_event_name: 'Stop', last_assistant_message: `Snímka:\n\n![m](${path.join(v5, 'm-4a.jpg')})` }, t3);
    assert.ok(readThreadState(fx.brain, fx.thread).shown_images.includes(path.join(v5, 'm-4a.jpg')));
  } finally {
    fx.cleanup();
  }
});

test('images in a message: absolute paths only, angle brackets and escapes', () => {
  assert.deepEqual(textImages('![a](/x/a.png) ![b](</x/b c.jpg>) ![c](rel/c.png) ![d](/x/d%20e.webp) [f](/x/f.png) ![g](/x/g.txt)'), ['/x/a.png', '/x/b c.jpg', '/x/d e.webp']);
});

// operator 2026-12-14 ("na chvíľu tam boli a nestihol som si ich ani pozrieť"): done --topic removed tmp/ of the topic a
// minute after the thread showed its screenshots; the end of a turn empties tmp/_pomocne/. Both keep a shown image.
test('done --topic (layout 3) keeps the images a thread showed and removes the rest; kept images of a gone topic go after 30 days', async () => {
  const { domain3 } = await import('./layout-2-helpers.mjs');
  const fx = domain3({ defaultRepo: 'project', web: false });
  try {
    const tmp = (...p) => path.join(fx.brain, 'topics', ...p);
    const put = (f) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'x'); return f; };
    assert.equal(fx.run('topic.mjs', ['create', 't1', '--subject', 'Snímky', '--class', 'ops']).status, 0);
    const shot = put(tmp('t1', 'tmp', 'v1', 'a.png'));
    const helper = put(tmp('t1', 'tmp', '_pomocne', 'c.png'));
    put(tmp('t1', 'tmp', 'v1', 'b.log'));
    const old = put(tmp('gone', 'tmp', 'x.png'));
    const fresh = put(tmp('gone', 'tmp', 'y.png'));
    const day = 86400;
    fs.utimesSync(old, Date.now() / 1000 - 31 * day, Date.now() / 1000 - 31 * day);
    fx.thread({ shown_images: [shot, helper] });
    const r = fx.run('done.mjs', ['--topic', '--verified', 'observed', '--knowledge', 'nic nové']);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /2 file\(s\) shown in T3 or cited and not checked stay 30 days/);
    assert.ok(fs.existsSync(shot) && fs.existsSync(helper), 'the shown images stay');
    assert.ok(!fs.existsSync(tmp('t1', 'tmp', 'v1', 'b.log')) && !fs.existsSync(tmp('t1', '.tema.json')), 'the rest of the topic ends');
    assert.ok(!fs.existsSync(old) && fs.existsSync(fresh), 'a kept image of a gone topic goes after 30 days');
  } finally {
    fx.cleanup();
  }
});

test('the end of a turn empties tmp/_pomocne/ except a shown image', async () => {
  const { clearHelpers } = await import('../scripts/work-classes.mjs');
  const fx = setup();
  try {
    const tmp = path.join(fx.project, 'w');
    const keep = path.join(tmp, '_pomocne', 'v1', 'a.png');
    for (const f of [keep, path.join(tmp, '_pomocne', 'v1', 'b.png'), path.join(tmp, '_pomocne', 'log.txt')]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'x'); }
    clearHelpers(tmp, [keep]);
    assert.deepEqual(fs.readdirSync(path.join(tmp, '_pomocne'), { recursive: true }).sort(), ['v1', path.join('v1', 'a.png')]);
  } finally {
    fx.cleanup();
  }
});
