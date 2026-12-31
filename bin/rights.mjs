#!/usr/bin/env node
// Work on access rights, access policy, accounts, login or passwords runs on the model of policy topics.rights_class (P-053).
// The rule alone did not hold: a thread on a weaker model changed an access setting in production itself (report-a5f203e3,
// 2026-12-31). What a right is, only the tool of the domain knows; which model runs, only the flow. So the domain's tool
// that writes to a system asks here before a write to its rights:
//   rights.mjs check      exit 0: the session may do it (also when no agent runs the tool), exit 1: the reason and the step
import { fail, parseArgs } from '../scripts/util.mjs';
import { loadContext } from '../scripts/config.mjs';
import { sessionTranscript, sessionModel } from '../scripts/bypass.mjs';
import { weakForRights } from '../scripts/topic.mjs';

const args = parseArgs(process.argv.slice(2));
if (args._[0] !== 'check') fail('usage: rights.mjs check');
const model = sessionModel(sessionTranscript(process.env.CLAUDE_CODE_SESSION_ID));
const ctx = loadContext({ requireBrain: false });
if (weakForRights(ctx, model)) fail(`refused: this session runs on ${model}, a change of access rights, access settings, accounts or passwords (also a small one) runs on the model of class ${ctx.policy.topics.rights_class} (P-053). Nothing written. Give the work to its own thread: topic.mjs create <id> --subject "..." --class <class> --rights --new-thread --task "..."; do not write it another way.`);
