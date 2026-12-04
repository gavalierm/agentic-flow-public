// Published artifacts (report-80357d47, 2026-11-13): the harness keeps the binding "file path -> artifact url" only in the
// conversation context. After a compaction a publish of the same path without `url` made a new address instead of updating
// the one the client had. PostToolUse records each publish in <brain>/local/artifacts/<topic>.json; PreToolUse refuses a
// publish of a recorded path without `url`; a compacted session start lists the topic's artifacts.
import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeJson, toPosix } from './util.mjs';
import { heldTopics } from './topic.mjs';
import { dataPath } from './layout.mjs';

export const ARTIFACT_TOOL = 'Artifact';
const URL_RE = /https:\/\/claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9_-]+/;

export const artifactsDir = (brainDir) => dataPath(brainDir, 'local', 'artifacts');

function recordKey(brainDir, thread) {
  let id = null;
  try { id = heldTopics(brainDir, thread)[0]?.id || null; } catch { id = null; }
  return id || `thread-${encodeURIComponent(String(thread || 'none'))}`;
}

/** A page publish (not an asset upload, not a create from a type) with a local file: { file, url|null }. */
export function pagePublish(input) {
  if (input?.tool_name !== ARTIFACT_TOOL) return null;
  const ti = input.tool_input || {};
  if (ti.action && ti.action !== 'publish') return null;
  if (ti.asset || ti.type_url || typeof ti.file_path !== 'string' || !ti.file_path) return null;
  const file = path.resolve(input.cwd || process.cwd(), ti.file_path);
  return { file, url: typeof ti.url === 'string' && ti.url ? ti.url : null };
}

/**
 * The recorded path as it is now: a record of data 2.0 (`<brain>/temy/<id>/…`) names a file that migrate --to 2.1 moved to
 * `<brain>/topics/<id>/…`; local/ is not migrated, so the record is read through (a project, 2026-11-17: the republish
 * guard and the result binding missed the audit page). Unchanged when the file exists or no moved one does.
 */
export function currentPath(file) {
  if (!file || fs.existsSync(file)) return file;
  const moved = String(file).replace(/([\\/])temy([\\/][^\\/]+[\\/])/, '$1topics$2');
  return moved !== file && fs.existsSync(moved) ? moved : file;
}

/** All recorded artifacts of this brain: [{ file, url, at, key }]. */
export function readArtifacts(brainDir) {
  const dir = artifactsDir(brainDir);
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')); } catch { return []; }
  return names.flatMap((n) => {
    const data = readJson(path.join(dir, n), null);
    return Array.isArray(data?.artifacts) ? data.artifacts.map((a) => ({ ...a, file: currentPath(a.file), key: n.slice(0, -5) })) : [];
  });
}

export function recordedUrl(brainDir, file) {
  const hits = readArtifacts(brainDir).filter((a) => a.file === file && a.url);
  hits.sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return hits[0]?.url || null;
}

/** PostToolUse: record the url a successful page publish used or got. */
export function recordPublish(ctx, input, now = Date.now()) {
  if (!ctx.brainDir || input.hook_event_name === 'PostToolUseFailure') return null;
  const p = pagePublish(input);
  if (!p) return null;
  const url = p.url || (String(JSON.stringify(input.tool_response ?? '')).match(URL_RE) || [])[0] || null;
  if (!url) return null;
  const file = path.join(artifactsDir(ctx.brainDir), `${recordKey(ctx.brainDir, ctx.thread)}.json`);
  const data = readJson(file, null) || { artifacts: [] };
  const rest = (data.artifacts || []).filter((a) => a.file !== p.file);
  writeJson(file, { artifacts: [...rest, { file: p.file, url, at: new Date(now).toISOString(), thread: ctx.thread || null }] });
  return url;
}

export const REPUBLISH_REASON = (file, url) => `${toPosix(file)} was already published to ${url}: a publish without url makes a new address (the harness forgets the path after a compaction or in a new session); publish with url "${url}" (read it first with action read if this context has not published it) (report-80357d47)`;

