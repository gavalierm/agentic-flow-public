#!/usr/bin/env node
// PostToolUse / PostToolUseFailure: buffer failures (P-028). Watch (2026-11-02, P-042): after
// a tool call the main thread learns once that a blocker or steer waits in its mailbox; checked at most every 15 s, silent
// when the mail service is down (P-041). Subagents are not watched. Own edits (P-018): the content the thread left in
// a file it changed from a clean state is recorded, so restoring it later does not ask the operator. Otherwise no output.
import { readHookInput, emitAndExit, isMain, contextOutput } from '../scripts/hooks-io.mjs';
import { loadContext, readThreadState, updateThreadState, patchThreadState, SCRATCH_DIR } from '../scripts/config.mjs';
import { bitwarden } from '../scripts/bitwarden.mjs';
import { t3SecretFiles, secretCard, secretsDir, SECRET_CARD_LINE, serverPersona, answerOf } from '../scripts/secrets.mjs';
import { isInside, toPosix, PLUGIN_ROOT } from '../scripts/util.mjs';
import { isSessionWorkPath } from '../scripts/layout.mjs';
import { markProgress } from '../scripts/topic-turn.mjs';
import { withLift } from '../scripts/bypass.mjs';
import { approvedOptions, typedAnswer, withConsent } from '../scripts/consent.mjs';
import { bufferAppend } from '../scripts/logs.mjs';
import { mailCountAsync, recordWaitingOperator, categoryOf, WATCHED_LEVELS } from '../scripts/comms.mjs';
import { mailboxTopics } from '../scripts/topic.mjs';
import path from 'node:path';
import { heldTopics, topicCopyPaths, taskCopyPaths } from '../scripts/topic.mjs';
import { pushFailureLines, clearPushFailures } from '../scripts/push-hook.mjs';
import { settleCall, settleShell, recordScratch, inWorkScratch } from '../scripts/own-files.mjs';
import { bashTargets, bashEdits, shellDirs } from './pre-tool-use.mjs';
import { blockedLines } from '../scripts/foreign-edits.mjs';
import { wakerFromTool, recordWaker } from '../scripts/waker.mjs';
import { UNATTENDED_LINE, newSchedule } from '../scripts/away.mjs';
import { updateNotice } from '../scripts/update-notice.mjs';
import { recordPublish, loadsProposal, isArtifactTool, sharedInDialog } from '../scripts/artifacts.mjs';
import { pageLink, PAGE_FILE_RE, fileOutsideLoads, outsideLine } from '../scripts/board/link.mjs';
import { shownFile, tmpOwner, syncResults, savedLine, hasWrites, startRepoResults } from '../scripts/results.mjs';
import { brainWrite } from '../scripts/brain.mjs';
import { isMainTopic } from '../scripts/comms.mjs';
import { contextTokens, compactNudge, sessionWindow, keptLine } from '../scripts/compact.mjs';
import { takeScout } from '../scripts/scout.mjs';
import { readImages, recordShown } from '../scripts/shown-images.mjs';
import { HELPER_NOTE } from '../scripts/work-classes.mjs';

export const HOOK_META = { event: 'PostToolUse|PostToolUseFailure', class: 'log+c', limit: '1 line (once per waiting message)', principles: ['P-018', 'P-030', 'P-028', 'P-003', 'P-041', 'P-042', 'P-061', 'P-021', 'P-020'] };

export const WATCH_INTERVAL_MS = 15_000;

/** curl -o /dev/null on Windows Git Bash with MSYS_NO_PATHCONV=1 exits 23 (it cannot write to a literal /dev/null) after a
 * correct status code: no failure (a project 2026-11-18, 12 entries in one day). */
export function curlNullWrite(command, error) {
  return /\bcurl\b/.test(command) && /-o\s*\/dev\/null\b/.test(command) && /^Exit code 23\b/m.test(error);
}

