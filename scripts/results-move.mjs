#!/usr/bin/env node
// Move the results of every topic of a brain into the repos of their projects at once (operator 2026-12-08: the data of a
// topic belongs to its project, the brain keeps the index of topics). The sync of a topic moves its own results at the
// end of a turn (scripts/results.mjs moveOps); this script does the same for all topics, also the ones nobody works on:
//   1. one commit per project repo with the results the repo does not hold yet (through the own clone, pushed);
//   2. the repos are read again from origin, and one commit of the brain removes the results that are there.
// A result that did not reach its repo stays in the brain. Topics without a project repo are not touched.
//   node scripts/results-move.mjs [--project <a project repo of the brain>] [--dry-run]   (default: the current folder)
import path from 'node:path';
import { parseArgs } from './util.mjs';
import { isMain } from './hooks-io.mjs';
import { loadContext } from './config.mjs';
import { brainWrite, brainSync, hasRemote } from './brain.mjs';
import { listTopicRecords } from './topic-files.mjs';
import { contentWrite, contentWhere } from './target.mjs';
import { resultsActive, resultsHome, moveOps } from './results.mjs';

const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;

/** The move of every topic as it stands now: { repos: [{ repo, ids, copy }], remove, stay: [{ id, files }] }. */
export function movePlan(ctx) {
  const repos = new Map();
  const remove = [];
  const stay = [];
  for (const { id } of listTopicRecords(ctx.brainDir)) {
    const store = resultsHome(ctx, id);
    if (!store.repo) { const files = store.files().length; if (files) stay.push({ id, files }); continue; }
    const m = moveOps(ctx.brainDir, store);
    remove.push(...m.remove);
    if (!m.copy.length) continue;
    const g = repos.get(store.repo.dir) || { repo: store.repo, ids: [], copy: [] };
    g.ids.push(id);
    g.copy.push(...m.copy);
    repos.set(store.repo.dir, g);
  }
  return { repos: [...repos.values()], remove, stay };
}

export function moveResults(ctx, { dryRun = false, out = console.log } = {}) {
  if (!resultsActive(ctx.brainDir)) throw new Error('results-move: this brain keeps no bound results (data 2.0 and 2.1 only)');
  if (!dryRun && hasRemote(ctx.brainDir)) brainSync(ctx.brainDir);
  const plan = movePlan(ctx);
  for (const g of plan.repos) out(`${g.repo.name}: ${g.copy.length} result(s) of ${g.ids.length} topic(s) to copy (${mb(g.copy.reduce((n, op) => n + op.content.length, 0))})`);
  out(`brain: ${plan.remove.length} result(s) are on origin of their repo already, to remove; ${plan.stay.reduce((n, t) => n + t.files, 0)} file(s) of ${plan.stay.length} topic(s) without a project repo stay`);
  if (dryRun) return plan;
  let failed = 0;
  for (const g of plan.repos) {
    try { out(`${g.repo.name}: written [${contentWhere(contentWrite(ctx, g.repo.dir, g.ids[0], { ops: g.copy, message: `results of ${g.ids.length} topic(s) move from the brain (${g.copy.length} file(s); the data of a topic belongs to its project)` }))}]`); }
    catch (err) { failed++; out(`${g.repo.name}: not written, its results stay in the brain: ${err.message}`); }
  }
  // Read again: only what origin of a repo holds leaves the brain.
  const after = movePlan(ctx);
  if (after.remove.length) {
    brainWrite(ctx, { ops: after.remove, internal: true, message: `results of topics moved to the repos of their projects (${after.remove.length} file(s) removed here; the history keeps them)` });
    out(`brain: ${after.remove.length} result(s) removed (the history of git keeps them)`);
  }
  const left = after.repos.reduce((n, g) => n + g.copy.length, 0);
  if (left || failed) { out(`${left} result(s) did not reach their repo and stay in the brain; run the script again after settling the line above`); process.exitCode = 1; }
  return after;
}

if (isMain(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const ctx = loadContext({ project: typeof args.project === 'string' ? path.resolve(args.project) : process.cwd() });
  try { moveResults(ctx, { dryRun: args['dry-run'] === true }); } catch (err) { console.error(err.message); process.exit(1); }
}
