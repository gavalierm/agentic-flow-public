// keep: core
// Compaction (P-026). Operator 2026-11-16: "handover by mal byť kvalitnejší pred kompakciou". Three steps, all code:
// 1. before the auto-compact window fills, the main thread is told once to save the handover while it still has the whole
//    context (post-tool-use, `compactNudge`);
// 2. the PreCompact hook gives the summary its instructions: a state, not a history, operator messages verbatim, exact
//    identifiers, and what changed after the last handover (`compactInstructions`);
// 3. after compaction the start says how old the handover is, so a stale one does not overrule a newer summary
//    (boot.mjs, `handoverAgeLine`).
import fs from 'node:fs';
import path from 'node:path';
import { topicDir } from './topic.mjs';
import { layoutOf } from './layout.mjs';
import { transcriptTail } from './bypass.mjs';
import { readThreadState, patchThreadState, threadStateFile } from './config.mjs';
import { toPosix } from './util.mjs';

export const NUDGE_RATIO = 0.8;
/** The large context window (1M): a context over the policy window runs on it, auto-compaction did not come at the policy
 * window (a project 2026-11-18: "~223k of 200k", later 468k, the line repeated for tens of turns). The hook input of
 * Claude Code 2.1.345+ names the model window (`context_window.context_window_size`); this value is the fallback. */
export const LARGE_WINDOW = 1_000_000;
// PostToolUse reads the tail at every tool call until the nudge: 1 MB, not the 2 MB of the turn readers (P-079).
const TAIL_BYTES = 1024 * 1024;

/** The auto-compact window of the policy (P-026): the adapters write it into the settings of the harness. */
export function policyWindow(policy) {
  return policy?.compaction?.auto_compact_window_tokens ?? 200000;
}

/**
 * The window this session really runs with. The program that starts Claude Code can set its own over the project
 * settings (T3 Code: the provider option autoCompactWindow, passed with --settings and the env below): with 500000 there
 * 24 of 27 auto-compactions came at ~467k, the nudge for the policy window came at 160k, ~300k tokens before the
 * compaction, and 40 % of the calls ran over the policy window (166 sessions, 2026-11-28). The env counts, then the policy.
 * `context_window.context_window_size` of the hook input is not this window: it is the model window (1000000 with the env
 * 300000, 150000 or unset; Claude Code 2.1.345, 2026-12-11, report-ed8208e3), so it serves only `compactNudge({ large })`.
 */
export function sessionWindow(policy, env = process.env) {
  const real = Number(env.CLAUDE_CODE_AUTO_COMPACT_WINDOW);
  return real > 0 ? real : policyWindow(policy);
}

/** The summary as a state (Claude Code PreCompact stdout, Codex compact_prompt). No line limit: a terse summary lost the work. */
export const COMPACT_PROMPT = [
  'Zhrň kontext ako stav práce, nie ako históriu rozhovoru (P-026). Nový kontext bude pokračovať iba z tohto zhrnutia a z handoveru témy, ktorý vloží štart. Časti v tomto poradí:',
  '1. Zadanie: požiadavka operátora a každý jeho trvalý pokyn, ktorý ešte platí (napr. „odteraz…“, „už sa nepýtaj…“), doslova v úvodzovkách, s témou (ID), ak existuje.',
  '2. Správy operátora: každá správa operátora doslova; posledné správy a tie, na ktoré ešte nebola odpoveď, celé; neodpovedané označ.',
  '3. Hotové: overené výsledky s faktmi, ktoré ich overia (commit, tag, verzia, cesta, počet testov, URL, ID správy); zámery nie.',
  '4. Rozpracované: čo bežalo v okamihu kompakcie a presne kde to stojí (posledný príkaz a jeho výsledok, čo z kroku zostáva).',
  '5. Ďalší krok: konkrétne kroky, ktoré sa dajú vykonať bez operátora, v poradí.',
  '6. Otvorené otázky a úlohy pre operátora; čakajúca pošta a úlohy na pozadí (ID).',
  '7. Súbory: cesty, ktoré sa pri pokračovaní čítajú, s funkciou alebo riadkom, kde treba.',
  '8. Chyby a poučenia tejto session, ktoré menia ďalší postup (čo zlyhalo a ako sa to opravilo).',
  'Identifikátory (cesty, hashe, ID, príkazy, verzie) píš presne, neparafrázuj ich. Pravidlá workflow nezhrňuj, načíta ich štart.',
].join('\n');

