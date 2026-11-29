// A write that resolves an open item of a handover (report of bob on the operator's instruction, 2026-11-29: a task for the
// operator stayed in the handover of main for 7 days after a memory record said it was done; a question stayed open in
// main after the work topic that got the work wrote its result into its own handover; the operator corrected both).
// The items of a handover stay until somebody rewrites them, and the Stop check asks only that the reply repeats them.
// So the write that resolves an item names it: save memory, save decision and save handover (new lines of Hotové) compare
// their text with the items for the operator open in the handovers of the brain and print the ones that share its words.
// Words only, no judge (P-079: a handover is saved in most turns). Measured 2026-11-29 on the history of that brain: the
// memory record and the handover of the work topic both held >= 0.6 of the stems of their item; on the last 400 writes
// of 5 brains the line would come at 8 of 125 memory saves, 2 of 198 decisions and 5 of 364 handovers.
// A hint, never a gate: whether the item is resolved is read by the agent that wrote the result.
import { readTopics } from './records.mjs';
import { handoverQuestions, handoverTasks, sectionItems } from './brain-checks.mjs';
import { stems } from './rule-gate.mjs';

/** Share of the item's word stems the write must hold, and the least stems an item needs to be compared. */
export const ITEM_MATCH = 0.6;
export const ITEM_STEMS = 4;
const NAMED = 3;
const oneLine = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

/** Open items for the operator in the handovers of the open topics: [{ topic, kind: 'question'|'task', text, holder }]. */
export function openItems(brainDir, { skip = null } = {}) {
  return readTopics(brainDir).filter((t) => t.id !== skip).flatMap((t) => [
    ...(handoverQuestions(t.handover) || []).map((text) => ({ topic: t.id, kind: 'question', text: String(text), holder: t.holder?.thread || null })),
    ...(handoverTasks(t.handover) || []).map((text) => ({ topic: t.id, kind: 'task', text: String(text), holder: t.holder?.thread || null })),
  ]);
}

/** The items of `items` whose words `text` holds (ITEM_MATCH of the stems of an item with at least ITEM_STEMS stems). */
export function resolvedItems(items, text) {
  const written = stems(text);
  if (!written.size) return [];
  return items.filter((i) => {
    const own = stems(i.text);
    if (own.size < ITEM_STEMS) return false;
    let shared = 0;
    for (const s of own) if (written.has(s)) shared++;
    return shared / own.size >= ITEM_MATCH;
  });
}

/** Lines of the section Hotové the new handover has and the old one had not: where a result is written. */
export function newDoneText(oldHandover, newHandover) {
  const old = new Set(sectionItems(oldHandover, '## Hotové') || []);
  return (sectionItems(newHandover, '## Hotové') || []).filter((l) => !old.has(l)).join('\n');
}

/**
 * The line a save prints after it wrote `text`: the open items of the handovers it may resolve, or null. `skip`: the topic
 * whose handover is being saved (its own items are in the same write).
 */
export function resolvedItemsLine(ctx, text, { skip = null } = {}) {
  if (!ctx?.brainDir || !String(text || '').trim()) return null;
  const hits = resolvedItems(openItems(ctx.brainDir, { skip }), text);
  if (!hits.length) return null;
  const named = hits.slice(0, NAMED).map((i) => `topic ${i.topic}, ${i.kind} "${oneLine(i.text, 160)}" (${i.holder && i.holder === ctx.thread ? 'your topic' : i.holder ? `held by thread ${i.holder}` : 'no holder'})`);
  return `open item(s) for the operator this write may resolve (shared words, not checked): ${named.join('; ')}${hits.length > NAMED ? `; +${hits.length - NAMED} more` : ''}. Read each one now (P-019): an item this result resolves leaves its handover in this turn (your topic: save.mjs handover <topic> --questions "<the items that stay>" or --tasks "<the items that stay>"; a topic of another thread: comms.mjs send --level assist --to <topic> with the result, its holder removes it); an item that still holds stays`;
}
