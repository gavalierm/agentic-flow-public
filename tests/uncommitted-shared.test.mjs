// ttl: 2027-03-15
// operator 2026-12-15 (a project): a thread left its own edits of two tracked results uncommitted in the main checkout of
// the project repo and ended its turns with a question; the pull of another thread failed on them. No dialog and no end of
// a turn while the thread's own edits lie uncommitted in a shared checkout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './helpers.mjs';
import { gitq } from './layout-2-helpers.mjs';
import { threadStateFile } from '../scripts/config.mjs';
import { fileHash } from '../scripts/own-files.mjs';

test('own uncommitted edit in a shared checkout: the dialog is refused and the turn does not end until it is settled', () => {
  const fx = setup();
  try {
    const file = path.join(fx.project, 'mapa.html');
    fs.writeFileSync(file, 'a\n');
    gitq(fx.project, 'add', 'mapa.html');
    gitq(fx.project, 'commit', '-q', '-m', 'mapa');
    fs.writeFileSync(file, 'a\nb\n');
    const sf = threadStateFile(fx.brain, 'a1');
    fs.mkdirSync(path.dirname(sf), { recursive: true });
    const st = fs.existsSync(sf) ? JSON.parse(fs.readFileSync(sf, 'utf8')) : { thread: 'a1' };
    fs.writeFileSync(sf, JSON.stringify({ ...st, own_edits: { [file]: fileHash(file) } }));
    const ask = () => fx.hook('pre-tool-use.mjs', { tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'Nasadiť zmenu šablóny do všetkých e-mailov?', header: 'Nasadenie', options: [{ label: 'Áno' }, { label: 'Nie' }] }] } }).json.hookSpecificOutput || {};
    assert.match(ask().permissionDecisionReason || '', /uncommitted in the shared checkout of the repo: .*mapa\.html/);
    const stop = fx.hook('stop.mjs', { stop_hook_active: false, last_assistant_message: 'Hotovo.\n\nStav: hotovo' }).json;
    assert.equal(stop.decision, 'block');
    assert.match(stop.reason, /mapa\.html/);
    gitq(fx.project, 'checkout', '--', 'mapa.html');
    assert.doesNotMatch(ask().permissionDecisionReason || '', /uncommitted/);
  } finally {
    fx.cleanup();
  }
});
