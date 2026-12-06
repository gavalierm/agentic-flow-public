// The end of a turn and the continuation of a topic (flow v2 spec 10.2, 10.3, 4.2.4): the facts of each held topic (its
// handover: Ďalší krok, Otvorené otázky, Úlohy pre operátora; the alarms of the thread), the `turn` fields the Stop hook
// writes into `.tema.json`, the count of continuation wakes without progress with its cap (`topics.continue_max`) and the
// stuck mark, and the lock check after the pull (save, the state written at the end of a turn and a wake check it first).
// The reply text is never read here; the hook checks the reply's state line against these facts.
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readThreadState, patchThreadState } from './config.mjs';
import { handoverNextStep, handoverQuestions, handoverTasks } from './brain-checks.mjs';
import { turnAlarms, turnFields, summaryState, QUESTION } from './topic-state.mjs';
import { fieldsOp, holderFileRel } from './topic-files.mjs';
import { syncAndCheckHolder, checkHolder } from './brain.mjs';
import { threadTimers, awaitedAnswers, TIMER_MAX_MS } from './waker.mjs';
import { FOLD_LINE, QUESTIONS_MARK, TASKS_MARK } from './protocol.mjs';

/**
 * Plan O2: the continuation goes to the mail with resume_at (end of the turn + this), so the mail rings it also with the same
 * step. 10 s, not 60 s (operator 2026-11-17, P-079: "čakám (na pokračovanie)" and nothing happened for 2 min).
 */
export const CONTINUE_RESUME_MS = 10_000;
/** Default of `topics.continue_max` (plan O23): continuation wakes without progress; the one that reaches it is the last. */
export const CONTINUE_MAX = 3;

export const continueMax = (policy) => {
  const n = Number(policy?.topics?.continue_max);
  return Number.isInteger(n) && n > 0 ? n : CONTINUE_MAX;
};

const time = (v) => { const t = Date.parse(v || ''); return Number.isFinite(t) ? t : null; };

/**
 * The alarms of the thread (spec 13 budík) as inputs of turnAlarms: its timers (each its time), its background tasks and
 * schedules (a waker armed by a tool: its limit `until`, a recurring schedule without one TIMER_MAX_MS from now), the mail's
 * waits for the answers to its blockers (awaitedAnswers). Wakers already spent (their task ended) are left out by the caller.
 */
export function threadAlarms(state, mail, now = Date.now()) {
  const timers = threadTimers(state).map((t) => ({ at: t.at }));
  const started = time(state?.turn_started_at) || 0;
  const background = (state?.wakers || [])
    .filter((w) => w.recurring || (w.until && time(w.until) > now) || (time(w.at) || 0) >= started)
    .map((w) => ({ at: w.until || new Date(now + TIMER_MAX_MS).toISOString() }));
  const awaiting = awaitedAnswers(mail).map((a) => ({ id: a.id, wait_due_at: a.wait_due_at }));
  return { timers, background, awaiting };
}

/**
 * The facts of one held topic (10.2): `next` (items of Ďalší krok; none while the topic is paused, its end is an alarm),
 * `questions` and `tasks` (item counts, null when the handover lacks the section), `alarms` (turnAlarms over the thread's
 * alarms, the continuation at `turnEnd` when no timer or task runs). The thread's alarms belong to each topic it holds.
 * `itemsOnly` (topic main, P-045): only the items for the operator count; no next step, so no continuation, and a handover
 * without the sections has no item (main needs no handover).
 */
export function topicFacts(topic, alarmsIn = {}, { turnEnd = Date.now(), now = Date.now(), itemsOnly = false } = {}) {
  const handover = topic?.handover || '';
  const paused = topic?.state === 'paused';
  const next = paused || itemsOnly ? [] : handoverNextStep(handover) || [];
  const questions = handoverQuestions(handover) ?? (itemsOnly ? [] : null);
  const tasks = handoverTasks(handover) ?? (itemsOnly ? [] : null);
  const timers = [...(alarmsIn.timers || [])];
  if (paused && time(topic.paused_until) > now) timers.push({ at: topic.paused_until });
  const alarms = turnAlarms({ next, timers, background: alarmsIn.background || [], awaiting: alarmsIn.awaiting || [], turnEnd: new Date(turnEnd).toISOString() });
  return { next, questions: questions === null ? null : questions.length, questionItems: questions || [], tasks: tasks === null ? null : tasks.length, alarms };
}

