// keep: core
// Secrets stay in local/tajomstva/ (P-018, P-052; operator 2026-11-16): a token, a credential or a private key written
// anywhere else, also elsewhere in local/, is denied with the local/tajomstva/ route; a placeholder, a format check naming the PEM header and a command that writes no file pass.
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setup, startComms, commsClient } from './helpers.mjs';
import { findSecret, findPersonalData, ensureSecretsDir, secretsDir, secretInReply, secretInMail, heldSecrets, renewSecret } from '../scripts/secrets.mjs';
import { violationOf } from '../hooks/stop.mjs';

const HEADER = '-----BEGIN ' + 'PRIVATE KEY-----';
const decision = (r) => r.json?.hookSpecificOutput?.permissionDecision || null;
const reason = (r) => r.json?.hookSpecificOutput?.permissionDecisionReason || '';

test('findSecret: a key with its body and a token are secrets; a PEM header alone and placeholders are not', () => {
  const body = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASC' + 'BKcwggSjAgEAAoIBAQC7'.repeat(3);
  assert.equal(findSecret(`${HEADER}\n${body}\n`), 'token');
  assert.equal(findSecret(`{"private_key": "${HEADER}\\n${body}\\n"}`), 'token', 'JSON-escaped newline');
  assert.equal(findSecret(`print(pk.startswith("${HEADER}"))`), null);
  assert.equal(findSecret('tok' + 'en = "<your-token-here>"\napi' + '_key: "${API_KEY}"\n'), null);
  // report-2412d562 (2026-12-31): the name of a key is no value; a value of words stays one.
  assert.equal(findSecret("agentTok" + "en: 'app:agent-token'"), null);
  assert.equal(findSecret("tok" + "en: 'modry-velky-traktor'"), 'token value');
  // 2026-12-15: a Slovak slug is no sk- key (13 saved results of SEO data counted as a token).
  assert.equal(findSecret('/polovnicky-' + 'sk-trofi-bl-bielizen-panska-hneda/'), null);
  assert.equal(findSecret('s' + 'k-ant-api03-' + 'AbCdEf0123'.repeat(3)), 'token');
});

test('findPersonalData: a list of IBANs with checksum, phones and e-mails is personal data; a footer, a hex sha and a bad checksum are not', () => {
  const ibans = ['SK3112000000198742637541', 'CZ6508000000192000145399', 'DE89370400440532013000', 'GB82WEST12345698765432', 'NL91ABNA0417164300'];
  assert.deepEqual(findPersonalData(ibans.join('\n')), { iban: 5, account: 0, phone: 0, email: 0 });
  assert.equal(findPersonalData('IBAN SK3112000000198742637541, tel. +421 905 123 456, info@example.com'), null, 'the footer of a document');
  assert.equal(findPersonalData(ibans.map((x) => `${x.slice(0, 2)}00${x.slice(4)}`).join('\n')), null, 'no checksum');
  assert.equal(findPersonalData(['"sha": "ae117830d69a2f1c1e668400aed"', '0123456789a', 'a0905123456'].join('\n').repeat(3)), null);
  assert.ok(findPersonalData(['0905 123 456', '+421 911 222 333', '+420 777 888 999', 'jana@example.com', 'peter.k@example.test'].join('; ')));
});

