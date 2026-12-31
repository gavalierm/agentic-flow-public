// P-061, spec 10: the reply protocol. The end of a turn is declared in a fixed skeleton, the result text above it is free:
// the last line of the final reply is `**Stav:** hotovo|otázka|čakám (na <čo>)`; what waits on the operator is a numbered
// list under `**Otázky na operátora:**` (decisions, confirmations) or `**Úlohy pre operátora:**` (steps only the operator
// does). The reply needs no `**Handover:**` section (operator 2026-11-18: the next step is the handover file); an old one
// before the state line is still parsed, so it is no part of the answer. Code reads only this skeleton and checks the
// declared state against facts (handover, alarms; spec 10.3); the text of the result is never read (spec 10.4: a sentence
// is no step, the step is only the handover's Ďalší krok).
import { isNoItem } from './brain-checks.mjs';
import { PHONE_INTL, PHONE_HOME } from './secrets.mjs';

export const STATES = ['hotovo', 'otázka', 'čakám'];

const ASCII = { hotovo: 'hotovo', otazka: 'otázka', cakam: 'čakám' };

export const STATE_LINE = '**Stav:** hotovo | otázka | čakám (na <čo>)';
export const WAIT_LINE = '**Stav:** čakám (na <čo>)';
/** The end of a reply in the protocol (D-0040), quoted in hook messages. */
export const PROTOCOL_EXAMPLE = '"**Otázky na operátora:**\\n1. <otázka>\\n\\n**Stav:** otázka"';

/** What a `čakám` state line waits for: "(na pracovníka)" or "na pracovníka" -> "na pracovníka"; null without letters. */
function waitTarget(rest) {
  const t = rest.replace(/^\((.*)\)$/s, '$1').replace(/^[\s,:–-]+/, '').trim();
  return /\p{L}{2,}/u.test(t) ? t : null;
}

export const QUESTIONS_MARK = '**Otázky na operátora:**';
export const TASKS_MARK = '**Úlohy pre operátora:**';
const QUESTIONS_BLOCK = /(^|\n)[ \t]*[*_]*(?:Otázky|Otazky|Otázka|Otazka)[ \t]+na[ \t]+(?:operátora|operatora)[*_]*[ \t]*:[*_]*[ \t]*/iu;
const TASKS_BLOCK = /(^|\n)[ \t]*[*_]*(?:Úlohy|Ulohy|Úloha|Uloha)[ \t]+pre[ \t]+(?:operátora|operatora)[*_]*[ \t]*:[*_]*[ \t]*/iu;
// The single heading before the split (P-061 until 2026-11-11); "Pre teba" is the marker before v0.9.43. Both still parse.
const LEGACY_BLOCK = /(^|\n)[ \t]*[*_]*(?:Operátor|Operator|Pre teba)[*_]*[ \t]*:[*_]*[ \t]*/iu;
const ITEM = /^[ \t]*(?:[-*+][ \t]+(?:\[[ xX]?\][ \t]*)?|\d+[.)][ \t]+|\[[ xX]?\][ \t]*)(.*)$/;
const NUMBERED = /^[ \t]*\d+[.)][ \t]+/;

/** The items of a heading block: inline text after the marker and the list lines under it, up to an empty line.
 * `flags.unnumbered`: an item is not a numbered line (`- [ ] …`, `- …` or text after the heading; D-0040). */
function blockItems(body, re, flags = {}) {
  const m = re.exec(body);
  if (!m) return null;
  const rest = body.slice(m.index + m[0].length).split('\n');
  const items = [];
  let unnumbered = false;
  const first = rest[0].replace(/[*_]+$/, '').trim();
  if (first) {
    if (!NUMBERED.test(first) && !isNoItem(first)) unnumbered = true;
    items.push(first.replace(ITEM, '$1').trim());
  }
  let base = null;
  for (const line of rest.slice(1)) {
    if (!line.trim()) { if (items.length) break; continue; }
    const it = ITEM.exec(line);
    if (!it) break;
    const indent = /^[ \t]*/.exec(line)[0].length;
    // A sub-list under an item (a deeper indent) is part of that item: it was an unnumbered item of its own, the reply was
    // refused for the old form and its lines were saved as separate questions (12 of 31 old form blocks, 2026-12-14 to 20).
    if (base !== null && indent > base && items.length) {
      const sub = it[1].trim();
      if (sub) items[items.length - 1] += `${/[:?]$/.test(items[items.length - 1]) ? ' ' : '; '}${sub}`;
      continue;
    }
    if (base === null) base = indent;
    if (!NUMBERED.test(line)) unnumbered = true;
    if (it[1].trim()) items.push(it[1].trim());
  }
  const out = items.filter((i) => !isNoItem(i));
  if (unnumbered && out.length) flags.unnumbered = true;
  return out;
}

