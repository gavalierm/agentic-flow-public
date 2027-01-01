// keep: core
// D-0042 (operator 2026-11-14): the workflow hook never holds the thread with a confirmation window. A step that needs the
// operator's consent (P-018: data git cannot restore) is refused with its reason and the way; leftovers of workflow tests
// (a wf-test-* fixture dir, an orphaned git worktree) are removed without consent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setup } from './helpers.mjs';
import { isAway, operatorAway } from '../scripts/away.mjs';
import { NO_ASK_WAY, testLeftover } from '../hooks/pre-tool-use.mjs';

const bash = (fx, command) => fx.hook('pre-tool-use.mjs', { tool_name: 'Bash', tool_input: { command }, cwd: fx.project }).json?.hookSpecificOutput || {};

test('D-0042: rm of a target git cannot restore is a deny with the reason and the way, never an ask', () => {
  const fx = setup();
  try {
    fx.hook('user-prompt-submit.mjs', { prompt: 'ďalej' });
    const data = path.join(fx.project, 'data');
    fs.mkdirSync(data);
    fs.writeFileSync(path.join(data, 'export.csv'), 'x\n');
    const out = bash(fx, `rm -rf ${data}`);
    assert.equal(out.permissionDecision, 'deny');
    assert.match(out.permissionDecisionReason, /targets not recoverable from git: .*data.*\(P-018\); the dialog names exactly: "[^"]*\/data"\. this step needs the operator's consent/);
    assert.ok(out.permissionDecisionReason.endsWith(NO_ASK_WAY), out.permissionDecisionReason);
    assert.ok(fs.existsSync(data), 'the data stays');
    // the deny locks nothing: a later call on the same path is checked by P-018 again, not refused as a bypass (P-054)
    assert.doesNotMatch(bash(fx, `rm -rf ${data}`).permissionDecisionReason || '', /P-054/);
  } finally { fx.cleanup(); }
});

test('D-0042: a subagent gets the deny too and no consent path', () => {
  const fx = setup();
  try {
    fs.writeFileSync(path.join(fx.project, 'notes.txt'), 'x\n');
    const out = fx.hook('pre-tool-use.mjs', { agent_id: 'sub-1', tool_name: 'Bash', tool_input: { command: `rm ${path.join(fx.project, 'notes.txt')}` }, cwd: fx.project }).json?.hookSpecificOutput || {};
    assert.equal(out.permissionDecision, 'deny');
  } finally { fx.cleanup(); }
});

// report-dd7a8da4: P-018 sent the agent to a dialog naming the exact targets, D-0039 refused the paths
// in it as internal marks; the dialog without paths got the yes and P-018 then refused the step. A target of a step refused
// for consent in this turn stays in the dialog, and the yes of that dialog lets the step pass.
test('D-0042 with D-0039: the dialog may name the paths of a step refused for consent, its yes lets the step pass', () => {
  const fx = setup();
  try {
    fx.hook('user-prompt-submit.mjs', { prompt: 'uprac to' });
    fs.mkdirSync(path.join(fx.project, 'local', 'cache'), { recursive: true });
    const a = path.join(fx.project, 'local', 'cache', 'stare.json');
    const other = path.join(fx.project, 'local', 'cache', 'ine.json');
    fs.writeFileSync(a, '{}\n');
    fs.writeFileSync(other, '{}\n');
    const cmd = 'rm local/cache/stare.json';
    assert.equal(bash(fx, cmd).permissionDecision, 'deny');
    const q = 'Upratujem staré súbory, ktoré vytvoril iný beh. Zmazať súbor local/cache/stare.json? Git ho neobnoví a nikto ho už nepoužíva.';
    const ask = (question) => fx.hook('pre-tool-use.mjs', { tool_name: 'AskUserQuestion', cwd: fx.project, tool_input: { questions: [{ question, header: 'Zmazanie', options: [
      { label: 'Zmazať (Recommended)', description: 'Súbor sa zmaže, lebo je to zvyšok starého behu.' },
      { label: 'Nechať', description: 'Súbor ostane na disku.' }] }] } }).json?.hookSpecificOutput || {};
    assert.notEqual(ask(q).permissionDecision, 'deny', 'the consent target is no internal mark');
    // another path is still a mark (a new turn, so the once-per-turn repeat does not let it pass)
    fx.hook('user-prompt-submit.mjs', { prompt: 'uprac aj toto' });
    assert.equal(bash(fx, cmd).permissionDecision, 'deny');
    const out = ask(q.replace('local/cache/stare.json', 'local/cache/ine.json'));
    assert.equal(out.permissionDecision, 'deny');
    assert.match(out.permissionDecisionReason, /local\/cache\/ine\.json \(file path\)/);
    assert.match(out.permissionDecisionReason, /targets of a step refused for consent \(P-018\)/);
    fx.hook('post-tool-use.mjs', { tool_name: 'AskUserQuestion', tool_input: { metadata: { source: 'consent: Zmazať' }, questions: [{ question: q, header: 'Zmazanie', options: [{ label: 'Zmazať (Recommended)' }, { label: 'Nechať' }] }] }, tool_response: { answers: { [q]: 'Zmazať (Recommended)' } } });
    const call = { tool_name: 'Bash', tool_input: { command: cmd }, cwd: fx.project, tool_use_id: 'c1' };
    const granted = fx.hook('pre-tool-use.mjs', call).json?.hookSpecificOutput || {};
    assert.equal(granted.permissionDecision, 'allow', granted.permissionDecisionReason);
    assert.ok(fs.existsSync(other), 'nothing else is touched');
    // One yes, one run: the consent is spent when the call ran (PostToolUse), not before it (audit 2026-11-22).
    fx.hook('post-tool-use.mjs', { ...call, hook_event_name: 'PostToolUse', tool_response: { stdout: '' } });
    assert.equal(bash(fx, cmd).permissionDecision, 'deny', 'the same call after its run needs a new yes');
  } finally { fx.cleanup(); }
});

