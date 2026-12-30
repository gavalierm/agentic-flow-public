// Reading a PDF (operator 2026-12-30: "the workflow needs a tool to read PDF at hand"). In 21 days agents met "pdftoppm is
// not installed" and "pdftotext: command not found" on this machine again and again and each installed its own pypdf or
// pdfjs; of 239 PDFs of the domains 41 had no text (scans, letters drawn as curves), 17 files named .pdf were web pages.
// Text comes from poppler (pdftotext), a page without text from tesseract. Both are packages of the system, never
// installed from here: a missing one is named with the command that installs it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { hasTool } from './catalog/tools.mjs';

export const LANGS = ['slk', 'ces', 'deu', 'eng'];
const PAGE_MIN = 50; // characters without spaces: fewer means a page number or a stamp over a picture, so the page is read by OCR
const LONG_EDGE = 3508; // pixels, A4 at 300 dpi; a poster gets the same, not a picture of 500 MB
const INSTALL = {
  linux: { poppler: 'sudo apt-get install -y poppler-utils', tesseract: 'sudo apt-get install -y tesseract-ocr tesseract-ocr-slk tesseract-ocr-ces tesseract-ocr-deu' },
  darwin: { poppler: 'brew install poppler', tesseract: 'brew install tesseract tesseract-lang' },
  win32: { poppler: 'winget install --id oschwartz10612.Poppler', tesseract: 'winget install --id tesseract-ocr.tesseract' },
};
/** A language of OCR that tesseract lacks; its Windows installer brings only English. */
const langHint = (lost, platform = process.platform) => (platform === 'win32' ? `put ${lost.map((l) => `${l}.traineddata`).join(', ')} from https://github.com/tesseract-ocr/tessdata_fast into the tessdata folder of tesseract` : platform === 'darwin' ? INSTALL.darwin.tesseract : `sudo apt-get install -y ${lost.map((l) => `tesseract-ocr-${l}`).join(' ')}`);
export const installHint = (pkg, platform = process.platform) => (INSTALL[platform] || INSTALL.linux)[pkg];

const dense = (s) => s.replace(/\s+/g, '').length;
/** Letters without a meaning (a font without a map to Unicode): the text layer is there and says nothing. */
const garbled = (s) => { const bad = (s.match(/[\uFFFD\uE000-\uF8FF\u0001-\u0008\u000E-\u001F]/g) || []).length; return bad > 0 && bad / Math.max(1, dense(s)) > 0.1; };
export const needsOcr = (text) => dense(text) < PAGE_MIN || garbled(text);

/** What a file that is no PDF is, or null for a PDF (the header may stand anywhere in the first 1024 bytes). */
export function notPdf(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(1024);
    const s = head.subarray(0, fs.readSync(fd, head, 0, 1024, 0)).toString('latin1');
    if (s.includes('%PDF-')) return null;
    return /<(!doctype|html|head|script)\b/i.test(s) ? 'a web page saved as .pdf (the site sent a page instead of the file): download it again' : 'not a PDF';
  } finally { fs.closeSync(fd); }
}

/** { pages, producer? } from pdfinfo; null without pdfinfo; throws the reason of poppler (a password, a damaged file). */
export function pdfInfo(file, { timeoutMs = 5000 } = {}) {
  const tool = hasTool('pdfinfo');
  if (!tool) return null;
  const r = spawnSync(tool, [file], { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 1 << 20, windowsHide: true });
  const pages = Number(/^Pages:\s+(\d+)/m.exec(r.stdout || '')?.[1]);
  if (r.status !== 0 || !Number.isFinite(pages)) throw new Error(String(r.stderr || r.error?.message || 'pdfinfo gave no page count').trim().split('\n').at(-1));
  const producer = /^Producer:\s+(.+)$/m.exec(r.stdout)?.[1];
  return producer ? { pages, producer: producer.trim().slice(0, 80) } : { pages };
}

/** The text layer of the pages first..last, one string per page; `layout` keeps the columns of a table. */
export function pdfText(file, first, last, { layout = true, timeoutMs = 60000 } = {}) {
  const tool = hasTool('pdftotext');
  if (!tool) throw new Error(`pdftotext is not on this machine: ${installHint('poppler')}`);
  const r = spawnSync(tool, ['-enc', 'UTF-8', ...(layout ? ['-layout'] : []), '-f', String(first), '-l', String(last), file, '-'], { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 256 << 20, windowsHide: true });
  if (r.status !== 0) throw new Error(String(r.stderr || r.error?.message || 'pdftotext failed').trim().split('\n').at(-1));
  const pages = r.stdout.split('\f');
  return Array.from({ length: last - first + 1 }, (_, i) => pages[i] ?? '');
}

/** "3-7,12" as sorted page numbers; without a list all pages. */
export function pageList(spec, count) {
  if (!spec) return Array.from({ length: count }, (_, i) => i + 1);
  const set = new Set();
  for (const part of String(spec).split(',')) {
    const m = /^\s*(\d+)(?:\s*-\s*(\d*))?\s*$/.exec(part);
    if (!m) throw new Error(`--pages takes numbers and ranges (3-7,12), not "${part}"`);
    const from = Number(m[1]); const to = !part.includes('-') ? from : m[2] ? Number(m[2]) : count;
    if (from < 1 || to < from || to > count) throw new Error(`--pages ${part.trim()}: the file has ${count} page(s)`);
    for (let p = from; p <= to; p += 1) set.add(p);
  }
  return [...set].sort((a, b) => a - b);
}