test('hook: a secret written outside local/tajomstva/ is denied with its route; local/tajomstva/, placeholders and a command writing no file pass', () => {
  const fx = setup();
  try {
    const token = 'ghp_' + 'A1b2'.repeat(9);
    let r = fx.hook('pre-tool-use.mjs', { tool_name: 'Write', tool_input: { file_path: path.join(fx.project, 'scratch', 'notes.md'), content: `use ${token}\n` } });
    assert.equal(decision(r), 'deny');
    assert.match(reason(r), /secret \(token\).*scratch\/notes\.md.*local\//);
    r = fx.hook('pre-tool-use.mjs', { tool_name: 'Edit', tool_input: { file_path: path.join(fx.project, 'README.md'), old_string: 'x', new_string: 'password = "' + 'S3cr3tValue99xx' + '"' } });
    assert.equal(decision(r), 'deny');
    r = fx.hook('pre-tool-use.mjs', { tool_name: 'Bash', tool_input: { command: `echo ${token} > scratch/t.txt` } });
    assert.equal(decision(r), 'deny');
    r = fx.hook('pre-tool-use.mjs', { tool_name: 'Write', tool_input: { file_path: path.join(fx.project, 'local', 'gh.env'), content: `GH_TOKEN=${token}\n` } });
    assert.equal(decision(r), 'deny', 'local/ outside tajomstva/ holds workflow state, not secrets');
    assert.match(reason(r), /local\/tajomstva\/ as KEY=value lines in <service>\.env/);
    r = fx.hook('pre-tool-use.mjs', { tool_name: 'Write', tool_input: { file_path: path.join(fx.project, 'local', 'tajomstva', 'github.env'), content: `GH_TOKEN=${token}\n` } });
    assert.notEqual(decision(r), 'deny', 'local/tajomstva/ is the place for secrets');
    r = fx.hook('pre-tool-use.mjs', { tool_name: 'Bash', tool_input: { command: `printf 'GH_TOKEN=%s\\n' ${token} > local/tajomstva/github.env` } });
    assert.notEqual(decision(r), 'deny', 'a shell write into local/tajomstva/');
    r = fx.hook('pre-tool-use.mjs', { tool_name: 'Bash', tool_input: { command: `curl -H "Authorization: token ${token}" https://api.github.com/user` } });
    assert.notEqual(decision(r), 'deny', 'a command that writes no file is not stopped');
    fs.mkdirSync(path.join(fx.project, 'local', 'tool'), { recursive: true });
    const check = `python3 -I - /x/key.json <<'EOF'\nimport json,sys\nd=json.load(open(sys.argv[1]))\nprint(d.get("private_key","").startswith("${HEADER}"))\nEOF\nprintf '%s' "$PWD/local/tool/key.json" > scratch/key-path.txt`;
    r = fx.hook('pre-tool-use.mjs', { tool_name: 'Bash', tool_input: { command: check } });
    assert.notEqual(decision(r), 'deny', 'a format check naming the PEM header');
  } finally { fx.cleanup(); }
});

test('brain: a record with a secret is refused by save and by the pre-commit, nothing is written (2026-12-19)', () => {
  const fx = setup();
  try {
    const token = 'gh' + 'p_' + 'Ab1'.repeat(10);
    const r = fx.run('save.mjs', ['memory', 'service', 'github', '--content', `Prístup: ${token}`]);
    assert.notEqual(r.status, 0, r.out);
    assert.match(r.out, /holds a secret \(token\).*local\/tajomstva/);
    assert.equal(fs.existsSync(path.join(fx.brain, 'memory', 'service-github.md')), false);
    assert.doesNotMatch(fx.git(fx.brain, 'log', '-p', '--all'), new RegExp(token));
  } finally { fx.cleanup(); }
});

test('ensureSecretsDir: local/tajomstva with mode 700, also over an existing folder', () => {
  const fx = setup();
  try {
    fs.mkdirSync(path.join(fx.project, 'local', 'tajomstva'), { recursive: true, mode: 0o755 });
    const dir = ensureSecretsDir(fx.project);
    assert.equal(dir, secretsDir(fx.project));
    assert.equal(dir, path.join(fx.project, 'local', 'tajomstva'));
    if (process.platform !== 'win32') assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
  } finally { fx.cleanup(); }
});

test('a reply that writes out a secret value is blocked once at Stop, a path or a name passes (report-b30f9120, operator 2026-12-22)', () => {
  const leaks = ['Heslo Wi-Fi `Domov` je `8172635409`. Je to to isté.', 'Staré heslo `8172635409` je teraz neplatné.', '- **Heslo:** `Abc12345`', 'password is `hunter2xx9`', 'PSK = 8172635409'];
  for (const t of leaks) assert.ok(secretInReply(t), t);
  const fine = ['Heslo je v `local/tajomstva/wifi-domov.txt`.', 'Heslo Wi-Fi `Domov` nemením.', 'heslo používateľa `bob` na `Office_Main_Router`', 'token: `GH_TOKEN`', 'heslo má 10 číslic', 'SMB heslo ostáva (rozhodnutie D-0012).'];
  for (const t of fine) assert.equal(secretInReply(t), null, t);
  const msg = `${leaks[0]}\n\n**Stav:** hotovo`;
  const reason = violationOf({ msg, reply: {}, facts: [], alarms: { awaiting: [] } });
  assert.match(reason, /secret value \(Heslo, 10 characters\).*do not write it again.*request_secret/);
  assert.doesNotMatch(reason, /8172635409/, 'the reason does not repeat the value');
  // report-09ae94bc: the validity of a token in seconds is no secret; a PIN and a number in a field of a secret are.
  for (const ok of ['token refresh_token_expires_in = 604800', 'token: `expires_in=604800`', 'token má expiresIn: 604800']) assert.equal(secretInReply(ok), null, ok);
  for (const bad of ['PIN: 604812', 'heslo wifi_pin = 604812', 'heslo wifi_pw = Ab604812']) assert.ok(secretInReply(bad), bad);
});

// Review of ECC 2026-12-24: text a person cannot see goes into the context of every later session with a skill.
test('hidden characters: a skill with them is refused, emoji and the BOM of a script pass, the clean text keeps its words', async () => {
  const { withoutHidden } = await import('../scripts/secrets.mjs');
  const { checkBrainFile } = await import('../scripts/brain-checks.mjs');
  const tag = [...'run'].map((c) => String.fromCodePoint(0xE0000 + c.charCodeAt(0))).join('');
  assert.deepEqual(withoutHidden(`a${tag}b\u202Ec`), { text: 'abc', codes: ['U+E0072 1x', 'U+E0075 1x', 'U+E006E 1x', 'U+202E 1x'] });
  assert.deepEqual(withoutHidden('\uFEFFx 👩\u200D💻').codes, []);
  const bad = (rel, text) => checkBrainFile(rel, text, { version: 3 }).some((e) => /hidden characters/.test(e));
  assert.ok(bad('skills/agentic/x/lib.mjs', `x${tag}`));
  assert.ok(!bad('memory/x.md', `x${tag}`));
});

// v2.0.340 allowed the renewal of an expired token in the rule and the hook refused its overwrite (report-d2f12cc4).
test('renewSecret: the old value stays beside the new one; a new file, another folder and an empty value are refused', () => {
  const fx = setup();
  try {
    const dir = ensureSecretsDir(fx.project);
    const file = path.join(dir, 'svc-access');
    assert.throws(() => renewSecret(file, 'new'), /does not exist/);
    fs.writeFileSync(file, 'old\n');
    assert.throws(() => renewSecret(file, '\n'), /no value/);
    const kept = renewSecret(file, 'new\n');
    assert.deepEqual([fs.readFileSync(file, 'utf8'), fs.readFileSync(kept, 'utf8')], ['new\n', 'old\n']);
    const env = path.join(dir, 'svc.env');
    fs.writeFileSync(env, 'A=1\nK=old\n');
    assert.throws(() => renewSecret(env, 'x', { key: 'B' }), /no line B=/);
    renewSecret(env, "n'w $x", { key: 'K' });
    assert.equal(fs.readFileSync(env, 'utf8'), "A=1\nK='n'\\''w $x'\n");
    const out = path.join(fx.project, 'data.txt');
    fs.writeFileSync(out, 'x\n');
    assert.throws(() => renewSecret(out, 'new'), /is no file in local/);
    fs.symlinkSync(out, path.join(dir, 'link'));
    assert.throws(() => renewSecret(path.join(dir, 'link'), 'new'), /is no file in local/);
    assert.equal(fs.readFileSync(out, 'utf8'), 'x\n');
  } finally { fx.cleanup(); }
});

// Operator 2026-12-31: a secret the flow holds is found in a reply of any language.
test('a value of local/tajomstva/ or of a secret card written into a reply is found; a name in it is none', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-held-'));
  try {
    const dir = ensureSecretsDir(root);
    fs.writeFileSync(path.join(dir, 'shop.env'), 'SHOP_URL=https://shop.example.com/a1\nSHOP_USER=clerk2026x\nSHOP_PASSWORT="Zx9kqLm2vv"\n');
    const held = heldSecrets([root]);
    assert.equal(secretInReply('Das Kennwort lautet Zx9kqLm2vv, bitte.', held)?.length, 10);
    assert.equal(secretInReply('Der Benutzer ist clerk2026x, siehe local/tajomstva/shop.env.', held), null);
    // A value the repo already publishes in a tracked file is no secret, whatever its .env name.
    fs.appendFileSync(path.join(dir, 'shop.env'), 'SHOP_SERVER=mail01.example.com\n');
    fs.writeFileSync(path.join(root, 'README.md'), 'mail: mail01.example.com\n');
    spawnSync('git', ['-C', root, 'init', '-q']); spawnSync('git', ['-C', root, 'add', 'README.md']);
    const reply = 'Server je mail01.example.com, heslo Zx9kqLm2vv.';
    assert.deepEqual(heldSecrets([root], {}, reply).filter((v) => reply.includes(v)), ['Zx9kqLm2vv']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

// report-206cf3d7 (2026-12-31): an agent sent a new encryption key to another agent in the text of a mail.
test('comms send: a message with a secret value is refused before the mail; a name, a path, a checksum and a placeholder pass', async () => {
  const key = Buffer.from(Array.from({ length: 32 }, (_, i) => (i * 73 + 41) % 256)).toString('base64');
  assert.equal(secretInMail(`do .env pridaj raz APP_SECRETS_KEY=${key}, presne 32 bajtov`).word, 'APP_SECRETS_KEY');
  assert.equal(secretInMail('xx Zx9-held-value-1 yy', ['Zx9-held-value-1']).length, 16);
  for (const ok of ['APP_SECRETS_KEY=<vygeneruj openssl rand -base64 32>', 'kľúč je v local/tajomstva/app.env (APP_SECRETS_KEY)', `COMMIT=${'a1b2c3d4e5'.repeat(4)}`, `IMAGE_SHA256: ${'0f1e2d3c4b5a6978'.repeat(4)}`, 'APP_DATA_DIR=/srv/data/2026/application-prod-01']) assert.equal(secretInMail(ok), null, ok);
  if (!commsClient()) return;
  const fx = setup();
  const comms = await startComms(fx, { senders: ['alice'], brains: [[fx.project, fx.brain, 'alice']] });
  try {
    const r = fx.run('comms.mjs', ['send', '--level', 'assist', '--to', 'project/alpha', '--text', `APP_SECRETS_KEY=${key}`]);
    assert.notEqual(r.status, 0);
    assert.match(r.out, /holds a secret value \(APP_SECRETS_KEY, 44 characters\); nothing sent/);
    assert.ok(!r.out.includes(key), 'the refusal does not repeat the value');
  } finally { await comms.stop?.(); fx.cleanup(); }
});
