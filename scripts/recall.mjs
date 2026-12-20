// What the saved records say about a thing (P-031, P-008; operator 2026-12-20: "a strong search and a strong write").
// Two questions over one mechanism:
//   scout    which sentences of the records hold for the operator's message (scripts/scout.mjs gives them to the agent);
//   compare  which records a new record contradicts or repeats (scripts/record-check.mjs, save.mjs).
// Words alone do not find it: a message often does not hold the word of the record it needs. So a small model reads the
// list of the records of the domain and names candidates and queries; the search by words adds more; parallel calls of the
// same model read the candidates and answer only with the NUMBERS of parts. The script prints the parts, so every quoted
// sentence is verbatim.
// Measured on real messages and saves (2026-12-20): on 23 messages nothing was tuned on, the scout gave 72 % of the
// records that decide and 65 % of their sentences, the agents alone 44 %; the comparison named the known counterpart in
// 10 of 16 saves with a known conflict, the judge of the decisions in 3 of 22. Median 6 s, 0.22 USD a message and 0.14 USD
// a save: both are off unless the policy turns them on.
import fs from 'node:fs';
import path from 'node:path';
import { callModel, LIMIT_RE } from './model-call.mjs';
import { buildIndex, search, splitBody, terms } from './search-index.mjs';
import { machineRecords, isTombstone } from './stores.mjs';
import { validDecision } from './decision-overlap.mjs';
import { operatorRepo, readPeople } from './people.mjs';
import { parseFrontmatter, asList } from './frontmatter.mjs';
import { toPosix } from './util.mjs';
import { withLabels, labelLine, LABEL_RULES } from './record-labels.mjs';

const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const PICKED = 14; // records the model names from the list
const QUERIES = 8;
const PER_QUERY = 3; // best records taken for each query
const CITED = 6; // decisions a picked record names
const RECORD_CHARS = 4500; // of a long record only the parts about the thing
const ALL_CHARS = 80000;
const PART_CHARS = 380;
const BATCHES = 3; // parallel calls that read the candidates: fewer records in one call, fewer overlooked
const BATCH_RECORDS = 5;

/** A record as the recall reads it; a text file of a skill is a record of its own (its own subject and date). */
export function docOf(r, { own, file = null, text = null }) {
  const title = flat(file ? `${r.key}/${file}` : r.kind === 'skill' ? r.key : r.title || r.data.summary || r.name);
  const about = flat(file ? '' : r.data.summary || r.data.description || '');
  return {
    key: r.key, kind: r.kind, path: file ? path.posix.join(path.posix.dirname(r.path), file) : r.path, own, store: r.storeOf || null, rec: r,
    title, about, date: String(r.data.updated || r.data.created || '').slice(0, 10), labels: asList(r.data.labels),
    head: [title, r.name, r.key, ...r.aliases, about].join(' '), parts: splitBody(text ?? r.body),
  };
}

/** The records that hold now: of every store of the machine, with the own domain marked, and the persons. No replaced decision, no tombstone. */
export function recallDocs(ctx, records = machineRecords(ctx), people = null) {
  const docs = [];
  for (const r of records) {
    if ((r.kind === 'decision' && !validDecision(r.data)) || isTombstone(r.body)) continue;
    const own = !r.storeOf || !!(r.storeOf.session || r.storeOf.sessionDomain);
    docs.push(docOf(r, { own }));
    if (r.kind !== 'skill') continue;
    const dir = path.dirname(r.abs);
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f !== 'SKILL.md' && f.endsWith('.md')).sort(); } catch { /* a skill removed meanwhile */ }
    for (const file of files) docs.push(docOf(r, { own, file, text: parseFrontmatter(fs.readFileSync(path.join(dir, file), 'utf8')).body }));
  }
  const repo = people ? null : operatorRepo();
  for (const p of people || (repo?.dir ? readPeople(repo.dir) : [])) docs.push(docOf({ ...p, key: `person-${p.id}`, kind: 'person', path: toPosix(p.abs), title: p.name }, { own: true }));
  return withLabels(ctx.brainDir, docs);
}

