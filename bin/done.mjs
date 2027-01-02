#!/usr/bin/env node
// Close a unit of work or a whole topic (P-029, P-005, P-006, P-011, P-020, P-036, P-044).
//   done.mjs [--topic-id <id>] --verified "<observation>"
//   done.mjs --topic [--topic-id <id>] --verified "<observation>" --knowledge "<what of the topic is written with save | nic nové>"
//            [--keep-copy] [--triage <file>]
//     layout 3 (flow v2 spec 5, 4.1, 4.6): a topic with files in topics/<id>/ outside tmp/ is not closed without --triage:
//     done lists them; each gets "<typ> <path>" (an output to vystupy/<typ>/ of the main target repo, the topic in its
//     header), "novy:<typ> <path>" (a new type: the operator approves it in a dialog of the turn), "zanikne <path>" or
//     "nejasne <path>" (a question to the operator; nothing moves). Then the topic branch is merged into the target branch
//     of every target repo in turn (the own clone of the workflow); a failed one leaves the topic open with the step
//     "dokončiť zlúčenie <repo>". A protected target branch is not merged: done asks for the merge of topic/<id> and
//     topic/<id>--obsah (gh pull request, else the exact command), writes it into Úlohy pre operátora and the topic stays
//     open until the merge; then done --topic again. Closed, topics/<id>/ ends (removed in git, no archive).
//   done.mjs --topic --cancel [--topic-id <id>]   only on the operator's instruction (spec 5.4): no triage, no merge;
//     the worktrees end, the topic branch stays on origin. Layout 3: topics/<id>/ ends, sources only on topic/<id>--obsah
//     get a merge request first (the topic stays open until it is merged). Older layouts: closed as by --topic (the archive)
//   A topic in mode discussion is closed only on the operator's instruction (spec 10.6 item 4, 5.2).
//   done.mjs --archive-closed [--project <brain>] [--dry-run]   (layout 2, the hidden archive)
//     layout 2: topics closed before that (state closed in temy/<id>/, only handover.md and .tema.json, no file in tmp/)
//     move to .brain/archive/topics/<id>/ in one commit with INDEX.md; closed topics with other work are only listed.
//     --dry-run lists without moving; --project takes the brain itself (a domain brain) or a project of it.
// A unit (no --topic) keeps the topic held by the thread; in a code topic it merges the topic branch into the main branch
// and keeps the copy (D-0011). --topic in a turn started by a message needs an answer of the operator in a dialog of it,
// unless the message was the supervisor's instruction (plan O7: done within the mandate, spec 5.2).
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, fail, nowIso, readText, git, gitRemote, removeTree, toPosix, escapeRe, SETTLE_CONFLICT } from '../scripts/util.mjs';
import { loadContext, isWakeTurn, supervisorTurn, dialogApprovedInTurn, inSubagent, foreignProjectCwd, resolveBrain, threadId, loadPolicy, brainScriptEnv, mainCheckout } from '../scripts/config.mjs';
import { ASK_MARK } from '../scripts/consent.mjs';
import { brainWrite, brainSync, withBrainLock, formatWriteResult, readHolder, isHolderOf } from '../scripts/brain.mjs';
import { unitHandover, renderHandover, sectionItems, QUESTIONS_SECTION, TASKS_SECTION } from '../scripts/brain-checks.mjs';
import { mergeWithIndex, INDEX_FILE, refreshIndex } from '../scripts/data-index.mjs';
import { closedTopicsPlan, archiveClosed, formatClosedPlan } from '../scripts/archive-closed.mjs';
import { heldTopics, readTopic, freePointMail, hasCodeCopy, codeCopyPath, topicRel, holderOp, closedTopicDir, topicRepoContext, isDiscussionMode, removeTaskCopies, worktreeEntry, finishWorktree, SETTLE_OWN_HOW, isStanding } from '../scripts/topic.mjs';
import { fieldsOp } from '../scripts/topic-files.mjs';
import { dataPath, dataRel, layoutOf, topicHome, topicWorkLabel, hasData } from '../scripts/layout.mjs';
import { closeTopicInMail } from '../scripts/comms.mjs';
import { buildIndexes } from '../scripts/index.mjs';
import { bellContinuation, clearTimer } from '../scripts/waker.mjs';
import { asList } from '../scripts/frontmatter.mjs';
import { PROJECT_KNOWLEDGE, REPO_HANDOVER } from '../scripts/repo-knowledge.mjs';
import { scratchReminder, citedScratch, topicResultsLabel } from '../scripts/materialy.mjs';
import { resultsActive, syncResults, citedWork, tmpOwner, savedLine, countFiles, hasWrites, writeRepoResults, resultsHome } from '../scripts/results.mjs';
import { readTopics } from '../scripts/records.mjs';
import { shownImages, shownTargets, recordShown } from '../scripts/shown-images.mjs';
import { handoverTask, confirmRefusal, bellRefusal, ownStepRequested, removeTopicTmp, parseTypeTriage, typeTriageListing, UNCLEAR, NEW_TYPE } from '../scripts/triage.mjs';
import { hasTypeTriage, targetRepos, targetRepoDir, targetBranch, targetProtected, topicBranch, contentBranch, contentWrite, contentWhere, outputTypes, withTopicHeader, onOrigin, mergedInto, mergeRequest } from '../scripts/target.mjs';
import { cloneMerge, fastForwardCheckout } from '../scripts/own-clone.mjs';
import { forkOf, forkOwner, followUpstream } from '../scripts/fork.mjs';
import { mergeRefusal } from '../scripts/topic-branches.mjs';
import { pushBranch } from '../scripts/push-hook.mjs';

/**
 * The verification in a commit of done: cut in the subject (a log line), whole in the body, where the list of the work
 * of the others reads it (scripts/missed.mjs; the cut one ended mid-sentence, "čísla zapísané ako ").
 */
const verifiedPart = (v) => ` (verified: ${String(v).slice(0, 60)})${String(v).length > 60 ? `\n\nverified: ${String(v).replace(/\s+/g, ' ').trim()}` : ''}`;

const args = parseArgs(process.argv.slice(2), { words: 1 });
const out = (s) => process.stdout.write(s + '\n');

/** Since when files in scratch/ belong to this unit: the last done of the topic, else the claim (P-062). */
function unitStart(ctx, id, topic) {
  const t = Date.parse(topic?.last_done || readHolder(ctx.brainDir, id)?.since || '');
  return Number.isFinite(t) ? t : NaN;
}

function pickTopic(ctx) {
  // A topic named in the call is that topic: `done <id>` and `--topic <id>` closed the held one, whatever they named.
  const named = args['topic-id'] || args._[0] || (typeof args.topic === 'string' ? args.topic : null);
  if (named) return String(named).toLowerCase();
  const all = heldTopics(ctx.brainDir, ctx.thread);
  // The persona main topic (P-045) is chosen only when the thread holds nothing else.
  const held = all.some((t) => t.kind !== 'main') ? all.filter((t) => t.kind !== 'main') : all;
  if (held.length === 1) return held[0].id;
  if (!held.length) {
    // A unit of work done in a thread without a topic is still closed (operator 2026-11-02: done kept bouncing back).
    if (!args.topic) return null;
    fail('this thread holds no topic: nothing to close with done --topic. Do not claim a topic (least of all main) just to close it; close the unit with done without --topic (P-026, P-037, P-045)');
  }
  fail(`this thread holds several topics (${held.map((t) => t.id).join(', ')}); pass --topic-id`);
}

function guard(ctx, id) {
  if (inSubagent()) fail('done refused in subagent (P-025)');
  if (!ctx.thread) fail('done needs a stable thread id (P-038)');
  brainSync(ctx.brainDir);
  const holder = readHolder(ctx.brainDir, id);
  if (!isHolderOf(holder, ctx.thread)) fail(`topic ${id} is held by ${holder.thread || 'nobody'}; only the holder closes it (P-037)`);
  if (!args.verified || args.verified === true) fail('state how the result was verified: --verified "<one observation>" (P-020)');
}

function guardThread(ctx) {
  if (inSubagent()) fail('done refused in subagent (P-025)');
  if (!ctx.thread) fail('done needs a stable thread id (P-038)');
  if (!args.verified || args.verified === true) fail('state how the result was verified: --verified "<one observation>" (P-020)');
}

// P-036: the closed thread leaves the active list. `settle` applies when the turn ends; `archive` of the own thread
// ends the provider stream at once and the turn fails (flow-public#6, seen on Windows and Linux).
// A thread that goes on with another topic (a finished topic replaced in place, operator 2026-12-06) needs no new session.
const nextSession = (ctx) => (heldTopics(ctx.brainDir, ctx.thread).length ? '' : ' Start a new session for the next topic (P-026).');
const SETTLE_THREAD = `thread: as the last step of this turn settle this thread (${SETTLE_OWN_HOW}); do not archive it, archiving the own thread fails the running turn (P-036)`;

