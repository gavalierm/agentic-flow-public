// keep: guarded
// report-23589fde: request_secret (delivery file) leaves the value in clear text in `<T3 state>/secrets/files/` for 24 h and
// the write boundary refused the agent's rm. The risk it guards: the hook removes files, so only a path of the T3 form that
// this thread got is ever removed or opened for the agent.
import { test } from 'node:test';
import { serverRule } from '../scripts/rules.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './helpers.mjs';
import { t3SecretFiles, ownSecretFile, removeSecretFiles, secretCard, keepSecrets } from '../scripts/secrets.mjs';
import { readThreadState } from '../scripts/config.mjs';

const decision = (r) => r.json.hookSpecificOutput?.permissionDecision || null;
const HEX = 'a'.repeat(32);

test('t3SecretFiles: paths from the answer of request_secret only; removeSecretFiles removes only the T3 form', () => {
  const tool_name = 'mcp__t3-code__request_secret';
  const f = `/srv/t3/userdata/secrets/files/${HEX}`;
  const g = f.replace(/a{32}$/, 'b'.repeat(32));
  assert.deepEqual(t3SecretFiles({ tool_name, tool_response: [{ type: 'text', text: JSON.stringify({ status: 'saved', file: f }) }] }), [f]);
  assert.deepEqual(t3SecretFiles({ tool_name, tool_response: { status: 'saved', files: { email: f, password: g } } }), [f, g]);
  assert.deepEqual(t3SecretFiles({ tool_name, tool_response: `saved to ${f}.` }), [f]);
  assert.deepEqual(t3SecretFiles({ tool_name, tool_response: { status: 'declined' } }), []);
  assert.deepEqual(t3SecretFiles({ tool_name: 'Bash', tool_response: { stdout: f } }), [], 'another tool names no secret file');
  assert.ok(ownSecretFile({ secret_files: [f] }, f));
  assert.ok(!ownSecretFile({ secret_files: [f] }, g), 'a file of another thread stays closed');
  assert.ok(!ownSecretFile({ secret_files: ['/etc/passwd'] }, '/etc/passwd'));
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), 'wf-secret-'));
  try {
    const other = path.join(dir, 'keep.txt');
    fs.writeFileSync(other, 'x');
    assert.equal(removeSecretFiles([other, path.join(dir, 'secrets', 'files', 'short')]), 0);
    assert.ok(fs.existsSync(other), 'a path that is not a T3 secret file is never removed');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('hooks: the thread may rm the secret file it got; Stop removes what is left at the end of the turn', () => {
  const fx = setup();
  fs.writeFileSync(path.join(fx.root, '.agentic-domain'), '{"brain":"brain"}');
  const dir = path.join(fs.mkdtempSync(path.join(path.dirname(fx.root), 'wf-t3-')), 'userdata', 'secrets', 'files');
  try {
    fs.mkdirSync(dir, { recursive: true });
    const [mine, foreign] = [path.join(dir, HEX), path.join(dir, 'c'.repeat(32))];
    for (const f of [mine, foreign]) fs.writeFileSync(f, 'value');
    const rm = (f) => fx.hook('pre-tool-use.mjs', { tool_name: 'Bash', tool_input: { command: `rm -f ${f}` } });
    assert.equal(decision(rm(mine)), 'deny', 'before the card the file is outside the domain');
    const told = fx.hook('post-tool-use.mjs', { tool_name: 'mcp__t3-code__request_secret', tool_input: { label: 'x', reason: 'y', delivery: 'file' }, tool_response: [{ type: 'text', text: JSON.stringify({ status: 'saved', file: mine }) }] });
    assert.match(told.json.hookSpecificOutput.additionalContext, /local\/tajomstva\/x\/ \(hodnota\)/);
    assert.deepEqual(readThreadState(fx.brain, fx.thread).secret_files, [mine]);
    { const r = rm(mine); assert.equal(decision(r), null, r.json.hookSpecificOutput?.permissionDecisionReason); }
    assert.equal(decision(rm(foreign)), 'deny');
    fx.hook('stop.mjs', { stop_hook_active: true, last_assistant_message: 'Hotovo.\n\n**Stav:** hotovo' });
    assert.ok(!fs.existsSync(mine), 'Stop removed the secret file of the turn');
    assert.equal(fs.readFileSync(path.join(fx.brain, 'local', 'tajomstva', 'x', 'hodnota'), 'utf8'), 'value', 'the unsaved value is kept');
    assert.ok(fs.existsSync(foreign));
    assert.deepEqual(readThreadState(fx.brain, fx.thread).secret_files, []);
  } finally { fs.rmSync(path.resolve(dir, '..', '..', '..'), { recursive: true, force: true }); fx.cleanup(); }
});

// report-23fdf9cd (operator 2026-12-29): Stop deleted a value the agent had not saved, and the operator typed one access four times.
test('keepSecrets: an unsaved value goes to local/tajomstva of the brain; a saved one, a one-time code and an old copy are handled', () => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), 'wf-keep-'));
  try {
    const [t3, brain, repo] = ['secrets/files', 'brain', 'repo'].map((d) => path.join(root, d));
    for (const d of [t3, brain, path.join(repo, 'local', 'tajomstva')]) fs.mkdirSync(d, { recursive: true });
    const card = (label, values) => {
      const files = Object.fromEntries(Object.entries(values).map(([k, v], i) => { const f = path.join(t3, String(i).repeat(32)); fs.writeFileSync(f, v); return [k, f]; }));
      return secretCard({ tool_name: 'mcp__t3-code__request_secret', tool_input: { label, fields: Object.keys(values).map((name) => ({ name, label: name, secret: name === 'password' })) }, tool_response: { status: 'saved', files } });
    };
    const dir = path.join(brain, 'local', 'tajomstva', 'ftp-pristup-k-webu');
    const [first, second, third] = ['first', 'second', 'third'].map((n) => `${n}-value`);
    assert.deepEqual(keepSecrets([card('FTP prístup k webu', { host: 'ftp.example.com', password: first })], brain, [repo]), [dir]);
    assert.equal(fs.readFileSync(path.join(dir, 'password'), 'utf8'), first);
    assert.equal(fs.readFileSync(path.join(dir, 'host'), 'utf8'), 'ftp.example.com');
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, 'password')).mode & 0o777, 0o600);
    keepSecrets([card('FTP prístup k webu', { host: 'ftp.example.com', password: second })], brain, [repo]);
    assert.equal(fs.readFileSync(path.join(dir, 'password'), 'utf8'), second);
    assert.equal(fs.readdirSync(dir).filter((f) => f.startsWith('password.stary-')).length, 1, 'the old value stays beside');
    fs.writeFileSync(path.join(repo, 'local', 'tajomstva', 'shop.env'), `PASS=${third}\n`);
    assert.deepEqual(keepSecrets([card('Obchod', { user: 'me', password: third })], brain, [repo]), [], 'the agent saved it itself');
    // No word of a label decides (operator 2026-12-31): only a field named …_once is not kept.
    assert.equal(card('Obchod', { code_once: 'x' }), null);
    for (const label of ['Overovací kód z prihlásenia', 'Zip-Code service key']) assert.ok(card(label, { password: 'x' }), label);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// report-8b702400 (operator 2026-12-29): the access to a server is asked from the persona that manages it, the operator only after it.