/**
 * The line of an operator turn for a topic whose handover holds items for the operator (`topics`: the work topics the
 * thread holds), or null. Cause (operator 2026-11-25): a task stayed in the handover and in every reply after the operator
 * refused it and gave another way; the count check of Stop passes while the handover and the reply both still hold it.
 * Cause (operator 2026-11-28): a task "plug the device into port 2 and write me" stayed for 5 days and about 60 replies:
 * the operator did it without a message, the agent read that port several times and never compared it with the task.
 * So the line carries the text of the tasks and names the agent's own reading as a way an item leaves.
 */
export function operatorItemsLine(topics) {
  const open = topics.map((t) => ({ id: t.id, questions: (handoverQuestions(t.handover) || []).length, tasks: handoverTasks(t.handover) || [] })).filter((t) => t.questions + t.tasks.length > 0);
  if (!open.length) return null;
  const tasks = (t) => (t.tasks.length ? ` (${t.tasks.map((s) => `"${String(s).slice(0, 160)}"`).join(', ')})` : '');
  // Only with a task: a turn with questions alone keeps the short line (the line stays in the context of every operator turn).
  const own = open.some((t) => t.tasks.length) ? ` so does a task whose result you can read yourself (a device, a file, a service): compare it with what you read in this turn, read that state when your work reaches the system, and drop the task or its done part without the operator's report;` : '';
  return `${open.map((t) => `the handover of topic ${t.id} holds ${t.questions} open question(s) and ${t.tasks.length} task(s) for the operator${tasks(t)}`).join(', ')}: an item this message answers, reports done, refuses or replaces by another way leaves the handover in this turn (the handover block of the reply: questions: <the rest> / tasks: <the rest>; an empty value empties a section);${own} a task the operator refuses is not given again, do the work the way the message says (P-058)`;
}

/**
 * Fold of the items for the operator (operator 2026-11-28: in a long discussion the two blocks grew in every reply and
 * the answer got lost). The thread state `items_fold` holds the keys of the items the operator saw in full; an array
 * (also empty) means the fold is on. While it is on, a reply carries the line FOLD_LINE with the counts of the handover
 * instead of the blocks; an item whose key is not in the list is new and goes once in full under its heading, so a
 * question added under the fold is never hidden. An item whose text changes in the handover is new again.
 * Operator 2026-12-03: the fold is the default (policy `prompt.fold_default`): measured on 1 554 replies, the blocks were
 * in 67 % of them and took a third of the reply. A thread without the list starts with an empty one, so every item goes
 * once in full; "ukáž otázky" empties the list (all in full once more), it does not turn the fold off.
 */
