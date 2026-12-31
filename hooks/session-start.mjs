#!/usr/bin/env node
// SessionStart (startup, resume, clear, compact): boot sequence P-021 items 3-7, item 1 (rules) in session-start-rules.mjs.
// Output class: boot context, limit 9 500 chars (the harness keeps at most 10 000 chars of one hook output, audit 2026-11-11).
import fs from 'node:fs';
import path from 'node:path';
import { readHookInput, emit, contextOutput, isMain } from '../scripts/hooks-io.mjs';
import { loadContext } from '../scripts/config.mjs';
import { buildBootContext, stampBootPull, layoutGuard, writeBootParts } from '../scripts/boot.mjs';
import { readThreadState, patchThreadState } from '../scripts/config.mjs';
import { installedWorkflow } from '../scripts/update-notice.mjs';
import { realSessionDirs } from '../scripts/t3-clear.mjs';
import { linkPluginToProviders } from '../scripts/t3-setup.mjs';
import { brainPull, brainPullNote, brainPullRefusal, topicsHeldBy, currentBranch, takeSyncTasks } from '../scripts/brain.mjs';
import { startResultsRefresh } from '../scripts/target.mjs';
import { pinClone, pinFile, readPins, samePin, newerReleases, upgradeNote, FETCH_FRESH_MS } from '../scripts/update.mjs';
import { PLUGIN_ROOT, git, toPosix, fileLink, LINK_NEEDS_BRACKETS } from '../scripts/util.mjs';
import { ensureLineEndings } from '../scripts/eol.mjs';
import { catalogBoot } from '../scripts/catalog/hooks.mjs';
import { recordAuthors, foreignRecords } from '../scripts/authors.mjs';
import { closedTargetsNote } from './pre-tool-use.mjs';
import { mcpEnvNote } from '../scripts/mcp-env.mjs';
import { artifactsNote } from '../scripts/artifacts.mjs';
import { dataRel } from '../scripts/layout.mjs';
import { indexBootLine } from '../scripts/data-index.mjs';

export const HOOK_META = { event: 'SessionStart', class: 'boot', limit: '9500 chars', principles: ['P-021', 'P-022', 'P-024', 'P-026', 'P-038'] };