/** The list the model reads: one line per record of the own domain, in a stable order (it is read from the cache). */
export function catalogue(docs) {
  const own = docs.filter((d) => d.own).sort((a, b) => (a.path < b.path ? -1 : 1));
  // A record with labels: its title and labels (record-labels.mjs); without them its description or first line.
  const line = (d, i) => {
    const about = d.labels.length ? labelLine(d.labels) : d.about && !d.title.startsWith(d.about.slice(0, 40)) ? d.about.slice(0, 110) : d.kind === 'decision' ? '' : flat(d.parts[0]?.text).slice(0, 110);
    return `${i + 1} ${d.kind} ${d.date.slice(2)} ${d.title.slice(0, d.labels.length ? 120 : 150)}${about ? ` | ${about}` : ''}`;
  };
  return { docs: own, text: own.map(line).join('\n') };
}

/** Parts of a record cut at sentence ends to PART_CHARS, each with its headings: what the model picks by number. */
function sentences(parts) {
  return parts.flatMap(({ text, where }) => {
    const head = where ? `[${where}] ` : '';
    const out = [];
    for (const s of text.split(/(?<=[.!?;:])\s+(?=[\p{Lu}\d„"(*`-])|\n+/u)) {
      if (out.length && out[out.length - 1].length + s.length <= PART_CHARS) out[out.length - 1] += ` ${s.trim()}`; else out.push(s.trim());
    }
    return out.filter(Boolean).map((s) => flat(head + s));
  });
}

/** Of a record over RECORD_CHARS the parts that hold most of the rare words of the queries, in their order. */
function partsAbout(index, doc, queries) {
  if (doc.parts.reduce((n, p) => n + p.text.length, 0) <= RECORD_CHARS) return doc.parts;
  const want = new Set(queries.flatMap(terms));
  const weight = (t) => Math.log(1 + index.docs.length / ((index.df.get(t) || 0) + 0.5));
  const scored = doc.parts.map((p, i) => ({ i, score: [...new Set(terms(`${p.where} ${p.text}`))].reduce((n, t) => n + (want.has(t) ? weight(t) : 0), 0) })).sort((a, b) => b.score - a.score);
  const keep = new Set();
  let size = 0;
  for (const { i } of scored) { if (size > RECORD_CHARS) break; keep.add(i); size += doc.parts[i].text.length; }
  return doc.parts.filter((_, i) => keep.has(i));
}

/** The records to read: the picked ones, the best ones of every query by turns, the decisions the picked ones name. */
function candidates(docs, index, { picked, queries, text, about, skip }) {
  const out = [];
  const add = (d) => { if (d && !skip(d) && !out.includes(d)) out.push(d); };
  picked.forEach(add);
  const hits = [...queries, text].filter(Boolean).map((q) => search(index, q, { limit: PER_QUERY }).map((h) => h.doc));
  for (let i = 0; i < PER_QUERY; i++) for (const list of hits) add(list[i]);
  for (const d of picked.slice(0, QUERIES)) {
    const ids = [...new Set(d.parts.map((p) => p.text).join(' ').match(/\bD-\d{4}\b/g) || [])].slice(0, CITED);
    for (const id of ids) add(docs.find((x) => x.kind === 'decision' && x.key === id && x.store?.dir === d.store?.dir));
  }
  let size = 0;
  return out.map((doc) => ({ doc, parts: sentences(partsAbout(index, doc, [...queries, about])) })).filter(({ parts }) => {
    const n = parts.reduce((a, p) => a + p.length, 0);
    if (!n || size + n > ALL_CHARS) return false;
    size += n;
    return true;
  });
}

/**
 * The shared path of both questions: list → candidates → parallel reading. `first`, `second`: the instructions of the two
 * steps; `input`: what is asked about; `only`: read these records and skip the list. Resolves { first (the answer of step
 * one), answers, part(number) → { doc, text } | null, usd }; rejects when a call fails twice or the time is over.
 */
async function sweep(docs, { model, first, second, input, text, deadline, skip = () => false, only = null }) {
  const command = process.env.WORKFLOW_RECALL_CMD || null;
  let usd = 0;
  const ask = async (system, body) => {
    const once = async () => {
      const timeout = deadline - Date.now();
      if (timeout < 1000) throw new Error('no time left');
      const r = await callModel({ model, system, input: `${body}\n\nAnswer only with the JSON object on one line.`, timeout, command });
      usd += r.usd;
      return r.data || {};
    };
    try { return await once(); } catch (err) { if (LIMIT_RE.test(err.message) || deadline - Date.now() < 4000) throw err; return once(); }
  };
  const list = catalogue(docs);
  const one = only ? {} : await ask(`${first}\n\n# LIST OF RECORDS\n${list.text}`, input);
  const picked = only || asList(one.records).slice(0, PICKED).map((n) => list.docs[Number(n) - 1]).filter(Boolean);
  const queries = asList(one.queries).slice(0, QUERIES).map(String);
  const read = candidates(docs, buildIndex(docs), { picked, queries, text: only ? null : text, about: text, skip });
  if (!read.length) return { first: one, answers: [], part: () => null, usd, read };
  const batches = Array.from({ length: Math.max(1, Math.min(BATCHES, Math.ceil(read.length / BATCH_RECORDS))) }, () => []);
  read.forEach((_, i) => batches[i % batches.length].push(i));
  const block = (i) => `## ${i + 1} | ${read[i].doc.own ? '' : `${read[i].doc.store?.name || 'other'} | `}${read[i].doc.kind} | ${read[i].doc.date} | ${read[i].doc.title.slice(0, 160)}\n${read[i].parts.map((p, j) => `${i + 1}.${j + 1} ${p}`).join('\n')}`;
  // Only reading: the batches do not depend on each other.
  const answers = await Promise.all(batches.map((b) => ask(second, `${input}\n\n# RECORDS\n${b.map(block).join('\n\n')}`)));
  const part = (n) => { const [i, j] = String(n).split('.').map(Number); const r = read[i - 1]; return r?.parts[j - 1] ? { n: i, j, doc: r.doc, text: r.parts[j - 1] } : null; };
  return { first: one, answers, part, usd, read };
}

export const SCOUT_FIRST = `You search the records of a company. Below is the list of the records of one domain (number, kind, date, title, sometimes what it says). You get the end of a conversation and a new message of the operator. A colleague is going to carry the message out and does not know what is already written down. Pick the records without which the colleague would do it differently, wrongly, or solve again what is solved.
Think of everything the work touches: the thing itself, its state and names, the procedure and who approves it, the tool or service (its traps), the place, the person, earlier decisions about the same thing, bans and pauses. Rather one record more than one missing, but none about something else. Of two about the same thing give both the newer and the older.
Answer ONLY with one JSON line: {"records":[AT MOST 14 numbers, the most important first],"queries":["4 to 8 short queries for a full-text search of all domains, 2 to 6 words each, words such a record probably holds, in the language of the records"]}`;
const SCOUT_SECOND = `You search the records of a company. You get the end of a conversation, a message of the operator and records cut into numbered parts (for example 3.2). A colleague is going to carry the message out. Pick the parts that change HOW the colleague has to do it: what holds, what is already decided or solved, a ban or a pause at this time, who approves and when, where and with what the change is made, an exact name or value, what a tool does silently.
Leave out what stands in the message or what the colleague already said, general rules of behaviour and records about something else. In a conflict the newer decision of the operator holds: do not give the older one.
These are some of the records that were found: at most 6 parts of at most 4 records, the most important first. When nothing changes the way of working, an empty list.
Answer ONLY with one JSON line: {"parts":["3.2","3.3","7.1"],"conflict":[numbers of the records the message directly contradicts or changes]}`;

/**
 * The sentences of the records that hold for a message of the operator. `conversation`: its end, text only. Resolves
 * { items: [{ doc, text, conflict }], usd }, the most important first; no items: nothing changes the work.
 */
export async function scout(ctx, { prompt, conversation }, { deadline, docs = recallDocs(ctx), model = ctx.policy?.recall?.model, prompts = [SCOUT_FIRST, SCOUT_SECOND] } = {}) {
  const input = `# END OF THE CONVERSATION\n${conversation || '(a new thread)'}\n\n# MESSAGE OF THE OPERATOR\n${prompt}`;
  const { first, answers, part, usd, read } = await sweep(docs, { model, first: prompts[0], second: prompts[1], input, text: prompt, deadline });
  const conflict = new Set(answers.flatMap((a) => asList(a.conflict)).map((n) => parseInt(n, 10)));
  // The first part of every batch, then the second ones: the batches are equal.
  const lists = answers.map((a) => asList(a.parts).slice(0, PICKED));
  const byRecord = new Map();
  for (let i = 0; i < PICKED; i++) {
    for (const list of lists) {
      const p = list[i] === undefined ? null : part(list[i]);
      if (!p) continue;
      if (!byRecord.has(p.n)) byRecord.set(p.n, { doc: p.doc, conflict: conflict.has(p.n), found: new Map() });
      byRecord.get(p.n).found.set(p.j, p.text);
    }
  }
  return { items: [...byRecord.values()].map(({ found, ...r }) => ({ ...r, text: [...found].sort((a, b) => a[0] - b[0]).map(([, t]) => t).join(' … ') })), usd, queries: asList(first.queries), read: read.map((r) => r.doc.path) };
}

const COMPARE_FIRST = `You guard the records of a company. Below is the list of the valid records of one domain (number, kind, date, title, sometimes what it says or its labels). A colleague wants to save a new record. Pick the records that may speak about the same thing, also in other words: the same thing, its state, name, value, place, procedure or who decides about it; a more general rule the new record falls under; a record that would stop being valid once the new one is saved.
Give the new record 6 to 15 labels from its content (what it is about, the wider notion, the work that touches it, the place, system or tool, who approves). ${LABEL_RULES}
Answer ONLY with one JSON line: {"records":[AT MOST 14 numbers, the most similar first],"queries":["4 to 8 short queries for a full-text search of all domains, 2 to 6 words each, words such a record probably holds, in the language of the records"],"labels":["label","label"]}`;
const COMPARE_SECOND = `You guard the records of a company. You get a NEW record and some valid records cut into numbered parts (for example 3.2). Find the parts that cannot stay as they are once the new record is saved, or that say the same.
conflict = whoever goes by both gets two different answers to one question: another value, state or name of the same thing; a ban against an order; open, temporary or planned ("today", "for now", "the goal is") against decided or done; cancelled against in use; a general rule the new record breaks.
repeats = the same thing with the same content is already written down.
Not a finding: another thing or another case, a detail or an addition that can hold at the same time, history told as past, shared words.
Answer ONLY with one JSON line, at most 5 findings, an empty list is common: {"findings":[{"part":"3.2","relation":"conflict","why":"at most 15 words in the language of the records: what the old one says and what the new one"}]}`;

/**
 * What the valid records say against a new one. `text`: the new record, or what an edit adds to it. `skip(doc)`: the record
 * itself and the ones it replaces. `only`: compare with these records only. Resolves { findings: [{ doc, relation:
 * 'conflict' | 'repeats', quote, why }], usd }.
 */
export async function compare(ctx, { title, text }, { deadline, skip, only = null, docs = recallDocs(ctx), model = ctx.policy?.recall?.model } = {}) {
  const input = `# NEW RECORD\n${flat(title)}\n${text}`;
  const { first, answers, part, usd } = await sweep(docs, { model, first: COMPARE_FIRST, second: COMPARE_SECOND, input, text: `${title} ${text}`, deadline, skip, only });
  const findings = answers.flatMap((a) => asList(a.findings)).map((f) => {
    const p = part(f?.part);
    return p ? { doc: p.doc, relation: /^repeat/i.test(f.relation) ? 'repeats' : 'conflict', quote: p.text, why: flat(f.why).slice(0, 200) } : null;
  }).filter(Boolean);
  return { findings, labels: asList(first.labels).map((l) => flat(l).toLowerCase()).filter((l) => l && l.length <= 40), usd };
}
