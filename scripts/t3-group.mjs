// A thread the flow starts with the t3 CLI joins the T3 group of the thread that started it, as a thread started with the
// T3 tool does (T3 SpawnGroup). The CLI has no flag for it and the thread stood outside the group of its thread, so the
// operator searched for it in the sidebar (alice 2026-12-22). Same command as T3 itself:
// thread.group.set with expectedGroup null, so a thread that got a group meanwhile keeps it.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isMain } from './hooks-io.mjs';
import { rpcCall, issueToken } from './t3-move.mjs';

const SELF = fileURLToPath(import.meta.url);

/** `child` gets the group of `parent`: { ok, group } or { ok: false, reason } (parent without a group). */
export async function joinParentGroup(child, parent, { call = rpcCall, token } = {}) {
  const family = await call('orchestration.getThreadFamily', { threadId: parent }, { token });
  const group = (family?.threads || []).find((t) => t.id === parent)?.group;
  if (!group) return { ok: false, reason: `thread ${parent} has no group` };
  await call('orchestration.dispatchCommand', { type: 'thread.group.set', commandId: `workflow-group:${child}`, threadId: child, group, expectedGroup: null }, { token });
  return { ok: true, group };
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
