// Search by words over the records (P-031): an index in memory and a query, no model and no file of its own. It ranks
// where find.mjs filters: the records that hold most of the rare words of the query, with the part that holds them.
// Measured on 75 records 40 real prompts needed (2026-12-20): this ranking put 56 % of them among the first 14 from
// the words of the prompt and 83 % among the first 25 from the queries a model writes.
import { normalizeKey } from './keys.mjs';

const STOP = new Set(('a aj ale alebo ako ak aby by bol bola bolo boli byt su som si sme ste je nie ma mam mas mi na nad nam nas no od on ona ono oni pod po podla pre pred pri '
  + 'sa ta tak tam tato te ten tento ti to toto tu ty uz v vo vsetko z za ze do co cez dnes este ho ich ja jeho jej ju k ku ked kde ktory ktora ktore ktorych ktorym ktoru len lebo iba medzi '
  + 'prosim teda proste vlastne moze mozem mozes treba chcem chcel ide bude budu budem mal mala malo mali jeden jedna jedno ani asi az bez ci hned kazdy kazda kazde ine iny ina '
  + 'the and for with this that not you are from into is it in of on or as at be an we can how what when your its was has have will '
  + 'http https www com md mjs html zo so zu tomu toho tym tych tieto tuto takze takto nejak nejaky nejake nejaka nieco niekto nikto nic vsetky vsetci cely cela cele celu inak potom teraz pozri prave '
  + 'ved akoze hlavne stale zase zasa znova trochu velmi vela viac menej pretoze preto kvoli okrem napr napriklad resp pripadne cize mozno urcite vtedy ktoreho ktorej ktorom moj moja moje tvoj tvoja svoj svoje svoju nasej nasa nase vasa im mu jemu vam vami nim nimi nej nemu').split(' '));

// Slovak and English endings, longest first. A word keeps at least 4 letters; a token with a digit (a code) stays whole.
const ENDINGS = ['iami', 'iach', 'ovej', 'enie', 'enia', 'tion', 'ami', 'ach', 'och', 'eho', 'emu', 'ych', 'ymi', 'imi', 'ovi', 'ove', 'ova', 'ovy', 'eni', 'ing', 'ies', 'om', 'am', 'em', 'im', 'ym', 'ou', 'ej', 'ia', 'ie', 'iu', 'ov', 'es', 'ed', 'at', 'it', 'al', 'il', 'a', 'e', 'i', 'o', 'u', 'y', 's'];
const STEM_MAX = 7;

export function stem(word) {
  if (/\d/.test(word) || word.length < 5) return word;
  const end = ENDINGS.find((e) => word.length - e.length >= 4 && word.endsWith(e));
  return (end ? word.slice(0, -end.length) : word).slice(0, STEM_MAX);
}

/** The words of a text as the index holds them, in their order. */
export const terms = (text) => normalizeKey(text).split('-').filter((w) => w.length > 1 && !STOP.has(w)).map(stem);

const PART_MAX = 900;
const PART_MIN = 60;

/** Body of a record → its parts [{ text, where }]: a bullet, a paragraph or a numbered point, with the headings above it. */
export function splitBody(body) {
  const out = [];
  let heads = [];
  let buf = [];
  const add = (text) => {
    const where = heads.filter(Boolean).join(' › ');
    const last = out[out.length - 1];
    if (text.length < PART_MIN && last && last.where === where && last.text.length + text.length < PART_MAX) last.text += `\n${text}`;
    else out.push({ text, where });
  };
  const flush = () => {
    const text = buf.join('\n').trim();
    buf = [];
    if (!text) return;
    const points = text.split(/(?=(?:^|\s)\(?\d{1,2}\)\s)/).map((x) => x.trim()).filter(Boolean);
    for (let p of points.length >= 3 ? points : [text]) {
      while (p.length > PART_MAX) {
        const at = [p.lastIndexOf('. ', PART_MAX), p.lastIndexOf(' ', PART_MAX), PART_MAX].find((i) => i >= PART_MAX / 3);
        add(p.slice(0, at + 1).trim());
        p = p.slice(at + 1).trim();
      }
      if (p) add(p);
    }
  };
  const label = () => buf.length === 1 && /^\*\*[^*]{2,30}:?\*\*:?\s*$/.test(buf[0].trim());
  for (const line of String(body || '').split('\n')) {
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) { flush(); heads = heads.slice(0, h[1].length - 1); heads[h[1].length - 1] = h[2].trim(); continue; }
    // A bare label ("**Dôvod:**") belongs to the text under it.
    if (label()) { if (line.trim()) buf[0] = `${buf[0].trim()} ${line.trim()}`; continue; }
    if (/^\s?(?:[-*]|\d+\.)\s+/.test(line)) { flush(); buf.push(line); } else if (line.trim()) buf.push(line); else flush();
  }
  flush();
  return out;
}