export async function run(input) {
  const startedAt = Date.now();
  let ctx;
  try {
    ctx = loadContext({ project: input.cwd && !process.env.CLAUDE_PROJECT_DIR ? input.cwd : undefined, requireBrain: false });
  } catch (err) {
    return contextOutput('SessionStart', `## Workflow\nworkflow: cannot load context (${err.message})`);
  }
  exportProjectDir(ctx.projectDir);
  started = { brainDir: ctx.brainDir, session: input.session_id, written: false };
  // The results of the held topics lie in the repos of their projects: their fetch starts here and runs beside the brain
  // pull (child processes; the pull below is synchronous), so the start waits for the slower exchange, not for both.
  // The topics are the ones the brain names before the pull: a topic that arrives with the pull is fetched by its claim.
  const refresh = heldResults(ctx);
  // Several machines on one brain (P-040): pull first, so rules, indexes and holders of the boot are current.
  const pull = pullBrain(ctx);
  const resultNotes = await refresh;
  if (pull?.pulled) {
    try { ctx = loadContext({ project: ctx.projectDir, requireBrain: false }); } catch { /* keep the context loaded before the pull */ }
  }
  // Record authors after the pull (scripts/authors.mjs): the boot marks records of other operators, the rules hook gets the
  // foreign project rules through the stamp, so the start costs one git log for both.
  const authors = ctx.brainDir ? recordAuthors(ctx.brainDir) : null;
  stampBootPull(ctx.brainDir, input.session_id, Date.now(), { foreign_rules: foreignRecords(authors, dataRel(ctx.brainDir, 'rules', '')) });
  // Spec 11.10, plan O18: after the brain pull, a project repo whose layout does not fit its brain stops the session
  // start (no boot, no topics): the clone of the other machine is pulled first.
  // A brain that stays behind origin stops it the same way, first: the layout check reads the brain (operator 2026-12-07).
  const stale = brainPullRefusal(pull, ctx.brainDir);
  // The release of the workflow is set before a refusal: a machine whose brain cannot be updated got no new release, so a
  // fix of that very refusal never reached it (report-f02efebf, 2026-12-09). A brain behind origin reads the pin of origin.
  const pin = pinWorkflow(stale ? { ...ctx, policy: { ...ctx.policy, workflow_version: originPin(ctx) } } : ctx);
  const refusal = stale || layoutGuard(ctx);
  if (refusal) return contextOutput('SessionStart', `## Workflow\nworkflow: work refused: ${refusal}\nTell the operator this line and do ${stale ? 'no other work in this repo until the brain is up to date' : 'nothing else in this repo'}.${pin ? `\n${pin}` : ''}`);
  // What the sync settled by itself and this agent checks (a file changed on two machines, a hand edit set aside).
  const notes = [brainPullNote(pull), ...(ctx.brainDir ? takeSyncTasks(ctx.brainDir) : []), ...resultNotes, pin, projectLineEndings(ctx), linkFormNote(ctx), t3Session(ctx, input), projectMcpEnv(ctx), ...providerLinks()].filter(Boolean);
  // Catalog of project data: scan within its budget before the boot text; it never fails the boot and does nothing without a source.
  const catalog = catalogBoot(ctx, { source: input.source || 'startup', state: ctx.brainDir && ctx.thread ? readThreadState(ctx.brainDir, ctx.thread) : null });
  const boot = buildBootContext(ctx, { source: input.source || 'startup', rulesHook: true, partsHook: true, session: input.session_id || null, startedAt, brainCurrent: !!pull && !pull.error && !pull.behind, t3Note: notes.length ? notes.join('\n') : null, catalogLines: [...catalog.lines, ...indexLines(ctx)], authors });
  // The blocks after the first go to session-start-part.mjs, which waits for this write (an empty list ends its wait).
  writeBootParts(ctx.brainDir, input.session_id, boot.rest, boot.whole);
  started.written = true;
  // P-021: the revision this session loaded; the prompt and tool hooks announce a later update once. A resume keeps the
  // context, so the compaction nudge stays spent (T3 resumes the session every turn: the line repeated each turn, 2026-11-18).
  if (ctx.brainDir && ctx.thread) {
    try { const w = installedWorkflow(); patchThreadState(ctx.brainDir, ctx.thread, { plugin_sha: w.sha, plugin_version: w.version, boot_plugin_sha: w.sha, boot_plugin_version: w.version, ...(input.source === 'resume' ? {} : { compact_nudged: false, look_told: [], scout_given: [], people_given: [] }), ...(['startup', 'clear'].includes(input.source || 'startup') ? { operator_log: [], operator_kept: null, compact_keep_pending: false } : {}), ...(catalog.stateHash ? { catalog_boot_hash: catalog.stateHash } : {}) }); } catch { /* state is best effort */ }
  }
  // flow-public#46: a compaction inside a turn drops which targets the turn refused; the refusals still lock (P-054).
  const closed = input.source === 'compact' ? closedTargetsNote(ctx, input) : null;
  // report-80357d47: the harness forgets which file went to which artifact address; the topic's record does not.
  let published = null;
  try { published = artifactsNote(ctx); } catch { published = null; }
  return contextOutput('SessionStart', [boot.text, closed, published].filter(Boolean).join('\n'));
}

/**
 * The project repository gets `.gitattributes` with `* text=auto eol=lf` and is normalized once (scripts/eol.mjs,
 * operator 2026-11-08): without the rule a Windows git (core.autocrlf=true) or editor and a Linux agent on one checkout
 * see every line changed. The brain has its rule from brain-init (P-024); a clean main checkout only.
 */
export function projectLineEndings(ctx) {
  if (!ctx.projectDir || (ctx.brainDir && path.resolve(ctx.brainDir) === path.resolve(ctx.projectDir))) return null;
  try { return ensureLineEndings(ctx.projectDir); } catch (err) { return `${path.basename(ctx.projectDir)}: line endings not normalized (${err.message})`; }
}

/**
 * The project or brain path has a space or a bracket: the form of a file link with this path. The rule says it in one
 * clause (rules/08-reply.md) and agents wrote bare links that T3 showed as raw text (flow-public#113, operator 2026-12-21:
 * "stále sa neozobrazujú súbory správne"); an example with the real path shows the form.
 */