// report-dd7a8da4 (follow-up): `cd <repo>; rm local/.env local/s.json; ls -a local local/tajomstva` — the folders ls only
// reads counted as targets the dialog had to name, so the yes of a dialog naming both files paired with nothing.
test('D-0042: the yes pairs with the files a shell command removes, not with the folders it only reads', () => {
  const fx = setup();
  try {
    fx.hook('user-prompt-submit.mjs', { prompt: 'zmaž' });
    fs.mkdirSync(path.join(fx.project, 'local', 'tajomstva'), { recursive: true });
    fs.writeFileSync(path.join(fx.project, 'local', '.env'), 'A=b\n');
    fs.writeFileSync(path.join(fx.project, 'local', 'shoptet-session.json'), '{}\n');
    const cmd = `cd ${fx.project}; rm local/.env local/shoptet-session.json; ls -a local local/tajomstva`;
    assert.equal(bash(fx, cmd).permissionDecision, 'deny');
    const q = 'Ochrana dát chce potvrdenie s presnými cestami. Zmazať tieto dva súbory, ktorých kópie sú už v priečinku tajomstiev: local/.env a local/shoptet-session.json?';
    const dialog = { questions: [{ question: q, header: 'Zmazanie', options: [
      { label: 'Áno, zmaž (Recommended)', description: 'Oba súbory sa zmažú, lebo ich kópie už sú v priečinku tajomstiev.' },
      { label: 'Nie', description: 'Súbory ostanú.' }] }] };
    assert.notEqual(fx.hook('pre-tool-use.mjs', { tool_name: 'AskUserQuestion', tool_use_id: 'd1', cwd: fx.project, tool_input: { ...dialog, metadata: { source: 'consent: Áno, zmaž' } } }).json?.hookSpecificOutput?.permissionDecision, 'deny');
    // The harness gives the hook after the dialog no metadata; the consent named before it holds (operator 2026-12-31).
    fx.hook('post-tool-use.mjs', { tool_name: 'AskUserQuestion', tool_use_id: 'd1', tool_input: dialog, tool_response: { answers: { [q]: 'Áno, zmaž (Recommended)' } } });
    const out = bash(fx, cmd);
    assert.equal(out.permissionDecision, 'allow', out.permissionDecisionReason);
  } finally { fx.cleanup(); }
});

