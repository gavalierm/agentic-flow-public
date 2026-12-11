#!/usr/bin/env node
// Stop: the end of a turn (flow v2 spec 10). The hook never reads the text of the result (10.3, 10.4); it checks only:
// 1. the skeleton: the state line `**Stav:** hotovo|otázka|čakám (na <čo>)`, the headings and numbered items of the blocks
//    **Otázky na operátora:** / **Úlohy pre operátora:** (old forms and an empty heading are skeleton errors, plan O3) and as
//    many block items as the handover sections Otvorené otázky and Úlohy pre operátora hold; the reply needs no **Handover:**
//    section (operator 2026-11-18), an old one passes and is no part of the answer;
// 2. the state against the facts (10.2): a next step in a handover or an alarm armed by code -> čakám, else an item in those
//    sections -> otázka, else hotovo (scripts/topic-state.mjs, scripts/topic-turn.mjs);
// 3. the dialog: in a turn the operator did not start (bell, mail, continuation) with the state otázka, the first question
//    of a topic outside mode discussion is asked with AskUserQuestion (10.3 item 3, 10.6);
// 4. a forged harness notification (a <task-notification> block in the reply).
// A last message that is only the skeleton (no result before the state line) is a skeleton error (the answer stayed folded
// away, flow-public#37; plan O3), except in a turn the prompt hook told to end with only the state line (turn_protocol_only).
// At most one block per turn (10.3): the second attempt passes (stop_hook_active), whatever it holds.
// A released turn writes the state and the alarm time of each held topic into `.tema.json` (only when they changed, in the
// commit of the buffered logs, plan risk 4.7), after the pull that checks the lock (4.2.4; a lost topic is not written), and
// closes the turn record (P-043): with a timer its step and time; with a next step the continuation (resume_at = end of the
// turn + CONTINUE_RESUME_MS, plan O2), not while a timer or background task runs and not for a stuck topic (B4); the mail's
// wait for an answer does not hold the continuation back (3.3.3). An interrupted turn has no Stop and writes nothing (10.5).
// Picked mail without an answer (P-042, P-072) is one queued line, not a block.
// The work files of the held topics are tidied (P-062, scripts/work-classes.mjs): helpers go, backups keep the first and last 3 of a topic.
// Before the checks the hook writes the handover the reply carries (operator 2026-12-06: one model call ends a turn): the
// hidden block `<!-- handover … -->` (scripts/protocol.mjs) and, for the one held topic, the items of the blocks **Otázky na
// operátora:** / **Úlohy pre operátora:** the handover lacks (replyHandovers adds, it never removes), with the code of save.mjs
// handover (scripts/handover-write.mjs). The checks below then see the new handover.
import fs from 'node:fs';
import { readHookInput, emitAndExit, isMain } from '../scripts/hooks-io.mjs';
import { loadContext, readThreadState, updateThreadState, patchThreadState } from '../scripts/config.mjs';
import { removeSecretFiles } from '../scripts/secrets.mjs';
import { logDecision } from '../scripts/denials.mjs';
import { flushBuffer } from '../scripts/logs.mjs';
import { unpushedCount, brainSync, oldestUnpushedAgeMs } from '../scripts/brain.mjs';
import { recordTurn, isMainTopic, readObligationsAsync, ageText, OWED_PREFIX, OWED_LINE, unansweredOwed, categoryOf } from '../scripts/comms.mjs';
import { heldTopics, isDiscussionMode } from '../scripts/topic.mjs';
import { fieldsOp } from '../scripts/topic-files.mjs';
import { syncResults, savedLine, hasWrites, startRepoResults } from '../scripts/results.mjs';
import { parseReply, PROTOCOL_EXAMPLE, FOLD_LINE, HANDOVER_BLOCK_EXAMPLE } from '../scripts/protocol.mjs';
import { handoverQuestions, handoverTasks } from '../scripts/brain-checks.mjs';
import { t3ServerVersion, versionAtLeast } from '../scripts/t3-clear.mjs';
import { summaryState, WAITING, DONE, QUESTION } from '../scripts/topic-state.mjs';
import { snapshotThisTurn } from '../scripts/snapshot.mjs';
import { threadAlarms, topicFacts, questionsKey, turnUpdate, stuckNow, verifyLocks, LOCK_LOST_LINE, CONTINUE_RESUME_MS, itemKeys, itemKey, foldFacts, foldShown } from '../scripts/topic-turn.mjs';
import { laterPromise, laterWaker, validWaker, clearTimer, threadTimers, timersPatch, sameTimer, finishedTasks, withoutFinished, taskScanBytes, resumeAtFor } from '../scripts/waker.mjs';
import { transcriptTail, TRANSCRIPT_TAIL } from '../scripts/bypass.mjs';
import { topicHome, topicWorkDir, hasScratch } from '../scripts/layout.mjs';
import { clearHelpers, backupFolders, pruneBackups, sizeLine, clearSkillCopies, skillCopiesLine, SIZE_CHECK_MS } from '../scripts/work-classes.mjs';
import { TMP_WARN_BYTES } from '../scripts/leftovers.mjs';
import { startSweep } from '../scripts/auto-close.mjs';
import { consolidationOrder } from '../scripts/index.mjs';