export function linkFormNote(ctx) {
  const dir = [ctx.projectDir, ctx.brainDir].find((d) => d && LINK_NEEDS_BRACKETS.test(toPosix(d)));
  if (!dir) return null;
  return `odkazy: cesta ${toPosix(dir)} má medzeru alebo zátvorku; každý odkaz na súbor a priečinok píš v <…>, inak T3 ukáže surový text: ${fileLink('a.md:12', path.join(dir, 'a.md'), 12)}`;
}

/**
 * Layout 2: a summary of INDEX.md of the project repo and of the brain (when it is another repo), in place of the catalog
 * line of materialy (D-0048 phase 2b). Layout 1: none. Never fails the boot.
 */
export function indexLines(ctx) {
  const roots = [...new Set([ctx.projectDir, ctx.brainDir].filter(Boolean).map((d) => path.resolve(d)))];
  const lines = [];
  for (const root of roots) {
    try {
      const line = indexBootLine(root, roots.length > 1 ? (root === path.resolve(ctx.brainDir || '') ? 'brain' : path.basename(root)) : null);
      if (line) lines.push(line);
    } catch { /* the boot goes on without it */ }
  }
  return lines;
}

/** `.mcp.json` servers whose `${VAR}` stays literal (scripts/mcp-env.mjs, report-ef63d010); never fails the boot. */
export function projectMcpEnv(ctx, env = process.env) {
  try { return mcpEnvNote(ctx.projectDir, env); } catch { return null; }
}

/** The fetch of the results repos of the topics this thread holds (target.mjs startResultsRefresh); never fails the boot. */
function heldResults(ctx) {
  try { return ctx.brainDir && ctx.thread ? startResultsRefresh(ctx, topicsHeldBy(ctx.brainDir, ctx.thread)).catch(() => []) : Promise.resolve([]); } catch { return Promise.resolve([]); }
}

/** `workflow_version` of the brain policy as origin has it (the start fetched it; the files here are of an older state). */
function originPin(ctx) {
  try {
    const show = git(['show', `origin/${currentBranch(ctx.brainDir)}:${dataRel(ctx.brainDir, 'policy')}`], { cwd: ctx.brainDir });
    return show.ok ? JSON.parse(show.stdout).workflow_version : ctx.policy?.workflow_version;
  } catch { return ctx.policy?.workflow_version; }
}

export function pullBrain(ctx) {
  if (!ctx.brainDir) return null;
  try { return brainPull(ctx.brainDir); } catch (err) { return { pulled: 0, behind: 0, reason: null, error: err.message }; }
}

/**
 * Brain policy `workflow_version` (P-040): this machine runs the release the brain is pinned to; without the key it follows
 * the newest release ("latest"; a fixed release is the fallback, operator 2026-11-08). Only a clean release install is
 * switched; this session's hooks were already loaded, so the switch takes full effect in the next session.
 */
export function pinWorkflow(ctx, root = PLUGIN_ROOT, env = process.env) {
  const want = ctx.policy?.workflow_version || 'latest';
  const src = ctx.policy?.workflow_version ? 'brain policy workflow_version' : 'default workflow_version latest (no pin in the brain policy)';
  const conflict = pinConflict(ctx, String(want), env, src, root);
  if (conflict) return conflict;
  let r;
  // One fetch of origin per machine and window (FETCH_FRESH_MS): the pin and the newer releases read the same tags.
  try { r = pinClone(root, want, { fresh: FETCH_FRESH_MS }); } catch (err) { r = { status: 'failed', reason: err.message }; }
  if (r.status === 'updated' || r.status === 'current') recordPin(ctx, String(want), env, true);
  let held = null;
  if (r.status === 'updated' || r.status === 'current') { try { held = newerReleases(root, r.to, { fresh: FETCH_FRESH_MS }); } catch { /* offline or no clone */ } }
  const heldNote = [
    held?.update && `workflow pinned to ${r.to} by brain policy workflow_version, newest release ${held.update}: the pin holds this machine back (update within the major version; tell the operator once; every release of this major version: brain.mjs pin latest) (P-040)`,
    held?.upgrade && upgradeNote(r.to, held.upgrade),
  ].filter(Boolean).join('\n') || null;
  if (r.status === 'updated') return [`workflow switched ${r.from} -> ${r.to} per ${src}; this session started on ${r.from}: hooks and skills load fully in the next session (tell the operator) (P-040)`, heldNote].filter(Boolean).join('\n');
  if (r.status === 'failed' || (r.status === 'skipped' && !r.dev)) return `workflow not switched to ${r.to || want} (${src}): ${r.reason}`;
  return heldNote;
}

