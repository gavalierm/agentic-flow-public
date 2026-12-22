// A thread the flow starts with the t3 CLI joins the T3 group of the thread that started it, as a thread started with the
// T3 tool does (T3 SpawnGroup). The CLI has no flag for it and the thread stood outside the group of its thread, so the
// operator searched for it in the sidebar (alice 2026-12-22). Same command as T3 itself:
// thread.group.set with expectedGroup null, so a thread that got a group meanwhile keeps it. A parent without a group
// gets a new one named after it first, as T3 does (spawnGroup.ts, threadGroups.ts newGroupFor): the operator found the
// thread a topic started from the main thread of a persona outside any group (operator 2026-12-22).
import crypto from 'node:crypto';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isMain } from './hooks-io.mjs';
import { readJson } from './util.mjs';
import { rpcCall, issueToken } from './t3-move.mjs';
import { t3Home } from './t3-clear.mjs';

const SELF = fileURLToPath(import.meta.url);

/** A thread that T3 lists under no other thread or run (T3 canShareGroup): only such a parent makes a group. */
const canShareGroup = (t) => t?.lineage?.relationshipToParent !== 'subagent' && t?.lineage?.sideChat !== true && t?.lineage?.workflowStep !== true && t?.delegatedFrom == null && t?.workflowRun == null;

/** The title of a thread as a group name, as T3 makes it: one line, at most 80 characters, never empty. */
export const groupName = (title) => [...String(title || '').replace(/[\p{Cc}\s]+/gu, ' ').trim()].slice(0, 80).join('').trim() || 'Thread group';

const threadOf = async (call, id, token) => ((await call('orchestration.getThreadFamily', { threadId: id }, { token }))?.threads || []).find((t) => t.id === id);

/**
 * `child` gets the group of `parent`; a parent without a group joins a new group named after it first, while Thread groups
 * is on in T3 (threadGroupsEnabled). { ok, group, made } or { ok: false, reason }.
 */
export async function joinParentGroup(child, parent, { call = rpcCall, token, enabled = readJson(path.join(t3Home(), 'settings.json'), {})?.threadGroupsEnabled === true } = {}) {
  const shell = await threadOf(call, parent, token);
  let group = shell?.group;
  let made = null;
  if (!group) {
    if (!enabled) return { ok: false, reason: 'Thread groups is off in T3' };
    if (!shell || !canShareGroup(shell)) return { ok: false, reason: `thread ${parent} takes no group` };
    made = { id: crypto.randomUUID(), name: groupName(shell.title) };
    try {
      await call('orchestration.dispatchCommand', { type: 'thread.group.set', commandId: `workflow-group:launch:${child}`, threadId: parent, group: made, expectedGroup: null }, { token });
      group = made;
    } catch {
      // The parent got a group meanwhile (the operator, another launch): the child joins that one.
      made = null;
      group = (await threadOf(call, parent, token))?.group;
      if (!group) return { ok: false, reason: `thread ${parent} has no group` };
    }
  }
  try {
    await call('orchestration.dispatchCommand', { type: 'thread.group.set', commandId: `workflow-group:${child}`, threadId: child, group, expectedGroup: null }, { token });
  } catch (err) {
    // A group made here and joined by no thread is left again, as T3 does (spawnGroup.ts leaveBatch).
    if (made) await call('orchestration.dispatchCommand', { type: 'thread.group.set', commandId: `workflow-group:undo:${child}`, threadId: parent, group: null, expectedGroup: made }, { token }).catch(() => {});
    throw err;
  }
  return { ok: true, group, made: !!made };
}

/** In a detached process: the topic command does not wait for the T3 server (P-079). A failure leaves the thread without a group. */
export function joinParentGroupLater(child, parent) {
  if (!child || !parent || child === parent) return false;
  try { spawn(process.execPath, [SELF, child, parent], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); return true; } catch { return false; }
}

//   node scripts/t3-group.mjs <new thread> <thread that started it>
if (isMain(import.meta.url)) {
  const [child, parent] = process.argv.slice(2);
  try {
    const r = await joinParentGroup(child, parent, { token: issueToken({ label: 'workflow-t3-group' }) });
    process.stdout.write(r.ok ? `${child}: group ${r.group.name}\n` : `${r.reason}\n`);
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exit(1);
  }
}
