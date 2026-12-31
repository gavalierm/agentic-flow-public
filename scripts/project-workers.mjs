// Who works in a project: the threads that hold its topics, by the names the operator sees in T3.
import { brainName } from './brain-id.mjs';
import { commsProjectName, isMainTopic } from './comms.mjs';
import { loadContext, sameName } from './config.mjs';
import { namedThreadLink } from './t3-projects.mjs';
import { isStanding, listTopics } from './topic.mjs';
import { knownBrains } from './update.mjs';

/** Mail project of a topic that names none: the one of a session in its brain, in a domain at the root of the domain. */
function ownProject(brain) {
  const at = (project) => loadContext({ project, requireBrain: false });
  try { const ctx = at(brain); return commsProjectName(ctx.domain ? at(ctx.domain.root) : ctx) || brainName(brain); } catch { return brainName(brain); }
}

/**
 * Who works in the project of an address that names no open topic: its standing topics (the orchestrator the operator starts
 * the work with), else the last three held ones, as `<address> <link to the thread>`. The mail said only "not registered",
 * so a sender guessed who leads the project, wrote to another agent and told the operator the guess (report-f9ebf02a, 2026-12-31).
 */
export function workersOf(ctx, addr) {
  const found = [];
  for (const b of new Set([ctx.brainDir, ...knownBrains()].filter(Boolean))) {
    const name = brainName(b);
    if (addr.brain && !sameName(name, addr.brain)) continue;
    let topics = [];
    let own = null;
    try { topics = listTopics(b); } catch { continue; }
    for (const t of topics) {
      if (!t.holder?.thread || t.holder.thread === ctx.thread || isMainTopic(t)) continue;
      const project = t.project || t.repo || (own ??= ownProject(b));
      if (addr.brain || sameName(project, addr.project)) found.push({ t, at: `${name}:${project}/${t.id}` });
    }
  }
  const lead = found.filter(({ t }) => isStanding(t));
  return (lead.length ? lead : found.sort((a, b) => String(b.t.updated || '').localeCompare(String(a.t.updated || ''))).slice(0, 3))
    .map(({ t, at }) => `${at} ${namedThreadLink(t.holder.thread, t.title || t.id) || ''}${isStanding(t) ? ' (leads the project)' : ''}`);
}
