// ttl: 2027-01-20
// Mail from a domain root project (domain mode, v2.0.287): the client at <root>/comms is found from the domain root as
// from its repos. doma-pc 2026-12-21: from the domain root `../../comms` pointed above the machine root, mail was off,
// error.mjs report filed a public issue (flow-public#113) and the start asked the operator for a key from the maintainer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'comms-domain-'));
for (const k of ['WORKFLOW_COMMS_CLIENT', 'WORKFLOW_COMMS_CONFIG']) delete process.env[k];
process.env.WORKFLOW_SERVICES_DIR = path.join(tmp, 'no-services');
process.env.WORKFLOW_MACHINE_COMMS = path.join(tmp, 'machine', 'comms.json');
process.env.WORKFLOW_MAINTAINER_MAIL = path.join(tmp, 'machine', 'maintainer-mail.json');
const { commsSettings, commsProjectName, topicProject, closeTopicInMail, maintainerMailLine, parseAddress } = await import('../scripts/comms.mjs');

const root = path.join(tmp, 'Moje projekty');
const client = path.join(root, 'comms', 'bin', 'comms.mjs');
const domain = path.join(root, 'Obchod');
fs.mkdirSync(path.dirname(client), { recursive: true });
fs.writeFileSync(client, '');
fs.mkdirSync(path.join(domain, 'obchod-web'), { recursive: true });
fs.writeFileSync(path.join(domain, '.agentic-domain'), '{"brain":"obchod-brain"}');

test('the client at <root>/comms is found from the domain root and from its repo', () => {
  for (const projectDir of [domain, path.join(domain, 'obchod-web')]) {
    const s = commsSettings({ projectDir, config: {} });
    assert.equal(s.enabled, true, `${projectDir}: ${s.reason}`);
    assert.equal(s.client, client);
  }
});

test('an old mark of a missing client ends once the client is found; another cause stays', () => {
  const mark = (why) => { fs.mkdirSync(path.dirname(process.env.WORKFLOW_MAINTAINER_MAIL), { recursive: true }); fs.writeFileSync(process.env.WORKFLOW_MAINTAINER_MAIL, JSON.stringify({ broken_at: '2026-12-21T12:40:00Z', why })); };
  mark('no maintainer thread on this mail server (failed)');
  assert.match(maintainerMailLine(process.env, { projectDir: domain, config: {} }), /mail-machine/);
  mark('mail not configured (comms not configured)');
  assert.equal(maintainerMailLine(process.env, { projectDir: domain, config: {} }), null);
  assert.equal(fs.existsSync(process.env.WORKFLOW_MAINTAINER_MAIL), false);
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

test('from the domain root of a persona the mail name is the persona, not the folder (report-f90b195a)', () => {
  const home = path.join(tmp, 'Alice');
  fs.mkdirSync(path.join(home, 'agent-alice', '.git'), { recursive: true });
  fs.writeFileSync(path.join(home, '.agentic-domain'), '{"brain":"agent-alice"}');
  assert.equal(commsProjectName({ projectDir: home, projectName: 'Alice', config: {} }), 'alice');
  assert.equal(commsProjectName({ projectDir: domain, projectName: 'Obchod', config: {} }), 'obchod');
});

test('mail names and addresses do not depend on case', () => {
  assert.equal(commsProjectName({ config: { comms: { project: 'ShopSK' } } }), 'shopsk');
  assert.deepEqual(parseAddress('Zeta/Dashboard', 'x'), { brain: null, machine: null, project: 'zeta', topic: 'dashboard' });
});

test('a domain folder with a space or diacritics gives a name the mail takes, also from an old topic record (report-9ee95b42)', () => {
  assert.equal(commsProjectName({ projectDir: domain, projectName: 'Home Assistant', config: {} }), 'home-assistant');
  assert.equal(commsProjectName({ projectDir: domain, projectName: 'Domácnosť', config: {} }), 'domacnost');
  assert.equal(topicProject({ project: 'x' }, { project: 'home assistant' }), 'home-assistant');
  assert.equal(topicProject({ project: 'x' }, {}), 'x');
});

test('a closed topic is closed in the mail under its own project, though its record is gone (report-abd4f2fd)', () => {
  const log = path.join(tmp, 'args.log');
  const fake = path.join(tmp, 'fake.mjs');
  fs.writeFileSync(fake, `import fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(log)}, process.argv.slice(2).join(' ') + '\\n'); console.log(JSON.stringify({ ok: true, model: 3 }));`);
  Object.assign(process.env, { WORKFLOW_COMMS_CLIENT: fake, WORKFLOW_COMMS_SPAWN: '1' });
  try {
    const ctx = { projectDir: domain, projectName: 'Obchod', config: {}, policy: {} };
    assert.equal(closeTopicInMail(ctx, 'a', { project: 'obchod-web' }).ok, true);
    assert.equal(closeTopicInMail(ctx, 'b', {}).ok, true);
    const calls = fs.readFileSync(log, 'utf8').split('\n').filter((l) => l.startsWith('register-topic'));
    assert.match(calls[0], /--project obchod-web --topic a .*--close/);
    assert.match(calls[1], /--project obchod --topic b .*--close/);
  } finally { delete process.env.WORKFLOW_COMMS_CLIENT; delete process.env.WORKFLOW_COMMS_SPAWN; }
});
