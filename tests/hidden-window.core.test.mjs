// keep: core
// Windows: a process without a console (a background push, the board, a hook) that starts a program without windowsHide
// opens a console window of its own. Fixed for one call on 2026-11-18, it came back on 2027-01-01 as a flood of windows
// of the background git push, so the rule stands on every start in the code, not on the calls somebody remembered.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// An interactive program in the terminal of the person who ran the command: its window is the point.
const INTERACTIVE = new Set(['bin/thread.mjs']);
const START = /(?<![.\w'"`])(?:spawn|spawnSync|execFile|execFileSync|execSync|fork)\(/g;
// A start passed in for the tests (`run = spawnSync`) is the same start under another name.
const INJECTED = /(?<![.\w'"`])(?:run|spawn|spawnSync|execFile|execFileSync|execSync|fork)\(/g;

/** The text of a call up to its closing bracket; brackets inside a string do not count. */
function callText(text, from) {
  let depth = 0;
  let quote = null;
  for (let i = text.indexOf('(', from); i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; continue; }
    if ('\'"`'.includes(c)) quote = c;
    else if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c) && --depth === 0) return text.slice(from, i + 1);
  }
  return text.slice(from);
}

test('every program the workflow starts hides its console window', () => {
  const bare = [];
  for (const dir of ['bin', 'scripts', 'hooks', 'skills']) {
    for (const rel of fs.readdirSync(path.join(ROOT, dir), { recursive: true })) {
      const name = path.posix.join(dir, String(rel).split(path.sep).join('/'));
      if (!/\.[mc]?js$/.test(name) || name.includes('node_modules/') || INTERACTIVE.has(name)) continue;
      const text = fs.readFileSync(path.join(ROOT, name), 'utf8');
      if (!text.includes('child_process')) continue;
      for (const m of text.matchAll(/\brun = spawnSync/.test(text) ? INJECTED : START)) {
        if (/^\s*(\/\/|\/?\*)/.test(text.slice(text.lastIndexOf('\n', m.index) + 1))) continue;
        const call = callText(text, m.index);
        // Options built before the call (`opts`) carry the field there.
        if (!call.includes('windowsHide') && !(/,\s*opts\)$/.test(call) && /const opts = \{[^\n]*windowsHide: true/.test(text))) bare.push(`${name}:${text.slice(0, m.index).split('\n').length}`);
      }
    }
  }
  assert.deepEqual(bare, [], 'add windowsHide: true to the options of these starts');
});
