// Deterministic lookup in brain (P-031). Returns paths and one-line descriptions, never content.
// find, findWords, findRelatesTo and findSimilar read the session (its brain and domain repos: save, error, hooks);
// the *All variants read every store of the machine (D-0028, the find CLI).
import { allRecords, readDecisions, normalizedNames } from './records.mjs';
import { normalizeKey, tokens } from './keys.mjs';
import { foreignAuthor, byTag } from './authors.mjs';
import { machineRecords, decisionRefs } from './stores.mjs';

// A record outside the session brain carries its store (brain or repo name); a session brain match prints as before.
function line(r) {
  return { path: r.path, description: r.description, kind: r.kind, key: r.key, status: r.status, id: r.id, ...(r.repo ? { repo: r.repo } : {}), ...(r.topic ? { topic: r.topic } : {}), ...(r.storeOf && !r.storeOf.session ? { store: r.storeOf.name } : {}) };
}

const exact = (query) => {
  const q = normalizeKey(query);
  return q ? (r) => normalizedNames(r).has(q) : null;
};

const words = (query) => {
  const want = tokens(query);
  if (!want.length) return null;
  return (r) => {
    const have = new Set([r.key, r.name, r.title, r.description, ...r.aliases].filter(Boolean).flatMap((v) => tokens(v)));
    return want.every((t) => have.has(t));
  };
};

const valid = (r, validOnly) => !validOnly || r.kind !== 'decision' || !r.status || r.status === 'valid';

