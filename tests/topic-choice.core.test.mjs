// keep: core
// P-012: work needs a topic
// (operator 2026-11-17: "ak téma neexistuje, má sa vynútiť"): the first step of work of a thread without one (a write, also
// into the work files, an Artifact, a worker) is refused until the thread holds a topic; the workflow's own
// scripts pass. The thread takes a free topic or makes one itself, without a dialog and without a takeover (operator
// 2026-11-30: „prečo vo flow nemôžem robiť jednoduché tasky").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setup } from './helpers.mjs';
import { threadStateFile } from '../scripts/config.mjs';

const state = (fx) => JSON.parse(fs.readFileSync(threadStateFile(fx.brain, fx.thread), 'utf8'));
const patchState = (fx, patch) => fs.writeFileSync(threadStateFile(fx.brain, fx.thread), JSON.stringify({ ...state(fx), ...patch }));
const pre = (fx, tool, input) => fx.hook('pre-tool-use.mjs', { tool_name: tool, tool_input: input }).json.hookSpecificOutput || {};

test('a thread without a topic: the first step of work needs a topic the thread takes or makes itself, no dialog; workflow scripts pass', () => {
  const fx = setup();
  try {
    // Another thread holds the topic the task continues.
    const r0 = fx.run('topic.mjs', ['create', 'uprava-skillu', '--subject', 'Úprava skillu nahodenie produktu', '--class', 'ops'], { env: { WORKFLOW_THREAD_ID: 'other' } });
    assert.equal(r0.status, 0, r0.out);
    let u = fx.hook('user-prompt-submit.mjs', { prompt: 'priprav stroj na skill nahodenie-produktu a over prístup' });
    assert.ok(state(fx).topic_gate, 'the operator task of a thread without a topic is gated');
    // The topic comes from the message, before the first reply (a first message "Téma: Xy" got "bez témy").
    assert.match(u.context, /topic: this thread holds no topic: a message that asks for no change needs none .*before the first change create a new topic named from the task .*without asking the operator; a topic another thread holds stays there \(uprava-skillu .*no takeover and no question about it/);
    u = fx.hook('user-prompt-submit.mjs', { prompt: '**Téma:** Úprava skillu nahodenie produktu\npriprav stroj' });
    assert.match(u.context, /topic: the operator names topic uprava-skillu .*held by another thread.*"Prevziať tému uprava-skillu"/);
    u = fx.hook('user-prompt-submit.mjs', { prompt: 'Tema: Zálohy servera\nnastav zálohy' });
    assert.match(u.context, /topic: the operator names the topic "Zálohy servera": create it before anything else \(topic\.mjs create zalohy-servera/);
    assert.notEqual(pre(fx, 'Bash', { command: 'node .claude/skills/nahodenie-produktu/check-access.mjs' }).permissionDecision, 'deny', 'a script run of unknown effect needs no topic');
    let d = pre(fx, 'Bash', { command: 'node .claude/skills/nahodenie-produktu/check-access.mjs > access.txt' });
    assert.equal(d.permissionDecision, 'deny', 'a write is work');
    assert.match(d.permissionDecisionReason, /holds no topic and this step writes /);
    assert.doesNotMatch(d.permissionDecisionReason, /AskUserQuestion|Prevziať tému/, 'no dialog and no takeover');
    assert.match(d.permissionDecisionReason, /create a new topic named from the task .*do not ask the operator which topic and do not take over a topic another thread holds \(uprava-skillu \("Úprava skillu/);
    // A plain repeat does not pass; the workflow's own scripts do (claim or create the chosen topic).
    assert.equal(pre(fx, 'Write', { file_path: path.join(fx.project, 'notes.md'), content: 'x' }).permissionDecision, 'deny');
    assert.notEqual(pre(fx, 'Bash', { command: 'node ~/.claude/skills/workflow/bin/topic.mjs create nova --subject "Nová" --class ops' }).permissionDecision, 'deny');
    assert.notEqual(pre(fx, 'Bash', { command: 'ls -la' }).permissionDecision, 'deny', 'reading is no work');
    assert.match(pre(fx, 'Artifact', { file_path: path.join(fx.project, 'page.html'), url: 'https://claude.ai/artifact/shared' }).permissionDecisionReason || '', /this step shows a page to the operator/);
    assert.match(pre(fx, 'mcp__t3-code__html_preview', { path: path.join(fx.project, 'page.html') }).permissionDecisionReason || '', /this step shows a page to the operator/);
    assert.match(pre(fx, 'Agent', { description: 'x', prompt: `work files only in ${path.join(fx.project, 'scratch')}/` }).permissionDecisionReason || '', /this step starts a worker/);
    // report-44fea906: a read-only agent (web-fetch reads a page, nothing else) writes nothing: no topic, no work-file path.
    assert.notEqual(pre(fx, 'Agent', { description: 'x', subagent_type: 'web-fetch', prompt: 'Read https://example.com/a and answer: price?' }).permissionDecision, 'deny');
    // A free open topic the task may continue is offered for a claim; the next operator task is gated again.
    assert.equal(fx.run('topic.mjs', ['create', 'volna', '--subject', 'Voľná téma', '--class', 'ops'], { env: { WORKFLOW_THREAD_ID: 'third' } }).status, 0);
    assert.equal(fx.run('topic.mjs', ['release', 'volna'], { env: { WORKFLOW_THREAD_ID: 'third' } }).status, 0);
    assert.match(pre(fx, 'Write', { file_path: path.join(fx.project, 'notes.md'), content: 'x' }).permissionDecisionReason, /claim the free open topic the task continues \(volna \("Voľná téma"\); topic\.mjs claim <id>\), else create a new topic/);
    fx.hook('user-prompt-submit.mjs', { prompt: 'a ďalšiu dávku' });
    assert.ok(state(fx).topic_gate, 'every operator task of a thread without a topic is gated');
    // The thread creates the topic: the step passes.
    assert.equal(fx.run('topic.mjs', ['create', 'davka', '--subject', 'Dávka', '--class', 'ops']).status, 0);
    assert.notEqual(pre(fx, 'Bash', { command: 'node .claude/skills/nahodenie-produktu/publish-batch.mjs d1' }).permissionDecision, 'deny');
  } finally { fx.cleanup(); }
});

// report-b1016d5d: a worker thread of T3 (delegate_task) was refused its write into the work files of its brief.
test('a thread T3 records as a worker of a thread with a topic works under that topic; a launched thread or a lead without a topic does not', () => {
  const fx = setup();
  try {
    const home = path.join(fx.root, 't3');
    fs.mkdirSync(path.join(home, 'userdata'), { recursive: true });
    const db = new DatabaseSync(path.join(home, 'userdata', 'statev2.sqlite'));
    db.exec('create table orchestration_v2_projection_threads (thread_id text, title text, deleted_at text, payload_json text)');
    const link = (parentThreadId, relationshipToParent) => { db.exec('delete from orchestration_v2_projection_threads'); db.prepare('insert into orchestration_v2_projection_threads values (?,?,null,?)').run(fx.thread, 'x', JSON.stringify({ lineage: { parentThreadId, relationshipToParent } })); };
    const T3 = { env: { T3CODE_THREAD_ID: fx.thread, T3CODE_HOME: home } };
    const gated = () => {
      const u = fx.hook('user-prompt-submit.mjs', { prompt: 'skontroluj appku' }, T3);
      const d = pre(fx, 'Write', { file_path: path.join(fx.project, 'scratch', 'nalezy.md'), content: 'x' });
      return { line: u.context, refused: d.permissionDecision === 'deny' && /holds no topic/.test(d.permissionDecisionReason) };
    };
    link('lead', 'subagent');
    assert.equal(gated().refused, true, 'the lead holds no topic: work still needs one');
    assert.equal(fx.run('topic.mjs', ['create', 'kontrola', '--subject', 'Kontrola appky', '--class', 'ops'], { env: { WORKFLOW_THREAD_ID: 'lead' } }).status, 0);
    const worker = gated();
    assert.equal(worker.refused, false);
    assert.match(worker.line, /worker of the thread that holds topic kontrola: take, create or close no topic/);
    assert.doesNotMatch(worker.line, /create a new topic/);
    link('lead', 'fork');
    assert.equal(gated().refused, true, 'a fork is a thread of its own');
    db.close();
  } finally { fx.cleanup(); }
});