function doneUnit(ctx, id) {
  if (!id && !args.verified) {
    // Thread without a topic and without work in this context (e.g. after /clear): done just closes the thread,
    // nothing is recorded and nothing needs verifying (operator 2026-11-02: done after /clear asked what to close).
    if (inSubagent()) fail('done refused in subagent (P-025)');
    out('thread closed: no topic and no recorded work in this thread, nothing to write. Do not ask the operator what to close (P-059).');
    if (process.env.T3CODE_THREAD_ID) out(SETTLE_THREAD);
    return;
  }
  if (id) guard(ctx, id);
  else guardThread(ctx);
  const ops = [];
  const notes = [];
  if (!id) {
    // No topic: nothing to hand over and nothing to write.
    out('unit closed: this thread held no topic, so there is no handover. The next unit of work starts in a new session with its own topic (skill workflow:topic, P-026).');
    if (process.env.T3CODE_THREAD_ID) out(SETTLE_THREAD);
    for (const n of notes) out(n);
    return;
  }
  // The topic stays held by this thread (D-0011: 22 of 27 web topics were micro-topics, their topic cycle was 44 % of the
  // calls); topic main is never free anyway (P-045). No state change, no free point; done --topic closes the topic.
  const topic = readTopic(ctx.brainDir, id);
  const main = topic?.kind === 'main';
  notes.unshift(scratchReminder(ctx.projectDir, unitStart(ctx, id, topic), id, ctx.brainDir));
  // The verified code of the unit goes into the main branch before anything is written, so a failed merge writes nothing
  // (D-0011: 5 questions "may I merge?", each answered with the recommended option, 5 887 s of waiting).
  // Layout 3 (spec 4.1): into the target branch of every target repo through the own clone; the copies stay.
  const merge = !hasCodeCopy(topic) ? null : hasTypeTriage(ctx.brainDir) ? unitMerge3(ctx, id, topic) : mergeCode(ctx, id, topic, { keepCopy: true, label: `done ${id}` });
  // Read after the merge, which can take long: the current handover, not the one from its start.
  const handoverRel = topicRel(ctx.brainDir, id, 'handover');
  ops.push({ path: handoverRel, content: unitHandover(readText(path.join(ctx.brainDir, handoverRel), ''), String(args.verified).replace(/\s+/g, ' ').trim()) });
  if (topic) ops.push(fieldsOp(ctx.brainDir, id, { last_done: nowIso() }));
  const res = brainWrite(ctx, { ops, message: `done ${id}: unit of work done${verifiedPart(args.verified)}` });
  out(formatWriteResult(res, [topicRel(ctx.brainDir, id, 'handover'), topicRel(ctx.brainDir, id, 'topicFile')]));
  if (merge) out(merge.note);
  const kept = 'the handover keeps Zadanie, Hotové and the items for the operator, Ďalší krok and Súbory are empty: an item that is answered or done leaves by the handover block of the reply (P-011).';
  if (main) out(`topic main stays held by ${ctx.thread} (persona main thread, never free, P-045); ${kept}`);
  else out(`topic ${id} stays held by ${ctx.thread}; ${kept} A follow-up on the same work (a remark, a fix) is the next unit in this topic, not a new topic; done --topic closes it (D-0011).`);
  const mail = freePointMail(ctx, id, { record: false });
  if (mail) out(mail);
  for (const n of notes.filter(Boolean)) out(n);
  for (const w of buildIndexes(ctx.brainDir, ctx.policy).warnings) out(`limit: ${w}`);
}

/** done (unit) of a code topic in layout 3: the topic branch of every target repo merged, the copies kept; a failure stops it. */
function unitMerge3(ctx, id, topic) {
  const settled = settleRepos(ctx, id, topic, targetRepos(ctx, topic).list, { unit: true });
  if (settled.failures.length) fail(`done ${id}: nothing written into brain${settled.lines.length ? ` (${settled.lines.join('; ')})` : ''}: ${settled.failures.map((f) => `${f.repo}: ${f.error}`).join('; ')}; settle it and run done again`);
  return { merged: true, note: settled.lines.join('\n') || 'nothing to merge' };
}

/**
 * Uncommitted files of the main checkout that the topic branch brings with the same content: the settings that connect
 * generated in the checkout and the topic committed (.workflow.json untracked, .gitignore and settings modified) blocked
 * the merge (Windows instance 2026-11-07, adopt). Same blob as in the branch: set back, the merge writes it again.
 * Anything else stays and is reported. `untracked`: only the files git does not track (removed here), else only the
 * tracked ones (set back to HEAD). The untracked ones go right before the merge that writes them again and every stop
 * after a set back puts the files back (putBack): a done that failed on a conflict had removed .workflow.json and every
 * later command said "brain unavailable" (audit 2026-11-22).
 */
function setBackSameAsBranch(dir, branch, untracked) {
  if (!branch) return [];
  const inBranch = new Set(git(['diff', '--name-only', 'HEAD', branch], { cwd: dir }).stdout.split('\n').filter(Boolean));
  const files = untracked ? git(['ls-files', '--others', '--exclude-standard'], { cwd: dir }).stdout.split('\n').filter(Boolean)
    : git(['diff', '--name-only', 'HEAD'], { cwd: dir }).stdout.split('\n').filter(Boolean);
  const done = [];
  for (const f of files) {
    if (!inBranch.has(f) || !fs.existsSync(path.join(dir, f))) continue;
    const want = git(['rev-parse', '--verify', '--quiet', `${branch}:${f}`], { cwd: dir });
    const have = git(['hash-object', '--', f], { cwd: dir });
    if (!want.ok || !have.ok || want.stdout !== have.stdout) continue;
    if (git(['cat-file', '-e', `HEAD:${f}`], { cwd: dir }).ok) git(['checkout', 'HEAD', '--', f], { cwd: dir });
    else { git(['rm', '--cached', '--quiet', '--ignore-unmatch', '--', f], { cwd: dir }); fs.rmSync(path.join(dir, f), { force: true }); }
    done.push(f);
  }
  return done;
}

/** The files setBackSameAsBranch took: in the working tree again with the content of `branch`, the index as HEAD has it. */
function putBack(dir, branch, files) {
  for (let i = 0; i < files.length; i += 100) {
    const part = files.slice(i, i + 100);
    if (git(['checkout', branch, '--', ...part], { cwd: dir }).ok) git(['reset', '--quiet', '--', ...part], { cwd: dir });
  }
}

/**
 * origin/<branch> into the local branch before the topic merges (report-67ff7842: a save writes the records of the repo to
 * origin through the own clone; a commit in the checkout made the local branch diverge, done merged into it alone and
 * pushed nothing, and the thread reconciled by hand with git pull --no-rebase and push). A fast-forward, else a merge as
 * git pull makes. Returns { reachable } or { error } (the merge aborted, nothing changed).
 */
function takeOrigin(dir, branch, label) {
  const fetch = git(['fetch', '--quiet', 'origin', branch], { cwd: dir });
  if (!fetch.ok) return { reachable: false, note: fetch.stderr.split('\n')[0] };
  const remote = git(['rev-parse', 'FETCH_HEAD'], { cwd: dir }).stdout;
  if (git(['merge-base', '--is-ancestor', remote, 'HEAD'], { cwd: dir }).ok) return { reachable: true };
  const m = mergeWithIndex(dir, ['--quiet', '--no-edit', '-m', `Merge origin/${branch} into ${branch} (${label})`, remote]);
  if (m.ok) return { reachable: true };
  const files = git(['diff', '--name-only', '--diff-filter=U'], { cwd: dir }).stdout.split('\n').filter(Boolean);
  git(['merge', '--abort'], { cwd: dir });
  return { error: files.length ? `conflicts in ${files.slice(0, 5).join(', ')}` : m.stderr.split('\n')[0] };
}

/**
 * A worktree copy out of its repo. Windows: a shell standing in the copy holds a file (EPERM, Windows instance
 * 2026-11-07); git then drops its entry and leaves the folder, and the rerun the old message asked for found no
 * repository there (audit 2026-11-22). The work is merged or given up by then, so a held file does not fail the step:
 * what can go goes, git forgets the entry. Returns the words about what stays ('' when nothing does).
 */
function dropWorktree(repo, copy) {
  const rm = git(['worktree', 'remove', '--force', copy], { cwd: repo });
  if (rm.ok) return '';
  const left = removeTree(copy);
  git(['worktree', 'prune'], { cwd: repo });
  return left ? ` except ${left} file(s) a program holds (${rm.stderr.split('\n')[0]}): remove the folder when it lets go` : '';
}

