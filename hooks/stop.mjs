#!/usr/bin/env node
// Stop: the end of a turn (flow v2 spec 10). The hook never reads the text of the result (10.3, 10.4); it checks only:
// 1. the skeleton: the state line `**Stav:** hotovo|otázka|čakám (na <čo>)`, the headings and numbered items of the blocks
//    **Otázky na operátora:** / **Úlohy pre operátora:** (old forms are skeleton errors, plan O3; an empty heading only gets a line in the next turn) and as
//    many block items as the handover sections Otvorené otázky and Úlohy pre operátora hold; the reply needs no **Handover:**
//    section (operator 2026-11-18), an old one passes and is no part of the answer;
// 2. the state against the facts (10.2): a next step in a handover or an alarm armed by code -> čakám, else an item in those
//    sections -> otázka, else hotovo (scripts/topic-state.mjs, scripts/topic-turn.mjs);
// 3. (dropped 2026-12-30: the dialog of a turn the operator did not start is asked by the rule P-061, not demanded here);
// 4. a forged harness notification (a <task-notification> block in the reply).
// 5. the thread's own edits left uncommitted in a shared checkout (scripts/own-files.mjs uncommittedShared, operator 2026-12-15).
// 6. a sentence that says "brain" and not which one (vagueBrain, operator 2026-12-22).
// 7. an error of its own the reply admits in a turn that saved no lesson (ownErrorAdmission, P-003, report-9ee67dd8).
// 8. a board page link whose signature is of another file (scripts/board/link.mjs forgedPageLinks, Alice 2026-12-23: 403).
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
// handover (scripts/handover-write.mjs). The checks below then see the new handover. The block never stops the turn: what
// the hook could not write goes to the next turn as a signal and the checks are left out (operator 2026-12-13).
import fs from 'node:fs';
import path from 'node:path';
import { readHookInput, emitAndExit, isMain } from '../scripts/hooks-io.mjs';
import { loadContext, readThreadState, updateThreadState, patchThreadState } from '../scripts/config.mjs';
import { textImages, recordShown, shownTargets, SHOWN_FIELD } from '../scripts/shown-images.mjs';
import { bitwarden, syncLater } from '../scripts/bitwarden.mjs';
import { removeSecretFiles, keepSecrets, secretInReply, itemAsksGiven, serverKeeper, itemAsksServer, SERVER_ASK_REASON } from '../scripts/secrets.mjs';
import { logDecision } from '../scripts/denials.mjs';
import { flushBuffer } from '../scripts/logs.mjs';
import { unpushedCount, brainSync, oldestUnpushedAgeMs, pendingPush, pushInFlight, pushLater, hasRemote } from '../scripts/brain.mjs';
import { recordTurn, isMainTopic, readObligationsAsync, commsProjectName, ageText, OWED_PREFIX, OWED_LINE, unansweredOwed, categoryOf } from '../scripts/comms.mjs';
import { heldTopics } from '../scripts/topic.mjs';
import { fieldsOp } from '../scripts/topic-files.mjs';
import { syncResults, savedLine, hasWrites, startRepoResults } from '../scripts/results.mjs';
import { parseReply, barePhones, phoneLink, PROTOCOL_EXAMPLE, HANDOVER_BLOCK_EXAMPLE, QUESTIONS_MARK, TASKS_MARK } from '../scripts/protocol.mjs';
import { handoverQuestions, handoverTasks, handoverNextStep, isWaitStep } from '../scripts/brain-checks.mjs';
import { t3ServerVersion, versionAtLeast } from '../scripts/t3-clear.mjs';
import { summaryState, WAITING, DONE, QUESTION } from '../scripts/topic-state.mjs';
import { snapshotThisTurn } from '../scripts/snapshot.mjs';
import { threadAlarms, topicFacts, turnUpdate, stuckNow, verifyLocks, LOCK_LOST_LINE, CONTINUE_RESUME_MS } from '../scripts/topic-turn.mjs';
import { laterPromise, replySentences, laterWaker, validWaker, clearTimer, threadTimers, waitTimers, standingClose, timersPatch, sameTimer, finishedTasks, withoutFinished, taskRuns, taskScans, resumeAtFor } from '../scripts/waker.mjs';
import { transcriptTail, transcriptTurnTools, TRANSCRIPT_TAIL } from '../scripts/bypass.mjs';
import { topicHome, topicWorkDir, hasScratch, DOMAIN_MARKER } from '../scripts/layout.mjs';
import { brainName } from '../scripts/brain-id.mjs';
import { knownBrains } from '../scripts/update.mjs';
import { escapeRe, toPosix, PLUGIN_ROOT } from '../scripts/util.mjs';
import { clearHelpers, backupFolders, pruneBackups, pruneSeries, sizeLine, clearSkillCopies, skillCopiesLine, SIZE_CHECK_MS } from '../scripts/work-classes.mjs';
import { TMP_WARN_BYTES } from '../scripts/leftovers.mjs';
import { consolidationOrder } from '../scripts/index.mjs';
import { uncommittedShared, UNCOMMITTED_REASON } from '../scripts/own-files.mjs';
import { forgedPageLinks } from '../scripts/board/link.mjs';

export const HOOK_META = { event: 'Stop', class: 'c', limit: '2 lines (queued to next prompt); 1 block reason', principles: ['P-003', 'P-026', 'P-030', 'P-037', 'P-040', 'P-042', 'P-043', 'P-061', 'P-062', 'P-078'] };

// T3 before 0.1.14 shows the operator only the last message of a turn and folds the earlier ones under "Worked for …": a note written
// after a block hid the answer (operator 2026-11-03: "the payload I want is hidden, I get the operational message").
export const FINAL_REPLY = 'The operator sees only your last message of this turn (earlier ones are folded away): end with the complete answer (the result, links, items for the operator; corrected where it changed) and its state line, never with only the state line. Never write about this hook, a timer, a waker or IDs (P-061)';
// T3 0.1.14 shows the reply a Stop block refused as a final answer, and its own notice of the block under it. The complete
// answer written again came to the operator twice (operator 2026-12-06: "prečo mi prišla správa 2×"; his order: after a
// block only the corrected end). The rewrite saves few tokens (14 % of a block; 78 % is the context read again).
export const T3_SHOWS_BLOCKED = '0.1.14';
// Operator 2026-12-21 ("prečo som dostal 2× po sebe tú istú odpoveď"): "the corrected end (the items…)" made the agent write
// the unchanged items, their line and the handover block again under the blocked reply; only a changed or new item is written.
export const FINAL_TAIL = 'The operator sees the reply above as it stands: do not write it again. Write only what changes: a sentence that was wrong, what is new since that reply, and the state line; an item for the operator, the line that names the items or the handover block only where it changed or is new (the operator sees the others above). Never write about this hook, a timer, a waker or IDs (P-061)';
/** What the agent writes after a block: the corrected end where T3 shows the blocked reply, else the complete answer. */
export const finalRule = (violation, t3Version = t3ServerVersion()) => (!String(violation).includes(STATE_ONLY_REASON) && versionAtLeast(t3Version, T3_SHOWS_BLOCKED) ? FINAL_TAIL : FINAL_REPLY);
// flow-public#37: after a block the reply was only its state line and the result stayed in an earlier, folded message.
export const STATE_ONLY_REASON = 'the last message of this turn is only its skeleton (the state line): the answer stays in an earlier message the operator does not see; write the complete answer above the skeleton in this last message (spec 10.3 item 1, P-061, flow-public#37)';

