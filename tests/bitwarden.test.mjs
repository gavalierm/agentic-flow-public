// keep: guarded
// Operator 2026-12-30: "ak existuje napojený Bitwarden, tajomstvá sa musia v prvom rade uložiť tam, lebo sa stalo, že sa stratil
// token". The risk it guards: a secret with one copy is lost, a bad file destroys the good copy, a value gets into the output.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { setup, cleanEnv, PLUGIN_ROOT } from './helpers.mjs';

// A bws that keeps the secrets in a JSON file; BWS_DOWN: the server does not answer and the program echoes its command line.
const STUB = `#!/usr/bin/env node
const fs = require('fs'); const f = process.env.STUB_STORE; const a = process.argv.slice(2);
if (process.env.BWS_DOWN) { console.error('error', a.join(' ')); process.exit(1); }
if (process.env.BWS_ACCESS_TOKEN !== 'tok') process.exit(2);
const all = JSON.parse(fs.readFileSync(f, 'utf8')); const opt = (n) => (a.find((x) => x.startsWith('--' + n + '=')) || '').slice(n.length + 3);
const cmd = a[a.indexOf('secret') + 1]; let r = all;
if (cmd === 'create') { const [key, value] = a.slice(a.indexOf('--') + 1); r = { id: 'id' + all.length, key, value, note: opt('note') }; all.push(r); }
if (cmd === 'edit') { r = all.find((s) => s.id === a.at(-1)); r.value = opt('value'); }
fs.writeFileSync(f, JSON.stringify(all)); console.log(JSON.stringify(r));
`;

test('Bitwarden comes first: save, an outage, a changed file at the end of a turn, restore; no value in the output', { skip: process.platform === 'win32' }, async () => {
  const fx = setup();
  try {
    const at = (...p) => path.join(fx.root, ...p);
    fs.mkdirSync(at('bin')); fs.writeFileSync(at('bin', 'bws'), STUB, { mode: 0o755 });
    fs.writeFileSync(at('store.json'), '[]');
    fs.writeFileSync(at('bw.env'), 'BWS_ACCESS_TOKEN=tok\n');
    fs.writeFileSync(at('install.json'), JSON.stringify({ bitwarden: { token_file: at('bw.env'), project: 'p1' } }));
    const env = { PATH: `${at('bin')}:${process.env.PATH}`, STUB_STORE: at('store.json'), WORKFLOW_INSTALL_CONFIG: at('install.json'), XDG_CACHE_HOME: at('cache') };
    const store = () => Object.fromEntries(JSON.parse(fs.readFileSync(at('store.json'), 'utf8')).map((s) => [s.key, s.value]));
    const run = (args, input = '', extra = {}) => spawnSync(process.execPath, [path.join(PLUGIN_ROOT, 'bin', 'secret.mjs'), ...args], { cwd: fx.project, input, encoding: 'utf8', env: cleanEnv({ ...env, ...extra }) });
    const file = path.join(fx.brain, 'local', 'tajomstva', 'shop.env');

    let r = run(['save', file, '--key', 'TOKEN'], 'first-value\n');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /Bitwarden: brain\/shop\.env/);
    assert.equal(store()['brain/shop.env'], 'TOKEN=first-value\n');
    assert.equal(fs.readFileSync(file, 'utf8'), 'TOKEN=first-value\n');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);

    r = run(['save', file, '--key', 'OTHER'], 'second-value', { BWS_DOWN: '1' });
    assert.match(r.stdout, /NOT in Bitwarden \(bws secret list: failed/);
    assert.match(fs.readFileSync(file, 'utf8'), /^TOKEN=first-value\nOTHER=second-value\n/, 'an outage never loses the value');
    assert.doesNotMatch(r.stdout + r.stderr, /first-value|second-value/);

    // The end of a turn sends what is missing, also a file a command wrote; a session, an old copy and an empty file stay out.
    const dir = path.dirname(file);
    fs.writeFileSync(path.join(dir, 'key.txt'), 'whole-key');
    fs.writeFileSync(path.join(dir, 'shop-session.json'), '{}');
    fs.writeFileSync(path.join(dir, 'empty.env'), '');
    const stop = () => fx.hook('stop.mjs', { stop_hook_active: true, last_assistant_message: 'Hotovo.\n\n**Stav:** hotovo' }, { env });
    const until = async (ok) => { for (let i = 0; i < 100 && !ok(); i += 1) await new Promise((d) => { setTimeout(d, 50); }); assert.ok(ok(), JSON.stringify(Object.keys(store()))); };
    stop();
    await until(() => store()['brain/key.txt'] === 'whole-key' && /OTHER/.test(store()['brain/shop.env']));
    // A file overwritten by mistake: the good value stays in the store.
    fs.writeFileSync(path.join(dir, 'key.txt'), 'oops');
    stop();
    await until(() => store()['brain/key.txt'] === 'oops');
    assert.equal(store()['brain/key.txt (predošlá hodnota)'], 'whole-key');
    assert.ok(!Object.keys(store()).some((k) => /session|empty|stary/.test(k)));

    fs.rmSync(file);
    assert.equal(run(['restore', 'brain/shop.env', file]).status, 0);
    assert.match(fs.readFileSync(file, 'utf8'), /TOKEN=first-value/);
    assert.notEqual(run(['restore', 'brain/shop.env', file]).status, 0, 'never over an existing file');
    r = run(['list', 'shop']);
    assert.equal(r.stdout.split('\n')[0], 'brain/shop.env');
    assert.doesNotMatch(r.stdout, /value/);
  } finally { fx.cleanup(); }
});
