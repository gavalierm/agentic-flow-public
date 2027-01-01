// The end of a turn and the continuation of a topic (flow v2 spec 10.2, 10.3, 4.2.4): the facts of each held topic (its
// handover: Ďalší krok, Otvorené otázky, Úlohy pre operátora; the alarms of the thread), the `turn` fields the Stop hook
// writes into `.tema.json`, the count of continuation wakes without progress with its cap (`topics.continue_max`) and the
// stuck mark, and the lock check after the pull (save, the state written at the end of a turn and a wake check it first).
// The reply text is never read here; the hook checks the reply's state line against these facts.
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { readThreadState, patchThreadState } from './config.mjs';
import { handoverNextStep, handoverQuestions, handoverTasks, QUESTIONS_SECTION } from './brain-checks.mjs';
import { dataPath, layoutOf } from './layout.mjs';
import { fileLink, localTime } from './util.mjs';
import { turnAlarms, turnFields, summaryState, QUESTION, WAITING } from './topic-state.mjs';
import { fieldsOp, holderFileRel } from './topic-files.mjs';
import { syncAndCheckHolder, checkHolder } from './brain.mjs';
import { waitTimers, awaitedAnswers, isSchedule, TIMER_MAX_MS } from './waker.mjs';
import { QUESTIONS_MARK, TASKS_MARK } from './protocol.mjs';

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
  const timers = waitTimers(state).map((t) => ({ at: t.at, what: `the timer of ${localTime(t.at)}${t.then ? ` ("${String(t.then).slice(0, 100)}")` : ''}` }));
  const started = time(state?.turn_started_at) || 0;
  const background = (state?.wakers || [])
    .filter((w) => w.recurring || (w.until && time(w.until) > now) || (time(w.at) || 0) >= started)
    .map((w) => ({
      at: w.until || new Date(now + TIMER_MAX_MS).toISOString(),
      ...(isSchedule(w) ? { schedule: true } : {}),
      what: isSchedule(w) ? `the scheduled task "${w.title || w.id}"${w.until ? ` of ${localTime(w.until)}` : ' (recurring)'}` : `a ${w.kind === 'agent' ? 'worker' : 'task'} in the background since ${localTime(w.at)}`,
    }));
  const awaiting = awaitedAnswers(mail).map((a) => ({ id: a.id, wait_due_at: a.wait_due_at }));
  return { timers, background, awaiting };
}

/**
 * The alarms without the schedules: what a thread without work of its own (topic main, no held topic) waits for. A schedule
 * runs by itself, so there it is no wait: two reminders of 7 and 16 January ended every reply of a main thread with "čakám"
 * for days, timer.mjs showed none, the agent named old waits instead and the operator asked what it waits for (2027-01-01,
 * report-611e238c). In a work topic it stays one: the topic has its next part then and must not close before it.
 */
export const withoutSchedules = (alarms) => ({ ...alarms, background: (alarms.background || []).filter((b) => !b.schedule) });

/**
 * The facts of one held topic (10.2): `next` (items of Ďalší krok; none while the topic is paused, its end is an alarm),
 * `questions` and `tasks` (item counts, null when the handover lacks the section), `alarms` (turnAlarms over the thread's
 * alarms, the continuation at `turnEnd` when no timer or task runs). The thread's alarms belong to each topic it holds.
 * `itemsOnly` (topic main, P-045): only the items for the operator count; no next step, so no continuation, no schedule as a wait, and a handover
 * without the sections has no item (main needs no handover).
 */
