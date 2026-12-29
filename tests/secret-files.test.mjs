// keep: guarded
// report-23589fde: request_secret (delivery file) leaves the value in clear text in `<T3 state>/secrets/files/` for 24 h and
// the write boundary refused the agent's rm. The risk it guards: the hook removes files, so only a path of the T3 form that
// this thread got is ever removed or opened for the agent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './helpers.mjs';
import { t3SecretFiles, ownSecretFile, removeSecretFiles } from '../scripts/secrets.mjs';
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
    fx.hook('post-tool-use.mjs', { tool_name: 'mcp__t3-code__request_secret', tool_input: { label: 'x', reason: 'y', delivery: 'file' }, tool_response: [{ type: 'text', text: JSON.stringify({ status: 'saved', file: mine }) }] });
    assert.deepEqual(readThreadState(fx.brain, fx.thread).secret_files, [mine]);
    { const r = rm(mine); assert.equal(decision(r), null, r.json.hookSpecificOutput?.permissionDecisionReason); }
    assert.equal(decision(rm(foreign)), 'deny');
    fx.hook('stop.mjs', { stop_hook_active: true, last_assistant_message: 'Hotovo.\n\n**Stav:** hotovo' });
    assert.ok(!fs.existsSync(mine), 'Stop removed the secret file of the turn');
    assert.ok(fs.existsSync(foreign));
    assert.deepEqual(readThreadState(fx.brain, fx.thread).secret_files, []);
  } finally { fs.rmSync(path.resolve(dir, '..', '..', '..'), { recursive: true, force: true }); fx.cleanup(); }
});

// report-8b702400 (operator 2026-12-29): the access to a server is asked from the persona that manages it, the operator only after it.
test('request_secret and an item for a server access go to the server persona first; without the setting, for another secret or after its no they pass', () => {
  const fx = setup();
  try {
    fs.writeFileSync(path.join(fx.root, '.agentic-domain'), '{"brain":"brain"}');
    const config = path.join(fx.root, 'install.json');
    fs.writeFileSync(config, '{"server_persona":"sysop"}');
    const env = { WORKFLOW_INSTALL_CONFIG: config };
    const card = (label, reason, e = env) => fx.hook('pre-tool-use.mjs', { tool_name: 'mcp__t3-code__request_secret', tool_input: { label, reason } }, { env: e });
    const no = card('Cloudflare API token', 'wrangler deploy');
    assert.equal(decision(no), 'deny');
    assert.match(no.json.hookSpecificOutput.permissionDecisionReason, /send --to @sysop\/main --level blocker/);
    for (const r of [card('Cloudflare API token', 'wrangler deploy', {}), card('Kód z prihlásenia Google', 'účet Analytics'), card('FTP prístup k webu', 'Sysop ho nemá.')]) assert.equal(decision(r), null);
    const end = (item) => JSON.stringify(fx.hook('stop.mjs', { last_assistant_message: `Hotovo.\n\n**Otázky na operátora:**\n1. ${item}\n\n**Stav:** otázka` }, { env }).json);
    assert.match(end('Odkiaľ mám vziať token Cloudflare pre web?'), /@sysop\/main/);
    assert.doesNotMatch(end('Mám cez SSH prístup zmazať staré logy?'), /@sysop\/main/);
  } finally { fx.cleanup(); }
});
