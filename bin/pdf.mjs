#!/usr/bin/env node
// Reads PDF files as text; a page without text (a scan, letters drawn as curves) is read by OCR (scripts/pdf.mjs).
//   pdf.mjs <file.pdf> [<file.pdf> ...] [--pages 3-7,12] [--out <dir>] [--columns] [--ocr] [--lang slk+ces+deu+eng]
//       --out      one .txt per file and a line "<file> -> <txt>"; without it the text is printed, up to 25 000 characters
//       --columns  text set in columns (a leaflet, a magazine): reads column by column; the default keeps tables
//       --ocr      every page by OCR, also a page with a text layer (a wrong layer)
//       --lang     languages of OCR by the codes of tesseract, the first one weighs most
import fs from 'node:fs';
import path from 'node:path';
import { fail, parseFlags } from '../scripts/util.mjs';
import { LANGS, readPdf } from '../scripts/pdf.mjs';

const USAGE = 'usage: pdf.mjs <file.pdf> [<file.pdf> ...] [--pages 3-7,12] [--out <dir>] [--columns] [--ocr] [--lang slk+ces+deu+eng]';
const PRINT_MAX = 25000; // the harness cuts a longer output in the middle, without the page it cut at
const { opts, pos } = parseFlags(process.argv.slice(2), ['pages', 'out', 'lang'], ['columns', 'ocr'], USAGE);
if (!pos.length) fail(USAGE);
const out = (s) => process.stdout.write(`${s}\n`);
const ranges = (list) => list.reduce((acc, p) => { const l = acc.at(-1); if (l && l[1] === p - 1) l[1] = p; else acc.push([p, p]); return acc; }, []).map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(',');
const block = (p) => `--- page ${p.page}${p.from === 'ocr' ? ' (OCR)' : ''} ---\n${p.from === 'none' ? '[no text: a picture]' : p.text || '[empty]'}\n`;

if (opts.out) fs.mkdirSync(opts.out, { recursive: true });
const names = new Set();
let failed = 0; let room = PRINT_MAX;
// One file after the other: the pages of one file already use the cores for OCR.
for (const file of pos) {
  let r;
  try { r = await readPdf(file, { pages: opts.pages, layout: !opts.columns, ocr: !!opts.ocr, langs: opts.lang ? opts.lang.split('+') : LANGS }); } catch (err) { failed += 1; out(`${file} FAILED: ${err.message}`); continue; }
  const byOcr = r.pages.filter((p) => p.from === 'ocr').map((p) => p.page);
  const about = `${r.count} page(s)${opts.pages ? `, read ${ranges(r.pages.map((p) => p.page))}` : ''}${byOcr.length ? `, OCR ${ranges(byOcr)}: check numbers and names on the page (Read, pages)` : ''}`;
  if (opts.out) {
    const base = path.basename(file).replace(/\.pdf$/i, '');
    let name = base;
    for (let n = 2; names.has(name.toLowerCase()); n += 1) name = `${base}-${n}`; // two files of one name from two folders
    names.add(name.toLowerCase());
    const to = path.join(opts.out, `${name}.txt`);
    const text = r.pages.map(block).join('\n');
    fs.writeFileSync(to, text);
    out(`${file} -> ${to} (${about}, ${text.length} chars)`);
  } else {
    out(`## ${file}: ${about}`);
    const left = [];
    for (const p of r.pages) { const b = block(p); if (left.length || (b.length > room && room < PRINT_MAX)) left.push(p.page); else { out(b.length > PRINT_MAX ? `${b.slice(0, PRINT_MAX)}\n[page ${p.page} cut: use --out]` : b); room -= b.length; } }
    if (left.length) out(`NOT PRINTED: page(s) ${ranges(left)} → --pages ${ranges(left)}, or --out <dir> and Grep`);
  }
  for (const n of r.notes) out(`note: ${n}`);
}
process.exitCode = failed ? 1 : 0;