const relates = (target, validOnly) => {
  const t = String(target).replace(/\\/g, '/').replace(/^\.\//, '');
  const base = t.split('/').pop();
  return (r) => r.relates_to.some((v) => {
    const x = String(v).replace(/\\/g, '/').replace(/^\.\//, '');
    return x === t || t.endsWith('/' + x) || x.endsWith('/' + t) || (x === base && !x.includes('/') && base === t) || normalizeKey(x) === normalizeKey(t);
  }) && valid(r, validOnly);
};

// A decision or a principle named only in the body of a record is a link to it too: of the 126 links between the 53
// decisions of the workflow repo 53 were only in the body and --relates-to did not return them (measured 2026-11-28).
// Only an ID target (D-NNNN, <store>/D-NNNN, P-NNN): a path or a key in a body is free text (D-0029), so the lookup of
// the PreToolUse hook (a file path) reads the frontmatter alone, as before.
const ID_TARGET = /^(?:([A-Za-z0-9][\w.-]*)\/)?(D-\d{4})$|^(P-\d{3})$/i;
const cites = (target) => {
  const m = ID_TARGET.exec(String(target).trim());
  if (!m) return null;
  const id = (m[2] || m[3]).toUpperCase();
  const own = (r) => String(r.id || r.key).toUpperCase() === id;
  if (m[3]) {
    const re = new RegExp(`(^|[^\\w-])${id}\\b`);
    return (r) => !own(r) && re.test(r.body || '');
  }
  return (r) => !own(r) && decisionRefs(r.body || '').some((ref) => ref.id === id && (!m[1] || !ref.store || ref.store === m[1]));
};

/** Records linked to the target: in relates_to first, then the ones that only name an ID target in the body (in: 'cited'). */
function related(recs, target, validOnly) {
  const front = recs.filter(relates(target, validOnly));
  const cited = cites(target);
  const body = cited ? recs.filter((r) => !front.includes(r) && valid(r, validOnly) && cited(r)) : [];
  return [...front.map(line), ...body.map((r) => ({ ...line(r), in: 'cited' }))];
}

const similar = (key) => {
  const [type, ...rest] = String(key).split('-');
  const want = new Set(tokens(rest.join('-')));
  if (!want.size) return null;
  return (r) => r.kind === 'memory' && r.key !== key && String(r.key).startsWith(type + '-') && tokens(String(r.key).slice(type.length + 1)).some((t) => want.has(t));
};

const select = (recs, pred) => (pred ? recs.filter(pred).map(line) : []);

/** Exact match on key, alias or normalized name/title. */
export function find(brainDir, query, domain = null) {
  return select(allRecords(brainDir, domain), exact(query));
}

/** Word match: every query token occurs among the tokens of key, name, title, aliases or description.
 *  Fallback of the CLI when there is no exact match; save and error keep using exact find(). */
export function findWords(brainDir, query, domain = null) {
  return select(allRecords(brainDir, domain), words(query));
}

/** Records with the target path/thing in relates_to (P-008): exact value, basename or path suffix; an ID also named in a body. */
export function findRelatesTo(brainDir, target, { validOnly = false, domain = null } = {}) {
  return related(allRecords(brainDir, domain), target, validOnly);
}

/** Similar keys of the same type: share at least one name token (P-031, save refuses silently creating a near duplicate). */
export function findSimilar(brainDir, key, domain = null) {
  return select(allRecords(brainDir, domain), similar(key));
}

const QUALIFIED_ID = /^([A-Za-z0-9][\w.-]*)\/(D-\d{4})$/i;

/**
 * Exact match over every store of the machine, in order session brain, domain brain, the others (D-0028). D-NNNN
 * finds that number in every store; `<store>/D-NNNN` only in the named store.
 */
export function findAll(ctx, query) {
  const m = QUALIFIED_ID.exec(String(query).trim());
  if (m) return select(machineRecords(ctx), (r) => r.kind === 'decision' && r.storeOf.name === m[1] && String(r.id || r.key).toUpperCase() === m[2].toUpperCase());
  return select(machineRecords(ctx), exact(query));
}

export function findWordsAll(ctx, query) {
  return select(machineRecords(ctx), words(query));
}

/**
 * Records whose body holds every query token, marked in: 'body' (D-0029): the CLI's last fallback after no match in key,
 * name, title, aliases or description. A topic or a free word lives in the body, so find reaches it there; the first records print their best lines (bodyLines).
 */
export function findBodyAll(ctx, query) {
  const want = tokens(query);
  if (!want.length) return [];
  return machineRecords(ctx).filter((r) => {
    const have = new Set(tokens(`${r.body || ''} ${r.docsText || ''}`));
    return want.every((t) => have.has(t));
  }).map((r, i) => ({ ...line(r), in: 'body', ...(i < BODY_LINES_RECORDS ? { lines: bodyLines(`${r.body || ''}\n${r.docsText || ''}`, want) } : {}) }));
}

/**
 * The lines of a body match that hold the most query words, in their order, at most BODY_LINES of BODY_LINE_CHARS
 * (2026-12-17: find gave a thread only the path of skill ga4, the thread read 40 of its 45 lines, and line 43 held the
 * workaround the operator had to remind it of: a Google UI refuses the e-mail of a service account).
 */
const BODY_LINES = 3;
/** Records whose lines print: the output stays short when a common word is in many bodies. */
const BODY_LINES_RECORDS = 10;
const BODY_LINE_CHARS = 240;
export function bodyLines(text, want) {
  const scored = String(text).split('\n').map((line, i) => {
    const have = tokens(line);
    return { i, line: line.trim(), score: want.filter((t) => have.some((h) => sameWord(h, t))).length };
  }).filter((x) => x.score >= Math.min(2, want.length) && x.line);
  const top = new Set(scored.sort((a, b) => b.score - a.score || a.i - b.i).slice(0, BODY_LINES).map((x) => x.i));
  return scored.filter((x) => top.has(x.i)).sort((a, b) => a.i - b.i).map((x) => (x.line.length > BODY_LINE_CHARS ? `${x.line.slice(0, BODY_LINE_CHARS)}…` : x.line));
}

export function findRelatesToAll(ctx, target, { validOnly = false } = {}) {
  return related(machineRecords(ctx), target, validOnly);
}

// A query in another form of the word ("limit súbežných testov na stroji" for the record "Limit subeznej prace: slot
// testov") matched nothing, so the agent took the record as missing (measured 2026-11-28). Two words are one word when
// they share 4+ first letters and each ends at most 3 letters later (the endings of Slovak and English inflection).
const sameWord = (a, b) => {
  if (a === b) return true;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  return i >= 4 && a.length - i <= 3 && b.length - i <= 3;
};
export const CLOSEST_MAX = 5;

/**
 * The closest records when none holds every word: at least half of the query words of 3+ letters (two when the query
 * has two or more) in key, name, title, aliases or description, most words first, CLOSEST_MAX lines (words: 'n/m').
 * The CLI's fallback after the body; save and error keep the exact find().
 */
export function findClosestAll(ctx, query) {
  const want = tokens(query).filter((t) => t.length > 2);
  if (!want.length) return [];
  const need = Math.max(Math.min(2, want.length), Math.ceil(want.length / 2));
  return machineRecords(ctx)
    .map((r) => {
      const have = [...new Set([r.key, r.name, r.title, r.description, ...r.aliases].filter(Boolean).flatMap((v) => tokens(v)))];
      return { r, n: want.filter((t) => have.some((h) => sameWord(t, h))).length };
    })
    .filter((x) => x.n >= need)
    .sort((a, b) => b.n - a.n || (a.r.path < b.r.path ? -1 : 1))
    .slice(0, CLOSEST_MAX)
    .map((x) => ({ ...line(x.r), words: `${x.n}/${want.length}` }));
}

export function findSimilarAll(ctx, key) {
  return select(machineRecords(ctx), similar(key));
}

/** A valid decision "skill pre <procedure> zamietnutý" (P-005): the procedure named in the title, or in relates_to (records saved before D-0029). */
export function rejectedProposal(brainDir, name) {
  const n = normalizeKey(name);
  return readDecisions(brainDir).some((d) => (!d.status || d.status === 'valid') && /zamietnut|rejected/i.test(`${d.title} ${d.description}`)
    && (`-${normalizeKey(d.title)}-`.includes(`-${n}-`) || d.relates_to.some((v) => normalizeKey(v) === n)));
}

/** Matches with `by: <name>` on a record another operator added (authors: recordAuthors of scripts/authors.mjs). */
export function withAuthors(matches, authors) {
  return matches.map((m) => {
    const by = foreignAuthor(authors, m.path);
    return by ? { ...m, by } : m;
  });
}

export function formatMatches(matches) {
  return matches.map((m) => `${m.path}${m.in === 'body' ? '' : `: ${m.description}`}${m.in === 'cited' ? ' [named in the body]' : ''}${m.words ? ` [${m.words} words]` : ''}${byTag(m.by)}${m.store ? ` [store ${m.store}]` : ''}${(m.lines || []).map((l) => `\n  > ${l}`).join('')}`).join('\n');
}
