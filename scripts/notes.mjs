// Notes of a brain (operator 2026-11-21, a report of a project): a remark that must not be acted on now is added to a
// channel (notes/<channel>/) by any thread, with no topic held, and waits there until the operator orders its processing.
//   - one file per note, named by its time and title: two threads or machines never write one file, so an add has no race;
//   - nothing reads the notes at the start of a session and no index lists them: a note is no rule and no knowledge
//     (P-007), find does not search it;
//   - only the brain of data 2.1 has the folder (layout.mjs `notes`).
// Pure but for readNotes; save.mjs note writes through brainWrite (pre-commit, push).
import fs from 'node:fs';
import path from 'node:path';
import { git } from './util.mjs';
import { dataPath, dataRel, hasData } from './layout.mjs';
import { parseFrontmatter, serializeFrontmatter } from './frontmatter.mjs';
import { normalizeKey, tokens } from './keys.mjs';

/** States of a note: `open` waits; `processed` and `rejected` are closed by the thread that processes the channel. */
export const NOTE_STATES = Object.freeze(['open', 'processed', 'rejected']);
/** Tokens two titles must share to be similar, and the shortest token that counts (short words say nothing). */
const SIMILAR_TOKENS = 2;
const TOKEN_MIN = 4;

const stamp = (iso) => `${iso.slice(0, 10).replace(/-/g, '')}-${iso.slice(11, 19).replace(/:/g, '')}`;

/** A new note: { id, rel, content }. `id` is `<YYYYMMDD>-<HHMMSS>-<title slug>` (UTC), the file name without .md. */
export function newNote(brainDir, channel, { title, body, topic = null, extra = {}, now = new Date().toISOString() }) {
  const id = `${stamp(now)}-${normalizeKey(title).slice(0, 40).replace(/-+$/, '')}`;
  const data = { title, state: 'open', created: now, ...(topic ? { topic } : {}), ...extra };
  return { id, rel: dataRel(brainDir, 'notes', channel, `${id}.md`), content: serializeFrontmatter(data, String(body).trim()) };
}

/** Notes of a channel, oldest first: [{ id, rel, title, state, created, data, body }]. */
export function readNotes(brainDir, channel) {
  const dir = dataPath(brainDir, 'notes', channel);
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.md')).sort(); } catch { return []; }
  return names.map((name) => {
    const { data, body } = parseFrontmatter(fs.readFileSync(path.join(dir, name), 'utf8'));
    const id = name.slice(0, -3);
    return { id, rel: dataRel(brainDir, 'notes', channel, name), title: String(data.title || id), state: NOTE_STATES.includes(data.state) ? data.state : 'open', created: data.created || null, data, body };
  });
}

/** Open notes whose title shares SIMILAR_TOKENS words with `title` (the add refuses them: one remark, one note). */
export function similarNotes(notes, title) {
  const want = new Set(tokens(title).filter((t) => t.length >= TOKEN_MIN));
  return notes.filter((n) => n.state === 'open' && tokens(n.title).filter((t) => want.has(t)).length >= SIMILAR_TOKENS);
}

/** Text of `note` with `text` added under a dated line (the same remark came again or got a detail). */
export function appendedNote(note, text, now = new Date().toISOString()) {
  return serializeFrontmatter({ ...note.data, updated: now }, `${note.body.trim()}\n\n${now.slice(0, 10)}: ${String(text).trim()}`);
}

/** Text of `note` in `state` with its reason (a note that is open again has none). */
export function statedNote(note, state, reason, now = new Date().toISOString()) {
  const { closed, reason: old, ...data } = note.data;
  return serializeFrontmatter({ ...data, state, ...(state === 'open' ? {} : { closed: now, reason }) }, note.body.trim());
}

/*
 * Nástenka, the board of the operators (operator 2026-12-15: "operátorský inbox, bucket, kde si budeme posielať veci, ktoré
 * si chceme odkázať; priame znenie operátora alebo prerozprávanie v štýle report pre board, heslovito, krátko, bez omáčok").
 * A post is a note of the channel BOARD_CHANNEL with `to` (a person id or `all`), `from` (the operator who posted it),
 * `form` and `source`. People read it (the board view Nástenka, missed, one line at the session start); no thread
 * processes it. It stays open until someone takes it down (state processed).
 */
export const BOARD_CHANNEL = 'nastenka';
/** `quote`: the operator's words as they are; `report`: the agent's short rewording. */
export const POST_FORMS = Object.freeze(['report', 'quote']);
export const POST_LIMITS = Object.freeze({ title: 80, lines: 6, line: 240, quote: 1500 });
export const ALL = 'all';

/** Why a post is refused (a report longer than the board takes), or null. */
export function postProblem({ title, body, form }) {
  if (!POST_FORMS.includes(form)) return `--form ${form}: one of ${POST_FORMS.join(', ')}`;
  if (String(title).length > POST_LIMITS.title) return `title has ${String(title).length} characters, at most ${POST_LIMITS.title}`;
  if (form === 'quote') return String(body).trim().length > POST_LIMITS.quote ? `a quote has at most ${POST_LIMITS.quote} characters` : null;
  const lines = String(body).split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length > POST_LIMITS.lines) return `a report has ${lines.length} lines, at most ${POST_LIMITS.lines}: keywords, no introduction, no reasons`;
  const long = lines.find((l) => l.length > POST_LIMITS.line);
  return long ? `a report line has ${long.length} characters, at most ${POST_LIMITS.line}: "${long.slice(0, 50)}…"` : null;
}

/** A post for `me`: to me or to all, posted by another operator; with no reader known, every post. */
export const postFor = (n, me) => !me || ((n.data.to === ALL || n.data.to === me) && n.data.from !== me);
/** The open posts of a brain for `me`, oldest first (`all`: every open post); none in a layout without notes. */
export const openPosts = (brainDir, me, { all = false } = {}) => (hasData(brainDir, 'notes') ? readNotes(brainDir, BOARD_CHANNEL).filter((n) => n.state === 'open' && (all || postFor(n, me))) : []);

/**
 * The posts of `posts` that came after a mark of the list Čo som zameškal (scripts/missed.mjs): added to the brain in
 * `<mark.sha>..<tip>` when the mark is a commit of the brain (a post of another machine comes with a pull, later than its
 * own time), else posted after `at` (ms). One git call, only when there is a post.
 */
export function freshPosts(brainDir, posts, { mark = null, tip = 'HEAD', at = 0 } = {}) {
  if (!posts.length) return [];
  if (mark?.sha) {
    const r = git(['diff', '--name-only', '--diff-filter=A', `${mark.sha}..${tip}`, '--', dataRel(brainDir, 'notes', BOARD_CHANNEL)], { cwd: brainDir });
    if (r.ok) { const added = new Set(r.stdout.split('\n').filter(Boolean)); return posts.filter((n) => added.has(n.rel)); }
  }
  return posts.filter((n) => (Date.parse(n.created || '') || 0) > at);
}