// Night watch 2027-01-01: the first reason that needed a consent hid every later check, so one yes carried the whole command.
test('D-0042: a yes carries only what the dialog names, and no refusal hides behind a consent', () => {
  const fx = setup();
  try {
    const say = (prompt) => fx.hook('user-prompt-submit.mjs', { prompt });
    const yes = (q) => fx.hook('post-tool-use.mjs', { tool_name: 'AskUserQuestion', tool_input: { metadata: { source: 'consent: Áno' }, questions: [{ question: q, header: 'Krok', options: [{ label: 'Áno' }, { label: 'Nie' }] }] }, tool_response: { answers: { [q]: 'Áno' } } });
    const reset = 'git reset --hard origin/main';
    for (const more of ['git clean -fd', 'git branch -D dolezita', 'git commit --no-verify -m x', 'chmod -R 777 src', 'echo x | tee .claude/settings.json', 'git -C ../other reset --hard origin/main']) {
      say('vráť vetvu');
      yes('Vrátiť vetvu na origin/main?');
      assert.equal(bash(fx, `${reset} && ${more}`).permissionDecision, 'deny', more);
    }
    assert.equal(bash(fx, reset).permissionDecision, 'allow', 'the named step alone passes');
    const both = `${reset} && git clean -fd`;
    assert.match(bash(fx, both).permissionDecisionReason, /names exactly: "origin\/main", "git clean"/);
    yes('Vrátiť vetvu na origin/main a zmazať nesledované súbory (git clean)?');
    assert.equal(bash(fx, both).permissionDecision, 'allow');
    // A step without a target of its own stands alone; its output and a device are no targets.
    say('ďalej');
    assert.match(bash(fx, 'git commit --no-verify -m x && git config core.hooksPath /dev/null').permissionDecisionReason, /run each as its own command/);
    yes('Spustiť npm test?');
    assert.equal(bash(fx, 'npm test && git commit --no-verify -m x').permissionDecision, 'deny');
    yes('Spustiť chmod -R u+w src a zmeniť .claude/settings.json?');
    fs.mkdirSync(path.join(fx.project, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(fx.project, '.claude', 'settings.json'), '{}\n');
    for (const one of ['chmod -R u+w src 2>/dev/null', 'echo x > .claude/settings.json']) assert.equal(bash(fx, one).permissionDecision, 'allow', one);
    yes('Vrátiť vetvu na origin/main ešte raz?');
    assert.equal(bash(fx, `${reset} 2>&1\necho hotovo`).permissionDecision, 'allow');
    // A safe form excuses itself only.
    say('ďalej');
    assert.equal(bash(fx, `git clean -n && ${reset}`).permissionDecision, 'deny');
    fs.writeFileSync(path.join(fx.project, 'a.txt'), 'x\n');
    assert.notEqual(bash(fx, 'cp a.txt /dev/null').permissionDecision, 'deny');
  } finally { fx.cleanup(); }
});

// report-6364957b (operator 2026-12-30): no dialog while the operator sleeps. Facts only (operator 2026-12-31): the hour and
// the silence, read from T3; no word of a message decides.
test('P-061: away is read from the last message of the operator in T3, a message of an agent does not count', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-t3-'));
  try {
    fs.mkdirSync(path.join(home, 'userdata'), { recursive: true });
    const db = new DatabaseSync(path.join(home, 'userdata', 'statev2.sqlite'));
    db.exec('create table orchestration_v2_projection_messages (role text, created_at text, payload_json text); create table orchestration_v2_projection_runtime_requests (kind text, status text, resolved_at text)');
    const night = new Date(2026, 11, 20, 2, 0).getTime();
    const say = (ago, createdBy) => db.prepare('insert into orchestration_v2_projection_messages values (?,?,?)').run('user', new Date(night - ago).toISOString(), JSON.stringify({ text: 'x', createdBy }));
    say(3600_000, 'user');
    say(1000, 'agent');
    assert.equal(operatorAway(night, path.join(home, 'userdata')), true);
    say(60_000, 'user');
    assert.equal(operatorAway(night, path.join(home, 'userdata')), false);
    db.close();
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('P-061: night counts only after silence in every thread', () => {
  const at = (h, m = 0) => new Date(2026, 11, 30, h, m).getTime();
  const seen = (messageAt, seenAt = 0, text = 'ďalej') => ({ messageAt, seenAt, text });
  assert.equal(isAway(seen(at(2)), at(2, 30)), true);
  assert.equal(isAway(seen(at(2)), at(2, 10)), false);
  assert.equal(isAway(seen(at(1), at(2, 20)), at(2, 30)), false, 'an answered dialog is a sign of them');
  assert.equal(isAway(seen(at(10)), at(15)), false, 'silence by day is no sleep');
  assert.equal(isAway({ messageAt: NaN }, at(2)), false);
});
