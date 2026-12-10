// keep: guarded
// Spec 7.4 and 7.5 (operator 2026-11-16): the workflow maintainer is one T3 thread outside the workflow; the mail server
// names it (instance.json maintainer.thread) and error.mjs report mails it once (comms send --maintainer). Without a
// maintainer thread on the server, or when the thread is gone (no reply / undelivered -> report --from), the report goes
// to an issue in the public workflow repo; only when that fails too, a draft in the held topic and an operator task.
// Comms client and gh are stubs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup, PLUGIN_ROOT } from './helpers.mjs';

const STUB = path.join(PLUGIN_ROOT, 'tests', 'fixtures', 'comms-stub.mjs');

function stubbed(state, { ghFails = false } = {}) {
  const fx = setup();
  const stateFile = path.join(fx.root, 'stub-state.json');
  const ghLog = path.join(fx.root, 'gh-log.txt');
  const gh = path.join(fx.root, 'gh-stub.mjs');
  // Stub gh (skill stub-prikaz): logs its argv and prints an issue URL, or fails.
  fs.writeFileSync(gh, `#!${process.execPath}\nimport fs from 'node:fs';\nfs.appendFileSync(${JSON.stringify(ghLog)}, process.argv.slice(2).join(' ') + '\\n');\n${ghFails ? "process.stderr.write('HTTP 401\\n'); process.exit(1);" : "process.stdout.write('https://github.com/example/flow/issues/999\\n');"}\n`, { mode: 0o755 });
  Object.assign(fx.env, {
    WORKFLOW_COMMS_CLIENT: STUB, STUB_COMMS_STATE: stateFile, STUB_COMMS_LOG: path.join(fx.root, 'stub-log.jsonl'),
    WORKFLOW_GH_CLI: gh, WORKFLOW_GITHUB_TOKEN_FILE: path.join(fx.root, 'no-token'),
  });
  fs.writeFileSync(stateFile, JSON.stringify({ sends: [], ...state }));
  fx.sends = () => JSON.parse(fs.readFileSync(stateFile, 'utf8')).sends;
  fx.ghCalls = () => (fs.existsSync(ghLog) ? fs.readFileSync(ghLog, 'utf8').trim().split('\n').filter(Boolean) : []);
  fx.report = (args) => fx.run('error.mjs', ['report', ...args]);
  return fx;
}

test('a report is mailed once straight to the maintainer thread, no issue', () => {
  const fx = stubbed({ send_id: 'm-rep', maintainer_thread: 'thread-m1' });
  try {
    const r = fx.report(['--title', 'skript zlyhal', '--text', 'chyba: x; príčina: y; uložené: z']);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /reported: mail m-rep -> thread thread-m1 \(the maintainer thread\); sent once/);
    const sends = fx.sends();
    assert.equal(sends.length, 1);
    assert.ok(sends[0].argv.includes('--maintainer'), JSON.stringify(sends[0].argv));
    assert.ok(!sends[0].argv.includes('--project') && !sends[0].argv.includes('--topic'), 'no project/topic address');
    assert.match(sends[0].argv[sends[0].argv.indexOf('--supersede-key') + 1], /^report-[0-9a-f]{8}$/);
    assert.match(sends[0].text, /chyba: x/);
    assert.deepEqual(fx.ghCalls(), [], 'no GitHub issue');
  } finally { fx.cleanup(); }
});

test('report --thread: the maintainer thread the operator named; an older mail refuses it, the mail maintainer thread gets it', () => {
  // Operator 2026-12-10: the report for the board belonged to the maintainer thread that worked on the board.
  const fx = stubbed({ send_id: 'm-rep', maintainer_thread: 'thread-m1' });
  try {
    let r = fx.report(['--thread', 'thread-board', '--title', 'board', '--text', 'chyba: x']);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /reported: mail m-rep -> thread thread-board \(the maintainer thread\)/);
    assert.deepEqual(fx.sends().map((x) => x.argv.slice(x.argv.indexOf('--maintainer'), x.argv.indexOf('--maintainer') + 3)), [['--maintainer', '--to-thread', 'thread-board']]);
    fs.writeFileSync(path.join(fx.root, 'stub-state.json'), JSON.stringify({ sends: [], send_id: 'm-old', maintainer_thread: 'thread-m1', old_maintainer: true }));
    r = fx.report(['--thread', 'thread-board', '--title', 'board', '--text', 'chyba: x']);
    assert.match(r.out, /thread thread-board: .*reported: mail m-old -> thread thread-m1/);
    const sends = fx.sends();
    assert.deepEqual(sends.map((x) => x.argv.includes('--to-thread')), [true, false], 'the refused send, then the mail maintainer thread');
    assert.match(sends[1].text, /^for thread: thread-board \(the operator named it\)$/m);
  } finally { fx.cleanup(); }
});

test('no pickup (the thread is gone): report --from files the issue, never mails again, and only once', () => {
  const fx = stubbed({ send_id: 'm-rep' });
  try {
    assert.equal(fx.report(['--title', 'skript zlyhal', '--text', 'chyba: x; príčina: y; uložené: z']).status, 0);
    const r = fx.report(['--from', 'm-rep']);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /reported: issue https:\/\/github\.com\/example\/flow\/issues\/999 \(mail m-rep -> thread thread-maint not picked up/);
    assert.equal(fx.sends().length, 1, 'no resend by mail');
    const gh = fx.ghCalls();
    assert.equal(gh.length, 1);
    assert.match(gh[0], /issue create -R \S+\/agentic-flow-public --title skript zlyhal/);
    const again = fx.report(['--from', 'm-rep']);
    assert.match(again.out, /already reported: https:\/\/github\.com\/example\/flow\/issues\/999/);
    assert.equal(fx.ghCalls().length, 1, 'one issue');
  } finally { fx.cleanup(); }
});

