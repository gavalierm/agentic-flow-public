// Contact sources of the operator (operator 2026-12-24: "modul, aby si tam mohol napojiť hocikto hocijaký zdroj dát"). The
// people of osoby/ stay the one record (P-067) and nothing is copied
// into it by itself: two people may share a name. A source gives what a phone book knows: phone, e-mail, firm. Each
// installation names its own sources in ~/.config/agentic-flow/config.json, key `contacts`:
//   { "name": "apple", "type": "carddav", "url": "https://contacts.icloud.com/", "secret_file": "<file.env>", "user_key": "USER", "password_key": "PASSWORD" }
//   { "name": "google", "type": "vcard", "path": "<file.vcf, or a folder of them>" }
//   { "name": "other", "type": "command", "command": ["<program>", "<argument>"] }   prints vCards; the name asked for is in WORKFLOW_CONTACT_QUERY
// Read only. The whole book never leaves this module: a caller gets the few contacts that match one name, and no copy of
// the book is written to the disk. A new type is one more entry of TYPES.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { parseEnv } from 'node:util';
import { readJson, writeJson, listFiles } from './util.mjs';
import { installConfigFile, fold, isForm } from './people.mjs';

const TIMEOUT_MS = 15000;
const SHOWN = 5;
const BOOK_MAX = 64 * 1024 * 1024;
const abs = (p) => path.resolve(String(p).replace(/^~(?=$|[\\/])/, os.homedir()));

// --- vCard ------------------------------------------------------------------------------------------------------------

const unescapeText = (v) => v.replace(/\\n/gi, ' ').replace(/\\([,;:\\])/g, '$1').replace(/[\x00-\x1f\x7f]+/g, ' ').trim();

/** The contacts of a vCard text (2.1, 3.0, 4.0): [{ name, nick, org, title, phones, emails }]. */
export function parseVcards(text) {
  const out = [];
  // Folded lines go on after a line break and a space; quoted-printable (2.1) after "=" at the end.
  const lines = String(text).replace(/\r\n?/g, '\n').replace(/^[^\n:]*QUOTED-PRINTABLE(?:[^\n]*=\n)+/gim, (m) => m.replace(/=\n/g, '')).replace(/\n[ \t]/g, '').split('\n');
  let c = null;
  for (const line of lines) {
    if (/^BEGIN:VCARD/i.test(line)) { c = { name: '', nick: '', org: '', title: '', phones: [], emails: [] }; continue; }
    if (!c) continue;
    if (/^END:VCARD/i.test(line)) {
      if (!c.name) c.name = c.org || c.emails[0] || '';
      if (c.name) out.push(c);
      c = null;
      continue;
    }
    const m = /^(?:[\w-]+\.)?([\w-]+)((?:;(?:"[^"]*"|[^:;"])*)*):(.*)$/.exec(line);
    if (!m) continue;
    const [, key, params, raw] = m;
    const value = /QUOTED-PRINTABLE/i.test(params) ? Buffer.from(raw.replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8') : raw;
    const list = (k) => value.split(/(?<!\\);/).map(unescapeText).filter(Boolean).join(k);
    switch (key.toUpperCase()) {
      case 'FN': c.name = unescapeText(value); break;
      case 'N': { const [last, first] = value.split(/(?<!\\);/).map(unescapeText); if (!c.name) c.name = [first, last].filter(Boolean).join(' '); break; }
      case 'NICKNAME': c.nick = unescapeText(value); break;
      case 'ORG': c.org = list(', '); break;
      case 'TITLE': c.title = unescapeText(value); break;
      // The mobile phone and the preferred value come first.
      case 'TEL': { const v = unescapeText(value.replace(/^tel:/i, '')); if (v) c.phones[/CELL|IPHONE|PREF/i.test(params) ? 'unshift' : 'push'](v); break; }
      case 'EMAIL': { const v = unescapeText(value); if (v) c.emails[/PREF/i.test(params) ? 'unshift' : 'push'](v); break; }
      default:
    }
  }
  return out;
}

// --- the types of sources: each resolves to vCard text ----------------------------------------------------------------