/** Modification time of the handover of a topic (ISO) or null. */
export function handoverSavedAt(brainDir, id) {
  try { return fs.statSync(path.join(topicDir(brainDir, id), layoutOf(brainDir).handover)).mtime.toISOString(); } catch { return null; }
}

const minutesAgo = (iso, now) => Math.max(0, Math.round((now - Date.parse(iso)) / 60000));

/** PreCompact stdout: the prompt plus the held topic and how old its handover is (`held`: [{ id }], first one counts). */
export function compactInstructions({ held = [], brainDir = null, now = Date.now() } = {}) {
  const lines = [COMPACT_PROMPT];
  const topic = held[0];
  if (topic && brainDir) {
    const at = handoverSavedAt(brainDir, topic.id);
    lines.push(at
      ? `Téma ${topic.id}: jej handover je uložený ${at} (pred ${minutesAgo(at, now)} min). V časti Rozpracované vymenuj, čo sa po tomto čase zmenilo, aby sa handover dal hneď aktualizovať.`
      : `Téma ${topic.id} nemá uložený handover: zhrnutie je jediný podklad, píš ho úplne.`);
  }
  return lines.join('\n');
}

/**
 * Tokens of the main conversation now: input, cache read, cache creation and output of the last assistant response in
 * the transcript tail (as Claude Code counts `context_tokens`). Null when unknown.
 * A response with a server tool call (the advisor) holds several requests of the main model and its usage is their sum
 * (measured 2026-11-22: 77.9k for a context of 39k): the last request of the main model (`usage.iterations`) is the context.
 */
export function contextTokens(transcriptPath) {
  const text = transcriptTail(transcriptPath, TAIL_BYTES);
  if (!text) return null;
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const l = lines[i];
    if (!l.includes('"usage"') || !l.includes('"assistant"')) continue;
    let d;
    try { d = JSON.parse(l); } catch { continue; }
    if (d.type !== 'assistant' || d.isSidechain) continue;
    const whole = d.message?.usage;
    if (!whole) continue;
    const u = (Array.isArray(whole.iterations) ? whole.iterations : []).findLast((it) => it?.type === 'message') || whole;
    return (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0);
  }
  return null;
}

/**
 * Once per context (thread state `compact_nudged`, cleared at every session start): at NUDGE_RATIO of the auto-compact
 * window the main thread that holds a topic saves its handover now. Returns { line, patch } or null.
 */
export function compactNudge({ tokens, window, large, state = {}, held = [], ratio = NUDGE_RATIO }) {
  if (!tokens || !window || state.compact_nudged || !held.length) return null;
  if (tokens > window) window = Math.max(window, Number(large) || LARGE_WINDOW);
  if (tokens < window * ratio) return null;
  const id = held[0].id;
  const k = (n) => `${Math.round(n / 1000)}k`;
  return {
    line: `context: ~${k(tokens)} of ${k(window)} tokens, auto-compaction comes at ${k(window)}: save the handover of topic ${id} now, while the whole context is here (save.mjs handover ${id} with all six sections: the task verbatim with the operator's standing instructions, Hotové with the facts that verify it, the exact Ďalší krok); then go on with the work (P-026)`,
    patch: { compact_nudged: true },
  };
}

// Operator messages across a compaction (operator 2026-11-28: a detail that is important and did not reach the handover
// must not be lost). Measured on 68 compactions of 14 days: the summary held 80 % of 782 operator messages word for word,
// 55 % of the ones over 200 chars. So the messages do not depend on the summary: the prompt hook keeps them in the thread
// state, and the first hook after a compaction puts into the context the ones the summary does not hold word for word.
/** Chars of operator messages the thread state keeps for one context (the oldest fall off). */
export const OPERATOR_LOG_CHARS = 40000;
/** Chars of one operator message the thread state keeps (operator_log, operator_prompts, topic_prompt). */
export const PROMPT_MAX = 20000;
/** Chars of one line of kept messages: under the 10 000 chars the harness keeps of one hook output. */
export const KEPT_CHARS = 8000;

/** State patch: the operator's message joins `operator_log` ([{ at, text }]). */
export function operatorLog(cur, text, at) {
  const log = [...(Array.isArray(cur?.operator_log) ? cur.operator_log : []), { at, text: String(text).slice(0, PROMPT_MAX) }];
  let size = log.reduce((n, m) => n + m.text.length, 0);
  while (log.length > 1 && size > OPERATOR_LOG_CHARS) size -= log.shift().text.length;
  return { operator_log: log };
}