export const HOOK_META = { event: 'Stop', class: 'c', limit: '2 lines (queued to next prompt); 1 block reason', principles: ['P-026', 'P-030', 'P-037', 'P-040', 'P-042', 'P-043', 'P-061', 'P-062', 'P-078'] };

// T3 before 0.1.14 shows the operator only the last message of a turn and folds the earlier ones under "Worked for …": a note written
// after a block hid the answer (operator 2026-11-03: "the payload I want is hidden, I get the operational message").
export const FINAL_REPLY = 'The operator sees only your last message of this turn (earlier ones are folded away): end with the complete answer (the result, links, items for the operator; corrected where it changed) and its state line, never with only the state line. Never write about this hook, a timer, a waker or IDs (P-061)';
// T3 0.1.14 shows the reply a Stop block refused as a final answer, and its own notice of the block under it. The complete
// answer written again came to the operator twice (operator 2026-12-06: "prečo mi prišla správa 2×"; his order: after a
// block only the corrected end). The rewrite saves few tokens (14 % of a block; 78 % is the context read again).
export const T3_SHOWS_BLOCKED = '0.1.14';
export const FINAL_TAIL = 'The operator sees the reply above as it stands: do not write it again. Write only what changes: a sentence that was wrong, what is new since that reply, and the corrected end (the items for the operator, the line with their counts, the state line). Never write about this hook, a timer, a waker or IDs (P-061)';
/** What the agent writes after a block: the corrected end where T3 shows the blocked reply, else the complete answer. */
export const finalRule = (violation, t3Version = t3ServerVersion()) => (violation !== STATE_ONLY_REASON && versionAtLeast(t3Version, T3_SHOWS_BLOCKED) ? FINAL_TAIL : FINAL_REPLY);
// flow-public#37: after a block the reply was only its state line and the result stayed in an earlier, folded message.
export const STATE_ONLY_REASON = 'the last message of this turn is only its skeleton (the state line): the answer stays in an earlier message the operator does not see; write the complete answer above the skeleton in this last message (spec 10.3 item 1, P-061, flow-public#37)';

const STATES_HELP = 'The state comes from the facts, not from the text (spec 10.2): otázka = an item in the handover sections Otvorené otázky or Úlohy pre operátora (the blocks **Otázky na operátora:** and **Úlohy pre operátora:** are their content), also when a next step goes on (the continuation runs anyway); čakám = no such item, and a held topic\'s handover has a next step ("**Stav:** čakám (na pokračovanie)") or an alarm armed by code runs (timer.mjs, a background task, a blocker you sent that waits for its answer; an assist or a steer you sent is no alarm: you have no step until its result, and the reply rings you); hotovo = none of that. A step is only the handover\'s Ďalší krok (next: in the handover block of the reply, `<!-- handover … -->`), a step that waits for the operator\'s answer is a question';
export const NO_STATE_REASON = `the final reply has no state line: end it with exactly one line "**Stav:** hotovo", "**Stav:** otázka" or "**Stav:** čakám (na <what>)" (P-061), e.g. ${PROTOCOL_EXAMPLE}. ${STATES_HELP}`;
// D-0040 (operator 2026-11-13): items are numbered, the state line is bold.
const OLD_FORM_PARTS = {
  state: 'the state line is bold: "**Stav:** hotovo|otázka|čakám (na <what>)", not "Stav: …"',
  items: 'the items under **Otázky na operátora:** and **Úlohy pre operátora:** are a numbered list ("1. <…>", "2. <…>" on their own lines), not "- [ ] <…>", "- <…>" or text after the heading',
};
export const OLD_FORM_REASON = (parts) => `the reply ends in the old form of the protocol: ${parts.map((p) => OLD_FORM_PARTS[p]).join('; ')}. Rewrite the end of the reply in this form, e.g. ${PROTOCOL_EXAMPLE} (P-061, D-0040)`;
export const LEGACY_HEADING_REASON = 'the reply uses the old heading **Operátor:**: split it into **Otázky na operátora:** (decisions and confirmations only the operator has) and **Úlohy pre operátora:** (steps only the operator does: login, install, a click in a UI); omit the heading that has no item (P-061)';
export const EMPTY_SECTION_REASON = (heading) => `the reply has the heading ${heading} with no item: omit a section that has nothing in it, and write it only with numbered items "1. <…>" (P-061)`;
export const NO_WAIT_TARGET_REASON = 'the reply declares "**Stav:** čakám" but not what it waits for: write the state line as "**Stav:** čakám (na <what>)", e.g. "**Stav:** čakám (na pokračovanie)" (P-061)';
export const HANDOVER_SECTIONS_REASON = (id) => `the handover of topic ${id} lacks the section "## Otvorené otázky" or "## Úlohy pre operátora": save it again with save.mjs handover (six sections, P-011); the state of the topic is computed from them (spec 10.2)`;
export const COUNT_REASON = (said, saved) => `the blocks of the reply do not match the handover: **Otázky na operátora:** has ${said.questions} item(s) and the section Otvorené otázky of the held topics ${saved.questions}; **Úlohy pre operátora:** has ${said.tasks} item(s) and the section Úlohy pre operátora ${saved.tasks}. The blocks are the content of these sections, so they survive a takeover and a new session: name the items in the handover block of the reply ("<!-- handover <topic>\\nquestions: <a>; <b>\\ntasks: <c>\\n-->") or write the blocks as saved; an item that is answered, done, refused or replaced by another way leaves both (spec 10.2, 10.3 item 1)`;
const quoted = (items) => items.map((i) => `"${String(i).slice(0, 120)}"`).join(', ');
// Operator 2026-11-28: the fold of the items; the reply carries the counts, and in full only what the operator did not see.
export const FOLD_REASON = (reply, said, fold) => `the items for the operator are folded in this thread (P-061: an item the operator saw is not repeated), and the reply does not match: before the state line it needs the line "${FOLD_LINE(fold.tasks, fold.questions)}" (the handover of the held topics holds ${fold.questions} question(s) and ${fold.tasks} task(s)) and no block of the items the operator already saw; in full, numbered under its heading, goes only an item they did not see yet: ${fold.newQuestions.length} under **Otázky na operátora:**${fold.newQuestions.length ? ` (${quoted(fold.newQuestions)})` : ''}, ${fold.newTasks.length} under **Úlohy pre operátora:**${fold.newTasks.length ? ` (${quoted(fold.newTasks)})` : ''}. The reply has ${reply.fold ? `the line "${FOLD_LINE(reply.fold.tasks, reply.fold.questions)}"` : 'no such line'} and blocks with ${said.questions} question(s) and ${said.tasks} task(s). An item you added or removed goes into the handover block of the reply ("<!-- handover <topic>\\nquestions: <a>; <b>\\ntasks: <c>\\n-->", the whole section) (P-061, spec 10.3 item 1)`;
const factsText = (facts, alarms) => [
  ...facts.map(({ topic, facts: f }) => `topic ${topic.id}: ${f.next.length} next step(s), ${f.questions ?? 0} open question(s), ${f.tasks ?? 0} task(s) for the operator${f.alarms.length ? `, alarm ${f.alarms.map((a) => a.kind).join('+')}` : ''}`),
  ...(facts.length ? [] : [`no held topic, ${alarms.timers.length + alarms.background.length + alarms.awaiting.length ? 'an alarm runs' : 'no alarm'}`]),
].join('; ');
export const STATE_FACTS_REASON = (declared, actual, facts, alarms) => `the reply declares "**Stav:** ${declared}" but the facts give "${actual}" (${factsText(facts, alarms)}): end with "**Stav:** ${actual === WAITING ? 'čakám (na <what>)' : actual}", or change the facts (next: / questions: / tasks: in the handover block of the reply, timer.mjs for an alarm) (spec 10.2, 10.3 item 2). ${STATES_HELP}`;
export const PROMISE_REASON = (sentence) => `the reply promises a later step ("${sentence}") and nothing rings this thread then: the operator is not a reminder (P-061). Schedule it now, bound to this thread: for a day or more the harness schedule (T3 schedule_task with schedule {type: "once", runAt}; the prompt is the step with its sources and where the result goes), up to 24 h timer.mjs --in <2h> --blind --then "<step>". Then name the date in the reply and end with "**Stav:** čakám (na <step and date>)". A step you will not do: remove the sentence. If the sentence promises no later step of yours, end the turn again.`;
export const DIALOG_REASON = 'the state is "otázka" and this turn was not started by the operator\'s message (a bell, mail or the continuation started it): the operator is not in the thread, so ask the first item of **Otázky na operátora:** with AskUserQuestion now (your recommended option first, readable without the thread, D-0039); the items stay in the reply. A topic in mode discussion needs no dialog (spec 10.3 item 3, 10.6)';

