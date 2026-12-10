#!/usr/bin/env node
// rules.mjs [--check]
import { parseArgs, fail } from '../scripts/util.mjs';
import { loadContext } from '../scripts/config.mjs';
import { assembleRules } from '../scripts/rules.mjs';

const args = parseArgs(process.argv.slice(2));
try {
  const ctx = loadContext({ project: args.project, requireBrain: false });
  const res = assembleRules({ brainDir: ctx.brainDir, policy: ctx.policy, layers: ctx.layers });
  if (args.check) {
    process.stdout.write(`rules: ${res.lines} lines, ${res.chars} chars\n`);
    for (const o of res.overLimit) process.stdout.write(`limit: ${o}\n`);
    if (res.overLimit.length) process.exit(2);
  } else {
    process.stdout.write(res.text);
    if (res.overLimit.length) process.stderr.write(`limit: ${res.overLimit.join('; ')}\n`);
  }
} catch (err) {
  fail(err.message);
}
