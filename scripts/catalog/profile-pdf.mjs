// PDF profile through pdfinfo (page count, producer) and pdftotext (is there a text layer); both optional (scripts/pdf.mjs).
import { pdfInfo, pdfText } from '../pdf.mjs';

/** { pages, producer?, text } or null without pdfinfo. `text`: true/false from pdftotext on the first 2 pages, null when unknown. */
export function profilePdf(file, { timeoutMs = 5000 } = {}) {
  let info;
  try { info = pdfInfo(file, { timeoutMs }); } catch { return null; }
  if (!info) return null;
  const out = { ...info, text: null };
  const last = Math.min(2, info.pages);
  try { out.text = pdfText(file, 1, last, { layout: false, timeoutMs }).join('').replace(/\s+/g, '').length >= 200 * last; } catch { /* unknown */ }
  return out;
}