const unxml = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, t) => t.replace(/&/g, '&amp;')).replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10))).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
const tags = (xml, name) => [...xml.matchAll(new RegExp(`<(?:[\\w-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`, 'g'))].map((m) => m[1]);
const PROPS = ['FN', 'N', 'NICKNAME', 'ORG', 'TITLE', 'TEL', 'EMAIL', 'VERSION'];

async function carddav(s) {
  const env = parseEnv(fs.readFileSync(abs(s.secret_file), 'utf8'));
  const user = env[s.user_key || 'USER'];
  const password = env[s.password_key || 'PASSWORD'];
  if (!user || !password) throw new Error(`no ${s.user_key || 'USER'} or ${s.password_key || 'PASSWORD'} in the secret file`);
  const start = new URL(s.url);
  const local = ['localhost', '127.0.0.1'].includes(start.hostname);
  // The password goes only to the configured host, or to the site the source names (iCloud keeps each account on its own
  // host), and only encrypted.
  const site = s.site || (start.hostname.endsWith('.icloud.com') ? 'icloud.com' : start.hostname);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  const checked = (href, base) => {
    const u = new URL(href, base);
    if (local ? u.host !== start.host : u.protocol !== 'https:' || !(u.hostname === site || u.hostname.endsWith(`.${site}`))) throw new Error(`the server points to another address (${u.host}); not followed`);
    return u;
  };
  const authorization = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
  const call = async (method, url, body, depth) => {
    let u = checked(url);
    for (let hop = 0; hop < 4; hop += 1) {
      const r = await fetch(u, { method, body, redirect: 'manual', signal, headers: { authorization, depth, 'content-type': 'application/xml; charset=utf-8' } });
      if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { u = checked(r.headers.get('location'), u); continue; }
      if (r.status === 401) throw new Error('HTTP 401: the password was refused (an app password may be revoked)');
      if (!r.ok) throw new Error(`HTTP ${r.status} at ${method}`);
      return { xml: await r.text(), url: u };
    }
    throw new Error('too many redirects');
  };
  const DAV = 'xmlns:d="DAV:" xmlns:k="urn:ietf:params:xml:ns:carddav"';
  const hrefOf = async (url, prop) => {
    const r = await call('PROPFIND', url, `<d:propfind ${DAV}><d:prop><${prop}/></d:prop></d:propfind>`, '0');
    const inner = tags(r.xml, prop.split(':')[1]).map((x) => tags(x, 'href')[0]).find(Boolean);
    return inner ? checked(unxml(inner.trim()), r.url) : r.url;
  };
  const home = await hrefOf(await hrefOf(start, 'd:current-user-principal'), 'k:addressbook-home-set');
  const listed = await call('PROPFIND', home, `<d:propfind ${DAV}><d:prop><d:resourcetype/></d:prop></d:propfind>`, '1');
  const books = tags(listed.xml, 'response').filter((x) => tags(x, 'resourcetype').some((t) => /<(?:[\w-]+:)?addressbook[\s/>]/.test(t))).map((x) => checked(unxml(tags(x, 'href')[0].trim()), listed.url));
  const query = `<k:addressbook-query ${DAV}><d:prop><k:address-data>${PROPS.map((p) => `<k:prop name="${p}"/>`).join('')}</k:address-data></d:prop><k:filter><k:prop-filter name="FN"/></k:filter></k:addressbook-query>`;
  const texts = await Promise.all((books.length ? books : [home]).map(async (b) => tags((await call('REPORT', b, query, '1')).xml, 'address-data').map(unxml).join('\n')));
  return texts.join('\n');
}