const STATES_HELP = 'The state comes from the facts, not from the text (spec 10.2): otázka = an item in the handover sections Otvorené otázky or Úlohy pre operátora (an item of the blocks **Otázky na operátora:** and **Úlohy pre operátora:** goes there), also when a next step goes on (the continuation runs anyway); čakám = no such item, and a held topic\'s handover has a next step ("**Stav:** čakám (na pokračovanie)") or an alarm armed by code runs (timer.mjs, a background task, a blocker you sent that waits for its answer; an assist or a steer you sent is no alarm: you have no step until its result, and the reply rings you); hotovo = none of that. A step is only the handover\'s Ďalší krok (next: in the handover block of the reply, `<!-- handover … -->`), a step that waits for the operator\'s answer is a question';
// report-b30f9120 (operator 2026-12-22: "Prepísal si heslo do chatu"): the text is shown when Stop runs, so the block cannot
// take it back; it makes the agent say at once that the value is exposed, and not repeat it (the next reply named it again).
export const SECRET_REPLY_REASON = (hit) => `the reply writes out a secret value (${hit.word}, ${hit.length} characters). It is in the chat now: tell the operator in one sentence that this value counts as exposed, and do not write it again, also not to correct it. A secret goes into local/tajomstva/ and a reply names only its path (P-018, workflow:secrets); a secret from the operator comes through the request_secret card ("požiadaj o heslo" means the card)`;
// Operator 2026-12-22: "Samozrejme over to, veď som sa ťa na to pýtal… tvoja odpoveď mala byť: overil som to a áno/nie,
// zdroje". 7 of 9 offers to verify in 14 days followed an operator question, order or report ("skús vyhodnotiť, prečo
// fotopasce klesajú" got "Mám zistiť príčinu poklesu?"). Only an item that offers the check within its first words ("Mám
// vrátiť X a potom overiť" asks for a change); "Ako mám …?" asks for input.
const VERIFY_OFFER_RE = /^(?:a\s+)?(?:m[áa]m|chce[šs],?\s+aby\s+som|m[ôo]žem|should\s+i|shall\s+i|do\s+you\s+want\s+me\s+to)(?![\p{L}\p{N}])(?:[\s,]+[^\s?]+){0,3}?[\s,]+(?:(?:overi|zisti|preveri|skontrolova|dohľada|vyhľada|preskúma|otestova|vyskúša|prečíta|zmera|porovna)(?:[ťt]|l)|(?:po|pre)zrie[ťt]|(?:po|pre)zrel|verify|check|find\s+out|look\s+into|investigate)(?![\p{L}\p{N}])/iu;
export const verifyOffer = (reply) => (reply.questions || []).find((q) => VERIFY_OFFER_RE.test(q.trim())) || null;
export const VERIFY_OFFER_REASON = (item) => `the item "${item.slice(0, 120)}" offers to verify or find out: that is the work, not a question for the operator (P-019, operator 2026-12-22: "Samozrejme over to, veď som sa ťa na to pýtal… tvoja odpoveď mala byť: overil som to a áno/nie, zdroje"). Do it now and answer with the result and its sources, and write the handover block again without that question. Ask the operator only for what the check needs from them (an input, access, a consent to change a live system, a cost), and name it`;
// Operator 2026-12-29 ("To som musel hľadať za teba?", an agent asked for the IČO of a firm): a fact anyone can look up is
// found by the agent. Only facts with a public source, and only an item that names no attempt. 30 days before: asked for
// about 8 times (IČO, the site of a manufacturer, the host of a site), once after a real attempt.
const PUBLIC_FACT_RE = /(?<![\p{L}\p{N}])(?:IČO|DIČ|IČ\s+DPH|obchodn(?:é|ého)\s+men[oa]|s[íi]dlo\s+(?:firmy|spoločnosti)|web(?:ov[áú]\s+stránk[au])?\s+výrobcu|(?:hostovan|hostiteľ)[\p{L}]*)(?![\p{L}\p{N}])/u;
const FACT_ASKED_RE = /^(?:prosím,?\s+)?(?:ak[éáýo]|kto|kde|ktor[éáý]|pošli(?:te)?|napíš(?:te)?|doplň(?:te)?|potrebujem|uveď(?:te)?)(?![\p{L}\p{N}])/iu;
const ATTEMPT_RE = /nenaš|nenájd|skúsil|skúšal|hľadal|sa\s+ned[aá]|proti\s+robotom|captcha/iu;
export const publicFact = (reply) => [...(reply.questions || []), ...(reply.tasks || [])].find((q) => { const t = q.replace(/^[*_\s]+/, ''); return FACT_ASKED_RE.test(t) && PUBLIC_FACT_RE.test(t) && !ATTEMPT_RE.test(t); }) || null;
export const PUBLIC_FACT_REASON = (item) => `the item "${item.slice(0, 120)}" asks the operator for a fact with a public source: find it yourself now (a firm: the business or trade register; a manufacturer: a web search; the host of a site: DNS and whois), use it and name the source, and write the handover block again without that item (P-019, operator 2026-12-29: "To som musel hľadať za teba?"). Ask only after an attempt that failed, and say in the item what you tried`;
export const BARE_PHONE_REASON = (list) => `a phone number stands in the reply as plain text and cannot be tapped on the phone (P-061, operator 2026-12-30); write it as ${list.slice(0, 5).map(phoneLink).join(', ')}, also in the handover block; only a text to copy for somebody else keeps the plain number, in a code block`;
// Operator 2026-12-28 (report-cd164941): "ak mám niečo testovať, tak v tej úlohe musí byť priložený aj dočasný súbor, ktorý
// popisuje step by step… čo mám stlačiť a na čo sa mám zamerať". Only an item that starts with the test ("Otestovať web
// na dev…"): "Overiť heslo k AP" is no test of a change. The steps are a link to a file anywhere in the reply; the link to
// the handover is no steps. 14 days before: about ten such tasks, one with a file.
const TEST_TASK_RE = /^(?:prosím,?\s+)?(?:otestuj(?:te)?|otestova[ťt]|vyskúšaj(?:te)?|vyskúša[ťt]|test(?:uj(?:te)?|ova[ťt])?|try\s+out)(?![\p{L}\p{N}])/iu;
const STEPS_LINK_RE = /\]\(<?(?:\/|[A-Za-z]:[\\/])(?![^)>]*handover\.md)[^)>]*\.(?:md|txt|html)(?::\d+)?>?\)/i;
export const testWithoutSteps = (reply, msg) => (STEPS_LINK_RE.test(String(msg || '')) ? null : (reply.tasks || []).find((t) => TEST_TASK_RE.test(t.replace(/^[*_\s]+/, ''))) || null);
export const TEST_STEPS_REASON = (item) => `the task "${item.slice(0, 120)}" asks the operator to test and links no file with the steps (P-058, operator 2026-12-28: "musí byť jasné a zreteľné, čo mám stlačiť a na čo sa mám zamerať"). Write a short .md file into the work files of the topic: numbered steps, one line each: what to open (a link), what to press, what must be seen; the last step says what to write back. No prose, no background. Then write the task again with the Markdown link to that file (absolute path)`;
// Operator 2026-12-22 ("Tvoje odpovede som uložil do brainu." -> "chcem aby brain bol menovaný konkrétne"): a domain holds
// several stores of knowledge (its brain, the .brain/ of each repo, the brain of a persona), so a sentence that says "brain"
// and not which one blocks once. A name: a folder name ending in -brain, the name of a brain of this machine or of its domain
// folder, or a capitalized name after the word ("v braine Alice", "do brainu domény Acme"). The plural ("všetky
// brainy"), code, link targets, „quotes“ and "second brain" do not count. 108 of 2190 final replies of 7 days (4.9 %); the
// write line of a brain names it (formatWriteResult), so a save hands the agent the name.
const BRAIN_WORD = /(?<![\p{L}\p{N}_\-\/.@])brain(?:u|e|om)?(?![\p{L}\p{N}_\-\/]|\.[\p{L}\p{N}])/iu;
const BRAIN_NAMED = /[\p{L}\p{N}_.]+-brain(?![\p{L}\p{N}_-])|(?<![\p{L}\p{N}_-])[Bb]rain(?:u|e|om)?\s+(?:domény\s+|persony\s+)?(?:\p{Lu}\p{Ll}+|\p{Lu}{2,})/u;
/** The first sentence of a reply that says "brain" without naming which one, or null; `names()` gives the known names. */
export function vagueBrain(text, names = () => []) {
  let known;
  for (const s of replySentences(replyProse(text))) {
    if (!BRAIN_WORD.test(s.replace(/`[^`\n]*`/g, ' ').replace(/second\s+brain/giu, ' ')) || BRAIN_NAMED.test(s)) continue;
    if (known === undefined) {
      const list = [...new Set(names().filter(Boolean))];
      known = list.length ? new RegExp(`(?<![\\p{L}\\p{N}_-])(?:${list.map(escapeRe).join('|')})(?![\\p{L}\\p{N}_-])`, 'iu') : null;
    }
    if (!known?.test(s)) return s.replace(/\s+/g, ' ').trim().slice(0, 200);
  }
  return null;
}
/** The prose of a reply: without the hidden handover block, link targets and „quotes“. */
const replyProse = (text) => String(text || '').replace(/<!--[\s\S]*?-->/g, ' ').replace(/\]\((?:<[^>]*>|[^)\s]*)\)/g, ']').replace(/„[^“\n]*“/g, ' ');

// report-9ee67dd8 (Alice 2026-12-22): the agent wrote that its earlier question "bola chybná", fixed it only in the handover and
// ended the turn without workflow:error; the operator had to ask whether the error was fixed. 14 days of transcripts of this
// machine: 66 admissions of an own error, 40 of them in a turn that saved no lesson (P-003). Operator 2026-12-23 („kto
// zachytí máš pravdu“): 14 days, 102 replies with „máš pravdu“ and the check caught 5; of the other 97, 71 admitted an own
// error (Bob: „Máš pravdu, nemal som sa pýtať“, „ja som sa pomýlil“), 24 only agreed with the operator, 2 unclear.
const OWN_ERROR_RE = /(?<![\p{L}\p{N}])(?:m[áa]š\s+pravdu|som\s+sa\s+(?:po)?mýlil[a]?|beriem\s+(?:to\s+)?späť|moja\s+chyba|môj\s+omyl|(?:po)?mýlil[a]?\s+som|(?:zle|chybne|nesprávne|omylom)\s+som|som\s+(?:zle|chybne|nesprávne|omylom)(?![\p{L}\p{N}])|prehliad(?:ol|la)\s+som|(?:môj|moja|moje|moji|predchádzajúc\p{L}*|predošl\p{L}*|pôvodn\p{L}*|skorš\p{L}*)\s+(?:\S+\s+){0,6}?bol[aoi]?\s+(?:chybn|nesprávn|zl[áéýí](?!\p{L}))|my\s+mistake|i\s+was\s+wrong|i\s+made\s+a\s+mistake|i\s+misread)/iu;
/** The first sentence of a reply that admits an error of the agent's own, or null (code and quotes are no admission). */
export function ownErrorAdmission(text) {
  for (const s of replySentences(replyProse(text))) if (OWN_ERROR_RE.test(s.replace(/`[^`\n]*`/g, ' '))) return s.replace(/\s+/g, ' ').trim().slice(0, 200);
  return null;
}
/** The turn saved a lesson or reported an error (P-003): skill workflow:error, error.mjs, save.mjs skill or rule. */
export const savedLesson = (tools) => tools.some((t) => (t.name === 'Skill' && /(?:^|:)error$/.test(String(t.input.skill || ''))) || (t.name === 'Bash' && /(?:^|[\s/'"])(?:error\.mjs|save\.mjs\s+(?:skill|rule))(?![\p{L}\p{N}])/u.test(String(t.input.command || ''))));
export const OWN_ERROR_REASON = (sentence) => `the reply admits an error of your own: "${sentence}", and this turn saved no lesson. An error becomes a skill (P-003): when a way failed, save the working way now with skill workflow:error (a skill, a rule for behaviour, with the line "nie <zlý spôsob>, lebo <prečo>"); a fix in the handover alone is not enough (report-9ee67dd8). An error of the workflow or the mail is reported, not saved. A slip with no lesson (a typo, a count) needs nothing more, and neither does „máš pravdu“ that only agrees with a new fact or proposal of the operator while nothing of yours was wrong: then end the turn with only the state line. After the lesson is saved write one sentence that names it and the state line, nothing else`;

/** Names of the brains of this machine and of their domain folders (only when the check needs them). */
const machineBrainNames = (brainDir) => [brainDir, ...knownBrains()].flatMap((d) => [brainName(d), fs.existsSync(path.join(path.dirname(d), DOMAIN_MARKER)) ? path.basename(path.dirname(d)) : null]);
export const VAGUE_BRAIN_NOTE = (sentence, name) => `the last reply said "brain" and not which one: "${sentence}". Name it in your replies (${name ? `this session's brain is ${name}; ` : ''}another brain by the name of its folder), e.g. "do brainu ${name || '<meno>-brain'}" (operator 2026-12-22: "chcem aby brain bol menovaný konkrétne", P-061)`;
export const GIVEN_SECRET_REASON = (item, label) => `the operator gave "${label}" through the card in this turn, and the item "${item.slice(0, 120)}" still asks for it (report-9f64524c, operator 2026-12-22: "pýtaš sa ma heslo k AP Cudy, pritom som ti ho práve poslal"). Drop it, or keep only the part still open, and write the handover block again with that change`;
// Operator 2026-12-30 ("hook to zastavil a agent odpovedal znova to isté… ako užívateľ nevidím benefit"): a block re-runs the
// agent only when the second round does something or shows the operator something new. Of 221 blocks in 14 days 119 gave
// neither: the state line missing (13) or against the facts (59), an item the text had named (8), the dialog with the question
// the reply had just asked (19), a bare "brain" (20). The flow takes the state from the facts and writes at most a note.
export const NO_STATE_NOTE = `the last reply had no state line: end each reply with exactly one line "**Stav:** hotovo", "**Stav:** otázka" or "**Stav:** čakám (na <what>)" (P-061), e.g. ${PROTOCOL_EXAMPLE}`;
// D-0040 (operator 2026-11-13): items are numbered, the state line is bold and last. The form is read either way, so it never
// blocks: the block re-ran the agent and the operator got a message about a line ("Opravujem jednu vec: … riadok stavu …
// nebol posledný", operator 2026-12-21; 31 old form blocks in 7 days). The next turn gets the line, like EMPTY_SECTION_NOTE.
const OLD_FORM_PARTS = {
  state: 'the state line is bold: "**Stav:** hotovo|otázka|čakám (na <what>)", not "Stav: …"',
  items: 'the items under **Otázky na operátora:** and **Úlohy pre operátora:** are a numbered list ("1. <…>", "2. <…>" on their own lines), not "- [ ] <…>", "- <…>" or text after the heading',
  last: 'the state line is the last line of the reply (only the hidden handover block follows it); text under it goes above it',
  remark: 'the state line holds only the state ("**Stav:** hotovo", "**Stav:** otázka"; only čakám names what it waits for); a remark goes into the text above it',
};
export const OLD_FORM_NOTE = (parts) => `the last reply ended in a wrong form of the protocol: ${parts.map((p) => OLD_FORM_PARTS[p]).join('; ')}. End your replies in this form, e.g. ${PROTOCOL_EXAMPLE} (P-061, D-0040)`;
// report-64e33528 (operator 2026-12-30: "zasa vidím N-xx a bloky textu"): an overview led by internal codes, though the rule was
// in the context. The rule alone held in 9 of 9 replays of that reply, so the miss gets a note, not a second round (above).
const CODED_ITEM_RE = /^\s*(?:[-*]\s+|\d+\.\s+|#{1,4}\s+)?(?:🔥\s*)?\*{0,2}[A-Z]{1,3}-\d+(?![\p{L}\p{N}])/gmu;
/** The result (text above the blocks and the state) lists two or more things by their internal code. */
export const codedOverview = (text) => (String(text || '').replace(/<!--[\s\S]*?-->|```[\s\S]*?```/g, ' ').split(/^\*\*(?:Otázky na operátora|Úlohy pre operátora|Stav):\*\*/m)[0].match(CODED_ITEM_RE) || []).length >= 2;
export const CODED_OVERVIEW_NOTE = 'the last reply listed things by their internal codes: write an overview as "### <name of the thing in words>" (🔥 before it only for a priority), one bold line with its state, then short bullets; the code says nothing to the operator (P-061)';
export const LEGACY_HEADING_REASON = 'the reply uses the old heading **Operátor:**: split it into **Otázky na operátora:** (decisions and confirmations only the operator has) and **Úlohy pre operátora:** (steps only the operator does: login, install, a click in a UI); omit the heading that has no item (P-061)';
// An empty heading loses nothing (no item to save), so it never blocks: the block cost one more round and the operator got
// the end of the reply twice (31 blocks in 7 days, operator 2026-12-21). The next turn gets the line.
export const EMPTY_SECTION_NOTE = (heading) => `the last reply had the heading ${heading} with no item: omit a section that has nothing in it, and write it only with numbered items "1. <…>" (P-061)`;
export const HANDOVER_SECTIONS_REASON = (id) => `the handover of topic ${id} lacks the section "## Otvorené otázky" or "## Úlohy pre operátora": save it again with save.mjs handover (six sections, P-011); the state of the topic is computed from them (spec 10.2)`;
const quoted = (items) => items.map((i) => `"${String(i).slice(0, 120)}"`).join(', ');
const factsText = (facts, alarms) => [
  ...facts.map(({ topic, facts: f }) => `topic ${topic.id}: ${f.next.length} next step(s), ${f.questions ?? 0} open question(s), ${f.tasks ?? 0} task(s) for the operator${f.alarms.length ? `, alarm ${f.alarms.map((a) => a.kind).join('+')}` : ''}`),
  ...(facts.length ? [] : [`no held topic, ${alarms.timers.length + alarms.background.length + alarms.awaiting.length ? 'an alarm runs' : 'no alarm'}`]),
].join('; ');
export const STATE_FACTS_REASON = (declared, actual, facts, alarms) => `the reply declares "**Stav:** ${declared}" but the facts give "${actual}" (${factsText(facts, alarms)}): end with "**Stav:** ${actual === WAITING ? 'čakám (na <what>)' : actual}", or change the facts (next: / questions: / tasks: in the handover block of the reply, timer.mjs for an alarm) (spec 10.2, 10.3 item 2). ${STATES_HELP}`;
export const PROMISE_REASON = (sentence) => `the reply promises a later step ("${sentence}") and nothing rings this thread then: the operator is not a reminder (P-061). Schedule it now, bound to this thread: for a day or more the harness schedule (T3 schedule_task with schedule {type: "once", runAt}; the prompt is the step with its sources and where the result goes), up to 24 h timer.mjs --in <2h> --blind --then "<step>". A rhythm the operator decided ("two a week") gets a recurring schedule at once, without asking whether to set it. A step you can do now goes to next: of the handover. Then name the date in the reply and end with "**Stav:** čakám (na <step and date>)". A step you will not do: remove the sentence. If the sentence promises no later step of yours, end the turn again.`;
/** The text of the reply already names one of these items (most of its words), only not in a block: writing it again repeats it. */
export function namesItem(msg, items) {
  const words = (t) => new Set(String(t || '').replace(/<!--[\s\S]*?-->/g, ' ').toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || []);
  const said = words(msg);
  return items.some((item) => { const w = [...words(item)]; return w.length > 0 && w.filter((x) => said.has(x)).length >= w.length * 0.7; });
}
// report-445ba694 (2026-12-12): a reply ended "otázka" with only the line that names the items; the operator does not open
// the link and asked which question it was.
export const ASKED_ITEM_REASON = `the reply ends "**Stav:** otázka" without the item it waits on: the line with the link only names the items, and the operator answers what the reply shows. Write the open question or task the topic waits on, word for word from the handover, numbered under ${QUESTIONS_MARK} or ${TASKS_MARK} above the state line (P-061)`;
// The hook never re-runs the agent for its handover block (operator 2026-12-13: "hook je len poistka, nechceme by hook
// zastavoval a robil re-fire agenta pre jeho zly zapis"): what it could not write is shown at the start of the next turn.
export const HANDOVER_NOTE = (lines) => `the handover block of the last reply was not written in full: ${lines.join('; ').slice(0, 400)}. Write the part that is missing in the block of this reply (${HANDOVER_BLOCK_EXAMPLE.replace(/\n/g, '\\n')}; keys task, done, done-replace, next, files, questions, tasks; "next:" without text is no step) (P-011)`;

/**
 * What the final reply writes into the handovers (Map topic -> fields of save.mjs handover) and `error`, the lines of the
 * blocks it could not place (no topic, a topic not held, a line left out; undefined without one): its hidden blocks, and
 * for the one held topic the items of **Otázky na operátora:** / **Úlohy pre operátora:** the handover lacks, after its own
 * (the blocks add to these sections, spec 10.3 item 1; an item they leave out stays).
 */
export function replyHandovers(reply, held) {
  const writes = new Map();
  const errors = [];
  const work = held.filter((t) => !isMainTopic(t));
  const names = held.map((t) => t.id).join(', ');
  for (const b of reply.handoverBlocks || []) {
    errors.push(...b.notes.map((e) => `${b.topic ? `${b.topic}: ` : ''}${e}`));
    if (!Object.keys(b.fields).length) continue;
    // A thread with several topics: a block without a name belongs to the topic the first line of the reply names
    // (`<projekt> / <téma>`); the refusal cost one more turn (report-f9d14bac, 2026-12-07).
    const id = b.topic || (held.length === 1 ? held[0].id : work.length === 1 ? work[0].id : held.find((t) => t.id === reply.headTopic)?.id || null);
    if (!id) { errors.push(held.length ? `the thread holds ${names}: name the topic ("<!-- handover <topic>"), or start the reply with the line "<projekt> / <téma>"` : 'the thread holds no topic, so it has no handover'); continue; }
    if (!held.some((t) => t.id === id)) { errors.push(`topic ${id} is not held by this thread (it holds ${names || 'none'})`); continue; }
    const f = { ...b.fields };
    if ('done-replace' in f) { f.done = f['done-replace']; f.replaceDone = true; delete f['done-replace']; }
    writes.set(id, { ...(writes.get(id) || {}), ...f });
  }
  if (held.length === 1 && reply.state) {
    const t = held[0];
    const f = { ...(writes.get(t.id) || {}) };
    for (const [k, read] of [['questions', handoverQuestions], ['tasks', handoverTasks]]) {
      if (f[k] !== undefined) continue;
      const saved = (read(t.handover) || []).map((s) => String(s).trim());
      // The reply names only the items it adds (operator 2026-12-11), so each one not saved yet is added after the saved
      // ones. It only adds: a reply without the block, or with fewer items, removes nothing (v2.0.135 emptied the questions
      // and tasks the operator never saw when a reply had the state line alone). An item leaves by the handover block.
      const added = (reply[k] || []).map((s) => String(s).trim()).filter((s, i, all) => s && !saved.includes(s) && all.indexOf(s) === i);
      if (added.length) f[k] = [...saved, ...added];
    }
    if (Object.keys(f).length) writes.set(t.id, f);
  }
  return { writes, error: errors.length ? errors : undefined };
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

/** The first skeleton or fact violation of the reply (spec 10.3 points 1 to 4), or null. */
export function violationOf({ msg, reply, facts, alarms, factsState, unreadReplies = [], protocolOnly = false, promise = null, given = [], keeper = null }) {
  const secret = secretInReply(msg);
  if (secret) return SECRET_REPLY_REASON(secret);
  if (fakeNotification(msg)) return FAKE_NOTIFICATION_REASON;
  if (unreadReplies.length) return UNREAD_REPLY_REASON(unreadReplies);
  // A turn told to end with only the state line (wake without mail, paused topic) has no answer to hide.
  if (reply.onlyProtocol && !protocolOnly) return STATE_ONLY_REASON;
  if (reply.legacyOperator) return LEGACY_HEADING_REASON;
  const offer = verifyOffer(reply);
  if (offer) return VERIFY_OFFER_REASON(offer);
  const fact = publicFact(reply);
  if (fact) return PUBLIC_FACT_REASON(fact);
  const server = keeper && itemAsksServer(reply.operator, keeper);
  if (server) return `the item "${server.slice(0, 120)}" is not for the operator: ${SERVER_ASK_REASON(keeper, toPosix(path.join(PLUGIN_ROOT, 'bin', 'comms.mjs')))}; write the handover block again without that item`;
  const phones = barePhones(msg);
  if (phones.length) return BARE_PHONE_REASON(phones);
  const untold = testWithoutSteps(reply, msg);
  if (untold) return TEST_STEPS_REASON(untold);
  const stale = given.length ? itemAsksGiven(reply.operator, given.map((g) => g.label)) : null;
  if (stale) return GIVEN_SECRET_REASON(stale, given.map((g) => g.label).join('", "'));
  const broken = facts.find((f) => f.facts.questions === null || f.facts.tasks === null);
  if (broken) return HANDOVER_SECTIONS_REASON(broken.topic.id);
  // Operator 2026-12-11: the items of the reply are not counted. The items live in the handover and the reply names them
  // by a line with a link (topic-turn.mjs itemsLine); an item the reply adds is saved (replyHandovers). The checks of the
  // items were the most frequent block: the fold 139 of 241 Stop blocks of 8 days (12.8 % of replies blocked on the items),
  // the count of the full blocks before it 4.9 to 8.8 % of replies; each block is one more round with the context read again.
  // Only a reply that ends otázka must show one item (ASKED_ITEM_REASON below).
  // Before the state: the schedule the agent sets now changes the facts to čakám.
  if (promise) return PROMISE_REASON(promise);
  // Only a wait nobody ends is worth a round: the thread would never go on. Another state against the facts changes nothing
  // for the operator (the flow writes the state of the facts), so it passes.
  if (reply.state === WAITING && factsState === DONE) return STATE_FACTS_REASON(reply.state, factsState, facts, alarms);
  if (reply.state === QUESTION && !protocolOnly && !(reply.operator || []).length && !namesItem(msg, facts.flatMap((f) => [...(f.facts.questionItems || []), ...(handoverTasks(f.topic.handover) || [])]))) return ASKED_ITEM_REASON;
  return null;
}

/** Folders beside the brain whose local/tajomstva/ belongs to this session: the project, the domain and its repos. */
async function secretRoots(ctx) {
  const root = path.dirname(ctx.brainDir);
  return [ctx.projectDir, ...(fs.existsSync(path.join(root, DOMAIN_MARKER)) ? [root, ...(await import('../scripts/repo-knowledge.mjs')).domainRepos({ root }, ctx.brainDir).map((r) => r.dir)] : [])];
}

export async function run(input) {
  const ctx = loadContext({ requireBrain: false });
  const reply = parseReply(input.last_assistant_message);
  const msg = input.last_assistant_message;
  // Operator 2026-12-13: an image the final text embeds stays where it is (scripts/shown-images.mjs).
  if (process.env.T3CODE_THREAD_ID && ctx.brainDir && ctx.thread) recordShown(ctx.brainDir, ctx.thread, textImages(msg));
  let held = [];
  if (ctx.thread && ctx.brainDir) { try { held = heldTopics(ctx.brainDir, ctx.thread); } catch { held = []; } }
  let work = held.filter((t) => !isMainTopic(t));
  // `opened_at` of this turn's record (from the prompt hook) keeps a late Stop from closing a newer turn (P-043).
  const openedAt = ctx.brainDir && ctx.thread ? readThreadState(ctx.brainDir, ctx.thread).turn_opened_at ?? null : null;
  // The prompt hook ends a turn that is only protocol without a model call and closes it again with the step and time this
  // Stop sent last (`last_close`). `last_end_state`: comms send --reply-to --state hotovo refuses it in a turn the operator
  // did not start when the previous turn ended otázka (P-061).
  let endState = reply.state || null; // the state of the facts, once they are read
  const close = async ({ next = null, resumeAt = null } = {}) => {
    if (!ctx.thread) return null;
    if (ctx.brainDir) patchThreadState(ctx.brainDir, ctx.thread, { last_close: { next, resume_at: resumeAt }, last_end_state: endState, last_end_at: new Date().toISOString() });
    // Spec 2.2 (plan B7): delivered mail wakes the thread in every state: the end of a turn closes the discussion.
    return recordTurn(ctx, 'closed', held, { openedAt, next, resumeAt, discussion: false });
  };
  if (!ctx.brainDir) { await close(); return {}; }
  const signals = [];
  const lastSignals = [];
  // The handover and the topic state of this turn are committed here and go out once, in the background (pushLater), when
  // the hook is done: the operator waited for up to three exchanges with GitHub (stop with a commit 4.7 s, without 0.35 s,
  // 2026-12-25). A push that fails leaves the agent a task and its mark, and the next end of a turn pushes in place.
  let toPush = false;
  const pushTurn = () => {
    if (!toPush || !hasRemote(ctx.brainDir)) return;
    toPush = false;
    if (pushLater(ctx.brainDir)) return;
    const sync = brainSync(ctx.brainDir);
    if (sync.conflict) signals.push(`conflict: ${sync.conflict.join(', ')} (brain not merged, P-040)`);
    else if (sync.error) signals.push(`unpushed: ${sync.unpushed ?? unpushedCount(ctx.brainDir)} (${sync.error})`);
  };
  // One brain write per turn for the buffered logs (P-030); `ops` (the topic state) go into the same commit and are pushed.
  const flush = (ops = [], message = null, { retry = false } = {}) => {
    try {
      const res = flushBuffer(ctx, input.session_id, { sync: false, ops, message });
      signals.push(...res.signals);
      if (ops.length && res.written) toPush = true;
      if (ops.length) return null;
    } catch (err) {
      if (retry) return err.message.split('\n')[0];
      signals.push(`${ops.length ? 'logs and topic state' : 'logs'} not written: ${err.message.split('\n')[0]}`);
    }
    // The log commit stays local: it goes out with the next brain write or here once the oldest unpushed commit is
    // logs.stop_push_minutes old (audit 2.3a: 756 push-per-Stop commits, ~27 min of waiting). A save whose push went to the
    // background and has not gone through goes out now (pendingPush, P-040); one still running is not waited for (pushInFlight).
    let unpushed = toPush ? 0 : unpushedCount(ctx.brainDir); // the turn's own push takes the logs along
    if (unpushed > 0 && ((pendingPush(ctx.brainDir) && !pushInFlight(ctx.brainDir)) || oldestUnpushedAgeMs(ctx.brainDir) >= (ctx.policy.logs?.stop_push_minutes ?? 30) * 6e4)) {
      const sync = brainSync(ctx.brainDir);
      unpushed = sync.unpushed ?? unpushedCount(ctx.brainDir);
      if (sync.conflict) signals.push(`conflict: ${sync.conflict.join(', ')} (brain not merged, P-040)`);
      else if (unpushed > 0) signals.push(`unpushed: ${unpushed}${sync.error && sync.error !== 'no remote origin' ? ` (${sync.error})` : ''}`);
    }
  };
  // Signals are queued for the next prompt (P-023 c).
  const queue = () => {
    pushTurn();
    if (!ctx.thread || !(signals.length + lastSignals.length)) return;
    updateThreadState(ctx.brainDir, ctx.thread, (state) => ({ ...state, pending_signals: [...(state.pending_signals || []), ...signals, ...lastSignals].slice(-(ctx.policy.limits?.hook_signal_lines ?? 2)) }));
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
    const finished = new Set(taskScans(before.wakers, input.transcript_path, TRANSCRIPT_TAIL).flatMap(({ file, bytes }) => [...finishedTasks(transcriptTail(file, bytes))]));
    before = updateThreadState(ctx.brainDir, ctx.thread, (st) => {
      const live = withoutFinished(st.wakers || [], finished);
      return live.length !== (st.wakers || []).length ? { ...st, wakers: live } : null;
    });
  }
  // A timer outlives an operator prompt (audit 2026-11-11) and is spent when that turn ends without "čakám"; only that timer
  // (the earliest), later ones of the thread stay; a standing timer is no wait and stays.
  const waited = waitTimers(before)[0] || null;
  const spent = !!waited && before.turn_source === 'operator' && !(before.turn_started_at && waited.set_at >= before.turn_started_at) && !!reply.state && reply.state !== WAITING; // no state line: the timer stays
  const alarmState = spent ? { ...before, ...timersPatch(threadTimers(before).filter((t) => !sameTimer(t, waited))) } : before;
  const now = Date.now();
  // The handover the reply carries is written first: the checks below compare the reply with it (replyHandovers).
  const carried = typeof msg === 'string' ? replyHandovers(reply, held) : { writes: new Map() };
  const writeErrors = [...(carried.error || []), ...await writeReplyHandovers(ctx, carried.writes, signals)];
  // Queued last, so the signal lines of the turn never push it out (hook_signal_lines). The reply is not checked against
  // the facts then: they lack what the block did not write, so a check would re-run the agent for the same write.
  if (typeof msg === 'string' && reply.emptySection && !input.stop_hook_active) lastSignals.push(EMPTY_SECTION_NOTE(reply.emptySection));
  if (typeof msg === 'string' && reply.oldForm.length && !input.stop_hook_active) lastSignals.push(OLD_FORM_NOTE(reply.oldForm));
  if (typeof msg === 'string' && !input.stop_hook_active && codedOverview(msg)) lastSignals.push(CODED_OVERVIEW_NOTE);
  if (writeErrors.length) lastSignals.push(HANDOVER_NOTE(writeErrors));
  if (carried.writes?.size) { toPush = true; held = heldTopics(ctx.brainDir, ctx.thread); work = held.filter((t) => !isMainTopic(t)); }
  const alarms = threadAlarms(alarmState, mail, now);
  // Topic main counts with its items for the operator (bob 2026-11-29: a main thread whose handover of main held 3 questions
  // got "this thread holds no topic" at every reply; save handover main takes --questions and --tasks). Its next step gives no
  // continuation and its record gets no turn state (P-045): the work files, results and continuation below stay on `work`.
  const facts = held.map((topic) => ({ topic, facts: topicFacts(topic, alarms, { turnEnd: now, now, itemsOnly: isMainTopic(topic) }) }));
  // No held topic: the items of the reply are the facts (an alarm first, as with a topic).
  const factsState = facts.length ? summaryState(facts.map((f) => f.facts)) : (alarms.timers.length || alarms.background.length || alarms.awaiting.length ? WAITING : (reply.questions?.length || reply.tasks?.length ? QUESTION : DONE));
  endState = factsState;
  const turnSource = before.turn_source || 'operator';
  // A harness that sends no reply text (field missing) cannot be checked; the second attempt of a turn passes (10.3).
  // Operator 2026-12-15: no turn ends while the thread's own edits lie uncommitted in a shared checkout (scripts/own-files.mjs):
  // the thread then waits, and the pull of another thread fails on them. First in the block, beside any other violation;
  // the second attempt passes (10.3) and the next turn gets the line.
  const left = typeof msg === 'string' ? uncommittedShared(before.own_edits) : [];
  if (left.length && input.stop_hook_active) lastSignals.push(UNCOMMITTED_REASON(left));
  const other = typeof msg === 'string' && !input.stop_hook_active && !writeErrors.length ? violationOf({ msg, reply, facts, alarms, factsState, unreadReplies, protocolOnly: before.turn_protocol_only === true, promise: laterWaker(alarmState, now) || alarms.awaiting.length ? null : laterPromise(msg, (reply.state || factsState) === DONE), given: (before.secret_given || []).filter((g) => !before.turn_started_at || g.at >= before.turn_started_at), keeper: serverKeeper(commsProjectName(ctx), before, now) }) : null;
  const vague = typeof msg === 'string' && !input.stop_hook_active && !writeErrors.length ? vagueBrain(msg, () => machineBrainNames(ctx.brainDir)) : null;
  if (vague) signals.unshift(VAGUE_BRAIN_NOTE(vague, brainName(ctx.brainDir)));
  if (typeof msg === 'string' && !input.stop_hook_active && !reply.state) signals.unshift(NO_STATE_NOTE); // first in the queue: the two lines of the next prompt go to work, not to form
  // The transcript is read only for a reply that admits an error (about 5 turns a day on this machine).
  const admitted = typeof msg === 'string' && !input.stop_hook_active && !writeErrors.length ? ownErrorAdmission(msg) : null;
  const ownError = admitted && !savedLesson(transcriptTurnTools(input.transcript_path, before.turn_started_at || '')) ? admitted : null;
  const forged = typeof msg === 'string' && !input.stop_hook_active ? forgedPageLinks(msg) : [];
  const violation = [left.length && !input.stop_hook_active ? UNCOMMITTED_REASON(left) : null, other, ownError ? OWN_ERROR_REASON(ownError) : null, forged.length ? `${forged.join('; ')}. Write the reply again with the right address` : null].filter(Boolean).join('. Also: ');
  if (violation) {
    // A blocked stop keeps the agent working: the turn record stays open and nothing of the state is written.
    flush();
    queue();
    return { decision: 'block', reason: `${violation}\n${finalRule(violation)}` };
  }
  // A unit of work ended and an index is over twice its limit: the consolidation is ordered here (scripts/index.mjs).
  // Only in a turn of the operator: a turn a bell or a message started ends without new work.
  if (typeof msg === 'string' && !input.stop_hook_active && factsState === DONE && turnSource === 'operator') {
    const order = consolidationOrder(ctx.brainDir, ctx.policy, now);
    if (order) { flush(); queue(); return { decision: 'block', reason: order }; }
  }
  // report-23589fde: the turn ends, so the secret files it got from request_secret go (T3 keeps them 24 h in clear text).
  // A background command or agent of the thread may still read them: they stay until a Stop with none running.
  // report-23fdf9cd: a value the agent did not save moves to local/tajomstva/ first; when that fails, the files stay for the next Stop.
  if (before.secret_files?.length && !taskRuns(before.wakers, now)) {
    try {
      if (before.secret_cards?.length) {
        keepSecrets(before.secret_cards, ctx.brainDir, await secretRoots(ctx));
      }
      removeSecretFiles(before.secret_files);
      patchThreadState(ctx.brainDir, ctx.thread, { secret_files: [], secret_cards: [] });
    } catch (err) { console.error(`secret files not kept: ${err.code || err.message}`); }
  }
  // Operator 2026-12-30: a secret of this machine is also in Bitwarden when it is connected, whoever wrote the file.
  if (bitwarden()) { try { syncLater(ctx.brainDir, [ctx.brainDir, ...await secretRoots(ctx)]); } catch (err) { console.error(`secrets not sent to Bitwarden: ${err.code || err.message}`); } }
  if (spent) clearTimer(ctx.brainDir, ctx.thread, (t) => sameTimer(t, waited));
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
  // A worker or a command in the background still uses its files, also when the reply ends with a question (report-4b089e82).
  tidyWork(ctx, work, { waiting: factsState === WAITING || reply.state === WAITING || taskRuns(before.wakers, now), now, signals });
  queue();
  const st = readThreadState(ctx.brainDir, ctx.thread);
  // The earliest timer, also one already due: it came due while this turn ran, so the closed turn carries it and wake rings
  // it at once (pilot nudge-why 2026-11-14).
  if (waitTimers(st).length) { const timer = threadTimers(st)[0]; return (await close({ next: timer.then, resumeAt: resumeAtFor(timer) }), {}); }
  const running = work.filter((t) => !lost.has(t.id));
  // A wait in Ďalší krok counts for the state, never for the continuation (P-011, isWaitStep).
  const steps = (t) => (handoverNextStep(t.handover) || []).filter((s) => !isWaitStep(s));
  const snooze = !running.some((t) => t.state !== 'paused' && steps(t).length) && running.find((t) => t.state === 'paused' && t.paused_until && Date.parse(t.paused_until) > Date.now());
  if (snooze) return (await close({ next: `pause of topic ${snooze.id} ended: run topic.mjs resume ${snooze.id}, then continue from handover`, resumeAt: snooze.paused_until }), {});
  // A background task or a schedule rings the thread itself; the step runs after it (10.2 point 1).
  if (validWaker(st)) return (await close(standingClose(st)), {});
  // P-026: the next step travels with the closed turn and wake rings "continue from handover"; resume_at makes it ring also
  // with the same step (plan O2), the cap of continue_max is counted at the wake; a stuck topic has no continuation.
  // A snapshot in this turn (skill snapshot): the operator clears the context next; a continuation would go on in the old one.
  const cont = snapshotThisTurn(st) ? null : running.find((t) => t.state !== 'paused' && steps(t).length && !stuckNow(ctx, t, st));
  await close(cont ? { next: steps(cont).join('; '), resumeAt: new Date(Date.now() + CONTINUE_RESUME_MS).toISOString() } : standingClose(st));
  return {};
}

/** Writes each handover of `writes` (topic -> fields) as save.mjs handover does; the errors as lines, [] when all are written. */
export async function writeReplyHandovers(ctx, writes, signals = []) {
  if (!writes?.size) return [];
  // Loaded only in a turn that writes: the write pulls in the stores and checks the hook does not need otherwise.
  const { writeHandover } = await import('../scripts/handover-write.mjs');
  const errors = [];
  // Serial: each write commits the brain (one git index); the hook pushes them together (pushTurn).
  for (const [topic, fields] of writes) {
    try {
      const w = writeHandover(ctx, topic, { fields, lenient: true, sync: false });
      errors.push(...(w.notes || []).map((n) => `${topic}: ${n}`));
      if (w.error) errors.push(`${topic}: ${w.error.split('\n').join('; ')}`);
      else if (w.merged?.added) signals.push(`handover ${topic}: ${w.merged.added} item(s) added to Hotové`);
    } catch (err) { errors.push(`${topic}: ${err.message.split('\n')[0]}`); }
  }
  return errors;
}

/**
 * Work files of the held topics (operator 2026-11-19, 13 GB in one domain): the helper folders are emptied and the older
 * snapshots of a series go unless the turn waits for a job, the backup folders of a topic keep together the first and the
 * last three backups, a work folder over the limit gives a line at most
 * once an hour; with that check go the work copies of skills that hold nothing new (scripts/work-classes.mjs). Layout 1 (scratch/) and topic main (shared by threads) are left alone.
 */
export function tidyWork(ctx, work, { waiting = false, now = Date.now(), signals = [] } = {}) {
  if (!work.length || !ctx.projectDir) return;
  const home = topicHome(ctx.brainDir, ctx.projectDir);
  if (!home || hasScratch(home)) return;
  const st = readThreadState(ctx.brainDir, ctx.thread);
  const check = !(st.tmp_checked_at && now - Date.parse(st.tmp_checked_at) < SIZE_CHECK_MS);
  const shown = st[SHOWN_FIELD] || [];
  for (const t of work) {
    const tmp = topicWorkDir(ctx.brainDir, ctx.projectDir, t.id);
    if (!tmp || !fs.existsSync(tmp)) continue;
    try {
      // An image this thread showed in T3 stays where it is (scripts/shown-images.mjs).
      const kept = shownTargets(shown, [tmp]);
      if (!waiting) clearHelpers(tmp, kept);
      pruneBackups(backupFolders(tmp).filter((d) => !shownTargets(kept, [d]).length));
      // Not while the turn waits for a job: it may read an older snapshot of its own.
      if (!waiting) pruneSeries(tmp, { keep: kept });
      // With the size check, once an hour: work copies of skills that hold only versions the git of the brain has.
      // Before the size line, so it counts what stays. Not while the turn waits for a job (it may run from a copy).
      const copies = check && !waiting ? skillCopiesLine(t.id, clearSkillCopies(ctx.brainDir, tmp, { now, keep: kept })) : null;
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