function mergeCode(ctx, id, topic, { keepCopy = !!args['keep-copy'], label = `done --topic ${id}`, close = false } = {}) {
  // A copy that claim made (topic created without one, e.g. a report intake) has no recorded path: the path claim used.
  const copy = topic.copy ? path.resolve(ctx.projectDir, topic.copy) : codeCopyPath(ctx, id);
  const branch = `topic/${id}`;
  if (!fs.existsSync(path.join(copy, '.git'))) return { merged: false, note: `no code copy at ${copy}; nothing to merge` };
  // What a removal that stopped left: the folder with its .git file, the entry in the repo gone. It is no repository, so
  // every git call in it failed and done said "conflicts in the copy" for good (audit 2026-11-22).
  const entry = worktreeEntry(copy);
  if (entry && !fs.existsSync(entry)) {
    const there = git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: ctx.projectDir }).ok;
    if (there && !git(['merge-base', '--is-ancestor', branch, 'HEAD'], { cwd: ctx.projectDir }).ok) fail(`${copy} is no git worktree any more (its entry in ${ctx.projectDir} is gone) and ${branch} is not merged: move what you need out of the folder, remove it, then topic.mjs copy ${id} makes the copy again from ${branch}`);
    const left = removeTree(copy);
    if (there) git(['branch', '-d', branch], { cwd: ctx.projectDir });
    return { merged: true, note: `${branch} was merged by an earlier run; the rest of its copy ${copy} removed${left ? ` (${left} file(s) a program holds stay)` : ''}` };
  }
  // A copy whose making stopped is finished first (scripts/topic.mjs).
  finishWorktree(copy);
  const dirtyCopy = git(['status', '--porcelain', '--untracked-files=no'], { cwd: copy }).stdout;
  if (dirtyCopy) fail(`code copy ${copy} has uncommitted changes; commit or discard them in the copy first`);
  const mainBranch = git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: ctx.projectDir }).stdout || 'main';
  // done and done --topic push the main branch after the merge (2026-11-14: 4 topics left it ahead of origin;
  // report-67ff7842: a unit merged into the local branch only, while save wrote to origin), as done of layout 3 does.
  const hasOrigin = git(['remote', 'get-url', 'origin'], { cwd: ctx.projectDir }).ok;
  const stays = close ? `topic ${id} stays open; ` : '';
  const again = close ? 'done --topic' : 'done';
  // A legacy clone copy: its branch is fetched first, so the comparison sees what the merge brings.
  const isWorktree = fs.statSync(path.join(copy, '.git')).isFile();
  // The commit, not the name: a later fetch moves FETCH_HEAD.
  const ref = git(['rev-parse', '--verify', '--quiet', isWorktree ? branch : (git(['fetch', '--quiet', copy, branch], { cwd: ctx.projectDir }).ok ? 'FETCH_HEAD' : branch)], { cwd: ctx.projectDir }).stdout || null;
  const setBack = setBackSameAsBranch(ctx.projectDir, ref, false);
  const stop = (message) => { putBack(ctx.projectDir, ref, setBack); fail(message); };
  if (setBack.length) out(`project checkout: ${setBack.length} uncommitted file(s) equal to ${branch} set back for the merge: ${setBack.slice(0, 5).join(', ')}${setBack.length > 5 ? ', …' : ''}`);
  const dirtyProject = git(['status', '--porcelain', '--untracked-files=no'], { cwd: ctx.projectDir }).stdout;
  if (dirtyProject) stop(`project checkout has uncommitted changes; commit or stash them before merging ${branch}: ${git(['diff', '--name-only', 'HEAD'], { cwd: ctx.projectDir }).stdout.split('\n').slice(0, 5).join(', ')}`);
  let pulled = false;
  if (hasOrigin) {
    const o = takeOrigin(ctx.projectDir, mainBranch, label);
    if (o.error) stop(`origin/${mainBranch} does not merge into local ${mainBranch} in ${ctx.projectDir} (${o.error}): nothing merged, ${mainBranch} not pushed; ${stays}reconcile ${mainBranch} with origin/${mainBranch}, push it, then rerun ${again}`);
    pulled = o.reachable;
    if (!pulled) out(`warning: origin unreachable (${o.note}): ${branch} merges into local ${mainBranch}, ${mainBranch} NOT pushed; push it when origin answers (git -C ${ctx.projectDir} pull --no-rebase origin ${mainBranch} && git -C ${ctx.projectDir} push origin ${mainBranch})`);
  }
  // A worktree (v3) shares the repo: it merges the local main branch directly; a legacy clone fetches it from its origin.
  const worktree = fs.statSync(path.join(copy, '.git')).isFile();
  if (!worktree) {
    const fetch = git(['fetch', '--quiet', 'origin', mainBranch], { cwd: copy });
    if (!fetch.ok) stop(`fetch of ${mainBranch} into the copy failed: ${fetch.stderr}`);
  }
  // Layout 2: INDEX.md is written again after the merge, not merged by lines (scripts/data-index.mjs).
  const merge = mergeWithIndex(copy, ['--quiet', '--no-edit', worktree ? mainBranch : 'FETCH_HEAD']);
  if (!merge.ok) {
    const files = git(['diff', '--name-only', '--diff-filter=U'], { cwd: copy }).stdout;
    git(['merge', '--abort'], { cwd: copy });
    stop(`merge of ${mainBranch} into ${branch} has conflicts in the copy: ${files.split('\n').join(', ')}; resolve them in ${copy}, verify, commit, then rerun`);
  }
  if (!worktree) {
    const fetchBranch = git(['fetch', '--quiet', copy, branch], { cwd: ctx.projectDir });
    if (!fetchBranch.ok) stop(`fetch of ${branch} from copy failed: ${fetchBranch.stderr}`);
  }
  // The repo HANDOVER is the project state (D-0002): a code topic that leaves it untouched is reported, not refused.
  const handoverRel = dataRel(ctx.projectDir, 'projectKnowledge', dataRel(dataPath(ctx.projectDir, 'projectKnowledge'), 'repoHandover'));
  const handoverDiff = git(['diff', '--name-only', `${mainBranch}...${worktree ? branch : 'FETCH_HEAD'}`, '--', handoverRel], { cwd: ctx.projectDir });
  if (handoverDiff.ok && !handoverDiff.stdout) out(`note: ${handoverRel} did not change in ${branch}; if the project state moved, update it (save.mjs handover --repo ${ctx.projectName} --file <file>, D-0002)`);
  const late = setBackSameAsBranch(ctx.projectDir, ref, true);
  setBack.push(...late);
  if (late.length) out(`project checkout: ${late.length} file(s) git does not track, equal to ${branch}, removed for the merge that writes them again: ${late.slice(0, 5).join(', ')}${late.length > 5 ? ', …' : ''}`);
  const mergeMain = mergeWithIndex(ctx.projectDir, ['--no-ff', '--quiet', '-m', `Merge ${branch} (${label})`, worktree ? branch : 'FETCH_HEAD']);
  if (!mergeMain.ok) {
    git(['merge', '--abort'], { cwd: ctx.projectDir });
    stop(`merge of ${branch} into ${mainBranch} failed: ${mergeMain.stderr}`);
  }
  let pushNote = '';
  if (pulled) {
    // Without --force: git refuses anything but a fast-forward of origin.
    const pushed = git(['push', '--quiet', 'origin', mainBranch], { cwd: ctx.projectDir });
    if (!pushed.ok) fail(`push of ${mainBranch} to origin failed (${pushed.stderr.split('\n')[0]}): ${branch} is merged into local ${mainBranch}, not pushed; ${stays}reconcile with origin/${mainBranch}, push, then rerun ${again}`);
    pushNote = `; pushed ${mainBranch} to origin`;
  }
  let held = '';
  if (!keepCopy) {
    const lost = lockLost(ctx, id);
    if (lost) fail(lost);
    // The task worktrees and local task branches end with the topic (spec 3.7); pushed ones stay on origin.
    for (const line of removeTaskCopies(worktree ? ctx.projectDir : copy, id)) out(line);
    // A worktree (v3) is removed through git, so the repo forgets it; its merged branch goes too. A legacy clone is a dir.
    if (worktree) {
      held = dropWorktree(ctx.projectDir, copy);
      git(['branch', '-d', branch], { cwd: ctx.projectDir });
      try { fs.rmdirSync(path.dirname(copy)); } catch { /* other topics of the repo remain */ }
    } else removeTree(copy); // a held file must not fail the close: the merge is done
  }
  return { merged: true, note: `${branch} merged into ${mainBranch}${pushNote}${keepCopy ? '' : `; copy ${copy} removed${held}`}` };
}

/**
 * Reminder of work file paths cited in the topic's worker results that still exist only there (D-0032 B1), or null. The
 * work files are in the topic home (a brain in layout 2, D-0056); data from outside goes to the sources of the project
 * repo, a result of the work to the work of the topic.
 */
function citedResults(ctx, id) {
  let text = '';
  try { text = fs.readFileSync(path.join(closedTopicDir(ctx.brainDir, id), layoutOf(ctx.brainDir).results), 'utf8'); } catch { return null; }
  const home = ctx.projectDir ? topicHome(ctx.brainDir, ctx.projectDir) : null;
  const cited = home ? citedScratch(home, text) : [];
  if (!cited.length) return null;
  const shown = cited.slice(0, 5).join(', ') + (cited.length > 5 ? `, … (+${cited.length - 5})` : '');
  const work = topicWorkLabel(ctx.brainDir, ctx.projectDir, id);
  // A brain of layout 3 as its own project keeps no sources (spec 4): only the results of the topic.
  const sources = hasData(ctx.projectDir, 'materialy') ? `${dataRel(ctx.projectDir, 'materialy', id)}/` : null;
  const results = topicResultsLabel(ctx.brainDir, ctx.projectDir, id);
  const where = results === sources || !sources ? results : `${sources} (data from outside, save.mjs source) or ${results} (a result of the work, save.mjs result)`;
  return `results: ${cited.length} ${work} path(s) cited in worker results of ${id} exist only in ${work} (not in git): ${shown}. Move data that cannot be fetched again to ${where} (skill workflow:save); the rest may stay (D-0032)`;
}

/**
 * Threads that held the topic before a takeover (claim --force): `took_over_from` of holder.json and, from the claim
 * history (commits of topics/<id>/holder.json), the holder before each forced claim. Never this thread.
 */