function vcard(s) {
  const p = abs(s.path);
  const files = fs.statSync(p).isDirectory() ? listFiles(p, (f) => /\.vcf$/i.test(f)) : [p];
  if (!files.length) throw new Error('no .vcf file in the folder');
  return files.map((f) => fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')).join('\n');
}

const command = (s, query) => new Promise((resolve, reject) => {
  const child = spawn(s.command[0], s.command.slice(1), { stdio: ['ignore', 'pipe', 'ignore'], timeout: TIMEOUT_MS, windowsHide: true, env: { ...process.env, WORKFLOW_CONTACT_QUERY: query } });
  const parts = [];
  let size = 0;
  child.stdout.on('data', (d) => { size += d.length; if (size > BOOK_MAX) child.kill(); else parts.push(d); });
  child.on('error', reject);
  child.on('close', (code) => (code === 0 ? resolve(Buffer.concat(parts).toString('utf8')) : reject(new Error(`the program ended with ${code ?? 'a timeout'}`))));
});

/** Type -> the keys it needs and how it is read (source, query) -> vCard text. */
const TYPES = {
  carddav: { needs: ['url', 'secret_file'], read: carddav },
  vcard: { needs: ['path'], read: vcard },
  command: { needs: ['command'], read: command },
};

// --- configuration ----------------------------------------------------------------------------------------------------

/** Why a source does not hold, or null. */
export function sourceProblem(s) {
  if (!s || !/^[a-z0-9][a-z0-9-]{0,30}$/.test(String(s.name || ''))) return 'name: lowercase letters, digits and hyphens';
  if (!Object.hasOwn(TYPES, s.type)) return `type "${s.type}": one of ${Object.keys(TYPES).join(', ')}`;
  const missing = TYPES[s.type].needs.filter((k) => !s[k] || (k === 'command' && !(Array.isArray(s[k]) && s[k].length)));
  if (missing.length) return `type ${s.type} needs ${missing.join(', ')}`;
  if (s.type === 'carddav') {
    let u = null;
    try { u = new URL(s.url); } catch { return `url "${s.url}" is no address`; }
    if (u.username || u.password) return 'url holds a name or a password: they belong to the secret file';
    if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) return 'url has to be https';
  }
  return null;
}

export function contactSources(env = process.env) {
  const list = readJson(installConfigFile(env), null)?.contacts;
  return Array.isArray(list) ? list : [];
}

/** Writes one source into the configuration of the installation (the same name is replaced), or removes it (source null). */
export function setSource(name, source, env = process.env) {
  const file = installConfigFile(env);
  const cfg = readJson(file, null);
  if (!cfg) throw new Error(`no configuration ${file}; nothing written`);
  if (source && sourceProblem(source)) throw new Error(`${sourceProblem(source)}; nothing written`);
  const others = contactSources(env).filter((s) => s.name !== name);
  if (!source && others.length === contactSources(env).length) throw new Error(`no contact source "${name}"; nothing written`);
  const next = source ? [...others, source] : others;
  const { contacts, ...rest } = cfg;
  writeJson(file, next.length ? { ...rest, contacts: next } : rest);
}

// --- search -----------------------------------------------------------------------------------------------------------

// Everyday forms of first names: the operator says one, the phone book may hold the other.
const SHORT = Object.entries({ frantisek: 'fero', jan: 'jano janko', jozef: 'jozo', michal: 'miso', peter: 'peto', pavol: 'palo', ladislav: 'laco', vladimir: 'vlado', miroslav: 'miro mirko', rastislav: 'rasto', stefan: 'stevo pista', jakub: 'kubo', juraj: 'duro', anton: 'tono', radoslav: 'rado', branislav: 'brano', stanislav: 'stano', richard: 'riso', zuzana: 'zuzka zuza', katarina: 'katka', jana: 'janka', maria: 'majka marika', lubomir: 'lubo', lubos: 'lubo', slavomir: 'slavo', tomas: 'tomi', daniel: 'dano', alexandra: 'sasa', martina: 'mata', barbora: 'barbara bara barborka' });
const variants = (w) => [w, ...SHORT.flatMap(([full, short]) => { const all = [full, ...short.split(' ')]; return all.some((n) => isForm(w, n)) ? all : []; })];
const wordsOf = (t) => fold(t).match(/[\p{L}\p{N}]+/gu) || [];
const meets = (asked, word) => variants(asked).some((v) => v === word || isForm(v, word));
const exactName = (a, b) => wordsOf(a).sort().join(' ') === wordsOf(b).sort().join(' ');

