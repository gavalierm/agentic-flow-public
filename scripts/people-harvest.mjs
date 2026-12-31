// The harvest of people (operator 2026-12-23: "evidovať sa má to, čo sa spomenie v konverzácii, to je základ"): in 14 days
// 63 prompts named a known person and the agents wrote 3 facts. A job of its own reads what the operator and the agents
// wrote since the last harvest and puts the facts about people into their records (people.mjs). No turn waits for it and
// no reply is checked. It only adds: it never changes or removes a fact, and each fact stands on a verbatim quote.
import fs from 'node:fs';
import path from 'node:path';
import { readJson, writeJson, machineConfigDir } from './util.mjs';
import { isMain } from './hooks-io.mjs';
import { stampFile } from './people-harvest-start.mjs';
import { DOMAIN_MARKER } from './layout.mjs';
import { machineRoot } from './config.mjs';
import { operatorRepo, readPeople, findPeople, namedPeople, inDomain, ROLE_ALIAS, personText, writeOperatorRepo, withFact, fieldProblem, proposedId, SECTIONS, PEOPLE_DIR } from './people.mjs';
import { isValidId } from './keys.mjs';
import { lc, subdirs } from './stores.mjs';
import { findSecret } from './secrets.mjs';
import { callModel } from './model-call.mjs';
import { turnsAfter, tailLines } from './t3-stale-session.mjs';

const PART_CHARS = 60000;
const REPLY_CHARS = 1500;
const CALL_MS = 180000;
const TAIL_BYTES = 64 * 1024 * 1024;
const MODEL = 'haiku';
const JUDGE = 'sonnet';

const SYSTEM = `You keep the records of the people around one operator (Slovak). You get parts of conversations of the operator with agents and the records that exist. Return the lasting facts about PEOPLE that the conversations state and the records do not hold yet.

Whom to record: people the operator or the agents deal with again and again: friends, family, partners, clients, colleagues, contacts at suppliers, authorities and services.
Whom NOT to record: customers of a web shop (orders, complaints, reviews), public figures, authors and maintainers of software, invented people of examples, tests and demos, AI agents and their personas, companies.

What is a fact: who the person is, the relation to the operator, a role in a project, a contact or account, how to talk to them, a preference, an agreement, a lasting circumstance. Not a fact: a step of the current work, a question, a guess, what an agent did, a message still to be sent, a password or key, a decision or a rule of a project (what a shop, a web or a tool has to do, who approves what in it).
About the operator record only what he says about himself: his life, work, health, family, plans, and how he wants to be talked to in every project. No order, no wish for one product, no rule for agents.
Section "sukromne": a private opinion of the operator about a person, and money, health, family and other sensitive circumstances of anybody.
A person without a record matters most: name them also when only the first name is known, with section "kto" and who they are (firm, role, relation). Give the name in the nominative.
Do not repeat what a record already says in other words. Write each fact as one short Slovak sentence that is clear alone. Few and certain facts are better than many.

Answer with one JSON object: {"items":[{"person":"<id of the record, or empty for a new person>","name":"<name and surname as known>","domain":"<domain of the part or empty>","section":"kto|komunikacia|preferencie|roly|fakty|sukromne","text":"<the fact>","field":"<only for a contact or account: phone, email, web, discord, ...>","value":"<its value>","secret":<true when the fact or value states a password, PIN, token or another credential in any language, else false>,"quote":"<verbatim words of the conversation that state it, 5 to 40 words, in the original spelling>"}]}. No facts: {"items":[]}.`;

// The small model reads much and takes too much (14 days: 85 items, about 25 of them facts about a person); a better one
// judges the short list.
const REVIEW = `You guard the records of the people around one operator (Slovak). You get the records and numbered candidates found in conversations. Keep a candidate only when all of this holds:
- it is about the person: who they are, relation, lasting role, contact or account, how to talk to them, their life, work, health, family, agreements about money and cooperation;
- it will still help in half a year. One event, one task, one order, the state of the current work: drop;
- it is no rule, decision or wish for a project, shop, web, text, video or tool, and no instruction for agents: these have their own place, drop, also when the operator said it;
- the records do not say it already, also in other words; of two candidates that say the same keep the better one;
- the quote really states it about this very person. When a first name in the quote may be somebody else, drop;
- the person is somebody the operator or the agents deal with again. A customer of a shop, a public figure, an AI agent: drop;
- it states no password, PIN, token or other credential in any language: list such a candidate in "secret".
Answer with one JSON object: {"keep":[<numbers>],"secret":[<numbers of every candidate that states a credential, [] when none>],"private":[<numbers of the kept ones that are private: money, health, family, an opinion about a person>]}.`;