// BM25 over the parts, the result per record; the numbers were set on the pilot's prompts (2026-12-20).
const K1 = 1.2;
const B = 0.45;
const HEAD = 0.7; // a word of the name, title, aliases or description, at every part of the record
const WHERE = 0.5; // a word of the heading above the part
const OWN = 1.2; // a record of the own domain
const REST = 0.1; // what the other parts of a record add to its best one
const QUERY_TERMS = 30;

/** Index of `docs`: [{ id, head, labels, parts: [{ text, where }], own }]; `id` is whatever names the record for the caller. */
export function buildIndex(docs) {
  const post = new Map();
  const units = [];
  const df = new Map();
  let total = 0;
  docs.forEach((doc, di) => {
    const head = new Set(terms(doc.head));
    const labels = new Set(terms((doc.labels || []).join(' ')));
    const seen = new Set();
    (doc.parts.length ? doc.parts : [{ text: doc.head, where: '' }]).forEach((part, pi) => {
      const weight = new Map();
      const add = (list, w) => { for (const t of list) weight.set(t, (weight.get(t) || 0) + w); };
      const body = terms(part.text);
      add(body, 1);
      add(terms(part.where || ''), WHERE);
      add(head, HEAD);
      add(labels, 1);
      const u = units.push({ di, pi, len: body.length + 5 }) - 1;
      total += body.length + 5;
      for (const [t, tf] of weight) { if (!post.has(t)) post.set(t, []); post.get(t).push(u, tf); seen.add(t); }
    });
    // Records are counted, not parts: a word of one long guide is still rare.
    for (const t of seen) df.set(t, (df.get(t) || 0) + 1);
  });
  return { docs, units, post, df, avg: total / (units.length || 1) };
}

/** The best `limit` records for `text`: [{ doc, part, score }], best first; `part` is the number of its best part. */
export function search(index, text, { limit = 5 } = {}) {
  const n = index.docs.length;
  const count = new Map();
  for (const t of terms(text)) count.set(t, (count.get(t) || 0) + 1);
  const idf = (t) => { const d = index.df.get(t) || 0; return Math.log(1 + (n - d + 0.5) / (d + 0.5)); };
  const query = [...count].map(([t, k]) => ({ t, w: idf(t) * (1 + Math.log(k)) })).sort((a, b) => b.w - a.w).slice(0, QUERY_TERMS);
  const score = new Map();
  for (const { t, w } of query) {
    const p = index.post.get(t) || [];
    for (let i = 0; i < p.length; i += 2) score.set(p[i], (score.get(p[i]) || 0) + w * (p[i + 1] * (K1 + 1)) / (p[i + 1] + K1 * (1 - B + B * index.units[p[i]].len / index.avg)));
  }
  const best = new Map();
  for (const [u, s] of score) {
    const { di, pi } = index.units[u];
    const v = s * (index.docs[di].own ? OWN : 1);
    const e = best.get(di) || { doc: index.docs[di], part: pi, top: 0, sum: 0 };
    e.sum += v;
    if (v > e.top) { e.top = v; e.part = pi; }
    best.set(di, e);
  }
  return [...best.values()].map((e) => ({ doc: e.doc, part: e.part, score: e.top + REST * Math.min(e.sum - e.top, e.top) })).sort((a, b) => b.score - a.score).slice(0, limit);
}