export const HANDOVER_BLOCK_REASON = (lines) => `the handover of the reply was not written: ${lines.join('; ')}. Write the block again, corrected, in the end of the reply (${HANDOVER_BLOCK_EXAMPLE.replace(/\n/g, '\\n')}; keys are the options of save.mjs handover, the topic may be left out while the thread holds one) (P-011)`;

/**
 * What the final reply writes into the handovers (Map topic -> fields of save.mjs handover), or { error: [lines] }: its
 * hidden blocks, and for the one held topic the items of **Otázky na operátora:** / **Úlohy pre operátora:** when they
 * are more than the handover holds (the blocks are the content of these sections, spec 10.3 item 1; fewer or none removes nothing). Folded (`shown`, the
 * item keys the operator saw): the seen items stay and the reply's items are added, only when the fold line counts them so.
 */
export function replyHandovers(reply, held, shown = null) {
  const writes = new Map();
  const errors = [];
  const work = held.filter((t) => !isMainTopic(t));
  const names = held.map((t) => t.id).join(', ');
  for (const b of reply.handoverBlocks || []) {
    if (b.errors.length) { errors.push(...b.errors.map((e) => `${b.topic ? `${b.topic}: ` : ''}${e}`)); continue; }
    // A thread with several topics: a block without a name belongs to the topic the first line of the reply names
    // (`<projekt> / <téma>`); the refusal cost one more turn (report-f9d14bac, 2026-12-07).
    const id = b.topic || (held.length === 1 ? held[0].id : work.length === 1 ? work[0].id : held.find((t) => t.id === reply.headTopic)?.id || null);
    if (!id) { errors.push(held.length ? `the thread holds ${names}: name the topic ("<!-- handover <topic>"), or start the reply with the line "<projekt> / <téma>"` : 'the thread holds no topic, so it has no handover'); continue; }
    if (!held.some((t) => t.id === id)) { errors.push(`topic ${id} is not held by this thread (it holds ${names || 'none'})`); continue; }
    const f = { ...b.fields };
    if ('done-replace' in f) { f.done = f['done-replace']; f.replaceDone = true; delete f['done-replace']; }
    writes.set(id, { ...(writes.get(id) || {}), ...f });
  }
  if (errors.length) return { error: errors };
  if (held.length === 1 && reply.state) {
    const t = held[0];
    const f = { ...(writes.get(t.id) || {}) };
    const seen = Array.isArray(shown) ? new Set(shown) : null;
    for (const [k, read, kind] of [['questions', handoverQuestions, 'q'], ['tasks', handoverTasks, 't']]) {
      if (f[k] !== undefined) continue;
      const saved = (read(t.handover) || []).map((s) => String(s).trim());
      const kept = seen ? saved.filter((s) => seen.has(itemKey(t.id, kind, s))) : [];
      const said = reply[k] || [];
      // The fold line counts the whole section; without it the reply holds every item (no seen item may stay).
      const total = reply.fold ? reply.fold[k] : kept.length ? null : said.length;
      if (total === null || kept.length + said.length !== total) continue;
      const list = [...kept, ...said];
      // The reply only adds: a reply without the block, or with fewer items, removes nothing (v2.0.135 emptied the questions
      // and tasks the operator never saw when a reply had the state line alone). An item leaves by the handover block.
      if (list.length > saved.length) f[k] = list;
    }
    if (Object.keys(f).length) writes.set(t.id, f);
  }
  return { writes };
}