/**
 * P-078 (operator 2026-11-17: "pointa flow je, aby sa dôležité dáta a vedomosti ukladali, aby nedošlo k strate dôležitej
 * práce"): done --topic removes the work files of the topic (outside git). First the results of the topic bound to their
 * work files are synced (a source changed since the last turn) and the work files its handover cites or that were shown to
 * the operator are saved (`own`, not for --cancel); the work files of this topic another open topic cites in its handover
 * are saved into that topic. A cited folder of these work files refuses the close: the agent saves what of it is needed
 * and rewrites the line of the handover. What was saved is written before the refusal.
 */
function saveBeforeClose(ctx, id, { own = true } = {}) {
  if (!resultsActive(ctx.brainDir)) return;
  const mine = (abs) => tmpOwner(ctx.brainDir, abs)?.topic === id;
  const writes = [];
  const dirs = [];
  // Cited files the check for personal data cannot read (images) are not in git: they stay on this machine for a while.
  const keep = [];
  if (own) {
    const res = syncResults(ctx.brainDir, id, { ctx, policy: ctx.policy });
    if (hasWrites(res)) writes.push({ id, res });
    for (const d of res.dirs.filter(mine)) dirs.push({ by: id, dir: d });
    keep.push(...res.unread.filter(mine));
  }
  for (const t of readTopics(ctx.brainDir).filter((x) => x.id !== id && x.state !== 'closed')) {
    // A `tmp/…` path the other topic has no file for names a work file of this one when its handover names this topic
    // (a report 2026-12-08; report-4396e0aa: without the name it is a path of that topic whose work files are gone).
    const cited = citedWork(ctx.brainDir, t.id, t.handover, { or: id });
    for (const d of cited.dirs.filter(mine)) dirs.push({ by: t.id, dir: d });
    const files = cited.files.filter(mine);
    if (!files.length) continue;
    const res = syncResults(ctx.brainDir, t.id, { ctx, policy: ctx.policy, handover: t.handover, extra: files.map((abs) => ({ abs, via: 'handover' })), onlyExtra: true });
    if (hasWrites(res)) writes.push({ id: t.id, res });
    keep.push(...res.unread.filter(mine));
  }
  recordShown(ctx.brainDir, ctx.thread, keep);
  if (writes.length) {
    const message = `done --topic ${id}: results saved from the work files before they end (P-078)`;
    // The results of a topic with a project repo go into that repo first; a failure stops the close (the work files end with it).
    const repo = writeRepoResults(ctx, writes, { message });
    if (repo.failed.size) fail(`done --topic ${id} refused: ${[...repo.failed].map(([t, why]) => `the results of ${t} were not written into the repo of its project (${why})`).join('; ')}; nothing removed, the work files stay. Settle what the line names, then done --topic again (P-078)`);
    const ops = writes.flatMap((w) => w.res.ops);
    if (ops.length) out(formatWriteResult(brainWrite(ctx, { ops, internal: true, message }), [...new Set(ops.map((op) => op.path))]));
    for (const w of writes) { const line = savedLine(w.id, w.res); if (line) out(line); }
    for (const note of repo.notes) out(note);
  }
  // A cited folder without a file has nothing that ends with the topic: no refusal (report-3223e224, 2026-12-08: the
  // handover of another topic named `tmp/_pomocne/` of its own, and the closed topic had an empty folder of that name).
  const full = dirs.map((d) => ({ ...d, n: countFiles(d.dir) })).filter((d) => d.n > 0);
  if (full.length) {
    const rel = (abs) => path.relative(ctx.brainDir, abs).split(path.sep).join('/');
    fail(`done --topic ${id} refused: ${full.map((d) => `the handover of ${d.by} cites the folder ${rel(d.dir)}/ (${d.n} file(s))`).join('; ')}. The work files of ${id} end with the topic (outside git): save what of the folder is needed (save.mjs result <file> --topic <that topic>; a file from outside: save.mjs source), then rewrite the line of the handover to the saved files (save.mjs handover <topic> --done-replace "..": the whole Hotové; --done only adds), or remove the line when nothing of the folder is needed; then done --topic again (P-078, P-018)`);
  }
}

function previousHolders(ctx, id, holder = {}) {
  const found = [];
  if (holder?.took_over_from) found.push(String(holder.took_over_from).split(' on ')[0]);
  const log = git(['log', '--reverse', '--format=%s', '--', topicRel(ctx.brainDir, id, 'holderFile')], { cwd: ctx.brainDir });
  let current = null;
  const claim = new RegExp(`^topic claim ${escapeRe(id)} by (\\S+)( \\(force)?`);
  for (const line of log.ok ? log.stdout.split('\n') : []) {
    const m = claim.exec(line);
    if (!m) continue;
    if (m[2] && current && current !== m[1]) found.push(current);
    current = m[1];
  }
  return [...new Set(found)].filter((t) => t && t !== ctx.thread);
}

/** --knowledge is required: what of the topic is written with save, or "nic nové" (D-0059, both layouts). */
function knowledgeOf() {
  const k = args.knowledge;
  if (k === undefined || k === true || !String(k).trim()) fail('done --topic needs --knowledge "<what of the topic is written with save | nic nové>": knowledge (a fact, decision, procedure, rule) gained in the topic is written with save before the close, it is no file of the triage (D-0059, P-007). Write what is missing with save first, then name it here; "nic nové" when the topic brought no knowledge');
  return String(k).trim();
}

/**
 * Spec 5.2, 5.4, 10.6 item 4: cancelling a topic and closing a topic in mode discussion need the operator's instruction: a turn
 * the operator started, or an answer of the operator in a dialog of this turn. A message (also the supervisor's) is none.
 */
function operatorOnly(ctx, what) {
  if (!isWakeTurn(ctx.brainDir, ctx.thread) || dialogApprovedInTurn(ctx.brainDir, ctx.thread)) return null;
  return `${what} refused: only on the operator's instruction (spec 5.2, 5.4, 10.6 item 4), and this turn was started by a message; ask the operator (${ASK_MARK}), nothing written${bellContinuation(ctx.brainDir, ctx.thread)}`;
}

/**
 * The copies of the topic end with it, and with them every file that is in no commit. Asked once, before anything is
 * written, merged or removed (report-ff2019fb, 2026-12-31: finished graphics git did not track went with the worktree;
 * only --cancel looked at such files). Files git ignores do not count. A copy that stays (--keep-copy) loses nothing.
 */
function refuseLooseFiles(ctx, id, topic, what) {
  const copies = [];
  if (hasTypeTriage(ctx.brainDir)) for (const name of targetRepos(ctx, topic).list) copies.push(copyIn(ctx, id, topic, name));
  else if (hasCodeCopy(topic)) copies.push(topic.copy ? path.resolve(ctx.projectDir, topic.copy) : codeCopyPath(ctx, id));
  for (const copy of new Set(copies)) {
    if (!copy || !fs.existsSync(path.join(copy, '.git'))) continue;
    const entry = worktreeEntry(copy);
    if (entry && !fs.existsSync(entry)) continue; // no repository any more: mergeCode says what to do with it
    finishWorktree(copy);
    const loose = git(['-c', 'core.quotepath=off', 'status', '--porcelain'], { cwd: copy });
    if (!loose.ok) fail(`${what}: git cannot read the copy ${toPosix(copy)} (${loose.stderr.split('\n')[0]}); nothing written, nothing removed`);
    const rows = loose.stdout.split('\n').filter(Boolean).map((l) => l.replace(/^\s*\S{1,2}\s+/, ''));
    if (rows.length) fail(`${what}: the copy ${toPosix(copy)} ends with the topic and has ${rows.length} path(s) that are in no commit: ${rows.slice(0, 10).join(', ')}${rows.length > 10 ? ', …' : ''}. Commit what is a result into ${topicBranch(id)}, remove what is not needed, then run it again; nothing written, nothing removed`);
  }
}