/** PreToolUse: a publish of a recorded path without url is refused. */
export function republishDeny(ctx, input) {
  if (!ctx.brainDir) return null;
  const p = pagePublish(input);
  if (!p || p.url) return null;
  const url = recordedUrl(ctx.brainDir, p.file);
  return url ? REPUBLISH_REASON(p.file, url) : null;
}

export const NEW_ARTIFACT_REASON = (own) => `a new artifact, and this topic already has ${own.length} published page(s): ${own.slice(-5).map((a) => `${toPosix(a.file)} -> ${a.url}`).join('; ')}. A topic has one report (operator 2026-12-04: "dávaj to všetko do jedného"): add the new content as a section of a page of this topic (the one of the same subject, else the newest report): read it with action read, add the section, publish with its url. A separate page only by the operator's choice: if you think this work needs its own page, ask in the dialog (AskUserQuestion: a section in <which page>, or a new page) and repeat this publish after the answer "new page"; without a dialog after this refusal the repeat is refused again. An artifact cannot be deleted from a T3 thread, so a needless one stays (report-fc253fe0)`;

/**
 * PreToolUse: the publish of a new page (no url, path not recorded) in a topic that already has published pages is
 * refused with those pages. A repeat of the same path passes only after a dialog with the operator that came after the
 * refusal: "repeat when you are sure" let the agent call each report other work (report-fc253fe0: 7 pages in one topic,
 * the operator: "už sa to stalo milión krát"). Returns the reason or null. `asked` is the list of paths refused in this
 * thread, `askedAt` the time of the last refusal, `answeredAt` the time the operator last answered a dialog (ISO, `dialog_answered_at`).
 */
export function newArtifactDeny(ctx, input, asked = [], { askedAt = null, answeredAt = null } = {}) {
  if (!ctx.brainDir || !ctx.thread) return null;
  const p = pagePublish(input);
  if (!p || p.url || recordedUrl(ctx.brainDir, p.file)) return null;
  if (asked.includes(p.file) && askedAt && answeredAt && String(answeredAt) > String(askedAt)) return null;
  const key = recordKey(ctx.brainDir, ctx.thread);
  const own = readArtifacts(ctx.brainDir).filter((a) => a.key === key && a.url && a.file !== p.file);
  return own.length ? { file: p.file, reason: NEW_ARTIFACT_REASON(own) } : null;
}

export const PROPOSAL_REASON = 'a page shown to the operator follows the skill workflow:proposal (form, a topic has one report, the content of a report, charts) and this session has not loaded it: load it with the Skill tool, check the page against it and repeat this call. For a chart load also the harness skill dataviz when the skill list has it. The page already follows the skill: repeat this call (report-66152bdc: three reports of one hour broke rules of a skill the session never read)';

/** The Skill call loaded the skill proposal (PostToolUse records the session in `proposal_loaded`). */
export const loadsProposal = (input) => input?.tool_name === 'Skill' && /(^|:)proposal$/.test(String(input.tool_input?.skill || ''));

/**
 * PreToolUse: the first page a session shows (Artifact publish, html_preview) is refused once when the session did not
 * load the skill proposal; a repeat passes. `state` holds `proposal_loaded` and `proposal_asked` (session ids). Returns
 * the reason or null; the caller records `proposal_asked`.
 */
export function proposalDeny(input, state) {
  const session = input?.session_id;
  if (!session || input.agent_id) return null;
  if (!pagePublish(input) && !/(^|__)html_preview$/.test(String(input.tool_name || ''))) return null;
  return state?.proposal_loaded === session || state?.proposal_asked === session ? null : PROPOSAL_REASON;
}

/** SessionStart compact: the artifacts this thread's topic published, so the summary does not lose their addresses. */
export function artifactsNote(ctx) {
  if (!ctx.brainDir || !ctx.thread) return null;
  const key = recordKey(ctx.brainDir, ctx.thread);
  const own = readArtifacts(ctx.brainDir).filter((a) => a.key === key);
  if (!own.length) return null;
  return `published artifacts of this topic (update them with url, never a new address): ${own.slice(-10).map((a) => `${toPosix(a.file)} -> ${a.url}`).join('; ')} (report-80357d47)`;
}