export const foldDefault = (policy) => policy?.prompt?.fold_default !== false;
/** The keys the operator saw in this thread (the fold is on), or null (off: only with `fold_default` false). */
export const foldShown = (state, policy) => (Array.isArray(state?.items_fold) ? state.items_fold : foldDefault(policy) ? [] : null);
export const itemKey = (id, kind, text) => `${id}\u0000${kind}\u0000${String(text).trim()}`;
/** Keys of the items for the operator of the topics (questions `q`, tasks `t`). */
export const itemKeys = (topics) => topics.flatMap((t) => [...(handoverQuestions(t.handover) || []).map((s) => itemKey(t.id, 'q', s)), ...(handoverTasks(t.handover) || []).map((s) => itemKey(t.id, 't', s))]);
/** The fold of the thread over its topics: null when off, else the counts and the new items ({ questions, tasks, newQuestions, newTasks }). */
export function foldFacts(shown, topics) {
  if (!Array.isArray(shown)) return null;
  const seen = new Set(shown);
  const items = (read, kind) => topics.flatMap((t) => (read(t.handover) || []).map((s) => ({ text: String(s).trim(), fresh: !seen.has(itemKey(t.id, kind, s)) })));
  const q = items(handoverQuestions, 'q');
  const t = items(handoverTasks, 't');
  return { questions: q.length, tasks: t.length, newQuestions: q.filter((i) => i.fresh).map((i) => i.text), newTasks: t.filter((i) => i.fresh).map((i) => i.text) };
}
/** The line of every turn while the fold is on and the handover holds an item: the agent writes the folded form at once. */
export const foldTurnLine = (f) => (f && f.questions + f.tasks > 0
  ? `items for the operator are folded (P-061): only an item the operator did not see yet${f.newQuestions.length + f.newTasks.length ? ` (now ${f.newQuestions.length} question(s), ${f.newTasks.length} task(s))` : ''} goes in full, once, numbered under **Otázky na operátora:** or **Úlohy pre operátora:**; the items they saw are not repeated, the line "${FOLD_LINE(f.tasks, f.questions)}" (handover counts at the end of the turn) before the state line stands for them (no line when every item is in full)`
  : null);
export const FOLD_ON_LINE = 'the operator folds the items for the operator in this thread (until they ask to show them again): confirm it in one sentence';
// Operator 2026-12-06: after "unfold" a reply read the word as "more detail of the state" and the items stayed folded. The
// line is the whole task of the turn and names every item (`f`: foldFacts with nothing seen), so no second line is needed.
const shownItems = (mark, items) => (items.length ? `${mark} ${items.map((i, n) => `${n + 1}. "${String(i).slice(0, 200)}"`).join(' ')}` : null);
export const FOLD_SHOW_LINE = (f) => (f && f.questions + f.tasks > 0
  ? `the operator asks to see the items for the operator (the show command of the fold, P-061: no task, no question about the state, do not explain the word): this reply is every item of the handover in full, numbered under its heading (${[shownItems(QUESTIONS_MARK, f.newQuestions), shownItems(TASKS_MARK, f.newTasks)].filter(Boolean).join('; ')}), no line with counts, then the state line; after it they are folded again`
  : 'the operator asks to see the items for the operator (the show command of the fold, P-061) and the handover holds none: say so in one sentence');
export const FOLD_OFF_LINE = 'the operator unfolds the items for the operator: from this reply on write the full blocks **Otázky na operátora:** and **Úlohy pre operátora:** again, no line with counts';

/**
 * The end of the reply the facts give now, one line `save handover` prints (operator 2026-12-06: Stop refuses a reply whose
 * end does not match the facts and the agent writes it again; of 171 such turns of a week 120 saved the handover before
 * the reply, so the facts were known there). The same facts as Stop without the mail: the state is named only where the
 * mail cannot change it. `held`: the topics the thread holds, read after the write; `isMain` as in hooks/stop.mjs.
 */
export function replyEndLine(state, held, policy, { now = Date.now(), isMain = () => false } = {}) {
  const alarms = threadAlarms(state, null, now);
  const facts = held.map((t) => topicFacts(t, alarms, { turnEnd: now, now, itemsOnly: isMain(t) }));
  if (!facts.length || facts.some((f) => f.questions === null || f.tasks === null)) return null;
  const q = facts.reduce((n, f) => n + f.questions, 0);
  const t = facts.reduce((n, f) => n + f.tasks, 0);
  const fold = foldFacts(foldShown(state, policy), held);
  const quoted = (items) => items.map((i) => `"${String(i).slice(0, 60)}"`).join(', ');
  const block = (mark, items) => (items.length ? `${mark} with ${items.length} numbered item(s) in full (${quoted(items)})` : null);
  const parts = fold
    ? [block(QUESTIONS_MARK, fold.newQuestions), block(TASKS_MARK, fold.newTasks), q + t > 0 && fold.newQuestions.length + fold.newTasks.length < q + t ? `the line "${FOLD_LINE(t, q)}" for the items the operator saw (not repeated)` : null]
    : [q ? `${QUESTIONS_MARK} with the ${q} item(s) of the handover` : null, t ? `${TASKS_MARK} with the ${t} item(s) of the handover` : null];
  const waits = facts.some((f) => f.next.length) || alarms.timers.length || alarms.background.length;
  const stateText = summaryState(facts) === QUESTION ? '"**Stav:** otázka" (an open item for the operator, also while a timer or a background task runs)'
    : waits ? '"**Stav:** čakám (na <what>)" (a next step, a timer or a background task)'
      : '"**Stav:** hotovo" (čakám only while an answer to your blocking message is awaited)';
  return `the reply of this turn ends, by the facts now: ${[...parts.filter(Boolean), stateText].join('; then ')}; a later save, timer or background task of this turn changes it`;
}

