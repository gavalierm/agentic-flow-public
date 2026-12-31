#!/usr/bin/env node
// Work on access rights, access policy, accounts, login or passwords runs on the model of policy topics.rights_class (P-053).
// The rule alone did not hold: a thread on a weaker model changed an access setting in production itself (report-a5f203e3,
// 2026-12-31). The PreToolUse hook refuses a change it can see in the call (scripts/rights.mjs). What a domain's own tool
// changes behind its functions, only that tool knows, so it asks here before a write to the rights of its system:
//   rights.mjs check      exit 0: the caller may do it (also when no agent runs the tool), exit 1: the reason and the step
import { fail, parseArgs } from '../scripts/util.mjs';
import { loadContext } from '../scripts/config.mjs';
import { sessionTranscript } from '../scripts/bypass.mjs';
import { weakForRights } from '../scripts/topic.mjs';
import { callingModels, weakRightsReason } from '../scripts/rights.mjs';

const args = parseArgs(process.argv.slice(2));
if (args._[0] !== 'check') fail('usage: rights.mjs check');
const ctx = loadContext({ requireBrain: false });
const weak = callingModels(sessionTranscript(process.env.CLAUDE_CODE_SESSION_ID)).find((m) => weakForRights(ctx, m));
if (weak) fail(weakRightsReason(ctx, weak));
