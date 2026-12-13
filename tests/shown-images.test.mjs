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