/** The contacts a name means: every word met; when there is none, those of the same surname, marked `similar`. */
export function matchContacts(contacts, query) {
  const asked = wordsOf(query).filter((w) => w.length > 1);
  if (!asked.length) return [];
  const all = contacts.map((c) => ({ c, words: wordsOf(`${c.name} ${c.nick}`) }));
  const full = all.filter(({ words }) => asked.every((a) => words.some((w) => meets(a, w))));
  if (full.length) return full.map(({ c }) => c).sort((a, b) => Number(exactName(b.name, query)) - Number(exactName(a.name, query)));
  if (asked.length < 2) return [];
  const last = asked[asked.length - 1];
  return all.filter(({ words }) => words.some((w) => meets(last, w))).map(({ c }) => ({ ...c, similar: true }));
}

/** One contact per name and shared number or address: the same person stands in two sources, or twice in one. */
function merged(contacts) {
  const out = [];
  const digits = (p) => p.replace(/\D/g, '').slice(-9);
  for (const c of contacts) {
    const same = out.find((o) => exactName(o.name, c.name) && ((!o.phones.length && !o.emails.length) || (!c.phones.length && !c.emails.length) || o.phones.some((p) => c.phones.some((q) => digits(p) === digits(q))) || o.emails.some((e) => c.emails.some((f) => fold(e) === fold(f)))));
    if (!same) { out.push({ ...c, phones: [...new Map(c.phones.map((p) => [digits(p), p])).values()], emails: [...new Set(c.emails)] }); continue; }
    for (const p of c.phones) if (!same.phones.some((q) => digits(p) === digits(q))) same.phones.push(p);
    for (const e of c.emails) if (!same.emails.some((f) => fold(e) === fold(f))) same.emails.push(e);
    same.org ||= c.org; same.title ||= c.title;
  }
  return out;
}

/** Reads every source at once: { books: [{ source, contacts }], failed: [{ source, error }] }. A failed source never stops the others. */
async function readSources(query, env = process.env) {
  const read = await Promise.all(contactSources(env).map(async (s) => {
    try {
      const problem = sourceProblem(s);
      if (problem) throw new Error(problem);
      return { source: s.name, contacts: parseVcards(await TYPES[s.type].read(s, query)) };
    } catch (err) { return { source: s?.name || '(no name)', error: String(err.code === 'ENOENT' ? 'file not found' : [err.message || err, err.cause?.code].filter(Boolean).join(': ')).split('\n')[0].slice(0, 200) }; }
  }));
  return { books: read.filter((r) => r.contacts), failed: read.filter((r) => r.error) };
}

const lookIn = (books, query) => merged(books.flatMap((b) => matchContacts(b.contacts, query).map((c) => ({ ...c, source: b.source }))));

const contactLine = (c) => `- ${c.name}${c.org && c.org !== c.name ? `, ${c.org}` : ''}${c.title ? ` (${c.title})` : ''}: ${[c.phones.length ? `phone ${c.phones.join(', ')}` : '', c.emails.length ? `email ${c.emails.join(', ')}` : ''].filter(Boolean).join('; ') || 'no phone, no e-mail'} [${c.source}]`;

/** The lines for one name (people.mjs contacts, and find or field with nothing in osoby/); [] without a source. */
export async function contactLines(query, env = process.env) {
  if (!contactSources(env).length) return [];
  const { books, failed } = await readSources(query, env);
  const hits = lookIn(books, query);
  const bad = failed.map((f) => `contact source ${f.source} failed: ${f.error}`);
  if (!hits.length) return [...(books.length ? [`contacts (${books.map((b) => b.source).join(', ')}): nobody named "${query}"`] : []), ...bad];
  const head = hits[0].similar ? `contacts: nobody named "${query}", the same surname:` : `contacts named "${query}" (data of a phone book, may be old):`;
  return [head, ...hits.slice(0, SHOWN).map(contactLine), ...(hits.length > SHOWN ? [`(${hits.length - SHOWN} more: give the name and surname)`] : []), ...bad];
}

/** State of the sources: how many contacts each one gives, never who. */
export async function sourceLines(env = process.env) {
  if (!contactSources(env).length) return ['no contact source (skill workflow:people, "Zdroj kontaktov")'];
  const { books, failed } = await readSources('', env);
  return contactSources(env).map((s) => { const b = books.find((x) => x.source === s.name); return `${s.name} (${s.type}): ${b ? `works, ${b.contacts.length} contacts` : `FAILED: ${failed.find((x) => x.source === (s.name || '(no name)'))?.error}`}`; });
}
