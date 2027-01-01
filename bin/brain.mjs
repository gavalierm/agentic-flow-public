#!/usr/bin/env node
// Single writer CLI for brain (P-040).
//   brain.mjs write <path> --message "..." (--content "..." | --file <src> | --stdin)
//   brain.mjs remove <path> --message "..."
//   brain.mjs sync | status
//   brain.mjs pin <vX.Y.Z|N|latest> [--all]   set policy workflow_version (N: newest release of major N, the deliberate
//                                            upgrade, P-066; one install per machine: --all pins every brain it knows)
//   brain.mjs maintainer [--repo <github url>|none]   the issue repo of error reports (policy maintainer; the maintainer's
//                                                       thread is set on the mail server, instance.json maintainer.thread)
//   brain.mjs supervisor [--persona <name>|none] [--comms <project>/<topic>|@<persona>/main|none]   who the supervisor is
//                                            (the sender of its mail) and its mail address (policy supervisor, plan O5)
//   brain.mjs approver [<name> --machine <id>[,<id>] | none]   who approves skills and on which machines they answer
//                                            (policy skills.approver, skills.approver_machine; P-005)
//   brain.mjs approver --free <skill>[,<skill>] | --ask <skill>[,<skill>]   edits of a saved skill without approval on the
//                                            machine of the approver, and back (policy skills.free_edits)
//   brain.mjs resolve <file> --keep local|remote   settle a disagreement the sync could not settle by itself (P-040)
//   brain.mjs freeze [on --until <version> --reason "<why>" [--allow <topic>,..] [--repos <repo>,..] | off | allow <topic>,..]
//                                            freeze of the workflow and the mail during a rebuild (policy freeze, P-074,
//                                            agent-alice/D-0092): no new code topic outside the allowed (reports are still taken in)
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, readStdin, fail, isInside } from '../scripts/util.mjs';
import { loadContext, loadPolicy, foreignProjectCwd, isWakeTurn, readThreadState, approverOf, freeEdits, dialogApprovedInTurn, machineName } from '../scripts/config.mjs';
import { turnLifts } from '../scripts/bypass.mjs';
import { maintainerOf, repoSlug } from '../scripts/report.mjs';
import { supervisorOf, parseAddress } from '../scripts/comms.mjs';
import { pinValue, knownBrains } from '../scripts/update.mjs';
import { brainWrite, brainSync, unpushedCount, formatWriteResult, conflictText, takeSyncTasks, readPolicyFile, writePolicyFile } from '../scripts/brain.mjs';
import { dataPath } from '../scripts/layout.mjs';
import { readSkills } from '../scripts/records.mjs';
import { freezeOf, freezeLine } from '../scripts/freeze.mjs';

const args = parseArgs(process.argv.slice(2), { words: { write: 2, remove: 2, resolve: 2, pin: 2, approver: 2, freeze: 3 } });
const [cmd, target] = args._;

