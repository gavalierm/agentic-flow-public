#!/usr/bin/env node
// recall.mjs labels [--max <n>] | conflicts | set [check on|off | scout off|on|half | --clear]   (scripts/recall.mjs, P-031)
//   labels     labels for the records of the domain that have none (<brain>/local/labels.json, model recall.model);
//              the scout and the check of a save make the missing ones too, this makes them at once (a new machine, a brain
//              that turns the check on). Stops at the limit of the account.
//   conflicts  the open conflicts of this machine the check of a save found (<brain>/local/conflicts.json).
//   set        the switch of this machine over the policy of the brain (<brain>/local/recall.json, never committed): the
//              trial on one machine of a shared brain, on its own account; without arguments it prints what holds here.
import fs from 'node:fs';
import { parseArgs, fail, readJson, writeJson } from '../scripts/util.mjs';
import { loadContext, recallSwitchFile } from '../scripts/config.mjs';
import { recallDocs } from '../scripts/recall.mjs';
import { makeLabels } from '../scripts/record-labels.mjs';
import { readConflicts } from '../scripts/conflicts.mjs';
import { recallLog } from '../scripts/recall-log.mjs';

const args = parseArgs(process.argv.slice(2));
const [cmd] = args._;
try {
  const ctx = loadContext({ project: args.project });
  if (cmd === 'labels') {
    const docs = recallDocs(ctx);
    const max = args.max === undefined ? 2000 : parseInt(args.max, 10);
    if (!(max > 0)) fail('--max needs a number above 0');
    const res = await makeLabels(ctx.brainDir, docs, { model: ctx.policy?.recall?.model || 'sonnet', deadline: Date.now() + 30 * 60000, max });
    recallLog(ctx.brainDir, { ev: 'labels', made: res.made, usd: res.usd, left: res.left, error: res.error || null });
    process.stdout.write(`labels: ${res.made} records labelled, ${res.left} without labels, ${res.usd.toFixed(2)} USD${res.error ? `; error: ${res.error.split('\n')[0].slice(0, 200)}` : ''}\n`);
    if (res.error && !res.made) process.exitCode = 1;
  } else if (cmd === 'conflicts') {
    const list = readConflicts(ctx.brainDir);
    process.stdout.write(list.length ? `${list.map((c) => `${c.a} <> ${c.b} (${c.relation}, ${c.at.slice(0, 10)}): ${c.why || c.quote}`).join('\n')}\n` : 'no open conflicts\n');
  } else if (cmd === 'set') {
    const [, key, value] = args._;
    const file = recallSwitchFile(ctx.brainDir);
    const allowed = { check: ['on', 'off'], scout: ['off', 'on', 'half'] };
    if (args.clear) fs.rmSync(file, { force: true });
    else if (key !== undefined) {
      if (!allowed[key]?.includes(value)) fail('usage: recall.mjs set check on|off | scout off|on|half | --clear (this machine only)');
      writeJson(file, { ...(readJson(file, {}) || {}), [key]: key === 'check' ? value === 'on' : value });
    }
    const here = loadContext({ project: args.project }).policy.recall || {};
    const own = readJson(file, null);
    process.stdout.write(`recall here: check ${here.check === true ? 'on' : 'off'}, scout ${here.scout || 'off'}, model ${here.model || 'sonnet'}${own ? ` (this machine: ${JSON.stringify(own)}, ${file}; the brain policy sets the others)` : ' (the brain policy)'}\n`);
  } else {
    fail('usage: recall.mjs labels [--max <n>] | conflicts | set [check on|off | scout off|on|half | --clear]');
  }
} catch (err) {
  fail(err.message);
}
