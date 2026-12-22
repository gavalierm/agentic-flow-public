// keep: guarded
// Operator 2026-12-22: a text the agent account writes into an issue or a pull request names the operator.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { operatorLine, withOperator, operatorShellRewrite, operatorToolInput } from '../scripts/operator-note.mjs';
import { withOperatorTool } from '../hooks/pre-tool-use.mjs';

const LINE = 'Operator: [op-login](https://github.com/op-login)';

test('operator note: the line, its place in a text, and no line for the operator account itself', () => {
  assert.equal(operatorLine({ operator: 'op-login', writer: 'op-agent' }), LINE);
  assert.equal(operatorLine({ operator: 'op-login', writer: 'Op-Login' }), null, 'the operator writes as itself');
  assert.equal(operatorLine({ operator: null, writer: 'op-agent' }), null, 'no operator token on the machine');
  assert.equal(withOperator('Body\n', LINE), `Body\n\n---\n${LINE}\n`);
  assert.equal(withOperator(`Body\n\n---\n${LINE}\n`, LINE), `Body\n\n---\n${LINE}\n`, 'once');
  assert.deepEqual(operatorToolInput('mcp__t3-code__create_issue', { title: 't', body: 'B' }, LINE), { title: 't', body: `B\n\n---\n${LINE}\n` });
  assert.equal(operatorToolInput('mcp__t3-code__t3_thread_send', { body: 'B' }, LINE), null);
  const out = withOperatorTool({ tool_name: 'mcp__t3-code__pull_request_create', tool_input: { title: 't', body: 'B' } }, {}, () => LINE);
  assert.equal(out.hookSpecificOutput.updatedInput.body, `B\n\n---\n${LINE}\n`);
  const denied = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'no' } };
  assert.equal(withOperatorTool({ tool_name: 'mcp__t3-code__pull_request_create', tool_input: { body: 'B' } }, denied, () => LINE), denied, 'a refusal stays');
});

test('operator note: gh write commands get the line when they run, other commands stay', () => {
  for (const cmd of ['gh pr view 4 --json body', 'git commit -m x', 'gh api repos/a/b/issues -f body=x', 'gh pr create --body-file - < f']) assert.equal(operatorShellRewrite(cmd), null, cmd);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-opnote-'));
  try {
    // A fake gh prints the text it got; the identity file names the operator, so no GitHub is read.
    const bin = path.join(root, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\nwhile [ $# -gt 0 ]; do case "$1" in --body-file|-F) cat "$2"; shift;; --body|-b) printf "%s" "$2"; shift;; esac; shift; done\n');
    fs.chmodSync(path.join(bin, 'gh'), 0o755);
    fs.mkdirSync(path.join(root, '.config', 'agentic-flow'), { recursive: true });
    fs.writeFileSync(path.join(root, '.config', 'agentic-flow', 'github-identity.json'), JSON.stringify({ operator: 'op-login', writer: 'op-agent', at: new Date().toISOString() }));
    fs.writeFileSync(path.join(root, 'body.md'), 'Body of the PR\n');
    const env = { ...process.env, HOME: root, PATH: `${bin}:${process.env.PATH}` };
    const runs = (cmd) => spawnSync('bash', ['-c', operatorShellRewrite(cmd)], { cwd: root, env, encoding: 'utf8' });
    const file = runs('T=$PWD; gh pr create -R o/r --title "A b" --body-file "$T/body.md" 2>&1 | tail -5');
    assert.equal(file.stdout, `Body of the PR\n\n---\n${LINE}\n`, file.stderr);
    assert.equal(fs.readFileSync(path.join(root, 'body.md'), 'utf8'), 'Body of the PR\n', 'the file of the agent stays');
    const text = runs(`gh issue comment 5 --body "$(printf 'Two\\nlines')"`);
    assert.equal(text.stdout, `Two\nlines\n\n---\n${LINE}`, text.stderr);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