export function toEntry(input) {
  const agent = input.agent_id || 'main';
  const tool = input.tool_name;
  const command = String(input.tool_input?.command || '');
  const response = input.tool_response || {};
  const failed = input.hook_event_name === 'PostToolUseFailure' || response.interrupted === true || /^Exit code [1-9]/m.test(String(response.stderr || response.error || ''));
  if (failed && !curlNullWrite(command, String(input.error || response.error || response.stderr || ''))) {
    const error = String(input.error || response.error || response.stderr || response.stdout || '').trim();
    return { kind: 'fail', agent, tool, command: command || tool, error };
  }
  if (tool !== 'Bash' && tool !== 'PowerShell') return null;
  return { kind: 'cmd', agent };
}

/**
 * The watch line for blockers and steers that wait and were not announced yet (`watch_seen` in the thread state).
 * Returns { line, seen } or null when nothing new waits. Bodies are never shown: the line names ids and levels only.
 */
export function watchLine(items = [], seen = []) {
  const known = new Set(seen);
  // A reply to this thread's own message is announced too (report 2026-11-18: a final reply came 9 s before the end of the
  // turn, unread, and the result was built on older data).
  const fresh = items.filter((it) => (WATCHED_LEVELS.includes(it.level) || categoryOf(it) === 'reply') && !known.has(it.id));
  if (!fresh.length) return null;
  const reply = fresh.some((it) => categoryOf(it) === 'reply')
    ? '; reply to your message: read it and use it before you end the turn'
    : '';
  const steer = fresh.some((it) => it.level === 'steer')
    ? '; steer: read it now and adjust the work on the topic to it, then continue working; a message never stops the work'
    : '';
  const line = `mail waiting: ${fresh.map((it) => `${it.id} ${categoryOf(it) === 'reply' ? 'reply' : it.level}`).join(', ')}; read with comms receive --id <id>${steer}${reply} (P-042${steer || reply ? ', P-061' : ''})`;
  return { line, seen: [...seen, ...fresh.map((it) => it.id)].slice(-200) };
}

/**
 * Watch for the main thread: throttled, announced once per message, silent on an outage (P-041). A steer into the running
 * turn is shown after a tool also in a discussion with the operator (the thread is running and reads it now, P-061); an
 * assist waits for the end of the discussion (D-0022, not watched anyway). The waiting mail is the inbox of the mail's
 * `obligations` (P-072).
 */
export async function watch(ctx, input, now = Date.now()) {
  if (input.agent_id || input.agent_type || !ctx.brainDir || !ctx.thread) return null;
  const state = readThreadState(ctx.brainDir, ctx.thread);
  if (now - (state.watch_at || 0) < WATCH_INTERVAL_MS) return null;
  const upd = updateNotice(state);
  // watch_at is written before the mail is asked: the parallel hooks of this thread that come during the question (await)
  // find it and do not ask the mail again.
  patchThreadState(ctx.brainDir, ctx.thread, { ...(upd?.patch || {}), watch_at: now });
  const mail = await mailCountAsync(ctx, mailboxTopics(ctx));
  const lines = upd?.line ? [upd.line.replace('changed rules follow in full', 'changed rules come with the next prompt')] : [];
  const res = mail.available ? watchLine(mail.items || [], state.watch_seen || []) : null;
  if (res) {
    patchThreadState(ctx.brainDir, ctx.thread, { watch_seen: res.seen });
    lines.push(res.line);
  }
  return lines.length ? lines.join('\n') : null;
}

/**
 * P-026 (operator 2026-11-16): near the auto-compact window the main thread that holds a topic saves its handover while
 * it still has the whole context; once per context (session-start clears `compact_nudged`).
 */
export function compactLine(ctx, input) {
  if (input.agent_id || input.agent_type || !ctx.brainDir || !ctx.thread) return null;
  const state = readThreadState(ctx.brainDir, ctx.thread);
  // after a compaction: the operator messages its summary does not hold (the same state read, P-079)
  const kept = keptLine(ctx, input, state);
  if (state.compact_nudged) return kept;
  const r = compactNudge({ tokens: contextTokens(input.transcript_path), window: sessionWindow(ctx.policy), large: input.context_window?.context_window_size, state, held: heldTopics(ctx.brainDir, ctx.thread) });
  if (!r) return kept;
  patchThreadState(ctx.brainDir, ctx.thread, r.patch);
  return [r.line, kept].filter(Boolean).join('\n');
}