/** tesseract from PATH; the Windows installer does not put it there. */
export const findTesseract = (env = process.env) => hasTool('tesseract', env)
  || [env.PROGRAMFILES, env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs')].filter(Boolean).map((d) => path.join(d, 'Tesseract-OCR', 'tesseract.exe')).find((f) => fs.existsSync(f)) || null;

const ocrLangs = (tool) => { const r = spawnSync(tool, ['--list-langs'], { encoding: 'utf8', timeout: 10000, windowsHide: true }); return `${r.stdout || ''}\n${r.stderr || ''}`.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^[\w/]+$/.test(l)); };

function run(tool, args, input = null) {
  return new Promise((resolve, reject) => {
    const child = spawn(tool, args, { windowsHide: true, timeout: 120000, env: { ...process.env, OMP_THREAD_LIMIT: '1' } });
    try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* not allowed: normal priority */ }
    const parts = []; let err = '';
    child.stdout.on('data', (d) => parts.push(d));
    child.stderr.on('data', (d) => { err += d; });
    child.stdin.on('error', () => { /* the tool ended first: its exit code tells why */ });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(Buffer.concat(parts)) : reject(new Error(err.trim().split('\n').at(-1) || `${path.basename(tool)} ended with ${code}`))));
    child.stdin.end(input ?? undefined);
  });
}

/**
 * Pages read by OCR, a Map of page to text; the pages do not depend on each other, so they run beside each other, on all
 * cores but one (one thread each, lower priority). `langs` in the order of their weight.
 */
export async function ocrPages(file, pages, { tesseract, langs, parallel = Math.max(1, Math.min(4, os.cpus().length - 1)) }) {
  const ppm = hasTool('pdftoppm');
  if (!ppm) throw new Error(`pdftoppm is not on this machine: ${installHint('poppler')}`);
  const out = new Map(); let next = 0;
  const worker = async () => {
    for (let i = next++; i < pages.length; i = next++) {
      const p = String(pages[i]);
      // A plain bitmap, not -png: packing it took 1.2 s of the 6 s of a page.
      const image = await run(ppm, ['-f', p, '-l', p, '-scale-to', String(LONG_EDGE), '-gray', file]);
      out.set(pages[i], (await run(tesseract, ['-', '-', '-l', langs.join('+')], image)).toString('utf8'));
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, pages.length) }, worker));
  return out;
}

const tidy = (s) => {
  const lines = s.replace(/[\f\r]/g, '').split('\n').map((l) => l.trimEnd());
  const indent = lines.filter(Boolean).reduce((n, l) => Math.min(n, /^ */.exec(l)[0].length), Infinity);
  return lines.map((l) => l.slice(indent)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
};

/** Reads a PDF: { count, pages: [{ page, text, from: 'text'|'ocr'|'none' }], notes }. `ocr: true` reads every page by OCR. */
export async function readPdf(file, { pages: spec, layout = true, ocr = false, langs = LANGS } = {}) {
  if (!fs.existsSync(file)) throw new Error('no such file');
  const other = notPdf(file);
  if (other) throw new Error(other);
  const info = pdfInfo(file, { timeoutMs: 20000 });
  if (!info) throw new Error(`pdfinfo is not on this machine: ${installHint('poppler')}`);
  const list = pageList(spec, info.pages);
  const layer = pdfText(file, list[0], list.at(-1), { layout });
  const pages = list.map((page) => ({ page, text: layer[page - list[0]], from: 'text' }));
  const notes = [];
  const thin = pages.filter((p) => ocr || needsOcr(p.text));
  if (thin.length) {
    const tesseract = findTesseract();
    const have = tesseract ? ocrLangs(tesseract) : [];
    const use = langs.filter((l) => have.includes(l));
    const lost = langs.filter((l) => !have.includes(l));
    if (!use.length) {
      for (const p of thin) if (!dense(p.text) || garbled(p.text)) p.from = 'none';
      notes.push(`${tesseract ? `tesseract has no language of ${langs.join(', ')}` : 'tesseract is not on this machine'}: page(s) ${thin.map((p) => p.page).join(', ')} without OCR; ${tesseract ? langHint(lost) : installHint('tesseract')}, or look at them with Read (pages)`);
    } else {
      if (lost.length) notes.push(`OCR without ${lost.join(', ')} (${langHint(lost)}): check letters with accents`);
      const read = await ocrPages(file, thin.map((p) => p.page), { tesseract, langs: use });
      // A page with a few letters of text keeps them when OCR finds less (a page that is nearly empty).
      for (const p of thin) { const t = read.get(p.page); if (ocr || garbled(p.text) || dense(t) > dense(p.text)) { p.text = t; p.from = 'ocr'; } }
    }
  }
  for (const p of pages) p.text = tidy(p.text);
  // A leaflet of 5 columns came out as 354 000 characters, 217 000 of them spaces, with the lines of the columns mixed.
  const all = pages.filter((p) => p.from === 'text').map((p) => p.text).join('');
  if (layout && all.length > 5000 && dense(all) / all.length < 0.45) notes.push('more spaces than letters: for text set in columns use --columns (a table stays without it)');
  return { count: info.pages, pages, notes };
}
