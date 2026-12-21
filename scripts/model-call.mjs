// One call of a small model: no tools, no settings, no history, one JSON object back. The judges (overlap.mjs,
// rule-gate.mjs, drift.mjs) and the records check and scout (recall.mjs) start `claude -p` with these arguments.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';

/** Arguments of a model call that reads nothing of the machine: settings, tools, MCP servers and the session store stay out. */
export const modelArgs = (model, ...more) => ['-p', '--model', model, '--setting-sources', '', '--tools', '', '--strict-mcp-config', '--no-session-persistence', '--output-format', 'json', ...more];

/** The environment without the marks of the session that calls: the child is no turn of its thread. */
const childEnv = () => ({ ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDE_CODE_|CLAUDECODE$|WORKFLOW_)/.test(k))), MAX_THINKING_TOKENS: '0' });

/** The account has no tokens left now: a second try only fails again. */
export const LIMIT_RE = /\b429\b|usage limit|hit your|rate.?limit|credits/i;

/** The JSON object in the text of an answer: a model can write a sentence or a code fence around it. */
function objectIn(text) {
  const m = /\{[\s\S]*\}/.exec(text);
  if (!m) throw new Error('no JSON object in the answer');
  return JSON.parse(m[0]);
}

/** The JSON object of a model answer: the answer of `claude -p --output-format json`, or the object itself (a test command). */
function answerOf(stdout) {
  let out = JSON.parse(stdout);
  if (Array.isArray(out)) out = out.find((x) => x.type === 'result');
  if (!out || typeof out.result !== 'string') return { data: out, usd: 0 };
  if (out.is_error) throw new Error(out.result);
  return { data: objectIn(out.result), usd: out.total_cost_usd || 0 };
}

/**
 * The object a judge answered (`claude -p --json-schema`, overlap.mjs, rule-gate.mjs, drift.mjs): its structured output,
 * else the object in its text (a judge that wrote a sentence before the JSON lost its answer; 2026-12-21), else the object
 * a test command printed. Throws when there is none.
 */
export function judgeData(stdout) {
  const data = JSON.parse(stdout);
  if (data && data.structured_output) return data.structured_output;
  if (data && typeof data.result === 'string') return objectIn(data.result);
  return data;
}

/**
 * Asks `model` once: `system` (the instructions and what repeats between calls, read from the cache) and `input`.
 * Resolves { data, usd, ms }; rejects when the call fails, times out or answers no JSON. `command` replaces the model
 * (tests): a shell command that gets { system, input } as JSON on stdin and prints the object.
 */
export function callModel({ model, system, input, timeout, effort = 'low', command = null }) {
  const t0 = Date.now();
  const file = command ? null : path.join(os.tmpdir(), `workflow-call-${randomUUID()}.txt`);
  if (file) fs.writeFileSync(file, system, { mode: 0o600 });
  return new Promise((resolve, reject) => {
    const opts = { cwd: os.tmpdir(), env: childEnv(), timeout, windowsHide: true };
    const child = command ? spawn('sh', ['-c', command], opts) : spawn('claude', modelArgs(model, '--system-prompt-file', file, '--max-turns', '1', '--effort', effort), opts);
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', reject);
    child.on('close', (status, signal) => {
      try { resolve({ ...answerOf(stdout), ms: Date.now() - t0 }); } catch (err) {
        reject(new Error(signal ? `no answer in ${Math.round(timeout / 1000)} s` : `${err.message}: ${String(stderr.trim() || stdout.trim()).replace(/\s+/g, ' ').slice(-300)} (exit ${status})`));
      }
    });
    child.stdin.on('error', () => { /* the child ended first: close says why */ });
    child.stdin.end(command ? JSON.stringify({ system, input }) : input);
  }).finally(() => { if (file) fs.rmSync(file, { force: true }); });
}