/** Files the finished tool call changed (file tools, shell targets and in-place edits). */
export function changedFiles(input) {
  const cwd = input.cwd || process.cwd();
  const ti = input.tool_input || {};
  const file = input.tool_name === 'NotebookEdit' ? ti.notebook_path : ['Write', 'Edit', 'MultiEdit'].includes(input.tool_name) ? ti.file_path : null;
  if (file) return [path.resolve(cwd, file)];
  if (input.tool_name === 'Bash' || input.tool_name === 'PowerShell') return [...bashTargets(String(ti.command || ''), cwd), ...bashEdits(String(ti.command || ''), cwd)];
  return [];
}

/**
 * Spec 10.2: a save of any type except the handover (save.mjs <type>, save.mjs source and result included) is progress of the held
 * topic: the next continuation count starts from zero. Only a call of the main thread that succeeded.
 */
export function progressCommand(command) {
  const c = String(command || '');
  const save = /(?:^|[\s/\\"'])save\.mjs["']?\s+([a-z][\w-]*)/.exec(c);
  return !!save && save[1] !== 'handover';
}

export async function run(input, now = Date.now()) {
  const ctx = loadContext({ requireBrain: false });
  if (!ctx.brainDir) return {};
  // P-061 (V1): the operator answered (or dismissed) the dialog: the open turn no longer waits for the operator.
  if ((input.tool_name === 'AskUserQuestion') && !input.agent_id && ctx.thread) recordWaitingOperator(ctx, false, readThreadState(ctx.brainDir, ctx.thread).turn_opened_at ?? null);
  // The answered dialog: its questions and answers (flow-public#46 lifts, D-0011 done --topic, P-063 turn intent).
  if (input.tool_name === 'AskUserQuestion' && !input.agent_id && ctx.thread) {
    const given = (Array.isArray(input.tool_input?.questions) ? input.tool_input.questions : []).map((x) => (typeof x === 'string' ? { question: x } : x)).filter((x) => x?.question);
    const answers = input.tool_response && typeof input.tool_response === 'object' ? input.tool_response.answers : null;
    const answerOf = (q) => (answers && typeof answers === 'object' ? String(answers[q] ?? '') : '');
    updateThreadState(ctx.brainDir, ctx.thread, (st) => {
      // A dialog closed without an answer answers nothing; a harness that reports no answers counts every question.
      // The harness gives the hook after the dialog no metadata (T3 answers with the questions alone): the hook before it kept them.
      const source = st.dialog_consent?.id && st.dialog_consent.id === input.tool_use_id ? st.dialog_consent.source : input.tool_input?.metadata?.source;
      const asked = given.length ? withConsent(given, source) : (st.dialog_questions || []).map((question) => ({ question }));
      const items = answers && typeof answers === 'object' ? asked.filter((q) => String(answers[q.question] ?? '').trim()) : asked;
      const at = new Date(now).toISOString();
      // D-0011: an answer in this turn lets done --topic close the topic also in a turn started by a message.
      // P-063: the operator's answer in the dialog decides the next step, so the turn is no longer only his question.
      // Consent is more than an answer: dialog_approved_at only for a chosen approving option (scripts/consent.mjs).
      const approved = items.some((q) => approvedOptions(q, answerOf(q.question)).length);
      // P-061 (operator 2027-01-01): a typed answer ("I do not understand, explain") puts the operator into the thread.
      const typed = items.some((q) => typedAnswer(q, answerOf(q.question)));
      const answeredNow = items.length ? { dialog_answered_at: at, ...(typed ? { dialog_typed_at: at } : {}), ...(approved ? { dialog_approved_at: at } : {}) } : {};
      // flow-public#46: an answer that allows a target the question names opens it for the rest of the turn (P-054).
      const lifted = items.reduce((s, q) => withLift(s, q, answerOf(q.question), at), st);
      // P-077: the answer to a dialog that asked to share on claude.ai is the operator's word: a yes shares, a no
      // takes an earlier word back and lets no refused page through (cloudDeny).
      const words = items.map((q) => sharedInDialog(q, answerOf(q.question))).filter((v) => v !== null);
      const share = !words.length ? {} : words.every(Boolean) ? { turn_share: true, share_approved_at: at } : { turn_share: false, new_artifact_asked: [] };
      return { ...lifted, dialog_questions: [], dialog_consent: null, ...answeredNow, ...share };
    });
  }
  // report-23589fde: the files of request_secret hold the value in clear text; Stop removes them at the end of the turn.
  const secretFiles = ctx.thread ? t3SecretFiles(input) : [];
  const card = secretFiles.length ? secretCard(input) : null;
  if (secretFiles.length) {
    updateThreadState(ctx.brainDir, ctx.thread, (st) => ({ ...st, secret_files: [...new Set([...(st.secret_files || []), ...secretFiles])], secret_cards: [...(st.secret_cards || []), ...(card ? [card] : [])] }));
  }
  // report-23fdf9cd: the persona of the server answered this thread, so its card to the operator passes (serverKeeper).
  if (ctx.thread && !input.agent_id && /\breceive\b/.test(String(input.tool_input?.command || '')) && answerOf(shellOutput(input), serverPersona())) patchThreadState(ctx.brainDir, ctx.thread, { server_answered_at: new Date(now).toISOString() });
  // report-80357d47: the address of a published artifact outlives the context (scripts/artifacts.mjs).
  let published = null;
  if (!input.agent_id) { try { published = recordPublish(ctx, input, now); } catch { /* the record never fails the hook */ } }
  // P-078: a work file shown to the operator (Artifact, html_preview) is a result of the held topic, saved at once.
  const shown = !input.agent_id && input.hook_event_name !== 'PostToolUseFailure' ? await saveShown(ctx, input, published, now) : null;
  settleCall(ctx, input.tool_use_id, changedFiles(input), input.hook_event_name !== 'PostToolUseFailure' && input.tool_response?.interrupted !== true);
  // report-143e7cdb: what this thread leaves in a scratch/ is its own; another thread's recursive rm of the dir asks (P-018).
  // The work files are in the topic home (a brain in layout 2, D-0056), isSessionWorkPath.
  recordScratch(ctx, changedFiles(input), (abs) => (ctx.projectDir && isSessionWorkPath(ctx.brainDir, ctx.projectDir, abs)) || inWorkScratch(abs));
  if (input.tool_name === 'Bash' || input.tool_name === 'PowerShell') settleShell(ctx, input.tool_use_id);
  // Operator 2026-12-13: an image the thread read in T3 stays where it is; the shell PreToolUse keeps it (scripts/shown-images.mjs).
  if (process.env.T3CODE_THREAD_ID && ctx.thread && input.hook_event_name !== 'PostToolUseFailure') recordShown(ctx.brainDir, ctx.thread, readImages(input));
  const entry = toEntry(input);
  // Only a failure is logged; a command that passed marks progress and leaves no line (its sequences rang for no skill).
  if (entry?.kind === 'fail') bufferAppend(ctx.brainDir, input.session_id, entry);
  if (entry?.kind === 'cmd' && !input.agent_id && ctx.thread && progressCommand(input.tool_input?.command)) markProgress(ctx.brainDir, ctx.thread, now);
  // report-66152bdc: the session that loaded the skill proposal shows its pages without the reminder (pre-tool-use).
  if (!input.agent_id && ctx.brainDir && ctx.thread && input.session_id && input.hook_event_name !== 'PostToolUseFailure' && loadsProposal(input)) patchThreadState(ctx.brainDir, ctx.thread, { proposal_loaded: input.session_id });
  // P-061: a waker armed by this call (background task or agent, scheduler, mail) lets the turn end waiting.
  if (!input.agent_id && ctx.thread) recordWaker(ctx.brainDir, ctx.thread, wakerFromTool(input, now));
  // Operator 2026-12-14: git refused a pull, merge or checkout over local changes: whose they are (scripts/foreign-edits.mjs).
  const blocked = !input.agent_id && ctx.brainDir ? blockedOutput(ctx, input) : [];
  let scouted = null;
  try { scouted = takeScout(ctx, input); } catch { /* a scout never fails the hook */ }
  const lines = [secretFiles.length ? SECRET_CARD_LINE(card, toPosix(secretsDir(ctx.brainDir)), bitwarden() ? toPosix(path.join(PLUGIN_ROOT, 'bin', 'secret.mjs')) : null) : null, shown, browserLine(input), helperLine(input), lookLine(ctx, input, changedFiles(input)), await refusedLine(input), ...blocked, await watch(ctx, input, now), compactLine(ctx, input), scouted, !input.agent_id && newSchedule(input.tool_name, input.tool_input) ? UNATTENDED_LINE : null].filter(Boolean);
  return lines.length ? contextOutput(input.hook_event_name || 'PostToolUse', lines.join('\n')) : {};
}

/** Files whose change can change what a person sees on a page or a screen of an app. */
const LOOK_RE = /\.(?:css|s[ac]ss|less|styl|svelte|vue|astro|[jt]sx|x?html?|twig|liquid|latte|tpl|hbs|ejs|njk|erb|blade\.php)$/i;

/**
 * P-020 (operator 2026-12-31): the first change of a file with the look of a page or an app, once per agent and context
 * (session-start clears `look_told`), names the evidence the reply needs. Work files are left out: a report has its own check.
 */
export function lookLine(ctx, input, files) {
  if (!ctx.thread || input.hook_event_name === 'PostToolUseFailure') return null;
  const file = files.find((f) => LOOK_RE.test(f) && !inWorkScratch(f) && !(ctx.projectDir && isSessionWorkPath(ctx.brainDir, ctx.projectDir, f)));
  if (!file) return null;
  const agent = input.agent_id || 'main';
  const told = readThreadState(ctx.brainDir, ctx.thread).look_told || [];
  if (told.includes(agent)) return null;
  patchThreadState(ctx.brainDir, ctx.thread, { look_told: [...told, agent].slice(-50) });
  return `${path.basename(file)} holds the look of a page or an app: when the change is visible, measure it and show the operator the screenshots (mobile, desktop) and the numbers in the reply; the procedure is the skill workflow:web (P-020)`;
}

/** HELPER_NOTE after a shell call that ran `work-dir.mjs --helper`, or null. */
export function helperLine(input) {
  if ((input.tool_name !== 'Bash' && input.tool_name !== 'PowerShell') || input.hook_event_name === 'PostToolUseFailure') return null;
  return /\bwork-dir\.mjs\b[^\n;&|]*\s--helper\b/.test(String(input.tool_input?.command || '')) ? HELPER_NOTE : null;
}

/**
 * P-077 (operator 2026-12-19: "have them locally, open them in the system browser"): the page the thread just showed
 * (html_render, once a showing; html_preview runs at every iteration) with its address on the board, or null.
 */
export function browserLine(input, link = pageLink, loads = fileOutsideLoads) {
  const file = input.tool_input?.path;
  if (!/(^|__)html_render$/.test(String(input.tool_name || '')) || input.hook_event_name === 'PostToolUseFailure' || typeof file !== 'string' || !PAGE_FILE_RE.test(file)) return null;
  const abs = path.resolve(input.cwd || process.cwd(), file);
  const address = link(abs);
  const out = loads(abs);
  return `${address ? `this page opens in the browser: ${address} ;` : `the address that opens this page in the browser: node ${toPosix(path.join(PLUGIN_ROOT, 'bin', 'board.mjs'))} page ${toPosix(abs)} ;`} give it in the reply as a Markdown link "Otvoriť v prehliadači" (P-077)${out.length ? `. But ${outsideLine(toPosix(abs), out)}` : ''}`;
}

/** The output of a shell call as one text, '' for another tool. */
function shellOutput(input) {
  if (input.tool_name !== 'Bash' && input.tool_name !== 'PowerShell') return '';
  const r = input.tool_response || {};
  return [input.error, r.error, r.stderr, r.stdout, typeof r === 'string' ? r : ''].filter((x) => typeof x === 'string').join('\n');
}

/** ladderLine of scripts/web.mjs (loaded only for a command with curl or wget), or null. */
export async function refusedLine(input) {
  const command = String(input.tool_input?.command || '');
  if (!/\b(?:curl|wget)\b/.test(command)) return null;
  const { ladderLine } = await import('../scripts/web.mjs');
  return ladderLine(command, shellOutput(input), toPosix(path.join(PLUGIN_ROOT, 'bin', 'site.mjs')));
}

/** The lines of scripts/foreign-edits.mjs for a shell call whose output holds git's refusal over local changes, or []. */
function blockedOutput(ctx, input) {
  const text = shellOutput(input);
  if (!text.includes('would be overwritten by')) return [];
  const cwd = input.cwd || process.cwd();
  try { return blockedLines(ctx, text, [...shellDirs(String(input.tool_input?.command || ''), cwd), ctx.projectDir]); } catch { return []; }
}

/**
 * P-078: the work file an Artifact publish or html_preview showed to the operator goes into the results of the topic the
 * thread holds (bound to its source, scripts/results.mjs). One line of what was saved, or null; a failure never fails the hook.
 */
export async function saveShown(ctx, input, url = null, now = Date.now()) {
  if (!ctx.brainDir || !ctx.thread) return null;
  const file = shownFile(input);
  const owner = file && tmpOwner(ctx.brainDir, file);
  if (!owner) return null;
  try {
    // The topic whose work files hold the page, when this thread holds it; else the first held one (report-a5766e3d: a
    // page of the second topic went into the results of the first).
    const held = heldTopics(ctx.brainDir, ctx.thread).filter((t) => !isMainTopic(t));
    const topic = held.find((t) => t.id === owner.topic) || held[0];
    if (!topic) return null;
    const via = isArtifactTool(input.tool_name) ? 'artifact' : 'preview';
    const res = syncResults(ctx.brainDir, topic.id, { ctx, policy: ctx.policy, extra: [{ abs: file, via, url }], now });
    if (!hasWrites(res)) return null;
    const message = `save result ${res.saved.map((s) => s.name).join(', ') || 'bindings'} (${via}, P-078)`;
    // The result into the repo of the project of the topic first (its commit), the binding into the brain while it is pushed.
    const repo = startRepoResults(ctx, [{ id: topic.id, res }], { message });
    if (repo.failed.size) return `result not saved (P-078): ${[...repo.failed.values()][0]}`;
    if (res.ops.length) brainWrite(ctx, { ops: res.ops, internal: true, sync: false, message });
    const pushed = await repo.done;
    if (pushed.failed.size) return `result not saved (P-078): ${[...pushed.failed.values()][0]}`;
    return [savedLine(topic.id, res), ...pushed.notes].filter(Boolean).join('; ');
  } catch (err) {
    return `result not saved (P-078): ${String(err.message).split('\n')[0]}`;
  }
}

/**
 * Plan O16 (spec 3.7): one line per commit of a topic or task worktree of this thread that its post-commit hook could not
 * push, once, after a git command that commits. Null when nothing failed.
 */
export function pushFailureLine(input, said = null) {
  if (!['Bash', 'PowerShell'].includes(input.tool_name) || !/\b(commit|merge|cherry-pick|revert|rebase|am)\b/.test(String(input.tool_input?.command || ''))) return null;
  const ctx = loadContext({ requireBrain: false });
  if (!ctx.brainDir || !ctx.thread) return null;
  const dirs = heldTopics(ctx.brainDir, ctx.thread).flatMap((t) => [...topicCopyPaths(ctx, t), ...taskCopyPaths(ctx, t)]);
  const lines = pushFailureLines(dirs, said);
  return lines.length ? lines.join('\n') : null;
}

if (isMain(import.meta.url)) {
  let out = {};
  const said = [];
  try {
    const input = readHookInput();
    out = await run(input);
    const push = pushFailureLine(input, said);
    if (push) out = { ...out, ...contextOutput(input.hook_event_name || 'PostToolUse', [out.hookSpecificOutput?.additionalContext, push].filter(Boolean).join('\n')) };
  } catch (err) {
    process.stderr.write(`post-tool-use: ${err.message}\n`);
  }
  emitAndExit(out, () => clearPushFailures(said));
}
