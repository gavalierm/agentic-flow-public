// ttl: 2027-01-18
// The thread of a topic class runs on the default account its project has in T3 (operator 2026-12-19): threads of a project
// with its own account ran on the main one, because the class names the provider and the flow passed it as the account.
import './tmp-scope.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { startTopicThread, topicThreadMessage, reportTopic } from '../scripts/topic.mjs';

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'account-')));
const mk = (n) => { const d = path.join(dir, n); fs.mkdirSync(d, { recursive: true }); return d; };
const t3 = mk('t3'), own = mk('own'), plain = mk('plain'), other = mk('other');
// A domain: its root has the T3 project, its repo an old archived one (Bob 2026-12-21).
const dom = mk('Dom'), repo = mk('Dom/repo');
mk('Dom/dom-brain/.git');
fs.writeFileSync(path.join(dom, '.agentic-domain'), '{"brain":"dom-brain"}');
const db = new DatabaseSync(path.join(t3, 'statev2.sqlite'));
db.exec('create table projection_projects (project_id text, title text, workspace_root text, project_icon_json text, deleted_at text, archived_at text)');
for (const [id, root, archived = null] of [['p-own', own], ['p-plain', plain], ['p-other', other], ['p-dom', dom], ['p-repo', repo, '2026-12-21']]) db.prepare('insert into projection_projects values (?, ?, ?, null, null, ?)').run(id, id, root, archived);
db.close();
const account = (instanceId) => ({ defaultModelSelection: { instanceId, model: 'm' } });
fs.writeFileSync(path.join(t3, 'settings.json'), JSON.stringify({
  ...account('claudeAgent'), projectSettingsOverrides: { 'p-own': account('second'), 'p-other': account('codex'), 'p-dom': account('second'), 'p-repo': account('codex') }, providerInstances: { second: { driver: 'claudeAgent' } },
}));

const flags = (projectDir, { provider = 'claudeAgent', t3Dir = t3 } = {}) => {
  let args;
  const ctx = { projectDir, policy: { topics: { thread_start_command: 't3 thread start --json', classes: { code: { thread: { provider, model: 'opus', effort: 'high' } } } } } };
  const r = startTopicThread(ctx, { id: 'a', title: 'A', kind: 'code', class: 'code', subject: 's' }, (file, a) => { args = a; return { status: 0, stdout: '{"threadId":"t-1"}', stderr: '' }; }, { t3Dir, platform: 'linux' });
  assert.equal(r.ok, true);
  return { line: args.slice(args.indexOf('A') + 1, args.indexOf(projectDir)).join(' '), model: r.model, effort: r.effort };
};
const on = (id) => ({ line: `--provider ${id} --model opus --option effort=high`, model: 'opus', effort: 'high' });

test('the account is the default one of the project in T3, else the one of the machine', () => {
  assert.deepEqual(flags(own), on('second'));
  assert.deepEqual(flags(plain), on('claudeAgent'));
  // Threads of T3 work in a worktree outside the folder of the project.
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: own, stdio: 'ignore' });
  git('init', '-q'); git('commit', '-q', '--allow-empty', '-m', 'x'); git('worktree', 'add', '-q', path.join(dir, 'wt'));
  assert.deepEqual(flags(path.join(dir, 'wt')), on('second'));
});

// Operator 2026-12-31: the policy names the family; the thread runs on its newest model of the account.
test('a model family becomes the newest model the account offers; without the list the family goes as it is', () => {
  const caches = mk('caches');
  fs.writeFileSync(path.join(caches, 'second.json'), JSON.stringify({ models: [{ slug: 'claude-opus-9-1', aliases: ['opus-9.1'] }, { slug: 'claude-opus-9-2', aliases: ['opus', 'opus-9.2'] }] }));
  assert.equal(flags(own).model, 'claude-opus-9-2');
  assert.equal(flags(plain).model, 'opus');
  fs.rmSync(caches, { recursive: true });
});

// report-dbe55307: a project set to Sonnet xhigh in T3 got threads on the medium of the class.
test('the effort chosen in T3 for the model of the class wins; of another model, or none chosen, the class decides', () => {
  const file = path.join(t3, 'settings.json'), before = fs.readFileSync(file, 'utf8');
  const choose = (model, options) => fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(before), projectSettingsOverrides: { 'p-own': { defaultModelSelection: { instanceId: 'second', model, options } } } }));
  choose('claude-opus-9-1', [{ id: 'effort', value: 'xhigh' }]);
  assert.equal(flags(own).effort, 'xhigh');
  assert.match(flags(own).line, /--option effort=xhigh/);
  choose('claude-sonnet-9-1', [{ id: 'effort', value: 'xhigh' }]);
  assert.equal(flags(own).effort, 'high');
  choose('claude-opus-9-1');
  assert.equal(flags(own).effort, 'high');
  fs.writeFileSync(file, before);
});

test('an account of another provider: the whole default of T3; an account named by the policy stays; no T3: the class', () => {
  assert.deepEqual(flags(other), { line: '', model: null, effort: null });
  assert.deepEqual(flags(plain, { provider: 'second' }), on('second'));
  assert.deepEqual(flags(own, { t3Dir: path.join(dir, 'none') }), on('claudeAgent'));
});

test('a topic of a domain repo: the thread starts in the T3 project of the domain root with its account, not in the archived project of the repo', () => {
  let args;
  const ctx = { projectDir: repo, policy: { topics: { thread_start_command: 't3 thread start --json', classes: { code: { thread: { provider: 'claudeAgent', model: 'opus', effort: 'high' } } } } } };
  const r = startTopicThread(ctx, { id: 'a', title: 'A', kind: 'code', class: 'code', subject: 's' }, (file, a) => { args = a; return { status: 0, stdout: '{"threadId":"t-1"}', stderr: '' }; }, { t3Dir: t3, platform: 'linux' });
  assert.equal(r.ok, true);
  assert.equal(args[args.length - 2], dom);
  assert.match(args.join(' '), /--provider second --model opus/);
});

test('the new thread reports to the operator only; --report names the topic that needs the result (operator 2026-11-30, again 2026-12-31)', () => {
  const topic = { id: 'a', kind: 'code', subject: 's', thread_requested_by: 'operator' };
  const plainTask = topicThreadMessage(topic, { task: 'Výsledok pošli poštou.' });
  assert.match(plainTask, /Vláknu, ktoré tému založilo, ho neposielaj/);
  const reported = topicThreadMessage(topic, { task: 't', report: 'alice/dashboard' });
  assert.match(reported, /téma alice\/dashboard: pošli jej ho poštou/);
  assert.doesNotMatch(reported, /neposielaj ani vtedy/);
  assert.throws(() => reportTopic(true), /--report takes the address/);
});
