// People (spec 6, 4 REPO OPERÁTORA, 11.8): one record per person in osoby/<id>.md of the operator repo, a generated
// INDEX.md alias -> person, profile.md naming the operator's own record. The operator repo and its profile.md come from the
// configuration of the installation (plan O9: ~/.config/agentic-flow/config.json, keys operator_repo and profile), not
// from a brain, because one brain is shared by machines of several operators.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { git, readJson, readText, listFiles, toPosix, today, machineConfigDir } from './util.mjs';
import { cloneWrite } from './own-clone.mjs';
import { parseFrontmatter, serializeFrontmatter, asList } from './frontmatter.mjs';
import { normalizeKey, isValidId } from './keys.mjs';
import { dataPath } from './layout.mjs';
import { machineRoot } from './config.mjs';
import { lc, machineStores, domainBrains, storeRecords, recordType } from './stores.mjs';
import { recordAuthors, localIdentity, sameIdentity } from './authors.mjs';

export const PEOPLE_DIR = 'osoby';
export const PEOPLE_INDEX = 'INDEX.md';
export const DEFAULT_PROFILE = 'profile.md';
/** Chars of the operator's record the session start shows (the rest is read from the file). Preferences in sections
 *  after Kto to je were cut at 2500 and no agent saw them (2026-12-24); the private notes are never shown. */
export const PROFILE_CHARS = 6000;

const home = (env) => env.HOME || os.homedir();
const expand = (p, env) => String(p).replace(/^~(?=$|[\\/])/, home(env));

/** The configuration file of the installation; WORKFLOW_INSTALL_CONFIG replaces it (tests never read the real one). */
export const installConfigFile = (env = process.env) => env.WORKFLOW_INSTALL_CONFIG || path.join(machineConfigDir(env), 'config.json');

/**
 * The operator repo of this installation: { dir, profile, configFile } or { error, configFile }; null when not configured.
 * operator_repo is absolute (or ~/...); profile is a path relative to the repo or absolute, default profile.md.
 */
export function operatorRepo(env = process.env) {
  const configFile = installConfigFile(env);
  const cfg = readJson(configFile, null);
  if (!cfg || typeof cfg !== 'object' || !cfg.operator_repo) return null;
  const dir = path.resolve(expand(cfg.operator_repo, env));
  if (!path.isAbsolute(expand(cfg.operator_repo, env))) return { error: `operator_repo "${cfg.operator_repo}" in ${toPosix(configFile)} is not absolute`, configFile };
  if (!fs.existsSync(path.join(dir, '.git'))) return { error: `operator_repo ${toPosix(dir)} is no git repo (${toPosix(configFile)})`, configFile };
  const profile = path.resolve(dir, expand(cfg.profile || DEFAULT_PROFILE, env));
  return { dir, profile, configFile };
}

/** The operator repo or an Error with what to configure. */
export function requireOperatorRepo(env = process.env) {
  const repo = operatorRepo(env);
  if (!repo) throw new Error(`operator repo not configured: ${toPosix(installConfigFile(env))} needs {"operator_repo": "<absolute path of the clone>", "profile": "profile.md"} (skill workflow:people)`);
  if (repo.error) throw new Error(repo.error);
  return repo;
}

/** One person file in the shape the code uses. */
function personOf(file, repoDir) {
  const { data, body } = parseFrontmatter(fs.readFileSync(file, 'utf8'));
  const id = path.basename(file, '.md');
  return {
    id,
    path: toPosix(path.relative(repoDir, file)),
    abs: file,
    name: String(data.name || id),
    aliases: asList(data.aliases).map(String),
    domains: asList(data.domains).map(String),
    data,
    body,
  };
}

/** Every person of the operator repo (osoby/*.md), sorted by id. */
export function readPeople(repoDir) {
  const dir = path.join(repoDir, PEOPLE_DIR);
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md') && f !== PEOPLE_INDEX && f !== 'README.md'); } catch { return []; }
  return files.sort().map((f) => personOf(path.join(dir, f), repoDir));
}

/** Names a person is found by: id, name and aliases, compared case-insensitively. */
export const personNames = (p) => [...new Set([p.id, p.name, ...p.aliases].filter((v) => String(v ?? '').trim()).map(lc))];

/** A person without domains is everybody's; otherwise one of its domains is the domain asked for (case-insensitive). */
export const inDomain = (p, domain) => !domain || !p.domains.length || p.domains.some((d) => lc(d) === lc(domain));

/**
 * Persons the alias names: those of the domain or without one; when there is none, those of the other domains (operator
 * 2026-12-23: a person of one domain was not found from another one, a person is one everywhere).
 */
export function findPeople(people, alias, domain = null) {
  const want = lc(alias);
  if (!want) return [];
  const hits = people.filter((p) => personNames(p).includes(want));
  const near = hits.filter((p) => inDomain(p, domain));
  return near.length ? near : hits;
}

// --- the body of a record: sections with one fact per line (operator 2026-12-23) ------------------------------------------

/**
 * Sections of a person record in their order: key of the command -> heading. The order is the weight at the session start:
 * a cut takes the last facts first, and the private notes stand last (operator 2026-12-25).
 */
export const SECTIONS = Object.freeze({ kto: 'Kto to je', komunikacia: 'Komunikácia', preferencie: 'Preferencie', roly: 'Roly', fakty: 'Fakty', sukromne: 'Súkromné' });
const SECTION_KEYS = Object.keys(SECTIONS);
const squash = (t) => lc(String(t).replace(/\s+/g, ' '));

/** The body as [{ key, lines }]: first the text before the first known heading (key null), then the sections. */
export function sectionsOf(body) {
  const out = [{ key: null, lines: [] }];
  for (const line of String(body || '').split('\n')) {
    const key = SECTION_KEYS.find((k) => line.trim() === `## ${SECTIONS[k]}`);
    if (key) out.push({ key, lines: [] }); else out[out.length - 1].lines.push(line);
  }
  return out;
}