// flow-public#85: a reply wrote a <task-notification> block (completed, exit 0) for a job still running and went on as if it
// had ended. Only the harness writes that block, so the reply that carries one is refused; a mention inside a code fence or
// in running text (not at the start of a line) is no notification.
export const fakeNotification = (text) => /^[ \t>]*<task-notification\b[^>]*>/im.test(String(text || '').replace(/```[\s\S]*?```/g, ' '));
export const FAKE_NOTIFICATION_REASON = 'the reply contains a <task-notification> block: only the harness writes it, the end of a background job is never predicted in the reply. Remove the block and anything built on it; wait for the real notification (t3_background_wait with the task id, or end the turn with "**Stav:** čakám (na <job>)") and continue only after it (P-020, P-019)';

// Report 2026-11-18: a final reply to the thread's own message waited unread at the end of the turn and the turn ended
// "hotovo" on older data. The end is refused once while a reply waits in the inbox (read it, then end).
export const UNREAD_REPLY_REASON = (ids) => `a reply to your message waits unread: ${ids.join(', ')}; read it with comms receive --id <id> and use it in the result before you end the turn again (P-042, P-061)`;

export { OWED_PREFIX, OWED_LINE, unansweredOwed };

const count = (items) => (Array.isArray(items) ? items.length : 0);

/**
 * Whether the reply has the folded form: every new item in full and no other item; a line it has counts the handover or
 * only the folded items (handover minus the new items in full). A missing line passes: it only stands for items the
 * operator saw, and the risk of the fold is a new item they never see (2026-12-11: of 43 fold blocks of 5 days, 12 were
 * only a missing line and 6 a line of the folded items, each one more round with the reply read again).
 */
export function foldReplyOk(reply, fold) {
  if (count(reply.questions) !== fold.newQuestions.length || count(reply.tasks) !== fold.newTasks.length) return false;
  if (!reply.fold) return true;
  const is = (q, t) => reply.fold.questions === q && reply.fold.tasks === t;
  return is(fold.questions, fold.tasks) || is(fold.questions - fold.newQuestions.length, fold.tasks - fold.newTasks.length);
}

/** The first skeleton or fact violation of the reply (spec 10.3 points 1 to 4), or null. */
export function violationOf({ msg, reply, facts, alarms, factsState, turnSource, dialog, seen = false, autoClose = false, unreadReplies = [], protocolOnly = false, fold = null, promise = null }) {
  if (fakeNotification(msg)) return FAKE_NOTIFICATION_REASON;
  if (unreadReplies.length) return UNREAD_REPLY_REASON(unreadReplies);
  if (!reply.state) return NO_STATE_REASON;
  // A turn told to end with only the state line (wake without mail, paused topic) has no answer to hide.
  if (reply.onlyProtocol && !protocolOnly) return STATE_ONLY_REASON;
  if (reply.oldForm.length) return OLD_FORM_REASON(reply.oldForm);
  if (reply.legacyOperator) return LEGACY_HEADING_REASON;
  if (reply.emptySection) return EMPTY_SECTION_REASON(reply.emptySection);
  if (reply.state === WAITING && !reply.waitFor) return NO_WAIT_TARGET_REASON;
  const broken = facts.find((f) => f.facts.questions === null || f.facts.tasks === null);
  if (broken) return HANDOVER_SECTIONS_REASON(broken.topic.id);
  const saved = { questions: facts.reduce((n, f) => n + f.facts.questions, 0), tasks: facts.reduce((n, f) => n + f.facts.tasks, 0) };
  const said = { questions: count(reply.questions), tasks: count(reply.tasks) };
  // Folded (and an item exists): the line with the counts of the handover, and blocks only with the items not seen yet.
  if (fold && saved.questions + saved.tasks > 0) {
    // The line stands for the items not repeated: a reply with every item in full needs none (a line it has must be right).
    if (!foldReplyOk(reply, fold)) return FOLD_REASON(reply, said, fold);
  // A thread that holds no topic has no handover to match (operator 2026-11-30: a question answered by reading got a topic only
  // to carry "Mám to prestaviť?"; the answer was ready after 41 s of a 97 s turn). Its items live in the thread; work needs a
  // topic (PreToolUse, `noTopicWork`), a question to the operator does not.
  } else if (facts.length && (said.questions !== saved.questions || said.tasks !== saved.tasks)) return COUNT_REASON(said, saved);
  // Before the state: the schedule the agent sets now changes the facts to čakám.
  if (promise) return PROMISE_REASON(promise);
  if (reply.state !== factsState) return STATE_FACTS_REASON(reply.state, factsState, facts, alarms);
  const asks = facts.some((f) => f.facts.questions > 0 && !isDiscussionMode(f.topic));
  // A turn that goes on with a next step needs no dialog: it would hold the continuation (the question stays in the reply).
  const goesOn = facts.some((f) => (f.facts.next || []).length > 0);
  // Questions the operator already saw (their turn showed them, or a dialog asked them) are not asked again in a turn of a
  // bell: the dialog came without context and the operator took it for a new task from mail (a project 2026-11-19).
  // An auto close turn asks nothing: the flow started it, the questions stay in the reply (scripts/auto-close.mjs).
  if (turnSource !== 'operator' && factsState === 'otázka' && asks && !dialog && !goesOn && !seen && !autoClose) return DIALOG_REASON;
  return null;
}

