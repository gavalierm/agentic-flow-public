// The fingerprint of the sources of a derived record (P-009): their paths and contents, LF line endings. save writes it,
// consolidate and the scout compare it; a changed fingerprint is a stale record.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { lfBytes } from './eol.mjs';

/** `override`: absolute path -> content of a file not written yet (the new place of a moved record). */
export function fingerprint(projectDir, sources, override = null) {
  const h = createHash('sha1');
  for (const s of sources) {
    const file = path.resolve(projectDir, s);
    const pending = override?.get(file);
    h.update(s + '\n');
    h.update(pending !== undefined ? lfBytes(Buffer.from(pending)) : fs.existsSync(file) ? lfBytes(fs.readFileSync(file)) : Buffer.from('missing'));
  }
  return h.digest('hex').slice(0, 12);
}