function bodyOf(parts) {
  const text = (key) => parts.filter((x) => x.key === key).flatMap((x) => x.lines).join('\n').trim();
  return [text(null), ...SECTION_KEYS.map((k) => (text(k) ? `## ${SECTIONS[k]}\n\n${text(k)}` : ''))].filter(Boolean).join('\n\n');
}

/**
 * The body with one fact added, or with the one old fact `replaces` names (a part of its text) changed; an empty text
 * removes that fact. Every other line stays as it is: a write of the whole body lost the facts the writer did not repeat
 * (operator 2026-12-23: "ľudia sú kľúčoví"; a phone number replaced who the person is). Returns { body, was }.
 */
export function withFact(body, { section = 'fakty', text = '', source = 'rozhovor', date = today(), replaces = null }) {
  if (!SECTION_KEYS.includes(section)) throw new Error(`section "${section}": one of ${SECTION_KEYS.join(', ')}; nothing written`);
  const clean = String(text).replace(/\s+/g, ' ').trim();
  const line = clean ? `- ${clean} (${String(source).trim() || 'rozhovor'} ${date})` : null;
  const parts = sectionsOf(body);
  if (replaces === null) {
    if (!line) throw new Error('--text required (one fact); nothing written');
    if (squash(body).includes(squash(clean))) return { body, was: null, known: true };
    const at = parts.find((x) => x.key === section);
    if (at) at.lines = [...at.lines.join('\n').trimEnd().split('\n').filter((l, i) => l || i), line]; else parts.push({ key: section, lines: [line] });
    return { body: bodyOf(parts), was: null };
  }
  const want = squash(replaces);
  const hits = want ? parts.flatMap((x) => x.lines.map((l, i) => ({ x, i, l }))).filter(({ l }) => squash(l).includes(want)) : [];
  if (hits.length !== 1) throw new Error(`--replaces "${replaces}" names ${hits.length} facts of the record, it has to name one (a part of its text)${hits.length ? `: ${hits.map(({ l }) => l.slice(0, 100)).join(' | ')}` : ''}; nothing written`);
  const { x, i, l } = hits[0];
  if (/^\s*- /.test(l)) x.lines.splice(i, 1, ...(line ? [line] : []));
  else {
    // Free text holds several facts in one line: only the named words change.
    if (!l.includes(replaces)) throw new Error(`--replaces: the fact stands in free text, give its words exactly as they are there; nothing written`);
    x.lines[i] = l.replace(replaces, () => (line ? line.slice(2) : '')).replace(/ {2,}/g, ' ').trim();
  }
  return { body: bodyOf(parts), was: line && !/^\s*- /.test(l) ? replaces : l.replace(/^\s*- /, '') };
}