export async function run(input) {
  const ctx = loadContext({ requireBrain: false });
  const reply = parseReply(input.last_assistant_message);
  const msg = input.last_assistant_message;
  let held = [];
  if (ctx.thread && ctx.brainDir) { try { held = heldTopics(ctx.brainDir, ctx.thread); } catch { held = []; } }
  let work = held.filter((t) => !isMainTopic(t));
  // `opened_at` of this turn's record (from the prompt hook) keeps a late Stop from closing a newer turn (P-043).
  const openedAt = ctx.brainDir && ctx.thread ? readThreadState(ctx.brainDir, ctx.thread).turn_opened_at ?? null : null;
  // The prompt hook ends a turn that is only protocol without a model call and closes it again with the step and time this
  // Stop sent last (`last_close`). `last_end_state`: comms send --reply-to --state hotovo refuses it in a turn the operator
  // did not start when the previous turn ended otázka (P-061).
  const close = async ({ next = null, resumeAt = null } = {}) => {
    if (!ctx.thread) return null;
    if (ctx.brainDir) patchThreadState(ctx.brainDir, ctx.thread, { last_close: { next, resume_at: resumeAt }, last_end_state: reply.state || null, last_end_at: new Date().toISOString() });
    // Spec 2.2 (plan B7): delivered mail wakes the thread in every state: the end of a turn closes the discussion.
    return recordTurn(ctx, 'closed', held, { openedAt, next, resumeAt, discussion: false });
  };
  if (!ctx.brainDir) { await close(); return {}; }
  const signals = [];
  // One brain write per turn for the buffered logs (P-030); `ops` (the topic state) go into the same commit and are pushed.
  const flush = (ops = [], message = null, { retry = false } = {}) => {
    try {
      const res = flushBuffer(ctx, input.session_id, { sync: ops.length > 0, ops, message });
      signals.push(...res.signals);
      if (res.sync?.conflict) signals.push(`conflict: ${res.sync.conflict.join(', ')} (brain not merged, P-040)`);
      else if (res.sync?.error && res.sync.error !== 'no remote origin') signals.push(`unpushed: ${res.sync.unpushed ?? unpushedCount(ctx.brainDir)} (${res.sync.error})`);
      if (ops.length) return null;
    } catch (err) {
      if (retry) return err.message.split('\n')[0];
      signals.push(`${ops.length ? 'logs and topic state' : 'logs'} not written: ${err.message.split('\n')[0]}`);
    }
    // The log commit stays local: it goes out with the next brain write or here once the oldest unpushed commit is
    // logs.stop_push_minutes old (audit 2.3a: 756 push-per-Stop commits, ~27 min of waiting).
    let unpushed = unpushedCount(ctx.brainDir);
    if (unpushed > 0 && oldestUnpushedAgeMs(ctx.brainDir) >= (ctx.policy.logs?.stop_push_minutes ?? 30) * 6e4) {
      const sync = brainSync(ctx.brainDir);
      unpushed = sync.unpushed ?? unpushedCount(ctx.brainDir);
      if (sync.conflict) signals.push(`conflict: ${sync.conflict.join(', ')} (brain not merged, P-040)`);
      else if (unpushed > 0) signals.push(`unpushed: ${unpushed}${sync.error && sync.error !== 'no remote origin' ? ` (${sync.error})` : ''}`);
    }
  };
  // Signals are queued for the next prompt (P-023 c).
  const queue = () => {
    if (!ctx.thread || !signals.length) return;
    updateThreadState(ctx.brainDir, ctx.thread, (state) => ({ ...state, pending_signals: [...(state.pending_signals || []), ...signals].slice(-(ctx.policy.limits?.hook_signal_lines ?? 2)) }));
  };
  if (!ctx.thread) { flush(); return {}; }

  // One obligations call; an outage gives the client's backup (offline), another model nothing.
  const res = await readObligationsAsync(ctx, { held });
  const mail = res.ok && !(res.data?.offline && !res.data?.cached) ? res.data : null;
  const picked = unansweredOwed(mail);
  const unreadReplies = (mail?.inbox?.ids || []).filter((it) => it && categoryOf(it) === 'reply').map((it) => it.id);
  // Once per queued line: a stop that finds the same reminder still waiting does not queue it again.
  if (picked.length && !(readThreadState(ctx.brainDir, ctx.thread).pending_signals || []).some((sig) => sig.startsWith(OWED_PREFIX))) signals.push(OWED_LINE(picked, mail.offline ? ageText(mail.age_s) : null));
  // A task whose end the harness already notified rings nobody: its waker is spent (operator 2026-11-13).
  let before = readThreadState(ctx.brainDir, ctx.thread);
  if ((before.wakers || []).some((w) => w.tasks?.length)) {
    const finished = finishedTasks(transcriptTail(input.transcript_path, taskScanBytes(before.wakers, input.transcript_path, TRANSCRIPT_TAIL)));
    before = updateThreadState(ctx.brainDir, ctx.thread, (st) => {
      const live = withoutFinished(st.wakers || [], finished);
      return live.length !== (st.wakers || []).length ? { ...st, wakers: live } : null;
    });
  }
  // A timer outlives an operator prompt (audit 2026-11-11) and is spent when that turn ends without "čakám"; only that timer
  // (the earliest), later ones of the thread stay.
  const spent = !!before.timer && before.turn_source === 'operator' && !(before.turn_started_at && before.timer.set_at >= before.turn_started_at) && reply.state !== WAITING;
  const alarmState = spent ? { ...before, ...timersPatch(threadTimers(before).filter((t) => !sameTimer(t, before.timer))) } : before;
  const now = Date.now();
  // The handover the reply carries is written first: the checks below compare the reply with it (replyHandovers).
  const carried = typeof msg === 'string' ? replyHandovers(reply, held, foldShown(before, ctx.policy)) : { writes: new Map() };
  const writeErrors = carried.error || await writeReplyHandovers(ctx, carried.writes, signals);
  if (writeErrors.length) {
    if (!input.stop_hook_active) { flush(); queue(); return { decision: 'block', reason: `${HANDOVER_BLOCK_REASON(writeErrors)}\n${finalRule(HANDOVER_BLOCK_REASON)}` }; }
    signals.push(`handover of the reply not written: ${writeErrors.join('; ').slice(0, 300)}`);
  }
  if (carried.writes?.size) { held = heldTopics(ctx.brainDir, ctx.thread); work = held.filter((t) => !isMainTopic(t)); }
  const alarms = threadAlarms(alarmState, mail, now);
  // Topic main counts with its items for the operator (bob 2026-11-29: a main thread whose handover of main held 3 questions
  // got "this thread holds no topic" at every reply; save handover main takes --questions and --tasks). Its next step gives no
  // continuation and its record gets no turn state (P-045): the work files, results and continuation below stay on `work`.
  const facts = held.map((topic) => ({ topic, facts: topicFacts(topic, alarms, { turnEnd: now, now, itemsOnly: isMainTopic(topic) }) }));
  // No held topic: the items of the reply are the facts (an alarm first, as with a topic).
  const factsState = facts.length ? summaryState(facts.map((f) => f.facts)) : (alarms.timers.length || alarms.background.length || alarms.awaiting.length ? WAITING : (reply.questions?.length || reply.tasks?.length ? QUESTION : DONE));
  const turnSource = before.turn_source || 'operator';
  // Only whether a dialog was asked in this turn (PreToolUse keeps its time), not its content (10.3 item 3).
  const dialog = !!before.dialog_at && (!before.turn_started_at || before.dialog_at >= before.turn_started_at);
  // A harness that sends no reply text (field missing) cannot be checked; the second attempt of a turn passes (10.3).
  const qKey = questionsKey(facts);
  const seen = !!qKey && before.questions_seen === qKey;
  const shown = foldShown(before, ctx.policy);
  const fold = foldFacts(shown, held);
  const violation = typeof msg === 'string' && !input.stop_hook_active ? violationOf({ msg, reply, facts, alarms, factsState, turnSource, dialog, seen, autoClose: !!before.turn_auto_close, unreadReplies, protocolOnly: before.turn_protocol_only === true, fold, promise: laterWaker(alarmState, now) || alarms.awaiting.length ? null : laterPromise(msg) }) : null;
  if (violation) {
    // A blocked stop keeps the agent working: the turn record stays open and nothing of the state is written.
    flush();
    queue();
    return { decision: 'block', reason: `${violation}\n${finalRule(violation)}` };
  }
  // A unit of work ended and an index is over twice its limit: the consolidation is ordered here (scripts/index.mjs).
  // Only in a turn of the operator: a turn a bell or a message started ends without new work.
  if (typeof msg === 'string' && !input.stop_hook_active && reply.state === DONE && turnSource === 'operator') {
    const order = consolidationOrder(ctx.brainDir, ctx.policy, now);
    if (order) { flush(); queue(); return { decision: 'block', reason: order }; }
  }
  // report-23589fde: the turn ends, so the secret files it got from request_secret go (T3 keeps them 24 h in clear text).
  // A background command or agent of the thread may still read them: they stay until a Stop with none running.
  if (before.secret_files?.length && !(before.wakers || []).some((w) => (w.kind !== 'scheduler' || w.tasks?.length) && Date.parse(w.until) > now)) {
    removeSecretFiles(before.secret_files);
    patchThreadState(ctx.brainDir, ctx.thread, { secret_files: [] });
  }
  if (qKey && !seen && (turnSource === 'operator' || dialog)) patchThreadState(ctx.brainDir, ctx.thread, { questions_seen: qKey });
  // Folded: the operator saw this reply (their turn) with the new items in full, so from now they are folded too. Only a
  // checked reply counts; the reply after a block is not checked above, so its form is checked here. Operator 2026-12-06:
  // it was not counted at all, the items stayed "not seen", the next reply (the line alone, as the agent knew them shown)
  // was blocked again, and so on: 46 of 73 fold blocks of a week followed a blocked turn.
  // The reply of a bell turn is seen when the operator writes next: its items wait in items_fold_bell for that prompt
  // (UserPromptSubmit); until then they stay in full.
  if (fold && typeof msg === 'string' && (!input.stop_hook_active || foldReplyOk(reply, fold))) {
    if (turnSource === 'operator') { if (fold.newQuestions.length || fold.newTasks.length || shown.length !== fold.questions + fold.tasks) patchThreadState(ctx.brainDir, ctx.thread, { items_fold: itemKeys(held) }); }
    else if (fold.newQuestions.length || fold.newTasks.length) patchThreadState(ctx.brainDir, ctx.thread, { items_fold_bell: itemKeys(held) });
  }
  if (spent) clearTimer(ctx.brainDir, ctx.thread, (t) => sameTimer(t, before.timer));
  // Spec 10.2: the state and the alarm time of each held topic, from the facts (not from the state line), only when they
  // changed; after the pull the lock decides (4.2.4): a topic this thread lost is not written and gets no continuation.
  const updates = facts.filter((f) => !isMainTopic(f.topic)).map((f) => ({ id: f.topic.id, patch: turnUpdate(ctx, f.topic, f.facts, before) })).filter((u) => u.patch);
  // P-078: the results bound to their work files follow them (a changed source is copied over its result) and the work
  // files shown to the operator or cited by the handover are saved, in the commit of the topic state.
  const synced = work.map((t) => {
    try { return { id: t.id, res: syncResults(ctx.brainDir, t.id, { ctx, policy: ctx.policy, now }) }; }
    catch (err) { signals.push(`results of ${t.id} not synced: ${err.message.split('\n')[0]}`); return null; }
  }).filter((x) => x && hasWrites(x.res));
  const lost = new Set();
  if (updates.length || synced.length) {
    const locks = verifyLocks(ctx, [...new Set([...updates.map((u) => u.id), ...synced.map((x) => x.id)])]);
    for (const l of locks.lost) lost.add(l.id);
    if (locks.lost.length) signals.push(LOCK_LOST_LINE(locks.lost));
    const write = updates.filter((u) => !lost.has(u.id));
    const kept = synced.filter((x) => !lost.has(x.id));
    const resultsMessage = (list) => `results ${list.map((x) => `${x.id}: ${x.res.saved.map((r) => r.name).join(', ') || 'bindings'}`).join('; ')} (P-078)`;
    // Results of a topic with a project repo go into that repo (scripts/results.mjs): its commit is made here, before the
    // commit of the brain that names them, and its push runs while the brain is written and pushed (two exchanges with
    // origin at once, not one after the other). A refused commit leaves the bindings of that topic unwritten.
    const repo = startRepoResults(ctx, kept, { message: resultsMessage(kept.filter((x) => x.res.repo?.ops.length)) });
    for (const [id, why] of repo.failed) signals.push(`results of ${id} not saved into the repo of its project (P-078): ${why}`);
    const results = kept.filter((x) => !repo.failed.has(x.id));
    let ops = [];
    try { ops = write.map((u) => fieldsOp(ctx.brainDir, u.id, { turn: u.patch })); } catch (err) { signals.push(`topic state not written: ${err.message.split('\n')[0]}`); }
    const stateOps = [...ops];
    const stateMessage = write.length ? `turn ${write.map((u) => `${u.id} ${u.patch.state || 'state'}`).join(', ')}` : null;
    ops.push(...results.flatMap((x) => x.res.ops));
    const inBrain = results.filter((x) => x.res.ops.length);
    const message = [stateMessage, inBrain.length ? resultsMessage(inBrain) : null].filter(Boolean).join('; ');
    // A result the brain refuses (a work file named against P-049, a project 2026-11-18: ~10 turns without logs and topic
    // state) never takes the logs and the state with it: they are written without the results, the refusal is a step.
    const failed = inBrain.length ? flush(ops, ops.length ? message : null, { retry: true }) : (flush(ops, ops.length ? message : null), null);
    const pushed = await repo.done;
    for (const [id, why] of pushed.failed) signals.push(`results of ${id} not pushed into the repo of its project (P-078): ${why}; the work files stay and the next turn writes them again`);
    signals.push(...pushed.notes);
    if (failed) {
      signals.push(`results of ${inBrain.map((x) => x.id).join(', ')} not saved (P-078): ${failed}. Fix it in this turn: correct the work file the line names (a name: english lowercase, no spaces, then cite the new name in the handover with save.mjs handover; a content: as the line says); the logs and the topic state are written, the end of the next turn saves the result`);
      flush(stateOps, stateOps.length ? stateMessage : null);
    } else for (const x of results.filter((r) => !pushed.failed.has(r.id))) { const line = savedLine(x.id, x.res); if (line) signals.push(line); }
  } else flush();
  tidyWork(ctx, work, { waiting: reply.state === WAITING, now, signals });
  // Topics whose work ended close by themselves: a detached sweep of the brain, at most once in some hours (auto-close.mjs).
  startSweep(ctx, { now });
  queue();
  const st = readThreadState(ctx.brainDir, ctx.thread);
  // The earliest timer, also one already due: it came due while this turn ran, so the closed turn carries it and wake rings
  // it at once (pilot nudge-why 2026-11-14).
  const timer = threadTimers(st)[0] || null;
  if (timer) return (await close({ next: timer.then, resumeAt: resumeAtFor(timer) }), {});
  const running = work.filter((t) => !lost.has(t.id));
  const snooze = !running.some((t) => t.state !== 'paused' && t.next) && running.find((t) => t.state === 'paused' && t.paused_until && Date.parse(t.paused_until) > Date.now());
  if (snooze) return (await close({ next: `pause of topic ${snooze.id} ended: run topic.mjs resume ${snooze.id}, then continue from handover`, resumeAt: snooze.paused_until }), {});
  // A background task or a schedule rings the thread itself; the step runs after it (10.2 point 1).
  if (validWaker(st)) return (await close(), {});
  // P-026: the next step travels with the closed turn and wake rings "continue from handover"; resume_at makes it ring also
  // with the same step (plan O2), the cap of continue_max is counted at the wake; a stuck topic has no continuation.
  // A snapshot in this turn (skill snapshot): the operator clears the context next; a continuation would go on in the old one.
  const cont = snapshotThisTurn(st) ? null : running.find((t) => t.state !== 'paused' && t.next && !stuckNow(ctx, t, st));
  await close(cont ? { next: cont.next, resumeAt: new Date(Date.now() + CONTINUE_RESUME_MS).toISOString() } : {});
  return {};
}