/** The open questions of the held topics as one key: the operator saw them (their turn or a dialog) when it is unchanged. */
export const questionsKey = (facts) => facts.flatMap((f) => (f.facts.questionItems || []).map((q) => `${f.topic.id}\u0000${String(q).trim()}`)).sort().join('\u0001');

/** The `turn` fields of the facts (state and alarm time): turnFields with a missing section counted as none. */
export const factsFields = (facts) => turnFields({ next: facts.next, questions: facts.questions || 0, tasks: facts.tasks || 0, alarms: facts.alarms });

/**
 * Fingerprint of the commits of a topic: the heads of its branch `topic/<id>` and of its task branches `topic/<id>--*`
 * in its code copy (`copy` is relative to the project dir; '' without a copy). A changed fingerprint is progress (a
 * commit of the topic or of a task). `ctx`: { brainDir, projectDir }.
 */
export function branchHeads(ctx, topic) {
  if (!topic?.copy || !topic?.id) return '';
  const r = spawnSync('git', ['-C', path.resolve(ctx?.projectDir || ctx?.brainDir || '.', topic.copy), 'for-each-ref', '--format=%(refname:short) %(objectname)', `refs/heads/topic/${topic.id}`, `refs/heads/topic/${topic.id}--*`], { encoding: 'utf8', timeout: 5000 });
  return r.status === 0 ? r.stdout.split('\n').map((l) => l.trim()).filter(Boolean).sort().join(';') : '';
}

/** The items of Ďalší krok as one key: the count of a continuation keeps it, a changed step is progress. */
const stepKey = (topic) => (handoverNextStep(topic?.handover || '') || []).map((s) => String(s).trim()).join('\u0001');

/**
 * Progress of the topic since the last counted continuation (10.2): a commit of its branch or a task branch (fingerprint),
 * a progress event of this thread after the count (`progress_at`: a save of any type except the handover, a message
 * picked up, an operator prompt in the thread), a result recorded after it (`results`, also one the handover save took),
 * or a changed Ďalší krok while the topic is not stuck. A topic that works through an API of the domain commits nothing:
 * two batches of texts written to a shop in three wakes counted as no progress and the topic was marked stuck (a project
 * 2026-12-04). A handover saved with the same step stays no progress, and a stuck mark goes only by the other kinds.
 * False when nothing was counted.
 */
export function progressed(ctx, topic, state) {
  const c = topic?.turn?.continues;
  if (!c || typeof c !== 'object') return false;
  const at = time(c.at) || 0;
  if ((time(state?.progress_at) || 0) > at) return true;
  if (Object.values(topic.results || {}).some((r) => (time(r?.at) || 0) > at)) return true;
  if (typeof c.step === 'string' && !topic.turn.stuck?.length) { const now = stepKey(topic); if (now && now !== c.step) return true; }
  return branchHeads(ctx, topic) !== String(c.heads ?? '');
}

/** Records a progress event of this thread (save, pickup of a message, operator prompt): the next count starts from zero. */
export function markProgress(brainDir, thread, now = Date.now()) {
  if (!brainDir || !thread) return;
  patchThreadState(brainDir, thread, { progress_at: new Date(now).toISOString() });
}

