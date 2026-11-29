// keep: guarded
// A Claude account of T3 with its own home folder gets a link to the one workflow clone (operator 2026-11-29: a thread of
// a second account worked 5 days in a workflow project without hooks and topic). What is already at the path stays.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { linkPluginToProviders } from '../scripts/t3-setup.mjs';

test('every Claude account of T3 gets the plugin link once; an existing folder, another driver and a missing home are left alone', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-providers-'));
  try {
    const install = path.join(home, '.claude', 'skills', 'workflow');
    fs.mkdirSync(path.join(install, '.claude-plugin'), { recursive: true });
    fs.mkdirSync(path.join(home, '.claude_two'));
    fs.mkdirSync(path.join(home, '.claude_own', 'skills', 'workflow'), { recursive: true });
    fs.writeFileSync(path.join(home, '.claude_own', 'skills', 'workflow', 'mine.txt'), 'the clone of the operator');
    fs.mkdirSync(path.join(home, '.codex_home'));
    const settingsFile = path.join(home, 'settings.json');
    fs.writeFileSync(settingsFile, JSON.stringify({ providerInstances: {
      main: { driver: 'claudeAgent', config: { homePath: '~/.claude' } },
      two: { driver: 'claudeAgent', config: { homePath: '~/.claude_two' } },
      own: { driver: 'claudeAgent', config: { homePath: path.join(home, '.claude_own') } },
      gone: { driver: 'claudeAgent', config: { homePath: '~/.claude_gone' } },
      plain: { driver: 'claudeAgent', config: {} },
      codex: { driver: 'codex', config: { homePath: '~/.codex_home' } },
    } }));
    const opts = { env: {}, settingsFile, install, home };
    const lines = linkPluginToProviders(opts);
    assert.equal(lines.length, 1, lines.join('\n'));
    assert.match(lines[0], /linked into the Claude account two/);
    const link = path.join(home, '.claude_two', 'skills', 'workflow');
    assert.equal(fs.realpathSync(link), fs.realpathSync(install));
    assert.ok(!fs.lstatSync(install).isSymbolicLink(), 'the clone itself is not replaced');
    assert.equal(fs.readFileSync(path.join(home, '.claude_own', 'skills', 'workflow', 'mine.txt'), 'utf8'), 'the clone of the operator');
    assert.ok(!fs.existsSync(path.join(home, '.claude_gone')) && !fs.existsSync(path.join(home, '.codex_home', 'skills')));
    assert.deepEqual(linkPluginToProviders(opts), [], 'the second run changes nothing');
    assert.deepEqual(linkPluginToProviders({ ...opts, settingsFile: path.join(home, 'none.json') }), [], 'no T3 settings: nothing');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
