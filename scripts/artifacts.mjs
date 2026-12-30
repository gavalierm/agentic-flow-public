// Published artifacts (report-80357d47, 2026-11-13): the harness keeps the binding "file path -> artifact url" only in the
// conversation context. After a compaction a publish of the same path without `url` made a new address instead of updating
// the one the client had. PostToolUse records each publish in <brain>/local/artifacts/<topic>.json; PreToolUse refuses a
// publish of a recorded path without `url`; a compacted session start lists the topic's artifacts.
// A new page on claude.ai needs the operator's word (operator 2026-12-19: "artifacts local, I open them in the system
// browser; only the instruction 'zdieľať' makes an artifact of it"): in 3 weeks the agent made 204 of 262 new artifacts on
// its own, and one of another account opens for the operator only after they share it by hand. See cloudDeny.
// The harness has two sets of tools for the same thing: `Artifact`, and the MCP server claude-artifacts.
import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeJson, toPosix, plainText, withoutUrls } from './util.mjs';
import { heldTopics } from './topic.mjs';
import { dataPath } from './layout.mjs';

export const ARTIFACT_TOOL = 'Artifact';
const MCP_PUBLISH = /^mcp__.*artifacts?__(publish_files|publish_version|create_from_type)$/i;
const MCP_DOC = /^mcp__.*claude_docs__batch$/i;
/** A tool that puts a page on claude.ai. */
export const isArtifactTool = (tool) => tool === ARTIFACT_TOOL || MCP_PUBLISH.test(String(tool || ''));
const isPreview = (tool) => /(^|__)html_preview$/.test(String(tool || ''));
/** A tool that shows a page to the operator: on claude.ai, or in the thread of T3 (html_preview). */
export const isPageTool = (tool) => isArtifactTool(tool) || isPreview(tool);
const URL_RE = /https:\/\/claude\.ai\/(?:code\/)?artifact\/[A-Za-z0-9_-]+/;

/**
 * The operator says to share a page, i.e. to put it on claude.ai (operator 2026-12-19), in Slovak, Czech or English: an
 * imperative or infinitive („zdieľaj“, „nazdieľať“, „nasdílej“, „publikuj“, „zverejni“), not an adjective („zdieľaný brain“).
 * `turn_share` holds until the next message of the operator; cloudDeny reads it.
 */
export const SHARE_ASK = /\b(?:(?:na|pre|po|vy|z|s)?[zs]d(?:ie|i)l(?:a[jtm]|ame|ej|et)|share\b|shar(?:ni|uj|euj)|claude\.ai\b|(?:z|o|vy|s)?(?:verejn|publik)(?:i(?!t?el)|uj|ova[tl]))/;