/**
 * A continuation wake (`continue from handover`, no timer rang it): one more count for each held topic whose handover has
 * a next step, from zero after progress. The wake that reaches `max` is the last: its topic is stuck with every item of
 * Ďalší krok in the handover at this time. Returns { ops, counts: [{ id, n, stuck: items|null }] }; the caller writes the ops.
 */
export function countContinue(ctx, topics, state, { max = CONTINUE_MAX, now = Date.now() } = {}) {
  const ops = [];
  const counts = [];
  for (const t of topics) {
    const items = t?.state === 'paused' ? [] : handoverNextStep(t?.handover || '') || [];
    if (!items.length) continue;
    const c = t.turn?.continues;
    const fresh = !c || progressed(ctx, t, state);
    const n = (fresh ? 0 : Number(c.n) || 0) + 1;
    const stuck = n >= max ? items : fresh ? null : t.turn?.stuck ?? null;
    ops.push(fieldsOp(ctx.brainDir, t.id, { turn: { continues: { n, at: new Date(now).toISOString(), heads: branchHeads(ctx, t), step: stepKey(t) }, stuck } }));
    counts.push({ id: t.id, n, stuck: n >= max ? items : null });
  }
  return { ops, counts };
}

/** The line of the wake that reached the cap (10.2): the stuck steps go to Otvorené otázky and into Otázky na operátora. */
export const STUCK_LINE = (counts, max) => `stuck: ${counts.map((c) => `topic ${c.id} reached ${c.n} continuation wakes without progress (topics.continue_max ${max}); its next steps are marked stuck in .tema.json: ${c.stuck.map((s) => `"${String(s).slice(0, 120)}"`).join(', ')}`).join('; ')}. This is the last continuation wake: move every one of these steps into Otvorené otázky (save.mjs handover <topic> with the whole handover, the steps as --questions and no --next), ask them under **Otázky na operátora:**, and end with the state the facts give, usually "**Stav:** otázka" (spec 10.2)`;

/**
 * The fields the Stop hook writes for one held topic at the end of a released turn: the state and alarm time from the
 * facts; after progress the count and the stuck mark are cleared. Null when nothing changed (no write, no push: plan risk 4.7).
 */
export function turnUpdate(ctx, topic, facts, state) {
  const f = factsFields(facts);
  const turn = topic?.turn && typeof topic.turn === 'object' ? topic.turn : {};
  const patch = {};
  if (turn.state !== f.state) patch.state = f.state;
  if ((turn.alarm_at ?? null) !== f.alarm_at) patch.alarm_at = f.alarm_at;
  if ((turn.continues || turn.stuck) && progressed(ctx, topic, state)) { patch.continues = null; patch.stuck = null; }
  return Object.keys(patch).length ? patch : null;
}

/** The topic is stuck and nothing moved since: Stop closes the turn without its step (10.2, plan O2). */
export const stuckNow = (ctx, topic, state) => Array.isArray(topic?.turn?.stuck) && topic.turn.stuck.length > 0 && !progressed(ctx, topic, state);

/**
 * Spec 4.2.4: the lock of each topic in `ids` after a pull (syncAndCheckHolder of scripts/brain.mjs: sync once, then the
 * holder record of each). Returns { held: ids still held by this thread here, lost: [{ id, reason }] }.
 */
export function verifyLocks(ctx, ids) {
  const lost = [];
  let synced = false;
  for (const id of ids) {
    const rel = holderFileRel(ctx.brainDir, id);
    const err = synced ? checkHolder(ctx.brainDir, rel, ctx.thread) : syncAndCheckHolder(ctx.brainDir, rel, ctx.thread);
    synced = true;
    if (err) lost.push({ id, reason: err });
  }
  return { held: ids.filter((id) => !lost.some((l) => l.id === id)), lost };
}

/** Spec 4.2.4: a thread that lost the lock writes nothing into the topic and says so in its reply. */
export const LOCK_LOST_LINE = (lost) => `lock lost: ${lost.map((l) => `topic ${l.id} (${l.reason})`).join('; ')}: this thread no longer holds it, so nothing of it is written (no save, no handover, no state); say so in your reply and do not continue its work (spec 4.2.4)`;