function doneTopic(ctx, id) {
  const cancel = !!args.cancel;
  if (cancel) {
    if (inSubagent()) fail('done refused in subagent (P-025)');
    if (!ctx.thread) fail('done needs a stable thread id (P-038)');
    brainSync(ctx.brainDir);
    const holder = readHolder(ctx.brainDir, id);
    if (!isHolderOf(holder, ctx.thread)) fail(`topic ${id} is held by ${holder.thread || 'nobody'}; only the holder cancels it (P-037)`);
  } else guard(ctx, id);
  const knowledge = cancel ? null : knowledgeOf();
  const topic = readTopic(ctx.brainDir, id);
  if (!topic) fail(`topic ${id} does not exist`);
  if (topic.kind === 'main') fail('topic main is the persona main thread: it is never closed or archived (P-045)');
  if (isStanding(topic)) fail(`topic ${id} is standing (P-036): it has no end, a finished piece of work goes to its Hotové (done.mjs without --topic). Only when the operator ends the whole topic: topic.mjs standing ${id} off --operator-approved, then this command again`);
  if (cancel || isDiscussionMode(topic)) {
    const refusal = operatorOnly(ctx, cancel ? `done --topic --cancel ${id}` : `done --topic ${id} (mode discussion)`);
    if (refusal) fail(refusal);
  }
  // An answer of the operator in a dialog of this turn is the operator's instruction, the message never is (P-047; D-0011:
  // the topic stayed open after 2 questions and 1 599 s). The close the held topic's own handover or task orders runs too
  // (agent-alice/D-0094: the refusal armed a timer and a new turn for the same step). The supervisor's instruction is no
  // message of another agent: its turn may close the topic within the mandate (plan O7, spec 5.2).
  else if (isWakeTurn(ctx.brainDir, ctx.thread) && !supervisorTurn(ctx.brainDir, ctx.thread) && !dialogApprovedInTurn(ctx.brainDir, ctx.thread) && !ownStepRequested(ctx.brainDir, ctx.thread, id, 'done')) fail(`done --topic refused: this turn was started by a message, not the operator, and the operator approved nothing in a dialog of it (P-047, D-0011; ${ASK_MARK})${bellContinuation(ctx.brainDir, ctx.thread)}`);
  if (cancel || !args['keep-copy']) refuseLooseFiles(ctx, id, topic, `done --topic${cancel ? ' --cancel' : ''} ${id}`);
  // P-078: before the work files of the topic end, what is worth keeping from them is saved (or the close is refused).
  saveBeforeClose(ctx, id, { own: !cancel });
  if (hasTypeTriage(ctx.brainDir)) return cancel ? cancelTopic3(ctx, id, topic) : doneTopic3(ctx, id, topic, knowledge);
  if (args.triage !== undefined) fail('--triage: a brain of data 2.1 only (spec 5); this brain is older, migrate it first');
  const holder = readHolder(ctx.brainDir, id);
  let merge = { merged: false, note: 'discussion topic, no code' };
  if (hasCodeCopy(topic)) merge = cancel ? leaveCode(ctx, id, topic) : mergeCode(ctx, id, topic, { close: true });
  const end = { state: 'closed', closed: nowIso(), closed_by: ctx.thread, merged: merge.merged, ...(cancel ? { cancelled: true } : { verified: String(args.verified), knowledge }) };
  const closed = { ...topic, ...end };
  const L = layoutOf(ctx.brainDir);
  // Layout 1: the topic folder moves to the archive. Layout 2: the topic stays in temy/<id>/ with state closed and a free
  // holder in its .tema.json (one op: topic and holder merge into one file).
  const inPlace = !L.topicArchive;
  const archived = inPlace ? topicRel(ctx.brainDir, id) : dataRel(ctx.brainDir, 'topicArchive', id);
  const ops = inPlace
    ? [fieldsOp(ctx.brainDir, id, end), holderOp(ctx.brainDir, id, {})]
    : [
      { from: topicRel(ctx.brainDir, id), to: archived },
      { path: `${archived}/${L.topicFile}`, content: JSON.stringify(closed, null, 2) + '\n' },
      { path: `${archived}/${L.holderFile}`, content: '{}\n' },
    ];
  const res = closeWrite(ctx, id, () => brainWrite(ctx, { ops, internal: true, message: cancel ? `done --topic --cancel ${id}: cancelled on the operator's instruction, ${inPlace ? 'closed' : 'archived'}` : `done --topic ${id}: ${inPlace ? 'closed' : 'archived'}${verifiedPart(args.verified)}` }));
  out(formatWriteResult(res, [inPlace ? topicRel(ctx.brainDir, id, 'topicFile') : `${archived}/`]));
  if (!cancel) out(`knowledge: ${knowledge}`);
  for (const dir of removeTopicTmp(ctx.brainDir, ctx.projectDir, id)) out(`tmp: ${dir} removed (outside git, work files of the closed topic)`);
  out(merge.note);
  out(`topic ${id} ${inPlace ? `closed (stays in ${archived}/ with state closed)` : 'closed and archived'}.${nextSession(ctx)}`);
  const scratch = scratchReminder(ctx.projectDir, unitStart(ctx, id, topic), id, ctx.brainDir);
  if (scratch) out(scratch);
  const cited = citedResults(ctx, id);
  if (cited) out(cited);
  closedTail(ctx, id, holder, topic);
}

/**
 * Another thread took the topic over while this command merged (the holder is checked at its start, the merge and its push
 * take seconds to minutes): the topic and its code copy belong to that thread now. The reason to stop, or null.
 */
function takenOver(ctx, id) {
  const holder = readHolder(ctx.brainDir, id);
  return isHolderOf(holder, ctx.thread) ? null : `done --topic ${id}: lock lost, ${holder.thread || 'nobody'} holds the topic now (P-037): the topic stays open, nothing more is removed; what was merged before stays merged`;
}

/**
 * takenOver with the takeovers of other machines: without the fetch the close went out over them (review 2027-01-02). Not
 * `recent`: the sync at the start of the command is older than the merge, and one fetch a close is cheaper than a lost topic.
 */
function lockLost(ctx, id) {
  brainSync(ctx.brainDir);
  return takenOver(ctx, id);
}

/**
 * The last write of done on a topic, under one lock with the last look at its holder. In layout 3 the code copies go only
 * after it: a topic that stays open keeps its copy. The push may bring the topic back with the holder of another machine.
 */
function closeWrite(ctx, id, write) {
  // fail() ends the process, so it waits until the lock is free.
  const before = lockLost(ctx, id);
  if (before) fail(before);
  const res = withBrainLock(ctx.brainDir, () => { const refused = takenOver(ctx, id); return refused ? { refused } : write(); });
  if (res.refused) fail(res.refused);
  const back = hasTypeTriage(ctx.brainDir) && readTopic(ctx.brainDir, id) ? takenOver(ctx, id) : null;
  if (back) {
    const rel = topicRel(ctx.brainDir, id, 'handover');
    const sha = git(['log', '-1', '--diff-filter=D', '--format=%h', '--', rel], { cwd: ctx.brainDir }).stdout;
    fail(`${back}${sha && !fs.existsSync(path.join(ctx.brainDir, rel)) ? `; its handover went with the close: git -C ${toPosix(ctx.brainDir)} show ${sha}^:${rel}, and tell the holder` : ''}`);
  }
  return res;
}

/** After a topic closed: the mail service closes it, the thread is settled (P-036, P-045), the previous holders named. */
function closedTail(ctx, id, holder, topic) {
  // The mail closes the topic too: new mail gets 410 at once, waiting mail bounces to its senders (alice 2026-11-02).
  const comms = closeTopicInMail(ctx, id, topic);
  if (comms.ok) out(`mail: topic ${id} closed in the mail service (new mail refused, waiting mail returned to the senders)`);
  else if (!comms.skipped) out(`mail: closing ${id} in the mail service failed (${comms.reason}); ${comms.unavailable ? 'the next session start of this brain does it again' : 'the mail refused it, it is not repeated'}`);
  // P-036: the topic's T3 thread is settled with the topic (only inside T3). A thread that also holds the persona main
  // topic is never settled or archived (P-045; alice 2026-11-02: main stayed held by an archived thread and @alice/main went unread).
  // The thread is settled only when it holds no other open topic after this one.
  const held = heldTopics(ctx.brainDir, ctx.thread);
  const holdsMain = held.some((t) => t.kind === 'main');
  // A timer set for the closed topic rang the thread later for work that had ended. A thread with another topic keeps its timers.
  const timers = held.length ? [] : clearTimer(ctx.brainDir, ctx.thread, (t) => !t.standing);
  if (timers.length) out(`timers: ${timers.length} timer(s) of this thread ended with the topic: ${timers.map((t) => `"${String(t.then || '').slice(0, 120)}" (${t.at})`).join(', ')}; still needed: timer.mjs set again`);
  if (holdsMain) out('thread: this thread holds the persona main topic, so it stays open: do not settle or archive it (P-045)');
  else if (held.length) out(`thread: this thread still holds topic ${held.map((t) => t.id).join(', ')}, so it stays open: do not settle or archive it (P-036)`);
  else if (process.env.T3CODE_THREAD_ID) out(SETTLE_THREAD);
  // A topic taken over (claim --force) leaves the previous holder's thread open in T3: settle it too. The t3 CLI has no
  // settle (t3 thread: list, start, send, show), so done names the step. Not for a thread that holds another open topic:
  // auto-close reads a settle as the operator's word and closes that topic, also with open questions (report-7899f2fa).
  for (const prev of previousHolders(ctx, id, holder)) {
    const other = heldTopics(ctx.brainDir, prev);
    if (other.length) out(`thread: the previous holder thread ${prev} still holds topic ${other.map((t) => t.id).join(', ')}, so it stays open: do not settle or archive it (P-036)`);
    else out(`thread: settle the previous holder thread ${prev} (t3_thread_organize action settle threadId ${prev}; an archived thread first unarchive)`);
  }
  for (const w of buildIndexes(ctx.brainDir, ctx.policy).warnings) out(`limit: ${w}`);
}

// ---------------------------------------------------------------------------------------------------------------------
// Data layout 3 (flow v2 spec 5, 4.1, 4.6; plan B12, O14)

/** The worktree (or legacy clone) of the topic in target repo `name`, or null. */
function copyIn(ctx, id, topic, name) {
  let p = null;
  if (ctx.domain) p = codeCopyPath(ctx, id, name);
  else if (topic.copy && (!topic.repo || topic.repo === name)) p = path.resolve(ctx.projectDir, topic.copy);
  return p && fs.existsSync(path.join(p, '.git')) ? p : null;
}