const flat = (s) => String(s).replace(/\s+/g, ' ').trim().toLowerCase();

/** The text of the last compaction summary in the transcript tail written at or after `since` (ISO), or null. */
export function compactSummary(transcriptPath, since = null) {
  const lines = (transcriptTail(transcriptPath, TAIL_BYTES) || '').split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (!lines[i].includes('"isCompactSummary"')) continue;
    let d;
    try { d = JSON.parse(lines[i]); } catch { continue; }
    if (!d.isCompactSummary || (since && d.timestamp && d.timestamp < since)) continue;
    const c = d.message?.content;
    return typeof c === 'string' ? c : Array.isArray(c) ? c.map((x) => x?.text || '').join('\n') : '';
  }
  return null;
}

/**
 * After a compaction (thread state `compact_keep_pending`, set by PreCompact): the operator messages of the compacted
 * context that the summary does not hold word for word, verbatim, oldest first. Returns { line, patch } once the summary
 * is in the transcript (line null when it holds every message), null while it is not there yet. The messages over
 * KEPT_CHARS stay in the thread state (`operator_kept`) and the line names the file.
 */
export function keptMessages({ state = {}, transcriptPath, stateFile = null }) {
  if (!state.compact_keep_pending) return null;
  const summary = compactSummary(transcriptPath, state.compacted_at || null);
  if (summary === null) return null;
  const log = Array.isArray(state.operator_log) ? state.operator_log : [];
  const before = log.filter((m) => !state.compacted_at || m.at <= state.compacted_at);
  const text = flat(summary);
  const lost = before.filter((m) => flat(m.text) && !text.includes(flat(m.text)));
  const patch = { compact_keep_pending: false, operator_log: log.filter((m) => !before.includes(m)), operator_kept: null };
  if (!lost.length) return { line: null, patch };
  const shown = [];
  let size = 0;
  for (const m of [...lost].reverse()) {
    if (shown.length && size + m.text.length > KEPT_CHARS) break;
    shown.unshift(m); size += m.text.length;
  }
  const rest = lost.length - shown.length;
  const head = `compaction: the summary does not hold ${lost.length} of ${before.length} operator message(s) of the compacted context word for word; ${rest ? `the newest ${shown.length} follow` : 'they follow'} verbatim, oldest first${rest ? `; the ${rest} older one(s) are in ${stateFile || 'the thread state'} under operator_kept` : ''}:`;
  return { line: [head, ...shown.map((m) => `[operator ${m.at}] ${m.text}`)].join('\n'), patch: rest ? { ...patch, operator_kept: lost.slice(0, rest) } : patch };
}

/**
 * The line of keptMessages for a hook of the main thread (PostToolUse and UserPromptSubmit: the first one after the
 * compaction gives it, so a turn that starts right after an idle compaction has the messages at once). Null otherwise.
 * `state`: the thread state the caller has already read (PostToolUse runs at every tool call, P-079).
 */
export function keptLine(ctx, input, state = null) {
  if (input.agent_id || input.agent_type || !ctx.brainDir || !ctx.thread) return null;
  state ||= readThreadState(ctx.brainDir, ctx.thread);
  if (!state.compact_keep_pending) return null;
  const r = keptMessages({ state, transcriptPath: input.transcript_path, stateFile: toPosix(threadStateFile(ctx.brainDir, ctx.thread)) });
  if (!r) return null;
  patchThreadState(ctx.brainDir, ctx.thread, r.patch);
  return r.line;
}

/** After a compaction: the age of the handover against the compaction, so the newer of the two counts (P-026). */
export function handoverAgeLine(brainDir, id, compactedAt, now = Date.now()) {
  const at = handoverSavedAt(brainDir, id);
  if (!at) return null;
  const before = compactedAt ? Math.round((Date.parse(compactedAt) - Date.parse(at)) / 60000) : minutesAgo(at, now);
  if (before < 5) return `Handover témy ${id} je uložený ${at}, tesne pred kompakciou: platí.`;
  return `Handover témy ${id} je uložený ${at}, ${before} min pred kompakciou: zadanie a otázky z neho platia, ale kde zhrnutie opisuje novší stav (Hotové, Rozpracované, Ďalší krok), platí zhrnutie; handover podľa neho hneď aktualizuj (save.mjs handover ${id}).`;
}