test('no maintainer thread on the mail server: the report goes to a public issue', () => {
  const fx = stubbed({ no_maintainer: true });
  try {
    const r = fx.report(['--title', 'skript zlyhal', '--text', 'chyba: x; príčina: y; uložené: z']);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /reported: issue https:\/\/github\.com\/example\/flow\/issues\/999 \(no maintainer thread on this mail server/);
    // Operator 2026-11-18: the issue is a fallback, not a quiet end: the broken mail is said with a task for the operator.
    assert.match(r.out, /The mail to the maintainer does not work .*say it to the operator in this reply; task for the operator .*mail-machine/);
    assert.equal(fx.ghCalls().length, 1);
  } finally { fx.cleanup(); }
});

test('no maintainer thread and no issue: a draft in the held topic and an operator task', () => {
  const fx = stubbed({ no_maintainer: true }, { ghFails: true });
  try {
    assert.equal(fx.run('topic.mjs', ['create', 'work', '--subject', 'Work', '--class', 'discussion', '--here']).status, 0);
    const r = fx.report(['--title', 'skript zlyhal', '--text', 'chyba: x; príčina: y; uložené: z']);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /not reported: no maintainer thread on this mail server .*gh issue create in \S+\/agentic-flow-public failed/);
    const draft = /koncept (\S+?\.md)/.exec(r.out)?.[1];
    assert.ok(draft, r.out);
    assert.match(draft, /topics\/work\/error-report-[^/]+\.md$/, r.out);
    assert.ok(fs.existsSync(draft), 'draft written');
    assert.match(fs.readFileSync(draft, 'utf8'), /chyba: x/);
    assert.equal(fx.git(fx.brain, 'ls-files', '--', path.relative(fx.brain, draft)), path.relative(fx.brain, draft).split(path.sep).join('/'), 'the draft is in git');
    assert.match(r.out, /task for the operator \(Úlohy pre operátora\): hlásenie chyby workflow sa nedalo odoslať ani založiť ako issue \(skript zlyhal\)/);
    assert.match(r.out, /save\.mjs handover work --tasks/);
  } finally { fx.cleanup(); }
});

test('mail unavailable (queued): not delivered to the thread, the report goes to an issue', () => {
  const fx = stubbed({ send_queued: true });
  try {
    const r = fx.report(['--title', 'skript zlyhal', '--text', 'chyba: x; príčina: y; uložené: z']);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /reported: issue \S+ \(mail unavailable \(queued in the outbox\)/);
    assert.equal(fx.ghCalls().length, 1);
  } finally { fx.cleanup(); }
});

// P-003 (operator 2026-12-01): a skill that works around a workflow error lives until the release with the fix. A wrong
// line would make an agent remove a valid skill, so the three states are held: no fix, fix arrived, skill edited after it.
test('report --skill: the mail carries the key; session start names the skill only between the fix and its next edit', async () => {
  const { fixedWorkarounds, skillFile } = await import('../scripts/report.mjs');
  const fx = stubbed({ send_id: 'm-wa', maintainer_thread: 'thread-m1' });
  try {
    const args = ['--title', 'done zlyhal', '--text', 'chyba: x; príčina: y; uložené: skill wa-demo', '--skill', 'wa-demo'];
    let r = fx.report(args);
    assert.match(r.out, /no skill wa-demo in this brain/);
    assert.equal(fx.sends().length, 0, 'nothing sent without the skill');
    r = fx.run('save.mjs', ['skill', 'wa-demo', '--description', 'Použi, keď skúšaš obchádzku chyby.', '--origin', 'error', '--content', 'Urob krok jeden.\n\nnie ručne, lebo sa zabudne krok']);
    assert.equal(r.status, 0, r.out);
    r = fx.report(args);
    assert.equal(r.status, 0, r.out);
    const key = (/^key: (report-[0-9a-f]{8})$/m.exec(fx.sends()[0].text) || [])[1];
    assert.ok(key, fx.sends()[0].text);
    const ctx = { brainDir: fx.brain };
    const fixed = path.join(fx.root, 'fixed');
    fs.mkdirSync(fixed);
    assert.deepEqual(fixedWorkarounds(ctx, fixed), [], 'no fix shipped');
    const skill = skillFile(fx.brain, 'wa-demo');
    const t = fs.statSync(skill).mtime;
    fs.writeFileSync(path.join(fixed, key), 'done merges the copy\n');
    fs.utimesSync(path.join(fixed, key), t, new Date(t.getTime() + 5000));
    const lines = fixedWorkarounds(ctx, fixed);
    assert.equal(lines.length, 1);
    assert.match(lines[0], /^workaround: skill wa-demo .*save\.mjs skill wa-demo --remove/);
    fs.utimesSync(skill, t, new Date(t.getTime() + 10000));
    assert.deepEqual(fixedWorkarounds(ctx, fixed), [], 'edited after the fix');
  } finally { fx.cleanup(); }
});