/** The topic branch of a repo is on origin with all its commits: pushed from its worktree (and from a legacy clone). */
function pushTopicBranch(dir, copy, branch) {
  if (copy) {
    const dirty = git(['status', '--porcelain', '--untracked-files=no'], { cwd: copy }).stdout;
    if (dirty) return `code copy ${copy} has uncommitted changes; commit or discard them in the copy first`;
    if (!fs.statSync(path.join(copy, '.git')).isFile()) { const p = pushBranch(copy, branch); if (p) return p; }
  }
  if (!git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: dir }).ok) return null;
  return pushBranch(dir, branch);
}

/**
 * Per target repo in turn (spec 4.1): the topic branch merged into the target branch in the own clone of the workflow, or
 * for a protected target branch a merge request for topic/<id> and topic/<id>--obsah (O14). contentOnly (cancel, 5.4):
 * only topic/<id>--obsah is asked for, nothing merged. unit (done without --topic): merged where it may, nothing asked for. Returns { lines, failures: [{ repo, error }], requests:
 * [{ repo, head, base, url, command, how }] }.
 */
function settleRepos(ctx, id, topic, names, { contentOnly = false, unit = false } = {}) {
  const lines = [];
  const failures = [];
  const requests = [];
  const branch = topicBranch(id);
  for (const name of names) {
    const dir = targetRepoDir(ctx, name);
    if (!dir) { failures.push({ repo: name, error: 'the repo is not on this machine' }); continue; }
    const copy = copyIn(ctx, id, topic, name);
    const hasOrigin = git(['remote', 'get-url', 'origin'], { cwd: dir }).ok;
    if (!hasOrigin) {
      if (!contentOnly && (copy || git(['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { cwd: dir }).ok)) failures.push({ repo: name, error: `${name} has no remote origin: the topic branch is merged through the own clone of the workflow (spec 4.1); git -C ${dir} remote add origin <url>` });
      continue;
    }
    if (!contentOnly) {
      const pushed = pushTopicBranch(dir, copy, branch);
      if (pushed) { failures.push({ repo: name, error: pushed }); continue; }
    }
    const fetch = gitRemote(['fetch', '--quiet', '--prune', 'origin'], { cwd: dir });
    if (!fetch.ok) { failures.push({ repo: name, error: `fetch from origin failed: ${fetch.stderr.split('\n')[0]}` }); continue; }
    const target = targetBranch(dir);
    const request = (head, opts = {}) => mergeRequest(dir, { head, base: target, title: `${head} -> ${target} (topic ${id})`, body: `Topic ${id}: ${topic.subject || ''}\n\nMerge request of done --topic (flow v2, spec 4.1, 4.6).`, ...opts });
    const upstream = forkOf(dir);
    if (upstream) {
      // A fork (scripts/fork.mjs): its target branch only follows the upstream's. No merge commit and no INDEX.md of
      // the workflow there; the topic branch goes to the upstream by a pull request (a shop app 2026-11-30: done would
      // have merged the branch into main of the public fork although the upstream had merged its pull request).
      if (contentOnly) continue;
      const up = gitRemote(['fetch', '--quiet', '--prune', 'upstream'], { cwd: dir });
      if (!up.ok) { failures.push({ repo: name, error: `fetch from upstream failed: ${up.stderr.split('\n')[0]}` }); continue; }
      let open = !mergedInto(dir, branch, target, 'upstream');
      if (open && unit) { lines.push(`${name}: a fork of ${upstream}: ${branch} goes there by a pull request, done --topic asks for it`); continue; }
      if (open) {
        const owner = forkOwner(dir);
        // The pull request in another developer's repo is a publication (a shop app 2026-11-30): done reads an existing
        // one and opens none, and the command carries no data of the topic (ID, subject) in its title or description.
        const req = request(owner ? `${owner}:${branch}` : branch, { repo: upstream, create: false, title: '<title>', body: '<description>', tip: git(['rev-parse', `refs/remotes/origin/${branch}`], { cwd: dir }).stdout.trim() });
        open = !req.merged;
        if (open) {
          const how = req.url ? req.how : `${req.how}: a request in the repo of another developer is opened only with the operator's consent, with your own title and description (no data of the workflow)`;
          requests.push({ repo: name, head: branch, base: `${upstream}:${target}`, ...req, how });
          lines.push(`${name}: ${branch} -> ${upstream}:${target}: ${req.url ? `${how} ${req.url}` : `${how}; after the consent: ${req.command}`}`);
          continue;
        }
      }
      if (unit) continue;
      const follow = followUpstream(dir, target);
      const note = follow.moved ? fastForwardCheckout(dir, target) : follow.note;
      lines.push(`${name}: ${onOrigin(dir, branch) ? `${branch} is in ${target} of ${upstream}` : `nothing to merge into ${target} of ${upstream}`}${follow.moved ? `; ${target} of the fork moved to it (fast-forward)` : ''}${note ? `; ${note}` : ''}`);
      continue;
    }
    const heads = [...(contentOnly ? [] : [branch]), contentBranch(id)].filter((b) => onOrigin(dir, b) && !mergedInto(dir, b, target));
    if (!heads.length) { lines.push(`${name}: nothing to merge into ${target}${onOrigin(dir, branch) ? ` (${branch} is in it)` : ''}`); continue; }
    // Work on paths of an older data layout (a branch forked before the migration) never merges (a shop repo 2026-11-16).
    const refusal = heads.map((h) => mergeRefusal(dir, `origin/${h}`, `origin/${target}`)).find(Boolean);
    if (refusal) { failures.push({ repo: name, error: refusal }); continue; }
    if (unit && targetProtected(dir)) { lines.push(`${name}: target branch ${target} is protected: done --topic asks for the merge of ${heads.join(', ')} (spec 4.1)`); continue; }
    if (targetProtected(dir) || contentOnly) {
      for (const head of heads) {
        const req = request(head, { tip: git(['rev-parse', `refs/remotes/origin/${head}`], { cwd: dir }).stdout.trim() });
        // The operator merged the request by a squash or a rebase: the branch is not in the history of the target.
        if (req.merged) { lines.push(`${name}: ${head} is in ${target} (${req.how} ${req.url})`); continue; }
        requests.push({ repo: name, head, base: target, ...req });
        lines.push(`${name}: ${head} -> ${target}: ${req.url ? `${req.how} ${req.url}` : `${req.how}; the operator runs: ${req.command}`}`);
      }
      continue;
    }
    try {
      const env = brainScriptEnv();
      const m = cloneMerge(dir, { branch: target, from: branch, message: `Merge ${branch} (done --topic ${id})`, env, indexFiles: [INDEX_FILE], index: (c) => refreshIndex(c, env) });
      lines.push(`${name}: ${branch} merged into ${target} (${m.sha}), pushed from the own clone of the workflow${m.notes.length ? `; ${m.notes.join('; ')}` : ''}`);
    } catch (err) { failures.push({ repo: name, error: err.message }); }
  }
  return { lines, failures, requests };
}

/** Items of the handover section, [] when none. */
const itemsOf = (text, heading) => sectionItems(text, heading) || [];

/**
 * The handover of a topic that stays open after done (spec 4.1): Ďalší krok "dokončiť zlúčenie <repo>" per failed repo,
 * the merge requests in Úlohy pre operátora (one item each, an earlier request of the same branch replaced).
 */
function openHandover(ctx, id, { done = [], files = [], failures = [], requests = [] }) {
  let previous = '';
  try { previous = fs.readFileSync(path.join(ctx.brainDir, ...topicRel(ctx.brainDir, id, 'handover').split('/')), 'utf8'); } catch { /* none */ }
  const heads = new Set(requests.map((r) => `${r.repo} ${r.head}`));
  const oldTasks = itemsOf(previous, TASKS_SECTION).filter((t) => !/^zlúčiť topic\//.test(t) || ![...heads].some((h) => t.includes(h.split(' ')[1]) && t.includes(h.split(' ')[0])));
  const task = (r) => `zlúčiť ${r.head} do ${r.base} v repe ${r.repo}: ${r.url ? `žiadosť ${r.url}` : `žiadosť cez gh nevznikla (${r.how}), príkaz: ${r.command}`}; po zlúčení napíš do vlákna, téma dokončí done --topic`;
  return renderHandover({
    task: handoverTask(previous),
    done: [...itemsOf(previous, '## Hotové'), ...done],
    next: failures.map((f) => `dokončiť zlúčenie ${f.repo}: ${String(f.error).split('\n')[0].slice(0, 300)}; potom done --topic znova`),
    files: [...itemsOf(previous, '## Súbory'), ...files],
    questions: itemsOf(previous, QUESTIONS_SECTION),
    tasks: [...oldTasks, ...requests.map(task)],
  });
}

/**
 * Remove the worktrees (and legacy clones) of the topic in its target repos, with its task worktrees and local task branches
 * (spec 3.7); the branches stay on origin.
 */
function removeCopies(ctx, id, topic, names, keepBranch = new Set()) {
  const lines = [];
  for (const name of names) {
    const dir = targetRepoDir(ctx, name);
    if (dir) lines.push(...removeTaskCopies(dir, id));
    const copy = copyIn(ctx, id, topic, name);
    if (!copy) continue;
    let held = '';
    if (fs.statSync(path.join(copy, '.git')).isFile() && dir) {
      held = dropWorktree(dir, copy);
      // A branch that is on no origin is the only place of its commits (cancel): it stays.
      if (!keepBranch.has(name)) git(['branch', '-D', topicBranch(id)], { cwd: dir });
      try { fs.rmdirSync(path.dirname(copy)); } catch { /* other topics of the repo remain */ }
    } else removeTree(copy); // a held file must not fail the close: the merge is done
    lines.push(`copy ${copy} removed${held}`);
  }
  return lines;
}

/** Triage of layout 3 (spec 5): { listing } | { plan, moves } | { none } ; refusals fail with nothing written. */
function typeTriage(ctx, id, files, main, home) {
  if (!files.length) {
    if (args.triage !== undefined) fail(`--triage: topic ${id} has no files outside tmp/; run done --topic without --triage`);
    return { none: true, moves: [], drop: [] };
  }
  if (main?.dir && git(['remote', 'get-url', 'origin'], { cwd: main.dir }).ok) gitRemote(['fetch', '--quiet', 'origin'], { cwd: main.dir });
  const types = main?.dir ? outputTypes(main.dir) : [];
  if (args.triage === undefined) return { listing: typeTriageListing(id, files, types, main) };
  if (args.triage === true) fail('--triage needs the file with the list: --triage <file>');
  const bell = bellRefusal(ctx.brainDir, ctx.thread, 'done --topic --triage', { topic: id, step: 'done' }, { supervisor: true });
  if (bell) fail(bell);
  let text;
  try { text = fs.readFileSync(path.resolve(String(args.triage)), 'utf8'); } catch (err) { fail(`--triage: cannot read ${args.triage}: ${err.message}`); }
  const plan = parseTypeTriage(text, files, types);
  if (plan.errors.length) fail(`--triage: nothing written:\n${plan.errors.join('\n')}`);
  if (plan.unclear.length) fail(`--triage: ${plan.unclear.length} file(s) marked ${UNCLEAR}, nothing written, the topic stays open: ${plan.unclear.join(', ')}. Ask the operator where each goes (spec 5.3: AskUserQuestion, the type you propose first), write the answer as its line ("<typ> <path>", "${NEW_TYPE}:<typ> <path>" or "zanikne <path>") and run done --topic ... --triage <file> again in the turn of the answer`);
  if (plan.outputs.length && !main?.dir) fail(`--triage: nothing written: ${main?.error || `topic ${id} has no target repo`}; its files can only end ("zanikne <path>")`);
  if (plan.newTypes.length) {
    const refusal = confirmRefusal(ctx.brainDir, ctx.thread, `done --topic --triage (new type ${plan.newTypes.join(', ')})`);
    if (refusal) fail(`${refusal}\nA new type of outputs is the operator's choice (spec 5.3): propose ${plan.newTypes.map((t) => `vystupy/${t}/`).join(', ')} in the dialog; nothing written, nothing moved, the topic stays open`);
  }
  const root = plan.outputs.length ? dataRel(main.dir, 'outputs') : null;
  const targets = new Map();
  const moves = [];
  for (const o of plan.outputs) {
    const to = `${root}/${o.type}/${path.posix.basename(o.rel)}`;
    if (targets.has(to)) fail(`--triage: nothing written: ${o.rel} and ${targets.get(to)} both go to ${to}; rename one in the topic first`);
    targets.set(to, o.rel);
    const raw = home.read(o.rel);
    if (!raw) fail(`--triage: nothing written: ${home.label(o.rel)} cannot be read`);
    const { content, header } = withTopicHeader(o.rel, raw, id);
    moves.push({ rel: o.rel, from: home.label(o.rel), to, content, header, type: o.type, isNew: o.isNew });
  }
  return { plan, moves, drop: plan.drop };
}

/**
 * Write the outputs of the triage into the main target repo (its target branch, or topic/<id>--obsah when protected).
 * `leave`: the sorted results of the topic that lie in this repo (topics/<id>/, scripts/results.mjs) leave it in the same
 * commit: an output is moved, a file that ends is removed (the history of git keeps it).
 */
function writeOutputs(ctx, id, main, moves, leave = []) {
  if (!moves.length && !leave.length) return null;
  const res = contentWrite(ctx, main.dir, id, {
    message: moves.length ? `done --topic ${id}: outputs of the topic (${moves.map((m) => m.to).join(', ').slice(0, 200)})` : `done --topic ${id}: results of the topic end (${leave.length} file(s))`,
    ops: (clone) => [...moves.flatMap((m) => {
      const abs = path.join(clone, ...m.to.split('/'));
      if (fs.existsSync(abs)) {
        // A rerun (a merge failed before) finds its own output there: unchanged, nothing to write.
        if (Buffer.compare(fs.readFileSync(abs), Buffer.from(m.content)) === 0) return [];
        throw new Error(`${main.name}/${m.to} exists already with other content (a conflict in content, spec 4.1): ${SETTLE_CONFLICT}; put the right content into ${m.from} in the topic, or rename it when both hold`);
      }
      return [{ path: m.to, content: m.content }];
    }), ...leave.map((rel) => ({ path: rel, remove: true }))],
  });
  return res;
}

/** The removal of topics/<id>/ (layout 3): images a thread showed in T3 stay in its tmp/ (scripts/shown-images.mjs). */
function topicRemoval(ctx, base) {
  return { path: base, remove: true, spare: shownTargets(shownImages(ctx.brainDir), [path.join(ctx.brainDir, base)]) };
}

function doneTopic3(ctx, id, topic, knowledge) {
  const holder = readHolder(ctx.brainDir, id);
  const targets = targetRepos(ctx, topic);
  const mainDir = targets.main ? targetRepoDir(ctx, targets.main) : null;
  // The files of the topic: its results where they lie (the repo of its project, else the brain; scripts/results.mjs).
  const home = resultsHome(ctx, id);
  // A topic whose results lie in the repo of its project sorts them into the outputs of that repo, also when its record
  // names no target repo (the project it was created in).
  // A repo without the folder of outputs (no data version: an app, a plugin) is a target of code only: `error` says so, the
  // triage then takes the lines that end (it threw on every triage, 2026-12-31).
  const main = targets.main ? (!mainDir ? { name: targets.main, error: `target repo ${targets.main} is not on this machine` }
    : hasData(mainDir, 'outputs') ? { name: targets.main, dir: mainDir }
      : { name: targets.main, error: `the repo ${targets.main} has no folder for outputs (vystupy/); a finished output the repo needs goes there in a commit of your own` })
    : home.repo ? { name: home.repo.name, dir: home.repo.dir }
      : { error: `topic ${id} has no target repo (no repos in .tema.json, no default_repo in the policy of the domain brain, spec 4.5)` };
  const files = home.files();
  const triage = typeTriage(ctx, id, files, main, home);
  if (triage.listing) { out(triage.listing); return; }
  const base = topicRel(ctx.brainDir, id);
  const sorted = [...triage.moves.map((m) => m.rel), ...triage.drop];
  // 1. Outputs into the main target repo first: a refused write leaves the brain as it is (the files stay in the topic).
  let written = null;
  try { written = writeOutputs(ctx, id, main, triage.moves, home.repo ? sorted.filter((r) => home.inRepo(r)).map((r) => home.rel(r)) : []); }
  catch (err) { fail(`done --topic ${id}: writing the outputs into ${main.name} failed, nothing written into brain (the topic stays open with its files): ${err.message}`); }
  if (written && triage.moves.length) out(`outputs: ${triage.moves.map((m) => `${m.from} -> ${main.name}/${m.to}${m.header ? '' : ' (not markdown: no topic header)'}`).join(', ')} [${contentWhere(written)}]`);
  const triageDone = [
    ...triage.moves.map((m) => `triáž: ${m.from} -> ${main.name}/${m.to}${m.isNew ? ` (nový typ ${m.type}, schválil operátor)` : ''}`),
    ...(triage.drop.length ? [`triáž: zanikne ${triage.drop.map((r) => home.label(r)).join(', ')}`] : []),
  ];
  // 2. The topic branches per target repo (spec 4.1).
  const settled = settleRepos(ctx, id, topic, targets.list);
  for (const line of settled.lines) out(line);
  // The sorted files leave the topic folder of the brain (a result of a project repo left it in the commit above).
  const inBrain = home.repo ? home.brain : home;
  const removals = sorted.filter((r) => inBrain.has(r)).map((r) => ({ path: `${base}/${r}`, remove: true }));
  if (settled.failures.length || settled.requests.length) {
    // The topic stays open: the sorted files leave it (they are in the target repo or end), the handover says what is left.
    const handover = { path: topicRel(ctx.brainDir, id, 'handover'), content: openHandover(ctx, id, { done: triageDone, files: triage.moves.map((m) => `${main.name}/${m.to}`), failures: settled.failures, requests: settled.requests }) };
    const res = closeWrite(ctx, id, () => brainWrite(ctx, { ops: [...removals, handover], internal: true, message: `done --topic ${id}: stays open (${settled.failures.length ? `merge failed in ${settled.failures.map((f) => f.repo).join(', ')}` : `merge requested in ${[...new Set(settled.requests.map((r) => r.repo))].join(', ')}`})` }));
    out(formatWriteResult(res, [handover.path, ...removals.map((r) => r.path)]));
    for (const f of settled.failures) out(`merge: ${f.repo} failed: ${f.error}`);
    if (settled.requests.length) out(`topic ${id} stays open (state otázka): the merge request(s) are in Úlohy pre operátora of its handover; once the operator merged them and wrote into this thread, run done --topic again (spec 4.1)`);
    if (settled.failures.length) fail(`done --topic ${id}: the topic stays open with the step "dokončiť zlúčenie ${settled.failures.map((f) => f.repo).join(', ')}" in its handover; the other repos are merged (spec 4.1)`);
    return;
  }
  // 3. Closed: topics/<id>/ ends (removed in git, no archive, spec 5), the worktrees go, the branch stays on origin.
  const res = closeWrite(ctx, id, () => brainWrite(ctx, { ops: [topicRemoval(ctx, base)], internal: true, message: `done --topic ${id}: closed, topic removed${verifiedPart(args.verified)}` }));
  out(formatWriteResult(res, [`${base}/`]));
  for (const line of args['keep-copy'] ? [] : removeCopies(ctx, id, topic, targets.list)) out(line);
  for (const line of triageDone) out(line);
  out(`knowledge: ${knowledge}`);
  for (const dir of removeTopicTmp(ctx.brainDir, ctx.projectDir, id)) out(`tmp: ${dir} removed (outside git, work files of the closed topic)`);
  out(`topic ${id} closed: ${base}/ removed in git (its history keeps it).${nextSession(ctx)}`);
  closedTail(ctx, id, holder, topic);
}

/** A cancelled topic (spec 5.4) keeps its commits: its branch on origin, or in a repo without one. Returns the names of those repos. */
function leaveBranches(ctx, id, topic, names) {
  // The topic branch goes to origin before its worktree is removed (it stays there, 5.4). A repo without origin keeps the
  // branch locally: the cancel removed it with the copy and said "stays on origin" (audit 2026-11-22). Files in no
  // commit stopped the cancel before (refuseLooseFiles).
  const local = new Set();
  for (const name of names) {
    const dir = targetRepoDir(ctx, name);
    const copy = dir ? copyIn(ctx, id, topic, name) : null;
    if (dir && git(['remote', 'get-url', 'origin'], { cwd: dir }).ok) {
      const pushed = pushTopicBranch(dir, copy, topicBranch(id));
      if (pushed) fail(`done --topic --cancel ${id}: ${name}: ${pushed}; nothing removed`);
    } else if (dir) {
      // A legacy clone holds its branch alone: into the repo before the clone goes.
      if (copy && !fs.statSync(path.join(copy, '.git')).isFile()) {
        const fetch = git(['fetch', '--quiet', copy, `${topicBranch(id)}:${topicBranch(id)}`], { cwd: dir });
        if (!fetch.ok) fail(`done --topic --cancel ${id}: ${name}: ${topicBranch(id)} of the copy ${toPosix(copy)} does not reach ${toPosix(dir)} (${fetch.stderr.split('\n')[0]}); nothing removed`);
      }
      if (git(['rev-parse', '--verify', '--quiet', `refs/heads/${topicBranch(id)}`], { cwd: dir }).ok) local.add(name);
    }
  }
  return local;
}

/** Where the branch of a cancelled topic stays, for the last line. */
const branchStays = (id, local) => `${topicBranch(id)} stays on origin${local.size ? ` (${[...local].join(', ')} has no origin: the branch stays in that repo)` : ''}`;

/**
 * The code of a topic cancelled in a brain of data 1 or 2.0: nothing merged, its copies end, its branch stays (report-30b6e800:
 * the board orders the cancel in every brain, done refused it there, and the thread closed the topic with the merge).
 */
function leaveCode(ctx, id, topic) {
  // A copy that claim made has no recorded path (mergeCode).
  const own = { ...topic, repo: topic.repo || path.basename(mainCheckout(ctx.projectDir)), copy: topic.copy || codeCopyPath(ctx, id) };
  const names = targetRepos(ctx, own).list;
  const lost = names.find((name) => !targetRepoDir(ctx, name) && copyIn(ctx, id, own, name));
  if (lost) fail(`done --topic --cancel ${id}: the repo ${lost} of its copy is not on this machine; nothing removed`);
  const local = leaveBranches(ctx, id, own, names);
  const gone = lockLost(ctx, id);
  if (gone) fail(gone);
  for (const line of removeCopies(ctx, id, own, names, local)) out(line);
  return { merged: false, note: `cancelled (spec 5.4): nothing merged, ${branchStays(id, local)}` };
}

/**
 * done --topic --cancel (spec 5.4): no triage, no merge; the saved inputs and facts stay, topics/<id>/ and the worktrees end,
 * the topic branch stays on origin. Sources only on topic/<id>--obsah of a target repo get a merge request first and the
 * topic stays open until it is merged.
 */
function cancelTopic3(ctx, id, topic) {
  const holder = readHolder(ctx.brainDir, id);
  const targets = targetRepos(ctx, topic);
  const local = leaveBranches(ctx, id, topic, targets.list);
  const settled = settleRepos(ctx, id, topic, targets.list, { contentOnly: true });
  for (const line of settled.lines.filter((l) => !/nothing to merge/.test(l))) out(line);
  if (settled.failures.length || settled.requests.length) {
    const handover = { path: topicRel(ctx.brainDir, id, 'handover'), content: openHandover(ctx, id, { done: ['zrušenie témy na pokyn operátora: čaká na zlúčenie zdrojov'], failures: settled.failures, requests: settled.requests }) };
    const res = closeWrite(ctx, id, () => brainWrite(ctx, { ops: [handover], internal: true, message: `done --topic --cancel ${id}: waits for the merge of its sources` }));
    out(formatWriteResult(res, [handover.path]));
    for (const f of settled.failures) out(`cancel: ${f.repo}: ${f.error}`);
    out(`topic ${id} stays open until the sources on ${contentBranch(id)} are merged (spec 5.4); then done --topic --cancel again`);
    if (settled.failures.length) process.exitCode = 1;
    return;
  }
  const base = topicRel(ctx.brainDir, id);
  // The results of the topic in the repo of its project end with it, as topics/<id>/ of the brain does.
  const home = resultsHome(ctx, id);
  const there = home.repo ? home.files().filter((r) => home.inRepo(r)) : [];
  if (there.length) {
    // Before the brain lock: this write fetches, commits with the hooks of that repo and pushes.
    const lost = lockLost(ctx, id);
    if (lost) fail(lost);
    try { out(`cancel: ${there.length} result(s) of the topic removed from ${home.label()} [${contentWhere(contentWrite(ctx, home.repo.dir, id, { ops: [{ path: home.rel('').replace(/\/$/, ''), remove: true }], message: `done --topic --cancel ${id}: results of the topic end` }))}]`); }
    catch (err) { fail(`done --topic --cancel ${id}: the results of the topic in ${home.label()} were not removed, nothing removed in brain: ${err.message}`); }
  }
  const res = closeWrite(ctx, id, () => brainWrite(ctx, { ops: [topicRemoval(ctx, base)], internal: true, message: `done --topic --cancel ${id}: cancelled on the operator's instruction, topic removed` }));
  out(formatWriteResult(res, [`${base}/`]));
  for (const line of removeCopies(ctx, id, topic, targets.list, local)) out(line);
  for (const dir of removeTopicTmp(ctx.brainDir, ctx.projectDir, id)) out(`tmp: ${dir} removed`);
  out(`topic ${id} cancelled (spec 5.4): no triage, no merge; ${base}/ removed in git, ${branchStays(id, local)}; saved sources and facts stay.`);
  closedTail(ctx, id, holder, topic);
}

/**
 * --archive-closed [--project <brain or project>] [--dry-run]: closed topics with only the handover into the hidden
 * archive (archive-closed.mjs). --project may name the brain itself (a domain brain has no .workflow.json).
 */
function archiveClosedTopics() {
  if (inSubagent()) fail('done refused in subagent (P-025)');
  let brainDir = null;
  const given = typeof args.project === 'string' ? path.resolve(args.project) : null;
  if (given && !resolveBrain(given) && hasData(given, 'topicHidden') && fs.existsSync(dataPath(given, 'topics'))) brainDir = given;
  const ctx = brainDir ? { brainDir, thread: threadId(), policy: loadPolicy(brainDir) } : loadContext({ project: given || undefined });
  const plan = closedTopicsPlan(ctx.brainDir);
  const dry = !!args['dry-run'];
  if (!dry && plan.archive.length) {
    const res = archiveClosed(ctx, plan);
    out(formatClosedPlan(ctx.brainDir, plan));
    out(formatWriteResult(res, [`${plan.archive.length} topic folder(s)`, INDEX_FILE]));
  } else out(formatClosedPlan(ctx.brainDir, plan, { dry }));
}

try {
  if (args['archive-closed']) { archiveClosedTopics(); process.exit(0); }
  const ctx = loadContext({ project: args.project });
  const foreign = foreignProjectCwd(ctx, args.project);
  if (foreign) fail(foreign);
  // Threads that read the older skill text still call it (the counters of procedures ended 2026-12-25).
  if (args.list) out('no counters of procedures or derivations any more: a procedure you do the second time is saved as a skill at once (P-005)');
  else {
    const id = pickTopic(ctx);
    // The copy of a repo topic merges into the repo of its .tema.json, not into the project of this thread's cwd (D-0035).
    const topicCtx = id && !args.project ? topicRepoContext(ctx, readTopic(ctx.brainDir, id)) : ctx;
    if (args.topic) doneTopic(topicCtx, id);
    else doneUnit(topicCtx, id);
  }
} catch (err) {
  fail(err.message);
}
