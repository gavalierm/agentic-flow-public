// Uncommitted changes another thread of this machine left (operator 2026-12-14, doma-pc: "urobil takúto blbosť"). A thread
// of a topic the operator cancelled had left 1045 uncommitted lines in a tracked output of the project (its script wrote
// INDEXOVANIE.md in place); the project then moved the file into its archive, the pull of another thread failed on it, and
// that thread asked its operator to commit the obsolete list as a second copy: nothing told it whose change it was, nor
// that the topic had ended, nor what the project had done with the file.
// - orphanEdit: the current content of a file is the own edit (scripts/own-files.mjs) of another thread whose topic is
//   no longer open: work the operator ended (done --topic, --cancel). Dropping it needs no consent (pre-tool-use).
// - blockedLines: git refused a merge, pull or checkout over local changes; one line per file: whose change it is and
//   what the upstream did with the file. Runs only when the output holds git's message (P-079).
import fs from 'node:fs';
import path from 'node:path';
import { git, readJson, toPosix } from './util.mjs';
import { dataPath, dataRel } from './layout.mjs';
import { readTopicRecord } from './topic-files.mjs';
import { heldTopics } from './topic.mjs';
import { fileHash, editHash } from './own-files.mjs';

/** The other thread of this machine whose own edit the current content of abs is: { thread, topic } or null. */
export function editOwner(ctx, abs) {
  if (!ctx?.brainDir) return null;
  const dir = dataPath(ctx.brainDir, 'local', 'threads');
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')); } catch { return null; }
  let now;
  for (const n of names) {
    const st = readJson(path.join(dir, n), null);
    const left = editHash(st?.own_edits?.[abs]);
    if (!left || !st.thread || st.thread === ctx.thread) continue;
    if ((now ??= fileHash(abs)) !== left) continue;
    return { thread: st.thread, topic: st.title_topic || null };
  }
  return null;
}

/** The last commit of the brain on topic `id` ("<hash> <date> <subject>"): how it ended. */
function topicEnd(brainDir, id) {
  const r = git(['log', '-1', '--date=short', '--format=%h %ad %s', '--', dataRel(brainDir, 'topics', id)], { cwd: brainDir });
  return r.ok ? r.stdout.trim() : '';
}

/**
 * The owner of the uncommitted change of abs and whether its work lives: { thread, topic, live, end }. Live: the owner
 * holds a topic, or its last topic is open (released, taken over). Else the work ended and `end` says how. Null: no
 * thread of this machine recorded the change.
 */
export function editState(ctx, abs) {
  const owner = editOwner(ctx, abs);
  if (!owner) return null;
  let held = [];
  try { held = heldTopics(ctx.brainDir, owner.thread); } catch { held = []; }
  if (held.length) return { ...owner, topic: held[0].id, live: true };
  if (owner.topic && readTopicRecord(ctx.brainDir, owner.topic)) return { ...owner, live: true };
  return { ...owner, live: false, end: owner.topic ? topicEnd(ctx.brainDir, owner.topic) : '' };
}

/** The uncommitted change of abs is the own edit of another thread whose topic ended: no live work to keep. */
export const orphanEdit = (ctx, abs) => editState(ctx, abs)?.live === false;

const BLOCKED_RE = /local changes to the following files would be overwritten by (?:merge|checkout):([\s\S]*?)(?:Please (?:commit|move)|Aborting|$)/g;

/** The files git names in "Your local changes to the following files would be overwritten by merge|checkout". */
export function blockedFiles(text) {
  const out = [];
  for (const m of String(text || '').matchAll(BLOCKED_RE)) out.push(...m[1].split(/[\s|]+/).filter((w) => w && !w.startsWith('-')));
  return [...new Set(out)];
}

/** One line per file a refused merge, pull or checkout names (`dirs`: where the command ran), or []. */
export function blockedLines(ctx, text, dirs) {
  const files = blockedFiles(text);
  if (!files.length) return [];
  const tops = [...new Set(dirs.filter(Boolean).map((d) => git(['rev-parse', '--show-toplevel'], { cwd: d })).filter((r) => r.ok).map((r) => r.stdout.trim()))];
  const lines = [];
  for (const rel of files) {
    const top = tops.find((t) => git(['status', '--porcelain', '--', rel], { cwd: t }).stdout.trim());
    if (!top) continue;
    const abs = path.resolve(top, rel);
    const up = git(['log', '-1', '--format=%h "%s"', 'HEAD..@{u}', '--', rel], { cwd: top });
    const gone = up.ok && up.stdout && !git(['cat-file', '-e', `@{u}:${rel}`], { cwd: top }).ok;
    const fate = up.ok && up.stdout ? `; upstream ${up.stdout.trim()} ${gone ? 'removed or moved the file' : 'changed it'}` : '';
    const s = editState(ctx, abs);
    const where = toPosix(path.relative(top, abs));
    if (s && !s.live) lines.push(`local change blocks the step: ${where} holds the uncommitted edit of thread ${s.thread}${s.topic ? ` in topic ${s.topic}` : ''}, whose work ended (${s.end || 'it holds no topic'})${fate}. No live work: drop it (git checkout -- ${where}, no consent needed) and run the step again; do not commit it or ask about it`);
    else if (s) lines.push(`local change blocks the step: ${where} holds the uncommitted edit of thread ${s.thread} in open topic ${s.topic}${fate}. It is that topic's work: do not commit or drop it on its behalf; write to its thread (workflow:comms) or ask the operator`);
    else lines.push(`local change blocks the step: ${where} holds an uncommitted change no thread of this machine recorded${fate}. Ask the operator with these facts; the history of the file (git log @{u} -- ${where}) says why upstream changed it`);
  }
  return lines;
}