/** Transcripts of the Claude accounts of this machine changed since `from`. */
function transcripts(from, env) {
  const home = path.dirname(path.dirname(machineConfigDir(env)));
  const out = [];
  const dirs = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch { return []; } };
  for (const a of dirs(home).filter((e) => e.name.startsWith('.claude') && e.isDirectory())) {
    const root = path.join(home, a.name, 'projects');
    for (const p of dirs(root)) for (const f of dirs(path.join(root, p.name))) {
      if (!f.name.endsWith('.jsonl')) continue;
      const file = path.join(root, p.name, f.name);
      try { if (fs.statSync(file).mtimeMs > from) out.push(file); } catch { /* a link to a removed file */ }
    }
  }
  return out;
}

const domainRootOf = (dir) => { for (let d = dir; ; d = path.dirname(d)) { if (fs.existsSync(path.join(d, DOMAIN_MARKER))) return d; if (d === path.dirname(d)) return null; } };
const domainOfTranscript = (file) => {
  for (const l of tailLines(file, 400000)) { const m = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(l); if (m) { const root = domainRootOf(JSON.parse(`"${m[1]}"`)); return root ? path.basename(root) : ''; } }
  return '';
};

/** What was said since `from`: every message of the operator and the last reply of each turn, as texts with their domain. */
export function conversations(from, { until = Date.now(), env = process.env } = {}) {
  const seen = new Set();
  const out = [];
  for (const file of transcripts(from, env)) {
    const turns = turnsAfter(file, from, { bytes: TAIL_BYTES }).filter((t) => Date.parse(t.at) <= until);
    const kept = turns.filter((t, i) => t.who === 'operator' || !turns[i + 1] || turns[i + 1].who === 'operator');
    if (!kept.some((t) => t.who === 'operator')) continue;
    const text = kept.map((t) => ({ ...t, text: t.text.replace(/<(system-reminder|task-notification)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ') }))
      // A summary after a compaction, a bell and a resumed copy of a session are no new words.
      .filter((t) => t.text.trim() && !/^(?:This session is being continued|you have mail from|\[T3 Code: this message)/.test(t.text.trim()) && !seen.has(`${t.at}${t.text}`) && seen.add(`${t.at}${t.text}`))
      .map((t) => `${t.who === 'operator' ? 'OPERATOR' : 'AGENT'} ${t.at.slice(0, 10)}: ${t.who === 'operator' ? t.text.slice(0, 6000) : t.text.slice(0, REPLY_CHARS)}`)
      .filter((t) => !findSecret(t)).map((t) => t.replace(/[A-Za-z0-9_-]{40,}/g, '…'));
    if (text.length) out.push({ domain: domainOfTranscript(file), text: text.join('\n') });
  }
  return out;
}

/** Texts packed into parts of one call each; a long text is cut between lines. */
function pack(texts) {
  const parts = [''];
  for (const { domain, text } of texts) {
    const head = `\n# DOMAIN: ${domain || '(none)'}\n`;
    let open = false;
    for (const line of text.split('\n')) {
      if (parts[parts.length - 1].length + line.length > PART_CHARS && parts[parts.length - 1]) { parts.push(''); open = false; }
      parts[parts.length - 1] += `${open ? '' : head}${line}\n`;
      open = true;
    }
  }
  return parts.filter((p) => p.trim());
}

const PERSON_NAME = /^\p{Lu}[\p{L}'-]+(?: \p{Lu}[\p{L}.'-]*){0,3}$/u;
const plain = (t) => lc(String(t).replace(/[\s*_`>#|„“"'‚‘’”]+/g, ' '));

/** The personas of this machine: an agent has a domain of its own name and is no person. */
const agentNames = (env = process.env) => (machineRoot(env) ? subdirs(machineRoot(env)).map((d) => lc(path.basename(d))) : []);

/** The items of an answer that hold: a known person or a full name, a quote that stands in the text, no secret. */
export function checkedItems(items, text, people, agents = []) {
  const has = plain(text);
  return (Array.isArray(items) ? items : []).flatMap((i) => {
    const fact = String(i?.text || '').replace(/\s+/g, ' ').trim();
    const quote = plain(i?.quote || '');
    if (quote.length < 8 || !has.includes(quote) || i.secret !== false || findSecret(`${fact} ${i.value || ''}`)) return [];
    const byId = people.find((p) => p.id === i.person);
    const name = String(i.name || '').replace(/\s+/g, ' ').trim();
    // One word is looked for like a word of a prompt (another spelling, a case); a full name only as it stands.
    const known = byId ? [byId] : findPeople(people, name);
    const byName = known.length || name.includes(' ') ? known : namedPeople(name, people);
    if (byName.length > 1) return [];
    // A first name in a domain the person has nothing to do with is likely a namesake (2026-12-23: a network contact of one
    // domain got into the record of a friend from another): there the quote has to give the surname.
    const p = byName[0];
    if (p?.domains.length && !inDomain(p, String(i.domain || '-')) && !namedPeople(quote, [{ ...p, name: p.name.split(' ').pop(), aliases: [], id: '' }]).length) return [];
    // A new person: a name of letters alone; a first name alone only with the fact who it is.
    if (!byName.length && (!PERSON_NAME.test(name) || !isValidId(proposedId(name)) || ROLE_ALIAS.test(proposedId(name)) || agents.includes(lc(name)) || (!name.includes(' ') && i.section !== 'kto'))) return [];
    const field = i.field && i.value && !fieldProblem(String(i.field)) ? { field: String(i.field), value: String(i.value).trim() } : {};
    if (!fact && !field.field) return [];
    return [{ person: byName[0]?.id || null, id: byName[0]?.id || proposedId(name), name: byName[0]?.name || name, domain: String(i.domain || '').replace(/^\(none\)$/, ''), section: SECTIONS[i.section] ? i.section : 'fakty', text: fact, ...field, source: 'rozhovor', quote: String(i.quote) }];
  });
}

/** Asks the model for the facts of the texts [{ domain, text }]. One part after the other: a part sees what the parts before it found. */
export async function extract(texts, people, { model = MODEL, command = process.env.WORKFLOW_HARVEST_CMD || null, system = SYSTEM } = {}) {
  const items = [];
  const agents = agentNames();
  let usd = 0;
  let failed = 0;
  let error = null;
  const parts = pack(texts);
  const records = recordsText(people);
  for (const part of parts) {
    const found = items.map((i) => `- ${i.id}: ${i.text || `${i.field} ${i.value}`}`).join('\n');
    try {
      const r = await callModel({ model, system: `${system}\n\n# RECORDS\n${records}`, input: `${found ? `# FOUND ALREADY\n${found}\n\n` : ''}# CONVERSATIONS\n${part}\n\nAnswer only with the JSON object.`, timeout: CALL_MS, command });
      usd += r.usd;
      items.push(...checkedItems(r.data?.items, part, people, agents));
    } catch (err) { failed += 1; error = String(err.message || err).slice(0, 200); }
  }
  return { items, usd, failed, error, parts: parts.length, chars: parts.reduce((n, p) => n + p.length, 0) };
}

const recordsText = (people) => people.map((p) => `## ${p.id} (${[p.name, ...p.aliases].join(', ')})\n${Object.entries(p.data).filter(([k]) => !fieldProblem(k)).map(([k, v]) => `${k}: ${v}`).join('\n')}\n${p.body.trim()}`).join('\n\n');

/** The items worth a record, by a better model; a failed call rejects, so nothing is written unjudged. */
export async function review(items, people, { model = JUDGE, command = process.env.WORKFLOW_HARVEST_CMD || null } = {}) {
  if (!items.length) return { items, usd: 0 };
  const list = items.map((i, n) => `${n}. ${i.name}${i.person ? '' : ' (no record yet)'} [${i.section}, domain ${i.domain || 'none'}]: ${[i.text, i.field ? `${i.field} = ${i.value}` : ''].filter(Boolean).join(' | ')}\n   quote: ${i.quote}`).join('\n');
  const r = await callModel({ model, system: REVIEW, input: `# RECORDS\n${recordsText(people)}\n\n# CANDIDATES\n${list}\n\nAnswer only with the JSON object.`, timeout: CALL_MS, command });
  if (!Array.isArray(r.data?.keep) || !Array.isArray(r.data.secret)) throw new Error('the review named no list to keep and no list of secrets');
  const secret = new Set(r.data.secret.map(Number));
  const hidden = new Set((r.data.private || []).map(Number));
  return { items: [...new Set(r.data.keep.map(Number))].filter((n) => items[n] && !secret.has(n)).map((n) => (hidden.has(n) ? { ...items[n], section: 'sukromne' } : items[n])), usd: r.usd };
}

export async function harvest(repo, { from, until = Date.now(), env = process.env, ...opts }) {
  const people = readPeople(repo.dir);
  const found = await extract(conversations(from, { until, env }), people, opts);
  const kept = await review(found.items, people);
  return { ...found, found: found.items.length, items: kept.items, usd: found.usd + kept.usd };
}

export const itemLine = (i) => `${i.person ? '' : 'NEW '}${i.name} [${i.section}] ${[i.text, i.field ? `${i.field}: ${i.value}` : ''].filter(Boolean).join(' | ')}`;

/** Writes the items in one commit: facts are added, a field is set only where the record has none, a new person gets a record. */
export function applyHarvest(repo, items) {
  const cur = new Map(readPeople(repo.dir).map((p) => [p.id, p]));
  const files = {};
  const names = new Set();
  for (const i of items) {
    const p = cur.get(i.id) || { id: i.id, name: i.name, aliases: [], domains: i.domain ? [i.domain] : [], data: {}, body: '' };
    if (!isValidId(i.id) || (i.field && fieldProblem(i.field))) continue;
    const fact = { section: i.section, text: i.text, source: i.source };
    const body = !i.text ? p.body : p.body.trim() ? withFact(p.body, fact).body : withFact('', fact).body;
    const data = i.field && !p.data[i.field] ? { ...p.data, [i.field]: i.value } : p.data;
    if (body === p.body && data === p.data) { cur.set(p.id, p); continue; }
    const next = { ...p, body, data };
    cur.set(p.id, next);
    const { name: _n, aliases: _a, domains: _d, created, updated: _u, ...extra } = data;
    files[`${PEOPLE_DIR}/${p.id}.md`] = personText({ name: next.name, aliases: next.aliases, domains: next.domains, created: created || undefined, body, extra });
    names.add(next.name);
  }
  if (!names.size) return ['nothing to write'];
  return writeOperatorRepo(repo.dir, files, `people: harvest of the conversations (${[...names].join(', ')})`);
}

async function main() {
  const file = stampFile(process.env);
  const st = readJson(file, {});
  const until = Date.now();
  const repo = operatorRepo();
  const from = Date.parse(st.done_until);
  if (!repo || repo.error || !from) return;
  let last;
  let done = false;
  try {
    const res = await harvest(repo, { from, until });
    const lines = res.items.length ? applyHarvest(repo, res.items) : [];
    done = !res.failed;
    last = { at: new Date(until).toISOString(), items: res.items.length, chars: res.chars, usd: res.usd, ...(res.error ? { error: res.error } : {}), result: lines[0] || 'no new facts' };
  } catch (err) { last = { at: new Date(until).toISOString(), error: String(err.message || err).slice(0, 300) }; }
  writeJson(file, { ...readJson(file, {}), ...(done ? { done_until: new Date(until).toISOString() } : {}), last });
}

if (isMain(import.meta.url)) main().catch(() => { /* the next harvest reads the same conversations again */ });
