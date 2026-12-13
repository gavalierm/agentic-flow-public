// keep: core
// A finished background task spends its waker (operator 2026-11-13). The harness notification carries the status in its
// head and the agent's result after it, so the closing tag may be thousands of characters away (2026-11-16: 3 354
// characters; four finished agents kept their wakers for 2 h and the turn closed "čakám" with no continuation).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { finishedTasks, withoutFinished, wakerFromTool, recordWaker, taskScanBytes, taskScans, TASK_SCAN_MAX } from '../scripts/waker.mjs';
import { readThreadState } from '../scripts/config.mjs';

const note = (id, status, result) => `<task-notification>\n<task-id>${id}</task-id>\n<tool-use-id>toolu_x</tool-use-id>\n<output-file>/tmp/x/${id}.output</output-file>\n<status>${status}</status>\n<summary>Agent "x" finished</summary>\n<note>A task-notification fires each time this agent stops.</note>\n<result>${result}</result>\n</task-notification>`;

test('finishedTasks: a final status in the head counts also with a long result; a running one and a status inside a result do not', () => {
  const long = 'riadok výsledku pracovníka\n'.repeat(300);
  const text = [note('a1', 'completed', long), note('a2', 'running', '<status>completed</status>'), note('a3', 'failed', 'x')].join('\n');
  assert.deepEqual([...finishedTasks(text)].sort(), ['a1', 'a3']);
  // JSON-escaped as in the session transcript
  assert.deepEqual([...finishedTasks(JSON.stringify({ content: note('a4', 'completed', long) }))], ['a4']);
});

test('finishedTasks: a Monitor ends without a status (stream ended, time ran out); an event of a running one is no end', () => {
  const mon = (id, summary, event) => `<task-notification>\n<task-id>${id}</task-id>\n<summary>${summary}</summary>\n<event>${event}</event>\n</task-notification>`;
  const text = [
    mon('m1', 'Monitor event: "Wait for Tor"', '[Monitor expired after 2m with no events delivered. Re-arm it if you still need the watch.]'),
    mon('m2', 'Monitor "tests" stream ended', '# pass 3\nexit 0'),
    mon('m3', 'Monitor event: "wait until the stream ended"', 'line of a running watch'),
  ].join('\n');
  assert.deepEqual([...finishedTasks(text)].sort(), ['m1', 'm2']);
  assert.deepEqual([...finishedTasks(JSON.stringify({ content: text }))].sort(), ['m1', 'm2']);
});

test('finishedTasks: "completed" of an agent waiting on its own background work or resumed is interim; the last notification decides', () => {
  const interim = note('b1', 'completed', 'čakám').replace('Agent "x" finished', 'Agent "x" is waiting on its own background work')
    .replace('A task-notification fires each time this agent stops.', 'This agent stopped with background work of its own still running. It may resume on its own; the result below may be interim.');
  const resumed = note('b1', 'completed', 'hotovo').replace('this agent stops.', 'this agent stops. The agent is being resumed with them and will notify again.');
  assert.deepEqual([...finishedTasks(interim)], []);
  assert.deepEqual([...finishedTasks([note('b1', 'completed', 'x'), interim].join('\n'))], []);
  assert.deepEqual([...finishedTasks([interim, resumed].join('\n'))], []);
  assert.deepEqual([...finishedTasks([interim, note('b1', 'completed', 'hotovo')].join('\n'))], ['b1']);
});

test('withoutFinished: a waker whose tasks all ended goes, one with a running task stays', () => {
  const wakers = [{ kind: 'agent', tasks: ['a1'] }, { kind: 'agent', tasks: ['a1', 'a2'] }, { kind: 'scheduler', recurring: true }];
  assert.deepEqual(withoutFinished(wakers, new Set(['a1'])), wakers.slice(1));
});

test('an agent resumed by a message has a waker again and its earlier end does not count (2026-11-20: three wakes in a minute, topic marked stuck)', () => {
  const resumed = [{ type: 'text', text: JSON.stringify({ success: true, message: 'Resuming agent c1', resumedAgentId: 'c1' }) }];
  const w = wakerFromTool({ tool_name: 'SendMessage', tool_input: { to: 'c1', message: 'x' }, tool_response: resumed });
  assert.equal(w.kind, 'agent');
  assert.deepEqual(w.tasks, ['c1']);
  assert.equal(wakerFromTool({ tool_name: 'SendMessage', tool_input: { to: 'peer', message: 'x' }, tool_response: { success: true } }), null);
  const tail = [note('c1', 'completed', 'x'), JSON.stringify({ content: resumed })].join('\n');
  assert.deepEqual([...finishedTasks(tail)], []);
  assert.deepEqual([...finishedTasks([tail, note('c1', 'completed', 'y')].join('\n'))], ['c1']);
});