// The old handover section (D-0040, no longer asked for): the heading `**Handover:**` (or the line `Handover: <téma> – <krok>`)
// with list lines under it up to the state line. Parsed only so it is no part of the answer body.
const HANDOVER_HEAD = /^[ \t>]*[*_]*handover[*_]*[ \t]*:[*_]*[ \t]*(.*)$/i;
const HANDOVER_NEW_HEAD = /^[ \t>]*\*\*handover:\*\*[ \t]*(.*)$/i;
const ARROW = /^[`*_]*([^\s`*_→]+)[`*_]*[ \t]*(?:→|->)[ \t]*(\S.*)$/;
/** The handover section among the lines before the state line ({ none, items: [{ topic, next }], unnumbered, old, text })
 * and the index of its heading; null (start = end) when no heading or a line after it is no list item. */
function handoverSection(before) {
  let i = before.length - 1;
  while (i >= 0 && !HANDOVER_HEAD.test(before[i])) i--;
  if (i < 0) return { section: null, start: before.length };
  const neu = HANDOVER_NEW_HEAD.exec(before[i]);
  const inline = (neu ? neu[1] : HANDOVER_HEAD.exec(before[i])[1]).replace(/[*_`]/g, '').trim();
  const sec = { none: false, items: [], unnumbered: false, old: !neu, text: before[i].replace(/[*_`>]/g, '').replace(/\s+/g, ' ').trim() };
  if (neu && /^(?:žiadny|ziadny|-|–|—)(?![\p{L}\p{N}])/iu.test(inline)) sec.none = true;
  else if (inline) sec.old = true;
  for (const line of before.slice(i + 1)) {
    if (!line.trim()) continue;
    const it = ITEM.exec(line);
    if (!it) return { section: null, start: before.length };
    if (!NUMBERED.test(line)) sec.unnumbered = true;
    const a = ARROW.exec(it[1].trim());
    sec.items.push(a ? { topic: a[1], next: a[2].trim() } : { topic: null, next: null, text: it[1].trim() });
  }
  return { section: sec, start: i };
}

// The handover of a turn rides in the final reply as an HTML comment (operator 2026-12-06: one model call ends the turn,
// not `save.mjs handover` and then the reply; T3 does not show the comment). The Stop hook writes it with the code of
// `save.mjs handover` (scripts/handover-write.mjs) before it checks the reply against the facts. The exact form (P-011):
//   <!-- handover <topic>
//   done: <a>; <b>
//   next: <action>      ("next:" without text: no next step; a key left out keeps its section)
//   -->
// The hook is only a safety net (operator 2026-12-13: "hook je len poistka, nechceme by hook zastavoval a robil re-fire
// agenta pre jeho zly zapis"; 22 blocks of 8 days re-ran the agent for its block): a section name is read as its key
// ("Hotové:" 4 times), a topic in brackets as the topic (the `[<topic>]` of skill save), a line without a key after a key
// as the next line of its value, a key given twice as one list; a line it cannot place is left out with a note the next
// turn shows. It never refuses the block.
export const HANDOVER_BLOCK_KEYS = ['task', 'done', 'done-replace', 'next', 'files', 'questions', 'tasks'];
export const HANDOVER_BLOCK_EXAMPLE = '<!-- handover <topic>\ndone: <a>; <b>\nnext: <action>\n-->';
const HANDOVER_BLOCK = /<!--[ \t]*handover\b([\s\S]*?)-->/gi;
const BLOCK_FIELD = /^(\p{L}[\p{L} _-]*?)[ \t]*:[ \t]*(.*)$/u;
const BLOCK_TOPIC = /^[ \t]*[[<(]?([A-Za-z0-9][\w.-]*)[\]>)]?(?=[ \t]|$)[ \t]*(.*)$/;
const bare = (k) => k.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[\s_]+/g, ' ').trim();
const KEY_OF = new Map([
  ...HANDOVER_BLOCK_KEYS.map((k) => [k, k]),
  ['zadanie', 'task'], ['hotove', 'done'], ['dalsi krok', 'next'], ['subory', 'files'],
  ['otvorene otazky', 'questions'], ['otazky', 'questions'], ['otazky na operatora', 'questions'],
  ['ulohy pre operatora', 'tasks'], ['ulohy', 'tasks'], ['done replace', 'done-replace'],
]);
/** The handover blocks of a reply outside code (fences and inline): [{ topic, fields, notes, start, end }]. */
export function handoverBlocks(text) {
  if (typeof text !== 'string' || !text.includes('<!--')) return [];
  // Fences masked with spaces of the same length, so the indexes stay those of the text.
  const masked = text.replace(/```[\s\S]*?```|`[^`\n]*`/g, (f) => ' '.repeat(f.length));
  const out = [];
  for (const m of masked.matchAll(HANDOVER_BLOCK)) {
    const lines = m[1].split('\n');
    const fields = {};
    const notes = [];
    // The topic: the first word after "handover" (fields may follow it on that line), or a line of one word before the first key.
    const keyOf = (line) => { const f = BLOCK_FIELD.exec(line); return f ? KEY_OF.get(bare(f[1])) : null; };
    const first = keyOf(lines[0].trim()) ? null : BLOCK_TOPIC.exec(lines[0]);
    let topic = first ? first[1] : null;
    if (first) lines[0] = first[2];
    let last = null;
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      const f = BLOCK_FIELD.exec(line);
      const key = keyOf(line);
      const alone = !f && !last && !topic ? BLOCK_TOPIC.exec(line) : null;
      if (alone && !alone[2]) topic = alone[1];
      else if (key) { fields[key] = fields[key] ? `${fields[key]}\n${f[2].trim()}` : f[2].trim(); last = key; }
      else if (!f && last) fields[last] = fields[last] ? `${fields[last]}\n${line}` : line;
      else notes.push(f ? `unknown key "${f[1]}" (keys: ${HANDOVER_BLOCK_KEYS.join(', ')}), its line left out` : `line "${line.slice(0, 80)}" is no "<key>: <value>", left out`);
    }
    // done adds to Hotové and done-replace rewrites it: both given, the rewrite takes the items of both.
    if ('done' in fields && 'done-replace' in fields) { fields['done-replace'] = [fields['done-replace'], fields.done].filter(Boolean).join('\n'); delete fields.done; }
    if (!Object.keys(fields).length && !notes.length) notes.push('no key (done, next, ...)');
    out.push({ topic, fields, notes, start: m.index, end: m.index + m[0].length });
  }
  return out;
}

/**
 * The declared state of a reply ('hotovo' | 'otázka' | 'čakám') or null; `questions` and `tasks`, the items under
 * **Otázky na operátora:** and **Úlohy pre operátora:** (null without the heading); `operator`, all of them together
 * (plus the items of the old **Operátor:** heading, `legacyOperator: true`; null without any heading); `emptySection`,
 * the heading that has no item or null; `question`, the first question (else the first task) item, up to its question
 * mark when it has one, or null; for `čakám`
 * what it waits for (`waitFor`, null when the line does not say it). Only `čakám` may carry text after the word; other text
 * after it is `oldForm` 'remark', and a bold state line above more text (outside code) is read with `oldForm` 'last': the
 * state is known, so the form is a note to the next turn, not a block (operator 2026-12-21, Dashboard). `handover`:
 * an old Handover section before the state line, else null (tolerated, never required); `onlyProtocol`: nothing but the
 * state line (and such a section) in the reply; `handoverBlocks`: the hidden handover blocks (handoverBlocks), read out of
 * the text first.
 * `headTopic`: the topic of a first line `<projekt> / <téma>`, or null.
 */
const BOLD_STATE = /^[>\s]*\*\*stav:\*\*/i;
/** { state, rest } of a state line with a known state word, else null. */
function stateOf(line) {
  const m = /^stav\s*:\s*([^\s.(]+)\s*(.*?)\s*\.?$/i.exec(line.replace(/[*_`>]/g, '').trim());
  if (!m) return null;
  const word = m[1].toLowerCase();
  const state = STATES.includes(word) ? word : ASCII[word.normalize('NFD').replace(/[̀-ͯ]/g, '')] || null;
  return state ? { state, rest: m[2] } : null;
}

export function parseReply(text) {
  const out = { state: null, handover: null, oldForm: [], onlyProtocol: false, question: null, waitFor: null, operator: null, questions: null, tasks: null, legacyOperator: false, emptySection: null, handoverBlocks: [], headTopic: null };
  if (typeof text !== 'string' || !text.trim()) return out;
  // The hidden handover blocks are no part of the answer: the skeleton is read without them.
  out.handoverBlocks = handoverBlocks(text);
  for (const b of [...out.handoverBlocks].reverse()) text = text.slice(0, b.start) + text.slice(b.end);
  const lines = text.replace(/\s+$/, '').split('\n');
  // rules/08-reply.md: a reply may start with the line `<projekt> / <téma>`; it names the topic the reply speaks for.
  out.headTopic = /^\S+ \/ (\S+)$/.exec((lines.find((l) => l.trim()) || '').replace(/[*_`>]/g, '').trim())?.[1] || null;
  let at = lines.length - 1;
  let m = stateOf(lines[at]);
  if (!m) {
    let fence = false;
    const inCode = lines.map((l) => { const f = /^[ \t>]*```/.test(l); const was = fence; if (f) fence = !fence; return was || f; });
    const i = lines.findLastIndex((l, j) => !inCode[j] && BOLD_STATE.test(l) && stateOf(l));
    if (i >= 0) { at = i; m = stateOf(lines[i]); out.oldForm.push('last'); }
  }
  if (m) {
    if (!BOLD_STATE.test(lines[at])) out.oldForm.push('state');
    out.state = m.state;
    if (m.state === 'čakám') out.waitFor = waitTarget(m.rest);
    else if (m.rest) out.oldForm.push('remark');
  }
  const before = lines.slice(0, at);
  const { section, start } = m ? handoverSection(before) : { section: null, start: before.length };
  if (section) out.handover = section;
  const body = [...before.slice(0, start), ...lines.slice(at + 1)].join('\n');
  const prose = body.replace(/```[\s\S]*?```/g, '');
  out.onlyProtocol = !!m && !body.trim();
  const numbering = {};
  out.questions = blockItems(prose, QUESTIONS_BLOCK, numbering);
  out.tasks = blockItems(prose, TASKS_BLOCK, numbering);
  const legacy = blockItems(prose, LEGACY_BLOCK);
  out.legacyOperator = !!legacy;
  if (out.questions || out.tasks || legacy) out.operator = [...(out.questions || []), ...(out.tasks || []), ...(legacy || [])];
  for (const [items, mark] of [[out.questions, QUESTIONS_MARK], [out.tasks, TASKS_MARK], [legacy, '**Operátor:**']]) {
    if (items && !items.length) { out.emptySection = mark; break; }
  }
  if (numbering.unnumbered) out.oldForm.push('items');
  const first = out.questions?.[0] || out.tasks?.[0] || out.operator?.[0];
  if (first) {
    const q = first;
    const qi = q.indexOf('?');
    out.question = (qi >= 0 ? q.slice(0, qi + 1) : q).replace(/\s+/g, ' ').trim().slice(-200);
  }
  return out;
}

/** The first paragraph of a reply as one line: no handover block, heading, code or `<projekt> / <téma>` line; '' without one. */
export function replyLead(text, max = 300) {
  const prose = String(text ?? '').replace(/<!--[\s\S]*?-->|```[\s\S]*?```/g, '\n\n');
  for (const part of prose.split(/\n[ \t]*\n/)) {
    const line = part.split('\n').filter((l) => !/^\s*#|^\S+ \/ \S+$/.test(l) && !stateOf(l)).join(' ').replace(/\s+/g, ' ').trim();
    if (line) return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
  }
  return '';
}

/*
 * report-186710e7 (operator 2026-12-30: "telefónne čísla si posielal ako klikateľné"): on the phone a number in plain text cannot be
 * tapped; the T3 mobile app opens a tel: link (the web client shows only the number). In 40 days 30 final replies had one.
 * A national number counts only in groups (10 digits in a row may be an id). Not in code, a quote (a text for somebody
 * else), a comment or a link.
 */
const PHONE_RE = new RegExp(String.raw`(?<![\w+/=.:-]|\d )(?:${PHONE_INTL}|${PHONE_HOME})(?![\w%€]| ?\d)`, 'g');
const NOT_PROSE_RE = /```[\s\S]*?(?:```|(?![\s\S]))|`[^`\n]*`|<!--[\s\S]*?-->|^[ \t]*>.*$|\[[^\]\n]*\]\((?:<[^>\n]*>|[^()\s]*(?:\([^()\s]*\)[^()\s]*)*)\)|https?:\/\/\S+/gm;
/** The phone numbers a reply writes outside a link, each once. */
export function barePhones(text) {
  const found = String(text ?? '').replace(NOT_PROSE_RE, ' \u0000 ').match(PHONE_RE) || [];
  return [...new Set(found)].filter((n) => (n.startsWith('+') ? n.replace(/\D/g, '').length >= 10 : /[ -]/.test(n)));
}
/** The link of a phone number; a national number needs its country code first. */
export const phoneLink = (n) => { const d = n.replace(/\D/g, ''); return `[${n}](tel:+${n.startsWith('+') ? d : `<country code>${d.slice(1)}`})`; };