/** Writes each handover of `writes` (topic -> fields) as save.mjs handover does; the errors as lines, [] when all are written. */
export async function writeReplyHandovers(ctx, writes, signals = []) {
  if (!writes?.size) return [];
  // Loaded only in a turn that writes: the write pulls in the stores and checks the hook does not need otherwise.
  const { writeHandover } = await import('../scripts/handover-write.mjs');
  const errors = [];
  // Serial: each write commits and pushes the brain (one git index).
  for (const [topic, fields] of writes) {
    try {
      const w = writeHandover(ctx, topic, { fields });
      if (w.error) errors.push(`${topic}: ${w.error.split('\n').join('; ')}`);
      else if (w.merged?.added) signals.push(`handover ${topic}: ${w.merged.added} item(s) added to Hotové`);
    } catch (err) { errors.push(`${topic}: ${err.message.split('\n')[0]}`); }
  }
  return errors;
}

/**
 * Work files of the held topics (operator 2026-11-19, 13 GB in one domain): tmp/_pomocne/ is emptied unless the turn waits
 * for a job, the backup folders of a topic keep together the first and the last three backups, a work folder over the limit gives a line at most
 * once an hour; with that check go the work copies of skills that hold nothing new (scripts/work-classes.mjs). Layout 1 (scratch/) and topic main (shared by threads) are left alone.
 */