export function topicFacts(topic, threadAlarmsIn = {}, { turnEnd = Date.now(), now = Date.now(), itemsOnly = false } = {}) {
  const alarmsIn = itemsOnly ? withoutSchedules(threadAlarmsIn) : threadAlarmsIn;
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
 * The line of the reply that names the items for the operator (operator 2026-12-11: "otázky 7 (file)"): they live in the
 * handover, the reply gives their counts and a link to the section Otvorené otázky and repeats none of them; only an item
 * added in this turn goes in full. Nothing checks the line: each Stop block on the items cost one more round (fold and
 * count blocks, 4.9 to 12.8 % of replies). `topics`: the held topics; null when they hold no item.
 */
export function itemsLine(brainDir, topics) {
  const parts = topics.map((t) => {
    const q = (handoverQuestions(t.handover) || []).length;
    const k = (handoverTasks(t.handover) || []).length;
    if (!q && !k) return null;
    const at = String(t.handover || '').split('\n').findIndex((l) => l.trim() === QUESTIONS_SECTION) + 1;
    const file = dataPath(brainDir, 'topics', t.id, layoutOf(brainDir).handover);
    return `Otázky: ${q}, Úlohy: ${k} (${fileLink(`handover ${t.id}`, file, at)})`;
  }).filter(Boolean);
  return parts.length ? parts.join('; ') : null;
}

const REPEATED_QUESTIONS = 3;
/**
 * The open questions a reply repeats in full: those of a turn the operator did not start (operator 2026-12-28: "otvorene
 * body/otazky sa stracaju … lebo ti chopi posta"). Its reply pushes the earlier one out of their sight: of 46 such turns of
 * a week that followed an open question 14 ended without its text. In the operator's own turn (`own`: they wrote in it;
 * the notice of a finished background task is none) the line is enough (2026-12-11).
 */
export const repeatedQuestions = (topics, own) => (own ? [] : topics.flatMap((t) => handoverQuestions(t.handover) || []).slice(0, REPEATED_QUESTIONS));

/** The items of the reply, the same in the line of every turn and in the line `save handover` prints. `repeat`: repeatedQuestions. */
export const ITEMS_FORM = (line, repeat = []) => repeat.length
  ? `the operator did not start this turn and its reply pushes the earlier one out of their sight: write ${repeat.length === 1 ? 'this open question' : 'these open questions'} of the handover again, in full, numbered under ${QUESTIONS_MARK}, so that each is understood without the history (what it is about, why it is asked, your recommendation), never "see above": ${repeat.map((q, i) => `${i + 1}. ${String(q).trim().slice(0, 700)}`).join(' ')} One the work of this turn answered leaves the handover instead. A new item goes there in full too; the line "${line}" before the state line names the rest (the counts at the end of the turn)`
  : `an item for the operator you add in this turn goes in full, numbered under ${QUESTIONS_MARK} or ${TASKS_MARK}; a reply that ends "**Stav:** otázka" also writes the item it waits on, word for word from the handover (the operator answers what the reply shows, not the link); the other items of the handover are not repeated, the line "${line}" before the state line names them (the counts at the end of the turn)`;

/**
 * The end of the reply the facts give now, one line `save handover` prints (operator 2026-12-06: Stop refuses a reply whose
 * end does not match the facts and the agent writes it again; of 171 such turns of a week 120 saved the handover before
 * the reply, so the facts were known there). The same facts as Stop without the mail: the state is named only where the
 * mail cannot change it. `held`: the topics the thread holds, read after the write; `isMain` as in hooks/stop.mjs.
 */
export function replyEndLine(state, held, { now = Date.now(), isMain = () => false, brainDir } = {}) {
  const alarms = threadAlarms(state, null, now);
  const facts = held.map((t) => topicFacts(t, alarms, { turnEnd: now, now, itemsOnly: isMain(t) }));
  if (!facts.length || facts.some((f) => f.questions === null || f.tasks === null)) return null;
  const line = brainDir ? itemsLine(brainDir, held) : null;
  const parts = [line ? ITEMS_FORM(line, repeatedQuestions(held, !state?.turn_started_at || state.turn_own === true)) : null];
  const stateNow = summaryState(facts);
  // The line names what the state stands on, so the reply names that and nothing it remembers (report-611e238c).
  const waits = [...facts.flatMap((f) => f.next.slice(0, 1).map((s) => `the next step "${String(s).trim().slice(0, 100)}"`)), ...[...alarms.timers, ...(held.every(isMain) ? withoutSchedules(alarms) : alarms).background].map((a) => a.what)].slice(0, 4);
  const stateText = stateNow === QUESTION ? '"**Stav:** otázka" (an open item for the operator, also while a timer or a background task runs)'
    : stateNow === WAITING ? `"**Stav:** čakám (na <what>)", <what> is ${waits.join(', ') || 'the end of the pause'}, in words and nothing else`
      : '"**Stav:** hotovo" (čakám only while an answer to your blocking message is awaited)';
  return `the reply of this turn ends, by the facts now: ${[...parts.filter(Boolean), stateText].join('; then ')}; a later save, timer or background task of this turn changes it`;
}


/** The `turn` fields of the facts (state and alarm time): turnFields with a missing section counted as none. */
export const factsFields = (facts) => turnFields({ next: facts.next, questions: facts.questions || 0, tasks: facts.tasks || 0, alarms: facts.alarms });

/**
 * Fingerprint of the commits of a topic: the heads of its branch `topic/<id>` and of its task branches `topic/<id>--*`
 * in its code copy (`copy` is relative to the project dir; '' without a copy). A changed fingerprint is progress (a
 * commit of the topic or of a task). `ctx`: { brainDir, projectDir }.
 */
export function branchHeads(ctx, topic) {
  if (!topic?.copy || !topic?.id) return '';
  const r = spawnSync('git', ['-C', path.resolve(ctx?.projectDir || ctx?.brainDir || '.', topic.copy), 'for-each-ref', '--format=%(refname:short) %(objectname)', `refs/heads/topic/${topic.id}`, `refs/heads/topic/${topic.id}--*`], { windowsHide: true, encoding: 'utf8', timeout: 5000 });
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