test('request_secret for a server access goes to the server persona first; without the setting, for another secret or after its no they pass', () => {
  const fx = setup();
  try {
    fs.writeFileSync(path.join(fx.root, '.agentic-domain'), '{"brain":"brain"}');
    const config = path.join(fx.root, 'install.json');
    fs.writeFileSync(config, '{"server_persona":"sysop"}');
    const env = { WORKFLOW_INSTALL_CONFIG: config };
    // Operator 2026-12-31: a step in Cloudflare went to the operator, the thread did not know who runs it.
    const rule = (brain, e) => serverRule(brain, e);
    assert.match(rule(fx.brain, env), /@sysop\/main/);
    assert.deepEqual([rule(fx.brain, { WORKFLOW_INSTALL_CONFIG: '/nonexistent/x.json' }), rule('/x/agent-sysop', env)], [null, null], 'not set, or its own brain');
    assert.match(fx.run('rules.mjs', [], { env }).out, /### P-058[^#]*agent @sysop/);
    const card = (label, reason, e = env) => fx.hook('pre-tool-use.mjs', { tool_name: 'mcp__t3-code__request_secret', tool_input: { label, reason } }, { env: e });
    const no = card('Cloudflare API token', 'wrangler deploy');
    assert.equal(decision(no), 'deny');
    assert.match(no.json.hookSpecificOutput.permissionDecisionReason, /send --to @sysop\/main --level blocker/);
    for (const r of [card('Cloudflare API token', 'wrangler deploy', {}), card('Kód z prihlásenia Google', 'účet Analytics'), card('FTP prístup k webu', 'Sysop ho nemá.')]) assert.equal(decision(r), null);
    const read = (from, state) => fx.hook('post-tool-use.mjs', { tool_name: 'Bash', tool_input: { command: 'node comms.mjs receive --id 1' }, tool_response: { stdout: `1 | blocker | from ${from} (@${from}/main) thread a | to thread b | reply_to 2 | state ${state} | done/read | t\n--- body ---\nx` } }, { env });
    for (const [from, state] of [['other', 'hotovo'], ['sysop', 'čakám']]) { read(from, state); assert.equal(decision(card('Cloudflare API token', 'wrangler deploy')), 'deny'); }
    read('sysop', 'hotovo');
    assert.equal(decision(card('Cloudflare API token', 'wrangler deploy')), null, 'the persona answered this thread (report-23fdf9cd)');
  } finally { fx.cleanup(); }
});