/**
 * Different pins of brains on one machine (issue flow-public#2): the pin record (scripts/update.mjs pinFile) says which
 * brain set the clone and the pin each brain had last time. The clone follows the brain that set it, or a brain whose pin
 * the operator just changed; any other brain with a different pin reports the conflict and does not switch.
 */
function brainKey(ctx) {
  try { return fs.realpathSync(ctx.brainDir); } catch { return ctx.brainDir; }
}

export function pinConflict(ctx, want, env = process.env, src = 'brain policy workflow_version', root = PLUGIN_ROOT) {
  if (!ctx.brainDir) return null;
  const pins = readPins(env);
  const brain = brainKey(ctx);
  const owner = pins.clone?.brain;
  // A brain recorded without a pin (null, before the default became "latest") follows the newest release.
  const prev = pins.brains?.[brain] === null ? 'latest' : pins.brains?.[brain];
  const changed = prev !== undefined && prev !== want;
  if (!owner || owner === brain || changed || samePin(pins.clone.version, want, root) || !fs.existsSync(owner)) return null;
  recordPin(ctx, want, env, false);
  return `workflow not switched to ${want} (${src}): brain ${owner} pins ${pins.clone.version} and this machine has one install for all projects; set the same workflow_version in every brain on this machine: brain.mjs pin <version> --all (tell the operator) (P-040)`;
}

function recordPin(ctx, want, env, setClone) {
  if (!ctx.brainDir) return;
  const pins = readPins(env);
  const brain = brainKey(ctx);
  const next = { ...pins, brains: { ...(pins.brains || {}), [brain]: want } };
  if (setClone) next.clone = { version: want, brain, at: new Date().toISOString() };
  try {
    fs.mkdirSync(path.dirname(pinFile(env)), { recursive: true });
    fs.writeFileSync(pinFile(env), `${JSON.stringify(next, null, 2)}\n`);
  } catch { /* the record is advisory: a read-only home never fails the start */ }
}

/** A Claude account of T3 without the plugin gets its link (scripts/t3-setup.mjs); in T3 only, so no test touches the machine. */
export function providerLinks(env = process.env) {
  if (!env.T3CODE_THREAD_ID) return [];
  try { return linkPluginToProviders({ env }); } catch { return []; }
}

/** The session folder beside the transcript of a T3 thread becomes a real folder (realSessionDirs, alice 2026-11-10). */
export function t3Session(ctx, input) {
  if (!process.env.T3CODE_THREAD_ID || !ctx.brainDir || !ctx.thread || !input.transcript_path) return null;
  try {
    return realSessionDirs(path.dirname(input.transcript_path), [input.session_id]).join('\n') || null;
  } catch (err) {
    return `história: priečinok session sa nepodarilo overiť (${err.message})`;
  }
}

/**
 * Workflow scripts run by the agent from Bash resolve the project from WORKFLOW_PROJECT_DIR, so they work from any cwd
 * (the agent often runs them from the skill directory or /root). Claude Code sources CLAUDE_ENV_FILE before each Bash command.
 */
export function exportProjectDir(projectDir, envFile = process.env.CLAUDE_ENV_FILE) {
  if (!envFile || !projectDir) return false;
  try {
    const line = `export WORKFLOW_PROJECT_DIR=${JSON.stringify(projectDir)}\n`;
    const current = fs.existsSync(envFile) ? fs.readFileSync(envFile, 'utf8') : '';
    if (!current.includes(line)) fs.appendFileSync(envFile, line);
    return true;
  } catch {
    return false;
  }
}

/** This start once its context loaded: a start that ends without its blocks (a refusal, an error) still writes an empty list,
 * so the session-start-part.mjs processes beside it do not wait for it until their limit. */
let started = null;

if (isMain(import.meta.url)) {
  try {
    emit(await run(readHookInput()));
  } catch (err) {
    emit(contextOutput('SessionStart', `## Workflow\nworkflow: session-start failed (${err.message})`));
  } finally {
    if (started && !started.written) writeBootParts(started.brainDir, started.session, [], '');
  }
}