const NAMES_CLOUD = /\bclaude\.ai\b/;
const SHARES = (t) => SHARE_ASK.test(t.replace(/\bclaude\.ai\b/g, ' ')) || /\bda(?:t|m|j)\b.*\bclaude\.ai\b/.test(t);
// Lists of what is allowed, not of what is forbidden: every other word of the question or the answer leaves the guard shut.
const PLAIN_QUESTION = /^(?:(?:mam|mozem|smiem|chces|teraz|hned|aj|ju|ho|to|tuto|stranku|report|prehlad|navrh|artefakt|na|cez|claude\.ai|dat|[a-z]*(?:[zs]dielat|publikovat|verejnit))(?:\s+|(?=\?)))+\?$/;
const PLAIN_YES = /^(?:(?:ano|yes|ok|suhlasim|hned|teraz|prosim|ju|to|stranku|na|cez|claude\.ai|(?:na)?zdiela[jt]|(?:o|z)?publik(?:uj|ovat)|zverejni(?:t)?)(?:\s+|$))+$/;
const YES_WORD = /\b(?:ano|yes|ok|suhlasim)\b/;
const NOT_NOW = /\b(?:nie|no|ne|not|don'?t|nechat?|nechaj|nechcem|netreba|nebud\w*|ne[zs]d\w+|nepublik\w+|nezverej\w+|neskor|zatial|zajtra|later|lokaln\w*)\b/;
const SHARE_ORDER = /\b(?:(?:na)?zdielaj|(?:o|z)?publikuj|zverejni|nov[aeuy]\w*)\b|^(?:zdielat|publikovat|zverejnit)\b|^no (?:jasne|ano|dobre|ok)\b/;
/**
 * The same word given in a dialog (operator 2026-12-29: „Mám ju zdieľať?“ „Áno, hneď“, the publish was refused and the
 * same dialog came again): true for a plain yes to a plain question to share the page on claude.ai, false for a refusal or
 * "later", null for everything else: the guard then works as without it (a condition, a choice, another question; "no,
 * publish it as a new page" keeps its own way through cloudDeny). The question is the last sentence with a question mark;
 * it names claude.ai, or the sentence before it asks for the same with the name and no negation; links do not count. Of 719 dialogs of
 * this machine 2 are such a yes, both of the finding.
 */
export function sharedInDialog(question, answer) {
  const sentences = plainText(withoutUrls(question)).trim().split(/(?<=[.?!:])\s+/);
  const at = Math.max(sentences.findLastIndex((t) => t.endsWith('?')), 0);
  const [ask, before = ''] = [sentences[at], sentences[at - 1]];
  const a = plainText(withoutUrls(answer)).replace(/\((?:recommended|odporucane)\)/g, ' ').replace(/[^\p{L}\p{N}.']+|\.(?!\w)/gu, ' ').trim();
  if (!a || !SHARES(ask) || !(NAMES_CLOUD.test(ask) || (NAMES_CLOUD.test(before) && SHARES(before) && !/\b(?:nie|ne\w+)\b/.test(before)))) return null;
  if (!PLAIN_QUESTION.test(ask)) return null;
  if (NOT_NOW.test(a)) return SHARE_ORDER.test(a) ? null : false;
  return PLAIN_YES.test(a) && (YES_WORD.test(a) || SHARES(a)) ? true : null;
}

export const artifactsDir = (brainDir) => dataPath(brainDir, 'local', 'artifacts');

function recordKey(brainDir, thread) {
  let id = null;
  try { id = heldTopics(brainDir, thread)[0]?.id || null; } catch { id = null; }
  return id || `thread-${encodeURIComponent(String(thread || 'none'))}`;
}

/** A page publish (not an asset upload, not a create from a type) with a local file: { file, url|null } (url: the slug for the MCP server). */
export function pagePublish(input) {
  const ti = input?.tool_input || {};
  if (MCP_PUBLISH.test(String(input?.tool_name || ''))) {
    const index = (Array.isArray(ti.files) ? ti.files : []).find((f) => f?.as === 'index.html' && typeof f.path === 'string' && f.path);
    return index ? { file: path.resolve(input.cwd || process.cwd(), index.path), url: ti.slug ? String(ti.slug) : null } : null;
  }
  if (input?.tool_name !== ARTIFACT_TOOL) return null;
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
  const url = (URL_RE.test(p.url || '') && p.url) || (String(JSON.stringify(input.tool_response ?? '')).match(URL_RE) || [])[0] || null;
  if (!url) return null;
  const file = path.join(artifactsDir(ctx.brainDir), `${recordKey(ctx.brainDir, ctx.thread)}.json`);
  const data = readJson(file, null) || { artifacts: [] };
  const rest = (data.artifacts || []).filter((a) => a.file !== p.file);
  writeJson(file, { artifacts: [...rest, { file: p.file, url, at: new Date(now).toISOString(), thread: ctx.thread || null }] });
  return url;
}

export const REPUBLISH_REASON = (file, url) => `${toPosix(file)} was already published to ${url}: a publish without url makes a new address (the harness forgets the path after a compaction or in a new session); publish with url "${url}" (read it first with action read if this context has not published it; the tools of claude-artifacts: slug and base_version, get_artifact gives both for this address) (report-80357d47)`;

/** PreToolUse: a publish of a recorded path without url is refused. */
export function republishDeny(ctx, input) {
  if (!ctx.brainDir) return null;
  const p = pagePublish(input);
  if (!p || p.url) return null;
  const url = recordedUrl(ctx.brainDir, p.file);
  return url ? REPUBLISH_REASON(p.file, url) : null;
}

export const NEW_ARTIFACT_REASON = (own) => `a new artifact, and this topic already has ${own.length} published page(s): ${own.slice(-5).map((a) => `${toPosix(a.file)} -> ${a.url}`).join('; ')}. A topic has one report (operator 2026-12-04: "dávaj to všetko do jedného"): add the new content as a section of a page of this topic (the one of the same subject, else the newest report): read it with action read, add the section, publish with its url. A separate page only by the operator's choice: if you think this work needs its own page, ask in the dialog (AskUserQuestion: a section in <which page>, or a new page) and repeat this publish after the answer "new page"; without a dialog after this refusal the repeat is refused again. An artifact cannot be deleted from a T3 thread, so a needless one stays (report-fc253fe0)`;

/** The call makes a new address on claude.ai (an artifact, a page from a type, a doc): { file|null }; null for an update or another call. */
export function newCloudPage(input) {
  const ti = input?.tool_input || {};
  const file = pagePublish(input)?.file || null;
  if (MCP_DOC.test(String(input?.tool_name || ''))) return ti.container?.create ? { file } : null;
  if (MCP_PUBLISH.test(String(input?.tool_name || ''))) return ti.slug ? null : { file };
  return input?.tool_name === ARTIFACT_TOOL && !ti.url && !ti.asset && (file || ti.type_url) ? { file } : null;
}

const openAt = (link) => (link ? `the operator opens it in the browser at ${link}` : 'board.mjs page <file> prints the address that opens it in the browser');
export const LOCAL_REASON = (link) => `a page stays on this machine and ${openAt(link)}: show it with html_preview and html_render and give that address in the reply. A new page on claude.ai needs the operator's own word to share it ("zdieľaj", "publikuj", "daj na claude.ai"); do not offer it. Only a page that cannot work outside claude.ai (it stores data of its readers), or an order to share from an earlier turn: ask in the dialog (AskUserQuestion) and repeat this publish after a yes (operator 2026-12-19, P-077)`;
export const ACCOUNT_REASON = (account, link) => `this thread runs on the Claude account "${account}", not on the operator's own: an artifact made here opens for them only after they share it by hand on claude.ai. Ask in the dialog (AskUserQuestion), the options in this order: "Nechať v prehliadači" (recommended, no claude.ai: ${openAt(link)}), "Publikovať na účte ${account}" (they share it from there); repeat this publish only after the second answer (operator 2026-12-19, P-077)`;

/**
 * PreToolUse: the refusal of a new page on claude.ai, { key, reason } or null. Refused: a page the operator did not say to
 * share (`turn_share` of the thread state, set by their own words or their yes in a dialog, sharedInDialog); a shared
 * one on an account that is not theirs (`account()`); a shared one in a topic that already has published pages. A repeat of the same page passes only after a
 * dialog with the operator that came after the refusal: "repeat when you are sure" let the agent call each report other
 * work (report-fc253fe0: 7 pages in one topic, the operator: "už sa to stalo milión krát"). One refusal names every reason,
 * so one dialog decides. `st`: the thread state; `link(file)`: the browser address of the page or null.
 */
export function cloudDeny(ctx, input, st = {}, { account = () => null, link = () => null } = {}) {
  if (!ctx.brainDir || !ctx.thread) return null;
  const call = newCloudPage(input);
  if (!call) return null;
  const key = call.file || String(input.tool_name);
  if ((st.new_artifact_asked || []).includes(key) && st.new_artifact_at && String(st.dialog_answered_at || '') > String(st.new_artifact_at)) return null;
  const at = call.file ? link(call.file) : null;
  if (!st.turn_share) return { key, reason: LOCAL_REASON(at) };
  const other = account();
  const topic = recordKey(ctx.brainDir, ctx.thread);
  const own = readArtifacts(ctx.brainDir).filter((a) => a.key === topic && a.url && a.file !== call.file);
  const reasons = [other && ACCOUNT_REASON(other, at), own.length && NEW_ARTIFACT_REASON(own)].filter(Boolean);
  return reasons.length ? { key, reason: reasons.join('\n') } : null;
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
  if (!pagePublish(input) && !isPreview(input.tool_name)) return null;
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