/** Lines of the old body the new one does not hold any more. */
export const lostLines = (old, next) => { const has = squash(next); return String(old || '').split('\n').filter((l) => l.trim() && !/^#{1,3} /.test(l) && !has.includes(squash(l.replace(/^\s*- /, '')))); };

/** The text of one section of a person, facts joined. */
const sectionText = (p, key) => sectionsOf(p.body).filter((x) => x.key === key).flatMap((x) => x.lines).map((l) => l.replace(/^\s*- /, '').trim()).filter(Boolean).join(' ');

const overlap = (a, b) => !a.domains.length || !b.domains.length || a.domains.some((d) => b.domains.some((e) => lc(d) === lc(e)));

/**
 * Duplicates and alias collisions (spec 6.5): a name two persons share is a duplicate (the same person twice?), an alias,
 * id or name of one that is the alias of another is a collision; only between persons a find of one domain sees both.
 */
export function peopleProblems(people) {
  const duplicates = [];
  const collisions = [];
  for (let i = 0; i < people.length; i++) {
    for (let j = i + 1; j < people.length; j++) {
      const a = people[i];
      const b = people[j];
      if (!overlap(a, b)) continue;
      const shared = personNames(a).filter((n) => personNames(b).includes(n));
      if (!shared.length) continue;
      const entry = { names: shared, paths: [a.path, b.path] };
      if (lc(a.name) === lc(b.name)) duplicates.push(entry); else collisions.push(entry);
    }
  }
  return { duplicates, collisions };
}

/** INDEX.md text: every name of every person -> the person file; a name of several persons is marked. */
export function indexText(people) {
  const by = new Map();
  for (const p of people) for (const n of personNames(p)) by.set(n, [...(by.get(n) || []), p]);
  const lines = [...by.keys()].sort().map((n) => {
    const ps = by.get(n);
    const to = ps.map((p) => `${p.path}${p.domains.length ? ` (${p.domains.join(', ')})` : ''}`).join(', ');
    return `- ${n} → ${to}${ps.length > 1 ? ' (kolízia: workflow:consolidate)' : ''}`;
  });
  return `# INDEX osôb\n\nGeneruje workflow (people.mjs) pri každom zápise; ručne nemeniť. Alias → osoba.\n\n${lines.join('\n')}\n`;
}

/** Person file text. */
export function personText({ name, aliases = [], domains = [], created = today(), body = '', extra = {} }) {
  return serializeFrontmatter({ ...extra, name, aliases, domains, created, updated: today() }, body);
}

/**
 * Write files into the operator repo with INDEX.md in one commit, through the own clone of the workflow (spec 4.1, plan B8):
 * pull, write, commit, push on the branch of the operator's checkout; a refused push pulls again and retries, a conflict in
 * INDEX.md is settled by writing it again, one in a person file the agent settles (SETTLE_CONFLICT). The checkout is fast-forwarded
 * afterwards when it has no change of its own. files: { rel: text }. Returns lines for the output.
 */
export function writeOperatorRepo(repoDir, files, message) {
  const head = git(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: repoDir });
  const branch = head.ok && head.stdout !== 'HEAD' ? head.stdout : 'main';
  // The records are read from this checkout and written through the own clone on origin: a local commit or change origin
  // does not have would be lost or doubled (a rename by hand left the old record beside the new one, 2026-11-16).
  const local = localOnly(repoDir, branch);
  if (local) throw new Error(`operator repo ${toPosix(repoDir)}: ${local}; push or drop it first (git -C ${toPosix(repoDir)} status), nothing written`);
  const res = cloneWrite(repoDir, {
    branch,
    name: 'operator repo',
    message,
    indexFiles: [PEOPLE_INDEX],
    derived: true,
    ops: Object.entries(files).map(([rel, content]) => (content === null ? { path: rel, remove: true } : { path: rel, content })),
    index: (dir) => {
      fs.writeFileSync(path.join(dir, PEOPLE_INDEX), indexText(readPeople(dir)));
      const add = git(['add', '--', PEOPLE_INDEX], { cwd: dir });
      if (!add.ok) throw new Error(`operator repo: git add ${PEOPLE_INDEX} failed: ${add.stderr}`);
    },
  });
  if (!res.committed) return ['nothing changed'];
  return [`committed: ${res.sha} ${message}`, 'pushed', ...res.notes];
}

/** What the checkout has that origin does not: commits ahead of origin/<branch> or changes of the records; null when none. */
function localOnly(repoDir, branch) {
  const ahead = git(['rev-list', '--count', `origin/${branch}..HEAD`], { cwd: repoDir });
  if (ahead.ok && Number(ahead.stdout) > 0) return `${ahead.stdout} local commit(s) not on origin/${branch}`;
  const st = git(['status', '--porcelain', '--', PEOPLE_DIR, PEOPLE_INDEX], { cwd: repoDir });
  if (st.ok && st.stdout.trim()) return `uncommitted changes (${st.stdout.trim().split('\n').map((l) => l.slice(3)).slice(0, 3).join(', ')})`;
  return null;
}

/** One line naming a person: path, name, aliases, domains. */
export const showPerson = (p) => `${p.path}: ${p.name}${p.aliases.length ? ` (aliases ${p.aliases.join(', ')})` : ''}${p.domains.length ? ` [domains ${p.domains.join(', ')}]` : ''}`;

/** Names another person already has: a new person by those names is likely the same one. */
function clashes(people, names, domains, self = null) {
  const probe = { id: '', name: '', aliases: names, domains };
  return people.filter((p) => p.id !== self && personNames(p).some((n) => personNames(probe).includes(n)) && (!p.domains.length || !domains.length || p.domains.some((d) => domains.includes(d))));
}

const listOf = (v) => (v === undefined ? undefined : asList(v === true ? '' : v).map(String));

/** The body of a new record: the text as the first fact of `kto`; a text with sections of its own stays as it is. */
export const newBody = (content, source) => (sectionsOf(content).length > 1 ? content.trim() : withFact('', { section: 'kto', text: content, source }).body);

/**
 * A new person osoby/<id>.md (people.mjs new, save.mjs person). Refused when the id is invalid or taken, or when another
 * person already has one of its names unless `another` (the operator said it is someone else). Returns output lines.
 */
export function newPerson(repo, { id, name, aliases, domains, content, source, another = false }) {
  if (!isValidId(id)) throw new Error(`id "${id}" is not lowercase ascii with hyphens (e.g. ${proposedId(id)})`);
  const short = shortIdProblem(id, [name, ...(Array.isArray(aliases) ? aliases : String(aliases || '').split(','))]);
  if (short) throw new Error(`${short}; nothing written`);
  if (!name || name === true) throw new Error('--name required');
  if (content === undefined || content === true || !String(content).trim()) throw new Error('--content required (who it is, relation to the operator)');
  const rel = `${PEOPLE_DIR}/${id}.md`;
  if (fs.existsSync(path.join(repo.dir, rel))) throw new Error(`${rel} exists: people.mjs change ${id} ...`);
  const al = listOf(aliases) || [];
  const dom = listOf(domains) || [];
  const same = clashes(readPeople(repo.dir), [id, String(name), ...al], dom);
  if (same.length && !another) throw new Error(`already named by ${same.map(showPerson).join('; ')}: the same person → people.mjs change ${same[0].id} ...; another person of the same name → pass --new with an id of their own; ask the operator only when the conversation does not tell which; nothing written`);
  return [...writeOperatorRepo(repo.dir, { [rel]: personText({ name: String(name), aliases: al, domains: dom, body: newBody(String(content), source) }) }, `people: new ${id}`), `person ${rel}`];
}

/**
 * A change of the one person the alias names (people.mjs change, save.mjs person): each given field replaces that field.
 * 0 or 2+ matches are refused (the operator says who it is first, spec 6.2). Returns output lines.
 */
export function changePerson(repo, { alias, domain = null, name, aliases, domains, content, fields = null, facts = [], another = false }) {
  const people = readPeople(repo.dir);
  const hits = findPeople(people, alias, domain);
  if (!hits.length) throw new Error(`no person "${alias}"${domain ? ` in domain ${domain}` : ''}: a new person: people.mjs new <id> --name ... --content ... from what the conversation says; ask the operator only when you cannot tell who it is; nothing written`);
  if (hits.length > 1) throw new Error(`${hits.length} persons "${alias}": ${hits.map(showPerson).join('; ')}; choose by the conversation and use the id; ask the operator which one only when it does not tell; nothing written`);
  const p = hits[0];
  if ([name, aliases, domains, content].every((v) => v === undefined) && !fields && !facts.length) throw new Error('nothing to change: give --name, --aliases or --domains (each replaces that field); a fact: people.mjs fact');
  const nm = name !== undefined ? String(name) : p.name;
  const al = listOf(aliases) ?? p.aliases;
  const dom = listOf(domains) ?? p.domains;
  const same = name !== undefined || aliases !== undefined ? clashes(people, [nm, ...al], dom, p.id) : [];
  if (same.length && !another) throw new Error(`already named by ${same.map(showPerson).join('; ')}: one name names one person; ask the operator, or pass --new to keep both; nothing written`);
  const { name: _n, aliases: _a, domains: _d, created, updated, ...extra } = p.data;
  // A field of personField: an empty value removes it.
  for (const [k, v] of Object.entries(fields || {})) { if (v === '') delete extra[k]; else extra[k] = String(v); }
  const lost = content !== undefined ? lostLines(p.body, String(content)) : [];
  if (lost.length) throw new Error(`--content would lose ${lost.length} line(s) of ${p.path}: ${lost.slice(0, 3).map((l) => `"${l.trim().slice(0, 120)}"`).join(', ')}; add one fact with people.mjs fact ${p.id} --text "..." (a changed fact: --replaces "<part of the old one>"); nothing written`);
  const body = facts.reduce((b, f) => withFact(b, f).body, content !== undefined ? String(content) : p.body);
  // A first-name id with the full name known now: the record moves to meno-priezvisko, the old id stays an alias
  // (operator 2026-11-16).
  let rel = p.path;
  let aliasesOut = al;
  const files = {};
  if (shortIdProblem(p.id, [nm, ...al])) {
    const id = proposedId(fullNameOf([nm, ...al]));
    rel = `${PEOPLE_DIR}/${id}.md`;
    if (people.some((x) => x.path === rel)) throw new Error(`${rel} exists: the full name names another record; ask the operator; nothing written`);
    if (!aliasesOut.includes(p.id)) aliasesOut = [p.id, ...aliasesOut];
    files[p.path] = null;
  }
  files[rel] = personText({ name: nm, aliases: aliasesOut, domains: dom, created: created || undefined, body, extra });
  const moved = rel !== p.path ? [`renamed ${p.path} -> ${rel} (meno-priezvisko; ${p.id} stays an alias)`] : [];
  return [...writeOperatorRepo(repo.dir, files, `people: change ${p.id}${moved.length ? ` -> ${path.posix.basename(rel, '.md')}` : ''}`), ...moved, `person ${rel}`];
}

/** Keys of a person record a field never sets. */
const RESERVED_FIELDS = new Set(['name', 'aliases', 'domains', 'created', 'updated', 'migrated_from']);
const FIELD_RE = /^[a-z][a-z0-9_-]{0,39}$/;
/** Why a key is no field of a person record, or null. */
export const fieldProblem = (key) => (!FIELD_RE.test(String(key ?? '')) || RESERVED_FIELDS.has(key) ? `field "${key}": a lowercase key (a-z, 0-9, _, -), not ${[...RESERVED_FIELDS].join(', ')}` : null);

/**
 * An identifier or contact of one person as a field of the record (people.mjs field): without value its value for a
 * script, with value a write (an empty value removes it). Operator 2026-12-23: the chat ID of a person stood in a config file
 * of a repo and a memory record held how to get it; a fact about a person has one place, the record (P-067).
 */
export function personField(repo, { alias, domain = null, key, value }) {
  if (fieldProblem(key)) throw new Error(`${fieldProblem(key)}; nothing written`);
  const hits = findPeople(readPeople(repo.dir), alias, domain);
  if (!hits.length) throw new Error(`no person "${alias}"${domain ? ` in domain ${domain}` : ''}: a new person: people.mjs new <id> ...; ask the operator only when you cannot tell who it is; nothing written`);
  if (hits.length > 1) throw new Error(`${hits.length} persons "${alias}": ${hits.map(showPerson).join('; ')}; use the id; nothing written`);
  const p = hits[0];
  if (value === undefined) {
    const v = p.data[key];
    if (v === undefined || v === null || v === '') throw new Error(`${p.path} has no field ${key}: look in people.mjs mentions ${p.id}, the contacts of the operator (people.mjs contacts), then a public source (skill workflow:people), then ask the operator; write it with people.mjs field ${p.id} ${key} --value <value>`);
    return [String(v)];
  }
  return changePerson(repo, { alias: p.id, fields: { [key]: value === true ? '' : String(value) } });
}

/** One fact of one person (people.mjs fact): added to a section, or in the place of the fact `replaces` names. */
export function personFact(repo, { alias, domain = null, ...fact }) {
  const hits = findPeople(readPeople(repo.dir), alias, domain);
  if (hits.length === 1) {
    const { was, known } = withFact(hits[0].body, fact);
    if (known) return [`known already: ${hits[0].path} has this fact, nothing written`];
    return [...changePerson(repo, { alias: hits[0].id, facts: [fact] }), ...(was ? [`${String(fact.text || '').trim() ? 'replaced' : 'removed'}: ${was} (git log -p holds it)`] : [])];
  }
  return changePerson(repo, { alias, domain, facts: [fact] }); // refuses 0 and 2+ persons
}

export const fold = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
// Endings of a Slovak name in its cases and as a possessive („Martina“, „Martinovi“, „Martinov“, „Novákovej“).
const ENDING = '(?:a|u|e|i|y|om|ou|ov|ovi|ova|ove|ovo|ovu|ovej|ovho|ovmu|ovym|ovych|ovou|ej|och|ami|am)';
/** A regular expression source for the forms of one word of a name (folded): Marek/Mareka/Marka, Jana/Jany, Kubo/Kuba. */
function formsOf(word) {
  const w = word.replace(/[^\p{L}\p{N}]/gu, '');
  const forms = [`${w}${ENDING}?`];
  if (/[aeo]$/.test(w) && w.length >= 4) forms.push(`${w.slice(0, -1)}${ENDING}`);
  if (/[^aeiouy][eo][^aeiouy]$/.test(w) && w.length >= 5) forms.push(`${w.slice(0, -2)}${w.slice(-1)}${ENDING}`);
  return `(?:${forms.join('|')})`;
}
const FORMS = new Map();
export function isForm(word, name) {
  if (word.slice(0, 2) !== name.slice(0, 2)) return false;
  if (!FORMS.has(name)) FORMS.set(name, new RegExp(`^${formsOf(name)}$`, 'u'));
  return FORMS.get(name).test(word);
}
// An alias that is a role ("klient") names the person only in their own domain.
export const ROLE_ALIAS = /^(?:klient|zakaznik|sef|majitel|dodavatel|veduci|kolega|partner|brat|sestra|otec|mama|manzelka|operator)/;

/**
 * Persons the text names, in a case of their name or alias (words of at least 4 letters). A first name beside the surname
 * of somebody else names another person: „Marek Novák“ is neither Marek Kováč nor Peter Novák.
 */
export function namedPeople(text, people, domain = null) {
  const words = fold(text).match(/[\p{L}\p{N}]+/gu) || [];
  const split = (n) => fold(n).split(/[^\p{L}\p{N}]+/u).filter((x) => x.length >= 4);
  const all = people.map((p) => {
    const parts = fold(p.name).split(/\s+/).filter(Boolean);
    const aliases = p.aliases.filter((a) => (domain && p.domains.length && inDomain(p, domain)) || !ROLE_ALIAS.test(fold(a))).flatMap(split);
    return { p, first: parts.length > 1 ? parts[0] : null, last: parts.length > 1 ? parts[parts.length - 1] : null, names: [...new Set([...split(p.name), ...split(p.id), ...aliases])] };
  });
  const firsts = [...new Set(all.map((x) => x.first).filter(Boolean))];
  const lasts = [...new Set(all.map((x) => x.last).filter(Boolean))];
  return all.filter(({ first, last, names }) => words.some((w, i) => {
    const hit = names.find((n) => isForm(w, n));
    if (!hit) return false;
    const before = words[i - 1] || '';
    const after = words[i + 1] || '';
    if (hit === last) return !firsts.some((n) => isForm(before, n) && n !== first) || names.some((n) => n !== last && isForm(before, n));
    return !lasts.some((n) => isForm(after, n) && n !== last);
  })).map((x) => x.p);
}

const EXCERPT_CHARS = 500;
const EXCERPT_PEOPLE = 3;
const clip = (t, n) => (t.length > n ? `${t.slice(0, n).trimEnd()}…` : t);

/** The short view of a record a prompt gets: who it is, how to talk to them, roles, contacts; never the private notes. */
export function personExcerpt(p) {
  const parts = ['kto', 'komunikacia', 'roly'].map((k) => [k, sectionText(p, k)]).filter(([, t]) => t);
  const text = parts.length ? parts.map(([k, t]) => `${SECTIONS[k]}: ${clip(t, Math.floor(EXCERPT_CHARS / parts.length))}`).join(' ') : clip(p.body.replace(/\s+/g, ' ').trim(), EXCERPT_CHARS);
  const contacts = Object.keys(p.data).filter((k) => !RESERVED_FIELDS.has(k));
  return `${text}${contacts.length ? ` Contacts: ${contacts.map((k) => `${k} ${p.data[k]}`).join(', ')}.` : ''}${sectionText(p, 'sukromne') ? ' Has private notes: not into a shared brain nor a text for this person.' : ''}`;
}

/**
 * The lines of an operator prompt that names known persons (UserPromptSubmit), or null; no operator repo, no line. The
 * excerpt of a person comes once in a context: `given` holds the ids that had it; the ids shown now are in `ids`.
 */
export function namedPeopleLine(text, { domain = null, given = [], env = process.env } = {}) {
  const repo = operatorRepo(env);
  if (!repo || repo.error) return null;
  // The operator's own record is in the session start.
  let own = null;
  try { own = profilePersonId(fs.readFileSync(repo.profile, 'utf8')); } catch { /* no profile */ }
  const hits = namedPeople(text, readPeople(repo.dir), domain).filter((p) => p.id !== own).sort((a, b) => Number(inDomain(b, domain)) - Number(inDomain(a, domain)));
  if (!hits.length) return null;
  const fresh = hits.filter((p) => !given.includes(p.id)).slice(0, EXCERPT_PEOPLE);
  const lines = [`known person in the message: ${hits.map((p) => `${p.name} (${toPosix(p.abs)})`).join(', ')}${hits.length > 1 ? '; choose by the context' : ''}; what the conversation says about a person goes into their record at once: people.mjs fact <id> --section ${SECTION_KEYS.join('|')} --text "..." --source operátor, an ID or a contact people.mjs field <id> <key> --value <value>; a missing fact: people.mjs mentions <id> before you ask the operator (P-067)`];
  for (const p of fresh) lines.push(`- ${p.name}: ${personExcerpt(p)}`);
  return { text: lines.join('\n'), ids: fresh.map((p) => p.id) };
}

const MENTIONS = 40;
/**
 * Where the brains of the machine name the person (people.mjs mentions): one entry per file of decisions, memory, topics
 * and notes, newest first. The mentions stay where they are, the record holds no copy of them (P-067).
 */
export function peopleMentions(ctx, person, people) {
  const out = [];
  // Outside a domain (the folder of the maintainer) the brains come from the projects root of the machine.
  const own = machineStores(ctx).filter((x) => x.kind === 'brain');
  const stores = own.length || !machineRoot() ? own : domainBrains(machineRoot());
  // Most files name nobody: a look for the start of a name in the whole text comes before the words of every line.
  const starts = [...new Set(personNames(person).flatMap((n) => fold(n).split(/[^\p{L}\p{N}]+/u)).filter((n) => n.length >= 4).map((n) => n.slice(0, 3)))];
  for (const s of stores) {
    for (const kind of ['decisions', 'memory', 'topics', 'notes']) {
      for (const file of listFiles(dataPath(s.dir, kind), (f) => f.endsWith('.md') && !toPosix(f).includes('/tmp/'))) {
        const lines = String(readText(file, '')).split('\n');
        const at = lines.flatMap((l, i) => { const t = fold(l); return starts.some((n) => t.includes(n)) ? [[l, i]] : []; }).flatMap(([l, i]) => (namedPeople(l, people).some((p) => p.id === person.id) ? [i] : []));
        if (!at.length) continue;
        const dated = /^(?:updated|created): *"?(\d{4}-\d{2}-\d{2})/m.exec(lines.slice(0, 40).join('\n'));
        out.push({ path: toPosix(file), line: at[0] + 1, more: at.length - 1, date: dated ? dated[1] : fs.statSync(file).mtime.toISOString().slice(0, 10), text: clip(lines[at[0]].trim(), 220) });
      }
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date)).slice(0, MENTIONS);
}

/** The person id of the operator: the first osoby/<id>.md that profile.md names. */
export function profilePersonId(text) {
  const m = new RegExp(`(?:^|[^\\w./-])${PEOPLE_DIR}/([a-z0-9][a-z0-9-]*)\\.md\\b`).exec(String(text || ''));
  return m ? m[1] : null;
}

/**
 * Session start (spec 4, profile.md -> osoby/<operator>.md "na štarte vždy"): { lines } with the operator record for the
 * status block, or { notice } when the installation has no operator repo or the profile does not resolve.
 */
export function operatorProfile(env = process.env) {
  const repo = operatorRepo(env);
  if (!repo) return { notice: `operator profile: not configured (${toPosix(installConfigFile(env))}: operator_repo, profile; skill workflow:people)` };
  if (repo.error) return { notice: `operator profile: ${repo.error}` };
  if (!fs.existsSync(repo.profile)) return { notice: `operator profile: ${toPosix(repo.profile)} missing (it names osoby/<id>.md of the operator; skill workflow:people)` };
  const id = profilePersonId(fs.readFileSync(repo.profile, 'utf8'));
  if (!id) return { notice: `operator profile: ${toPosix(repo.profile)} names no ${PEOPLE_DIR}/<id>.md` };
  const file = path.join(repo.dir, PEOPLE_DIR, `${id}.md`);
  if (!fs.existsSync(file)) return { notice: `operator profile: ${toPosix(repo.profile)} names ${PEOPLE_DIR}/${id}.md, which does not exist` };
  const p = personOf(file, repo.dir);
  let body = bodyOf(sectionsOf(p.body).filter((x) => x.key !== 'sukromne'));
  if (body.length > PROFILE_CHARS) {
    // Whole facts from the end: the sections stand in the order of their weight, so what goes is a fact, not a preference.
    const kept = body.split('\n');
    let left = 0;
    while (kept.length > 1 && kept.join('\n').length > PROFILE_CHARS) if (/^\s*- /.test(kept.pop())) left += 1;
    body = `${kept.join('\n').trimEnd()}\n(${left} more fact(s) of the last sections: ${toPosix(file)})`;
  }
  // The line says what the notes are about: with "not shown" alone the agent did not know the fact was there and asked the
  // operator whether they pay VAT (operator 2026-12-29, report-b1d20166). Paired test: the file read in 5 of 5 runs, 3 of 5 before.
  if (sectionText(p, 'sukromne')) body += `\n(private notes are not shown; they are about the circumstances of the operator, such as work, trade licence and invoicing, income, family, health: read the file before you ask the operator about themselves or build on an assumption about them, and quote none of it in a text for others: ${toPosix(file)}, section ${SECTIONS.sukromne})`;
  const head = `operator (${path.basename(repo.profile)} → ${p.path}): ${p.name}${p.aliases.length ? `, aliases ${p.aliases.join(', ')}` : ''}; the writer in this thread is this operator unless they introduce themselves (spec 6.1)`;
  return { lines: [head, ...(body ? [body] : [])], person: p };
}

/** Proposed id of a person from a name: lowercase ascii with hyphens. */
export const proposedId = (name) => normalizeKey(name) || 'person';

/**
 * The id of a person is meno-priezvisko when the surname is known (operator 2026-11-16: a first name alone is not
 * enough, two people share it): of the names of a person the one with the most words is the full name.
 */
const words = (n) => String(n ?? '').trim().split(/\s+/).filter(Boolean).length;
export const fullNameOf = (names) => [...names].map((n) => String(n ?? '').trim()).filter(Boolean).sort((a, b) => words(b) - words(a))[0] || '';
/** An id of one word while a name of two or more words is known: the refusal with the id to use, else null. */
export function shortIdProblem(id, names) {
  const full = fullNameOf(names);
  if (String(id).includes('-') || words(full) < 2) return null;
  return `id "${id}" is the first name only, while the full name "${full}" is known: the id of a person is meno-priezvisko, ${proposedId(full)} (operator 2026-11-16)`;
}

/**
 * Refusal of save memory person|operator (spec 4.3, 11.4: from the code release a fact about a person goes to osoby/):
 * the people.mjs command that writes it instead. operator: the operator's own record from profile.md.
 */
export function personRedirect(type, name, env = process.env) {
  const cmd = 'node <plugin>/bin/people.mjs';
  let to = null;
  try {
    const repo = operatorRepo(env);
    if (repo && !repo.error) {
      if (type === 'operator') to = operatorProfile(env).person || null;
      else {
        const hits = findPeople(readPeople(repo.dir), name);
        if (hits.length === 1) to = hits[0];
      }
    }
  } catch { /* the command below still applies */ }
  const how = to
    ? `${cmd} fact ${to.id} --text "<the fact>" (${to.path})`
    : `${cmd} find "${name}", then ${cmd} fact <id> --text "..." for the one match, or ${cmd} new ${proposedId(name)} --name "${name}" --content "..." when there is none`;
  return `${type} records are not written to memory any more: a fact about a person goes to ${PEOPLE_DIR}/ of the operator repo (skill workflow:people): ${how}; nothing saved`;
}

export { isValidId };

// --- collection (spec 11.8, plan O10): operator-*.md and person records of every brain of the machine ------------------

/**
 * Memory records about people in the brains of the machine: type person, or operator (the operator-*.md files). `domain`:
 * only the brains of that domain (a domain migrates on its own; the people of the others wait for theirs, mojprojekt
 * 2026-11-16: the plan of one domain had to put the other domains' people into dropped).
 */
export function personSources(ctx, { domain = null } = {}) {
  const out = [];
  const inDomain = (s) => !domain || (s.domainRoot && path.basename(s.domainRoot).toLowerCase() === String(domain).toLowerCase());
  for (const s of machineStores(ctx).filter((x) => x.kind === 'brain' && inDomain(x))) {
    const recs = storeRecords(s, ctx.brainDir || s.dir).filter((r) => r.kind === 'memory' && !r.topic && ['person', 'operator'].includes(recordType(r)));
    if (!recs.length) continue;
    const authors = recordAuthors(s.dir);
    for (const r of recs) {
      const author = authors.files.get(toPosix(path.relative(s.dir, r.abs))) || null;
      out.push({ r, store: s, author, domain: s.domainRoot ? path.basename(s.domainRoot) : null });
    }
  }
  return out;
}

const sourceLabel = (x) => `${x.store.name}:${toPosix(path.relative(x.store.dir, x.r.abs))}`;
const subjectNamesOf = (r) => [String(r.key).replace(/^person-/, ''), r.data?.name, ...(r.aliases || [])].filter((v) => String(v ?? '').trim()).map(lc);

/**
 * The list for the operator's approval: one entry per person. Person records whose key, name or alias meet are one entry;
 * the operator-*.md records of one author (git identity of the commit that added them) are one entry, the operator.
 * Every source is in exactly one entry, so applying the list loses no record.
 */
export function collectPlan(ctx, repo = null, { domain = null } = {}) {
  const entries = [];
  for (const x of personSources(ctx, { domain })) {
    const operator = recordType(x.r) === 'operator';
    const who = operator ? lc(x.author?.email || x.author?.name || 'unknown') : null;
    const names = operator ? [] : subjectNamesOf(x.r);
    let e = operator
      ? entries.find((o) => o.operator && o.author === who)
      : entries.find((o) => !o.operator && o.aliases.concat(o.name, o.id).map(lc).some((n) => names.includes(n)));
    if (!e) {
      const name = operator ? (x.author?.name || 'operator') : String(x.r.data?.name || String(x.r.key).replace(/^person-/, ''));
      e = { id: proposedId(name), name, aliases: [], domains: [], operator, sources: [], bodies: [] };
      if (operator) e.author = who;
      entries.push(e);
    }
    if (!operator) {
      for (const n of [x.r.data?.name, ...(x.r.aliases || [])].map((v) => String(v ?? '').trim()).filter(Boolean)) if (lc(n) !== lc(e.name) && !e.aliases.map(lc).includes(lc(n))) e.aliases.push(n);
      if (x.domain && !e.domains.includes(x.domain)) e.domains.push(x.domain);
    }
    e.sources.push({ label: sourceLabel(x), file: x.r.abs });
    const body = String(x.r.body || '').trim();
    const head = operator ? `## ${String(x.r.data?.name || x.r.key)}` : null;
    if (body && !e.bodies.some((b) => b.text === body)) e.bodies.push({ head, text: body });
  }
  // The id is meno-priezvisko when one of the names is the full name; the shorter names stay aliases (operator 2026-11-16).
  for (const e of entries) {
    if (e.operator && !e.name) continue;
    const full = fullNameOf([e.name, ...e.aliases]);
    if (words(full) > words(e.name)) {
      e.aliases = [...new Set([e.name, ...e.aliases.filter((a) => lc(a) !== lc(full))])];
      e.name = full;
    }
    e.id = proposedId(e.name);
    e.surname = words(e.name) >= 2;
  }
  // A person the operator repo has already (a second domain, a second machine of the same operator): the entry merges into
  // that file with migrated_from instead of proposing a new id (doma-pc 2026-11-16: the operator's own records got a new
  // id from the git identity next to osoby/<operator>.md with that identity as alias). An operator entry matches by the
  // author's name or e-mail name, or is the operator of profile.md when the author is this machine's git identity.
  const existing = repo && !repo.error ? readPeople(repo.dir) : [];
  const profileId = repo && !repo.error && fs.existsSync(repo.profile) ? profilePersonId(fs.readFileSync(repo.profile, 'utf8')) : null;
  const me = repo && !repo.error ? localIdentity(repo.dir) : null;
  for (const e of entries) {
    const names = e.operator
      ? [e.name, ...(e.author && e.author.includes('@') ? [e.author.split('@')[0]] : [e.author])].filter(Boolean).map(lc)
      : [e.id, e.name, ...e.aliases].map(lc);
    let hit = existing.find((p) => personNames(p).some((n) => names.includes(n)));
    if (!hit && e.operator && profileId && me && sameIdentity({ name: e.name, email: e.author?.includes('@') ? e.author : '' }, me)) hit = existing.find((p) => p.id === profileId);
    if (hit) { e.id = hit.id; e.existing = hit.path; }
  }
  // Entries that merge into the same person are one entry (the operator's records and a person record of them).
  for (let i = entries.length - 1; i > 0; i--) {
    const e = entries[i];
    const first = e.existing && entries.find((o, j) => j < i && o.existing === e.existing);
    if (!first) continue;
    first.sources.push(...e.sources);
    for (const b of e.bodies) if (!first.bodies.some((x) => x.text === b.text)) first.bodies.push(b);
    for (const n of [e.name, ...e.aliases]) if (lc(n) !== lc(first.name) && !first.aliases.map(lc).includes(lc(n))) first.aliases.push(n);
    first.domains = first.domains.length && e.domains.length ? [...new Set([...first.domains, ...e.domains])] : [];
    first.operator = first.operator || e.operator;
    entries.splice(i, 1);
  }
  // Two entries must not propose one id.
  const ids = new Map();
  for (const e of entries) {
    if (e.existing) continue;
    const n = (ids.get(e.id) || 0) + 1;
    ids.set(e.id, n);
    if (n > 1) e.id = `${e.id}-${n}`;
  }
  return { ...(domain ? { domain } : {}), people: entries.map(({ author, bodies, ...e }) => ({ ...e, body: bodies.map((b) => (b.head ? `${b.head}\n\n${b.text}` : b.text)).join('\n\n') })), dropped: [] };
}

/** Headings of a body that occur more than once: [{ head, n }] (three `## operator` sections of three machines). */
export function repeatedSections(body) {
  const counts = new Map();
  for (const m of String(body || '').matchAll(/^(#{2,3} .+)$/gm)) counts.set(m[1].trim(), (counts.get(m[1].trim()) || 0) + 1);
  return [...counts].filter(([, n]) => n > 1).map(([head, n]) => ({ head, n }));
}

/**
 * One line per entry for the operator (the list to approve). An entry whose body repeats a section (records of several
 * machines merged word for word, mojprojekt 2026-11-16: three `## operator` sections, one with a stale role) is marked:
 * the agent merges them in the plan and checks each fact with the operator before --apply.
 */
export function planLines(plan) {
  const repeated = (p) => repeatedSections(p.body);
  return [
    ...plan.people.map((p) => `- ${PEOPLE_DIR}/${p.id}.md${p.existing ? ' (exists: merged into it)' : ''}${!p.existing && p.surname === false ? ' (surname unknown: ask the operator, the id is meno-priezvisko)' : ''}: ${p.name}${p.operator ? ' (operator)' : ''}${p.aliases.length ? `, aliases ${p.aliases.join(', ')}` : ''}${p.domains.length ? `, domains ${p.domains.join(', ')}` : ', all domains'}; from ${p.sources.map((s) => s.label).join(', ')}${repeated(p).length ? `\n  ! repeated sections ${repeated(p).map((x) => `"${x.head}" (${x.n}×)`).join(', ')}: merge them into one in the body of the plan and check each fact with the operator (a role or a fact may be stale) before --apply` : ''}`),
    ...(plan.dropped || []).map((d) => `- dropped ${d.label || d.file}: ${d.reason || '(no reason)'}`),
  ];
}

/**
 * Write an approved list (collectPlan, edited by the operator) into osoby/ in one commit. Refused, with nothing written,
 * when a person record of the brains is in no entry and not in dropped (with a reason), when an id is invalid or used twice,
 * or when a person file of that id exists already. profile.md is written when it is missing, or gets the line when it names
 * no osoby/<id>.md, and the list has one operator.
 */
export function applyPlan(ctx, repo, plan) {
  const people = Array.isArray(plan?.people) ? plan.people : [];
  const dropped = Array.isArray(plan?.dropped) ? plan.dropped : [];
  const covered = new Set([...people.flatMap((p) => asList(p.sources).map((s) => path.resolve(s.file || s))), ...dropped.filter((d) => String(d.reason || '').trim()).map((d) => path.resolve(d.file || ''))]);
  // A plan of one domain (collect --domain) covers the records of that domain only.
  const lost = personSources(ctx, { domain: plan?.domain || null }).filter((x) => !covered.has(path.resolve(x.r.abs))).map(sourceLabel);
  if (lost.length) throw new Error(`records about people in no entry of the list (add them to an entry, or to dropped with a reason): ${lost.join(', ')}; nothing written`);
  const seen = new Set();
  const files = {};
  for (const p of people) {
    if (!isValidId(p.id)) throw new Error(`id "${p.id}" is not lowercase ascii with hyphens; nothing written`);
    if (seen.has(p.id)) throw new Error(`id ${p.id} twice in the list; nothing written`);
    seen.add(p.id);
    const rel = `${PEOPLE_DIR}/${p.id}.md`;
    const labels = asList(p.sources).map((s) => s.label || s);
    if (fs.existsSync(path.join(repo.dir, rel))) {
      if (p.existing !== rel) throw new Error(`${rel} exists already: fold the entry into it with people.mjs change, then drop it from the list; nothing written`);
      // Merge into the person the repo has: its name and fields stay, new aliases and the bodies not in it yet are added,
      // migrated_from names every source (the move to data 2.1 removes those records from memory).
      const cur = personOf(path.join(repo.dir, rel), repo.dir);
      const aliases = [...cur.aliases];
      for (const n of [p.name, ...asList(p.aliases)].map(String)) if (n.trim() && !personNames(cur).includes(lc(n)) && !aliases.map(lc).includes(lc(n))) aliases.push(n);
      const domains = cur.domains.length && asList(p.domains).length ? [...new Set([...cur.domains, ...asList(p.domains).map(String)])] : [];
      const add = String(p.body || '').split(/\n(?=## )/).map((s) => s.trim()).filter((s) => s && !cur.body.includes(s));
      const body = [cur.body.trim(), ...add].filter(Boolean).join('\n\n');
      const { name: _n, aliases: _a, domains: _d, updated: _u, migrated_from: was, ...extra } = cur.data;
      files[rel] = personText({ name: cur.name, aliases, domains, created: cur.data.created || today(), body, extra: { ...extra, migrated_from: [...new Set([...asList(was).map(String), ...labels])] } });
      continue;
    }
    if (!String(p.name || '').trim()) throw new Error(`${p.id}: name missing; nothing written`);
    const short = shortIdProblem(p.id, [p.name, ...asList(p.aliases)]);
    if (short) throw new Error(`${short}; nothing written`);
    files[rel] = personText({ name: p.name, aliases: asList(p.aliases), domains: asList(p.domains), body: String(p.body || ''), extra: { migrated_from: labels } });
  }
  const operators = people.filter((p) => p.operator);
  const notes = [];
  // profile.md names the operator's record: written when missing; a profile that names no osoby/<id>.md yet (the operator
  // started the repo with one) gets the line appended.
  const profileText = fs.existsSync(repo.profile) ? fs.readFileSync(repo.profile, 'utf8') : null;
  if (profileText === null || !profilePersonId(profileText)) {
    const line = operators.length === 1 ? `Operátor tejto inštalácie: [${operators[0].name}](${PEOPLE_DIR}/${operators[0].id}.md)\n` : null;
    if (line) files[toPosix(path.relative(repo.dir, repo.profile))] = profileText === null ? `# Profil operátora\n\n${line}` : `${profileText.replace(/\n*$/, '\n\n')}${line}`;
    else notes.push(`${toPosix(repo.profile)} not written: the list has ${operators.length} operator entries; write it naming ${PEOPLE_DIR}/<id>.md of this installation's operator`);
  }
  if (!Object.keys(files).length) return ['nothing to write', ...notes];
  return [...writeOperatorRepo(repo.dir, files, `people: collect ${people.length} person(s) from the brains of the machine`), ...notes];
}
