// Threads of the old T3 projects of a domain (one project per repo) move to its one project at the domain root (domain
// mode, operator 2026-12-21). T3 moves a thread only from its menu ("Move to project…", RPC threads.moveWorkspace): the
// MCP tools and the t3 CLI have no such command, so this calls the same RPC of the T3 server of this machine. The thread
// keeps its conversation and then works in the domain root (tried on a scratch thread 2026-12-21).
import { isInside } from './util.mjs';
import { t3Home, t3Runtime } from './t3-clear.mjs';
import { t3Projects } from './t3-projects.mjs';
import { runCli } from './t3-setup.mjs';

/** One call of the T3 WebSocket RPC (orchestration protocol 2): resolves with the value of its Exit, rejects with its cause. */
export async function rpcCall(method, payload, { token, home = t3Home(), timeoutMs = 30000 } = {}) {
  const rt = t3Runtime(home);
  if (!rt.port) throw new Error(`no running T3 server (${home}/server-runtime.json)`);
  const host = !rt.host || rt.host === '0.0.0.0' || rt.host === '::' ? '127.0.0.1' : rt.host;
  const ws = new WebSocket(`ws://${host.includes(':') ? `[${host}]` : host}:${rt.port}/ws?orchestrationProtocol=2`, { headers: { authorization: `Bearer ${token}` } });
  return await new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(reject, new Error(`timeout ${method}`)), timeoutMs);
    function done(fn, v) { clearTimeout(timer); try { ws.close(); } catch { /* closed */ } fn(v); }
    ws.onerror = (e) => done(reject, new Error(`ws error: ${e.message || e.type}`));
    ws.onclose = (e) => done(reject, new Error(`ws closed ${e.code} ${e.reason}`));
    ws.onopen = () => ws.send(JSON.stringify({ _tag: 'Request', id: '1', tag: method, payload, headers: [] }));
    ws.onmessage = (m) => {
      for (const line of String(m.data).split('\n').filter(Boolean)) {
        let msg; try { msg = JSON.parse(line); } catch { continue; }
        if (msg._tag === 'Ping') { ws.send(JSON.stringify({ _tag: 'Pong' })); continue; }
        if (msg._tag === 'Exit' && String(msg.requestId) === '1') {
          if (msg.exit?._tag === 'Success') done(resolve, msg.exit.value);
          else done(reject, new Error(JSON.stringify(msg.exit?.cause ?? msg.exit)));
        } else if (msg._tag === 'Defect' || msg._tag === 'ClientProtocolError') done(reject, new Error(JSON.stringify(msg)));
      }
    };
  });
}

/** A short token of this machine's T3 server (read and operate, 15 minutes); `label` names its use. */
export function issueToken({ run, platform, label = 'workflow-t3-move' } = {}) {
  const r = runCli('t3 auth session issue', ['--scope', 'orchestration:read', '--scope', 'orchestration:operate', '--ttl', '15m', '--token-only', '--label', label], { run, platform });
  const token = r.ok ? r.stdout.trim().split('\n').pop() : '';
  if (!token) throw new Error(`no T3 token (${r.reason})`);
  return token;
}

/**
 * Threads of one T3 project. Only rows with this projectId: with a project id it does not know, `t3 thread list` lists
 * the project of the current folder (measured 2026-12-21: a cut id listed the threads of the Workflow project), and a move
 * would take those threads.
 */
export function projectThreads(projectId, { run, platform } = {}) {
  const r = runCli('t3 thread list', ['--project', projectId, '--json'], { run, platform });
  if (!r.ok) throw new Error(`t3 thread list ${projectId}: ${r.reason}`);
  const j = JSON.parse(r.stdout);
  return (Array.isArray(j) ? j : j.threads || []).filter((t) => t.projectId === projectId).map((t) => ({ id: t.threadId || t.id, title: t.title, status: t.status }));
}

/**
 * The domain project (workspace root = the domain root) and the old projects inside the root. An archived project is no
 * source: the operator put its threads away (Alice 2026-12-21: 141 threads of agentic-flow and agentic-comms, archived on
 * 2026-11-16, came back into the domain project).
 */
export function domainProjects(root, projects) {
  if (!projects) throw new Error('T3 projects not readable (statev2.sqlite of T3)');
  const at = projects.filter((p) => p.root && isInside(root, p.root) && isInside(p.root, root));
  if (!at.length) throw new Error(`no T3 project at ${root}: run project.mjs t3 ${root} first`);
  if (at.length > 1) throw new Error(`${at.length} T3 projects at ${root} (${at.map((p) => p.id).join(', ')}): archive or remove the extra one first`);
  return { target: at[0], sources: projects.filter((p) => p.root && !p.archived && p !== at[0] && isInside(root, p.root)) };
}

/**
 * Moves every thread of the old projects of the domain at `root` to the domain project. Serial on purpose: each move
 * takes the thread's lock and detaches its provider session; T3 refuses a running thread, so a second run after its
 * turn moves what is left (moved threads are no longer listed).
 */
export async function moveDomainThreads(root, { dry = false, run, platform, home = t3Home(), projects = t3Projects(home), call = rpcCall, token } = {}) {
  const { target, sources } = domainProjects(root, projects);
  const res = { target, sources: [], moved: 0, failed: [] };
  for (const src of sources) {
    const threads = projectThreads(src.id, { run, platform });
    res.sources.push({ ...src, threads });
    if (dry) continue;
    for (const t of threads) {
      try {
        token ??= issueToken({ run, platform });
        await call('threads.moveWorkspace', { threadId: t.id, target: { type: 'project', projectId: target.id } }, { token, home });
        res.moved += 1;
      } catch (err) { res.failed.push({ ...t, project: src.id, reason: err.message }); }
    }
  }
  return res;
}

export function moveLines(res, { dry = false } = {}) {
  const lines = [`domain project: ${res.target.title} ${res.target.id} (${res.target.root})`];
  if (!res.sources.length) return [...lines, 'no old T3 project inside the domain root: nothing to move'];
  for (const s of res.sources) {
    lines.push(`${s.title} ${s.id} (${s.root}): ${s.threads.length} thread(s)`);
    if (dry) for (const t of s.threads) lines.push(`  would move ${t.id} ${t.title}`);
  }
  if (dry) return lines;
  lines.push(`moved ${res.moved}, failed ${res.failed.length}`);
  for (const f of res.failed) lines.push(`  failed ${f.id} (${f.title}): ${f.reason}`);
  if (res.failed.length) lines.push('T3 refuses a running thread (this one too): run t3-move.mjs again after its turn, from another thread, or use the T3 menu of the thread (Move to project…)');
  else lines.push(`archive the old projects: t3_project_update archived true for ${res.sources.map((s) => `${s.id} (${s.title})`).join(', ')}`);
  return lines;
}