test('t3_background_wait: only a task T3 took over arms a waker; a refused call and waiting=false arm nothing, waiting=false drops the wakers of its tasks (2026-11-30)', () => {
  const wait = 'mcp__t3-code__t3_background_wait';
  const call = (tool_input, tool_response, extra = {}) => wakerFromTool({ tool_name: wait, tool_input, tool_response, ...extra });
  // the answer as an MCP text block and as plain JSON
  assert.deepEqual(call({ taskIds: ['t1', 't2'] }, [{ type: 'text', text: JSON.stringify({ matched: ['t1'], unmatched: ['t2'] }) }]).tasks, ['t1']);
  assert.equal(call({ taskIds: ['t1'] }, '{"matched":[],"unmatched":["t1"]}'), null);
  assert.equal(call({ taskIds: ['t1'] }, undefined, { hook_event_name: 'PostToolUseFailure', error: 'None of these IDs is running background work' }), null);
  assert.deepEqual(call({ taskIds: ['t1'], waiting: false }, '{"matched":[],"unmatched":["t1"]}').ended, ['t1']);
  assert.equal(wakerFromTool({ tool_name: 'Bash', tool_input: { command: 'x', run_in_background: true }, hook_event_name: 'PostToolUseFailure' }), null);

  const brain = fs.mkdtempSync(path.join(os.tmpdir(), 'waker-'));
  try {
    const transcript = path.join(brain, 't.jsonl');
    fs.writeFileSync(transcript, 'x'.repeat(100));
    const started = wakerFromTool({ tool_name: 'Bash', tool_input: { command: 'x', run_in_background: true }, tool_response: { backgroundTaskId: 't1' }, transcript_path: transcript });
    assert.equal(started.pos, 100);
    recordWaker(brain, 'th', started);
    fs.appendFileSync(transcript, 'y'.repeat(50));
    const waited = () => call({ taskIds: ['t1'] }, '{"matched":["t1"],"unmatched":[]}', { transcript_path: transcript });
    recordWaker(brain, 'th', waited());
    recordWaker(brain, 'th', waited());
    const wakers = readThreadState(brain, 'th').wakers;
    assert.deepEqual(wakers.map((w) => [w.kind, w.pos]), [['background', 100], ['scheduler', 150]], 'a repeated wait replaces its own entry');
    // the end is searched from where the oldest task waker was armed, at least the usual tail, at most TASK_SCAN_MAX
    assert.equal(taskScanBytes(wakers, transcript, 10), 50);
    assert.equal(taskScanBytes(wakers, transcript, 80), 80);
    assert.equal(taskScanBytes([{ tasks: ['t1'], pos: 0 }], transcript, 10), 150);
    assert.equal(taskScanBytes([{ tasks: ['t1'] }], transcript, 10), 10);
    assert.ok(TASK_SCAN_MAX >= 16 * 1024 * 1024);
    recordWaker(brain, 'th', call({ taskIds: ['t1'], waiting: false }, '{"matched":[],"unmatched":["t1"]}'));
    assert.deepEqual(readThreadState(brain, 'th').wakers, []);
  } finally { fs.rmSync(brain, { recursive: true, force: true }); }
});

test('a task stopped with its session (T3 0.1.16 fresh-context send) spends its waker in the new session: its end is searched in the transcript that armed it (pilot 2026-12-13)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'waker-'));
  try {
    const old = path.join(dir, 'old.jsonl');
    const cur = path.join(dir, 'new.jsonl');
    fs.writeFileSync(old, 'x'.repeat(100));
    fs.writeFileSync(cur, 'z'.repeat(40));
    const w = wakerFromTool({ tool_name: 'Bash', tool_input: { command: 'sleep 200', run_in_background: true }, tool_response: { backgroundTaskId: 'b1' }, transcript_path: old });
    assert.deepEqual([w.pos, w.transcript], [100, old]);
    // the old session ends: T3 writes the "killed" notification as a queued line of the old transcript only
    fs.appendFileSync(old, JSON.stringify({ type: 'queue-operation', operation: 'enqueue', content: '<task-notification>\n<task-id>b1</task-id>\n<status>killed</status>\n<summary>Background command was stopped</summary>\n</task-notification>' }) + '\n');
    const scans = taskScans([w], cur, 10);
    assert.deepEqual(scans.map((x) => x.file), [cur, old]);
    const finished = new Set(scans.flatMap(({ file, bytes }) => [...finishedTasks(fs.readFileSync(file, 'utf8').slice(-bytes))]));
    assert.deepEqual(withoutFinished([w], finished), []);
    // a waker armed before (no transcript) belongs to this session
    assert.deepEqual(taskScans([{ tasks: ['b2'], pos: 0 }], cur, 10).map((x) => x.file), [cur]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