export function tidyWork(ctx, work, { waiting = false, now = Date.now(), signals = [] } = {}) {
  if (!work.length || !ctx.projectDir) return;
  const home = topicHome(ctx.brainDir, ctx.projectDir);
  if (!home || hasScratch(home)) return;
  const st = readThreadState(ctx.brainDir, ctx.thread);
  const check = !(st.tmp_checked_at && now - Date.parse(st.tmp_checked_at) < SIZE_CHECK_MS);
  for (const t of work) {
    const tmp = topicWorkDir(ctx.brainDir, ctx.projectDir, t.id);
    if (!tmp || !fs.existsSync(tmp)) continue;
    try {
      if (!waiting) clearHelpers(tmp);
      pruneBackups(backupFolders(tmp));
      // With the size check, once an hour: work copies of skills that hold only versions the git of the brain has.
      // Before the size line, so it counts what stays. Not while the turn waits for a job (it may run from a copy).
      const copies = check && !waiting ? skillCopiesLine(t.id, clearSkillCopies(ctx.brainDir, tmp, { now })) : null;
      if (copies) signals.push(copies);
      const line = check ? sizeLine(t.id, tmp, TMP_WARN_BYTES) : null;
      if (line) signals.push(line);
    } catch (err) { signals.push(`work files of ${t.id} not tidied: ${err.message.split('\n')[0]}`); }
  }
  if (check) patchThreadState(ctx.brainDir, ctx.thread, { tmp_checked_at: new Date(now).toISOString() });
}

if (isMain(import.meta.url)) {
  let out = {};
  try {
    const input = readHookInput();
    out = (await run(input)) || {};
    if (out.decision === 'block') {
      try {
        const ctx = loadContext({ requireBrain: false });
        logDecision(ctx.brainDir, { event: 'Stop', out, thread: ctx.thread });
      } catch { /* the log never changes the decision */ }
    }
  } catch (err) {
    process.stderr.write(`stop: ${err.message}\n`);
  }
  emitAndExit(out);
}
