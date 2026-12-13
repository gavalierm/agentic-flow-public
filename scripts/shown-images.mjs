// Images a thread showed in T3 stay where they are (operator 2026-12-13, T3 0.1.16, mobile: "vidím ich, potom na ne kliknem
// a už ich nevidím"). T3 draws an image of a thread (a Read of an image file, an ![…](/abs/path) in the text) from that file
// on disk each time the message is drawn (/api/assets/*, AssetAccess.canonicalPath): it keeps no copy. A thread showed
// tmp/v6/m-4a.jpg and the next minute ran `rm -rf v6 && node story6.mjs … v6`: four NotFound in the server trace, "Image
// unavailable" on the phone until the run wrote the files again, and then the older message showed the newer image.
// PostToolUse (Read) and Stop (the final text) record what the thread showed; the shell PreToolUse refuses a command that
// removes, moves or overwrites one of them: a new run goes into a new folder. done --topic removes the work files as before.
import fs from 'node:fs';
import path from 'node:path';
import { updateThreadState } from './config.mjs';

export const SHOWN_FIELD = 'shown_images';
export const SHOWN_MAX = 200;
const IMAGE_RE = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i;
const MD_IMAGE_RE = /!\[[^\]\n]*\]\(\s*<?(\/[^)>\n]+?)>?\s*\)/g;

const decode = (p) => { try { return decodeURI(p); } catch { return p; } };

/** The image file a finished Read showed, as an absolute path in a list (empty for any other call). */
export function readImages(input) {
  const file = input?.tool_name === 'Read' ? input.tool_input?.file_path : null;
  return typeof file === 'string' && IMAGE_RE.test(file) ? [path.resolve(input.cwd || process.cwd(), file)] : [];
}

/** Image files a message embeds with an absolute path: ![alt](/abs/x.png), ![alt](</abs/a b.png>). */
export function textImages(text) {
  if (typeof text !== 'string' || !text.includes('![')) return [];
  return [...text.matchAll(MD_IMAGE_RE)].map((m) => decode(m[1].trim())).filter((p) => IMAGE_RE.test(p));
}

/** Records the shown images in the thread state: newest last, one entry per path, at most SHOWN_MAX. */
export function recordShown(brainDir, thread, files) {
  if (!brainDir || !thread || !files.length) return;
  updateThreadState(brainDir, thread, (st) => {
    const list = [...(st[SHOWN_FIELD] || []).filter((f) => !files.includes(f)), ...new Set(files)].slice(-SHOWN_MAX);
    return { ...st, [SHOWN_FIELD]: list };
  });
}

/** The shown images that still exist and that a target of a command is or holds (a removed or moved folder, a file).
 * Both sides are resolved paths: a lexical check is enough and costs no realpath per pair on every shell call (P-079). */
export function shownTargets(shown, targets) {
  if (!shown?.length || !targets.length) return [];
  return shown.filter((f) => targets.some((t) => t === f || f.startsWith(t.endsWith(path.sep) ? t : t + path.sep)) && fs.existsSync(f));
}

/** The refusal for a command that would take shown images away. */
export function shownDeny(hit, cwd) {
  const rel = (f) => { const r = path.relative(cwd, f); return r && !r.startsWith('..') ? r : f; };
  return `${hit.length} image(s) this thread showed in T3 (${hit.slice(0, 4).map(rel).join(', ')}${hit.length > 4 ? ', …' : ''}) would be removed or overwritten. `
    + 'T3 draws an image from its file each time the operator opens the message: the operator sees "Image unavailable", and later a newer image under the older message. '
    + 'Write a new run into a new folder (v7 after v6) and leave the shown files; done --topic removes the work files (operator 2026-12-13).';
}