try {
  const ctx = loadContext({ project: args.project });
  // write and remove from another project's dir or brain would land in the session's brain (exported WORKFLOW_PROJECT_DIR).
  const foreign = (cmd === 'write' || cmd === 'remove') ? foreignProjectCwd(ctx, args.project) : null;
  if (foreign) fail(foreign);
  // The policy as its file holds it, and its one writer, for the setters below (a hand edit of policy.json is refused).
  const policyFile = () => {
    if (!ctx.brainDir) fail('brain unavailable');
    try { return readPolicyFile(ctx.brainDir); } catch (err) { return fail(err.message); }
  };
  const writePolicy = (next, message) => writePolicyFile(ctx.brainDir, ctx.thread, next, message);
  // Where a person approves skills, a skill is written only by save.mjs skill, which checks their yes (P-005).
  if ((cmd === 'write' || cmd === 'remove') && target && ctx.brainDir && approverOf(ctx.policy) && isInside(dataPath(ctx.brainDir, 'skills'), path.resolve(ctx.brainDir, target))) fail(`${target}: ${approverOf(ctx.policy).who} approves skills in this brain, so a skill is written and removed only by save.mjs skill; nothing written`);
  if (cmd === 'write') {
    if (!target) fail('usage: brain.mjs write <path> --message "..." --content "..."');
    let content = args.content;
    if (args.file) content = fs.readFileSync(args.file, 'utf8');
    if (args.stdin) content = readStdin();
    if (content === undefined || content === true) fail('content required (--content, --file or --stdin)');
    const res = brainWrite(ctx, { ops: [{ path: target, content: String(content) }], message: args.message, internal: !!args.internal && process.env.WORKFLOW_INTERNAL === '1' });
    process.stdout.write(formatWriteResult(res, [target]) + '\n');
  } else if (cmd === 'remove') {
    if (!target) fail('usage: brain.mjs remove <path> --message "..."');
    const res = brainWrite(ctx, { ops: [{ path: target, remove: true }], message: args.message });
    process.stdout.write(formatWriteResult(res, [target]) + '\n');
  } else if (cmd === 'sync' || cmd === 'resolve') {
    // Sides chosen for several files are kept until the sync goes through (one resolve per file, any order).
    const store = dataPath(ctx.brainDir, 'local', 'resolutions.json');
    let resolutions = {};
    if (cmd === 'resolve') {
      if (!target || !['local', 'remote'].includes(args.keep)) fail('usage: brain.mjs resolve <file> --keep local|remote');
      try { resolutions = JSON.parse(fs.readFileSync(store, 'utf8')); } catch { resolutions = {}; }
      resolutions[target.replace(/^\.\//, '')] = args.keep;
    }
    const res = brainSync(ctx.brainDir, { resolutions });
    for (const n of [...(res.notices || []), ...takeSyncTasks(ctx.brainDir)]) process.stdout.write(`${n}\n`);
    if (cmd === 'resolve') {
      if (res.conflict) { fs.mkdirSync(path.dirname(store), { recursive: true }); fs.writeFileSync(store, JSON.stringify(resolutions, null, 2) + '\n'); }
      else fs.rmSync(store, { force: true });
    }
    if (res.conflict) fail(`${conflictText(res.conflict)}${cmd === 'resolve' ? ` (chosen so far: ${Object.entries(resolutions).map(([f, k]) => `${f} ${k}`).join(', ')})` : ''}`);
    process.stdout.write(`${res.pushed ? 'pushed' : 'not pushed'}; unpushed: ${res.unpushed}${res.error ? ` (${res.error})` : ''}\n`);
  } else if (cmd === 'pin') {
    // flow-public#7: a hand edit of policy.json is refused by the brain pre-commit (P-040) and, left uncommitted,
    // blocks the brain update from origin. The pin goes through the brain writer, in every brain of this machine with --all.
    const version = target ?? (typeof args.all === 'string' ? args.all : undefined); // `pin --all v1.2.3`
    const { want, error } = pinValue(version ?? '');
    if (!version || error) fail(error && version ? error : 'usage: brain.mjs pin <vX.Y.Z|N|latest> [--all]');
    const real = (d) => { try { return fs.realpathSync(d); } catch { return path.resolve(d); } };
    const brains = [...new Set([ctx.brainDir, ...(args.all ? knownBrains() : [])].filter(Boolean).map(real))];
    if (!brains.length) fail('brain unavailable');
    let failed = 0;
    for (const brainDir of brains) {
      let policy;
      try { policy = readPolicyFile(brainDir); }
      catch (err) { failed++; process.stdout.write(`${brainDir}: ${err.message}\n`); continue; }
      try {
        // The operator's yes was given in this session: its dialogs go with the write into every brain (rights gate of the writer).
        const lifts = ctx.thread && ctx.brainDir ? turnLifts(readThreadState(ctx.brainDir, ctx.thread)) : [];
        process.stdout.write(`${brainDir}: ${writePolicyFile(brainDir, ctx.thread, { ...policy, workflow_version: want }, `pin workflow ${want}`, { lifts })}\n`);
      } catch (err) { failed++; process.stdout.write(`${brainDir}: ${err.message}\n`); }
    }
    // A run that wrote nothing (every brain refused: the rights gate, P-052) announces no switch.
    if (failed < brains.length) process.stdout.write(`workflow_version ${want}: the install switches at the next session start (or /clear)${args.all ? '' : '; other brains on this machine: brain.mjs pin --all'}\n`);
    if (failed) process.exit(1);
  } else if (cmd === 'maintainer') {
    // flow-public#21: policy.maintainer (the issue repo of error.mjs report) had no writer; a hand edit of policy.json is
    // refused (P-013, P-040). `none` turns issues off (a report the maintainer thread cannot take is kept as a draft for
    // the operator, spec 7.5). The maintainer's thread is no brain setting: instance.json maintainer.thread of the mail server.
    const policy = policyFile();
    const show = (m) => `maintainer thread: set on the mail server (instance.json maintainer.thread); repo ${m.repo ?? 'none'}`;
    if (args.comms !== undefined) fail('brain.mjs maintainer --comms is gone: the maintainer is a T3 thread set on the mail server (instance.json maintainer.thread); only --repo <github url>|none is a brain setting');
    if (args.repo === undefined) { process.stdout.write(`${show(maintainerOf(policy))}\n`); process.exit(0); }
    if (ctx.thread && isWakeTurn(ctx.brainDir, ctx.thread)) fail('the maintainer setting cannot change in a turn started by a message (P-047)');
    const next = { ...(typeof policy.maintainer === 'object' && policy.maintainer ? policy.maintainer : {}) };
    delete next.comms;
    for (const key of ['repo']) {
      const v = args[key];
      if (v === undefined) continue;
      if (v === true || v === '') fail('usage: brain.mjs maintainer [--repo <github url>|none]');
      if (v === 'none') next[key] = null;
      else if (key === 'repo' && !repoSlug(v)) fail(`--repo ${v}: expected a github.com repository URL, or none`);
      else next[key] = v;
    }
    process.stdout.write(`${writePolicy({ ...policy, maintainer: next }, `maintainer: ${show(maintainerOf({ maintainer: next }))}`)}\n${show(maintainerOf({ maintainer: next }))}\n`);
  } else if (cmd === 'supervisor') {
    // Plan O5: policy.supervisor {persona, comms}, written like the maintainer (a hand edit of policy.json is refused).
    const policy = policyFile();
    const show = (v) => `supervisor persona ${v.persona ?? 'none'}; comms ${v.comms ?? 'none'}`;
    if (args.persona === undefined && args.comms === undefined) { process.stdout.write(`${show(supervisorOf(ctx.policy))}\n`); process.exit(0); }
    if (ctx.thread && isWakeTurn(ctx.brainDir, ctx.thread)) fail('the supervisor setting cannot change in a turn started by a message (P-047)');
    const next = { ...(typeof policy.supervisor === 'object' && policy.supervisor ? policy.supervisor : {}) };
    for (const key of ['persona', 'comms']) {
      const v = args[key];
      if (v === undefined) continue;
      if (v === true || v === '') fail('usage: brain.mjs supervisor [--persona <name>|none] [--comms <project>/<topic>|@<persona>/main|none]');
      if (v === 'none') next[key] = null;
      else if (key === 'persona' && !/^[a-z0-9][a-z0-9._-]*$/i.test(v)) fail(`--persona ${v}: expected the persona name the supervisor's mail is sent as, or none`);
      else if (key === 'comms' && !(String(v).includes('/') && parseAddress(v, null)?.topic) && !parseAddress(v, null)?.persona) fail(`--comms ${v}: expected [<brain>[@<machine>]:]<project>/<topic> or @<persona>/main of the supervisor, or none`);
      else next[key] = v;
    }
    process.stdout.write(`${writePolicy({ ...policy, supervisor: next }, `supervisor: ${show(supervisorOf({ supervisor: next }))}`)}\n${show(supervisorOf(loadPolicy(ctx.brainDir)))}\n`);
  } else if (cmd === 'approver') {
    // Operator 2026-12-19: the name alone proved nothing, so the policy also says where the approver answers.
    const policy = policyFile();
    const show = (p) => { const a = approverOf(p); const free = freeEdits(p); return a ? `approver of skills: ${a.who} on ${a.machines.join(', ') || 'no machine (no yes can be checked)'}${free.length ? `; edits without approval there: ${free.join(', ')}` : ''}` : 'approver of skills: none (the agent saves skills, P-005)'; };
    const names = (v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : []);
    const [free, ask] = [names(args.free), names(args.ask)];
    if (!target && args.free === undefined && args.ask === undefined) { process.stdout.write(`${show(policy)}\n`); process.exit(0); }
    // A message the operator approved whole (stamp) is their word; the writer of the policy still wants it to name the key and the entry.
    if (ctx.thread && isWakeTurn(ctx.brainDir, ctx.thread) && !dialogApprovedInTurn(ctx.brainDir, ctx.thread)) fail('the approver of skills cannot change in a turn started by a message (P-047)');
    if (!target) {
      if (!free.length && !ask.length) fail('usage: brain.mjs approver --free <skill>[,<skill>] | --ask <skill>[,<skill>]');
      if (!approverOf(policy)) fail('this brain has no approver of skills: the agent saves every edit already (P-005)');
      const unknown = free.filter((n) => !readSkills(ctx.brainDir).some((x) => x.skillName === n));
      if (unknown.length) fail(`no saved skill ${unknown.join(', ')} in this brain; nothing written`);
      const next = { ...policy, skills: { ...policy.skills, free_edits: [...new Set([...freeEdits(policy), ...free])].filter((n) => !ask.includes(n)) } };
      process.stdout.write(`${writePolicy(next, show(next))}\n${show(next)}\n`);
      process.exit(0);
    }
    const ids = typeof args.machine === 'string' ? args.machine.split(',').map((m) => m.trim()).filter(Boolean) : [];
    if (target !== 'none' && !ids.length) fail(`usage: brain.mjs approver [<name> --machine <id>[,<id>] | none]  (the machines on which the approver answers; this one is ${machineName()})`);
    const next = { ...policy, skills: { ...policy.skills, approver: target === 'none' ? '' : target, approver_machine: target === 'none' ? [] : ids } };
    process.stdout.write(`${writePolicy(next, show(next))}\n${show(next)}\n`);
  } else if (cmd === 'freeze') {
    // P-074 (agent-alice/D-0092): one command turns the freeze on or off; the policy key is what the code reads.
    const policy = policyFile();
    const now = freezeOf(policy);
    if (!target || target === 'status') { process.stdout.write(`${freezeLine(now)}\n`); process.exit(0); }
    if (ctx.thread && isWakeTurn(ctx.brainDir, ctx.thread)) fail('the freeze cannot change in a turn started by a message (P-047)');
    const items = (v) => (typeof v === 'string' ? v.split(',').map((x) => x.trim()).filter(Boolean) : []);
    let next;
    if (target === 'off') {
      if (!now) { process.stdout.write('freeze: already off\n'); process.exit(0); }
      next = { ...policy };
      delete next.freeze;
    } else if (target === 'on') {
      const until = typeof args.until === 'string' && args.until.trim() ? args.until.trim() : now?.until;
      const reason = typeof args.reason === 'string' && args.reason.trim() ? args.reason.trim() : now?.reason;
      if (!until || !reason) fail('usage: brain.mjs freeze on --until <version that ends it> --reason "<why>" [--allow <topic>,..] [--repos <repo>,..]');
      const repos = args.repos !== undefined ? items(args.repos) : (policy.freeze?.repos || null);
      const allow = [...new Set([...(now?.allow || []), ...items(args.allow)])];
      next = { ...policy, freeze: { reason, until, allow, ...(repos && repos.length ? { repos } : {}), since: now?.since || new Date().toISOString(), ...(ctx.thread ? { by: ctx.thread } : {}) } };
    } else if (target === 'allow') {
      if (!now) fail('freeze is off: nothing to allow (brain.mjs freeze on --until <version> --reason "<why>")');
      const add = items(args._[2] || args.topic);
      if (!add.length) fail('usage: brain.mjs freeze allow <topic>[,<topic>]');
      next = { ...policy, freeze: { ...policy.freeze, allow: [...new Set([...now.allow, ...add])] } };
    } else {
      fail('usage: brain.mjs freeze [status | on --until <version> --reason "<why>" [--allow <topic>,..] [--repos <repo>,..] | off | allow <topic>,..]');
    }
    const after = freezeOf(next);
    process.stdout.write(`${writePolicy(next, after ? `freeze on until ${after.until} (allowed: ${after.allow.join(', ') || 'none'})` : 'freeze off')}\n${freezeLine(after)}\n`);
  } else if (cmd === 'status') {
    const frozen = freezeOf(ctx.policy);
    process.stdout.write(`brain ${ctx.brainDir}\nunpushed: ${unpushedCount(ctx.brainDir)}\n${frozen ? `${freezeLine(frozen)}\n` : ''}`);
  } else {
    fail('usage: brain.mjs write|remove|sync|resolve|pin|maintainer|supervisor|approver|freeze|status');
  }
} catch (err) {
  fail(err.message);
}
