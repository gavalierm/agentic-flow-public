// Images a thread showed in T3 stay where they are (operator 2026-12-13, T3 0.1.16, mobile: "vidím ich, potom na ne kliknem
// a už ich nevidím"). T3 draws an image of a thread (a Read of an image file, an ![…](/abs/path) in the text) from that file
// on disk each time the message is drawn (/api/assets/*, AssetAccess.canonicalPath): it keeps no copy. A thread showed
// tmp/v6/m-4a.jpg and the next minute ran `rm -rf v6 && node story6.mjs … v6`: four NotFound in the server trace, "Image
// unavailable" on the phone until the run wrote the files again, and then the older message showed the newer image.
// PostToolUse (Read) and Stop (the final text) record what the thread showed; the shell PreToolUse refuses a command that
// removes, moves or overwrites one of them: a new run goes into a new folder.
// The flow's own removals keep them too (operator 2026-12-14, "na chvíľu tam boli a nestihol som si ich ani pozrieť"): done
// --topic removed tmp/ of the topic a minute after the thread showed its screenshots. done --topic and --cancel, the end of
// a turn (tmp/_pomocne/, backups, work copies of skills) leave a shown image where it is; done removes a kept image of a
// topic that is no longer open SHOWN_KEEP_DAYS after its last change (sweepShown).
import fs from 'node:fs';
import path from 'node:path';
import { updateThreadState, readThreadState } from './config.mjs';
import { MAIN, dataPath, workDirFor, hasScratch, domainRootBrainDir } from './layout.mjs';
import { readTopicRecord } from './topic-files.mjs';
import { pruneEmptyTree } from './leftovers.mjs';
import { readJson, lexicallyInside } from './util.mjs';

export const SHOWN_FIELD = 'shown_images';
export const SHOWN_MAX = 200;
/** A kept image of a topic that is no longer open goes this many days after its last change. */
export const SHOWN_KEEP_DAYS = 30;
export const IMAGE_RE = /\.(png|jpe?g|gif|webp|avif|bmp|svg)$/i;
/** What stays after a topic ends: a shown image, and a cited file no check can read (results.mjs `unread`). */
export const KEPT_RE = new RegExp(`${IMAGE_RE.source}|\\.(pdf|mp4|mov|webm|docx?|xlsx?|pptx?|zip)$`, 'i');
const MD_IMAGE_RE = /!\[[^\]\n]*\]\(\s*<?((?:[A-Za-z]:)?[\\/][^)>\n]+?)>?\s*\)/g;

const decode = (p) => { try { return decodeURI(p); } catch { return p; } };

/** The image file a finished Read showed, as an absolute path in a list (empty for any other call). */
export function readImages(input) {
  const file = input?.tool_name === 'Read' ? input.tool_input?.file_path : null;
  return typeof file === 'string' && IMAGE_RE.test(file) ? [path.resolve(input.cwd || process.cwd(), file)] : [];
}

/** Image files a message embeds with an absolute path: ![alt](/abs/x.png), ![alt](</abs/a b.png>), on Windows ![alt](D:/x.png). */
export function textImages(text) {
  if (typeof text !== 'string' || !text.includes('![')) return [];
  return [...text.matchAll(MD_IMAGE_RE)].map((m) => path.normalize(decode(m[1].trim()))).filter((p) => path.isAbsolute(p) && IMAGE_RE.test(p));
}

/** Records the shown images in the thread state: newest last, one entry per path, at most SHOWN_MAX. */
export function recordShown(brainDir, thread, files) {
  if (!brainDir || !thread || !files.length) return;
  updateThreadState(brainDir, thread, (st) => {
    const list = [...(st[SHOWN_FIELD] || []).filter((f) => !files.includes(f)), ...new Set(files)].slice(-SHOWN_MAX);
    return { ...st, [SHOWN_FIELD]: list };
  });
}

/** The images shown by `thread`, or by every thread of the brain (done: a thread may close a topic another one showed). */
export function shownImages(brainDir, thread = null) {
  if (!brainDir) return [];
  if (thread) return readThreadState(brainDir, thread)[SHOWN_FIELD] || [];
  const dir = dataPath(brainDir, 'local', 'threads');
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.json')); } catch { return []; }
  return [...new Set(names.flatMap((n) => readJson(path.join(dir, n), null)?.[SHOWN_FIELD] || []))];
}

/**
 * Removes the images kept in the work files of topics that are no longer open (closed, or gone with layout 3) once their
 * last change is SHOWN_KEEP_DAYS old, and the folders that end empty. Only images: anything else there is a leftover for
 * the leftovers report. Returns the removed files.
 */
export function sweepShown(brainDir, projectDir, now = Date.now()) {
  const limit = now - SHOWN_KEEP_DAYS * 86400000;
  const removed = [];
  for (const root of new Set([brainDir, projectDir].filter(Boolean))) {
    if (domainRootBrainDir(root) || hasScratch(root)) continue;
    const topics = dataPath(root, 'topics');
    let ids = [];
    try { ids = fs.readdirSync(topics, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name); } catch { continue; }
    for (const id of ids) {
      const tmp = workDirFor(root, id);
      if (id === MAIN || !fs.existsSync(tmp) || readTopicRecord(brainDir, id)) continue;
      const walk = (dir) => {
        let entries = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries) {
          const p = path.join(dir, e.name);
          if (e.isDirectory()) walk(p);
          else if (KEPT_RE.test(e.name)) { try { if (fs.statSync(p).mtimeMs < limit) { fs.rmSync(p); removed.push(p); } } catch { /* stays */ } }
        }
      };
      walk(tmp);
      pruneEmptyTree(topics, id);
    }
  }
  return removed;
}

/** The shown images that still exist and that a target of a command is or holds (a removed or moved folder, a file).
 * Both sides are resolved paths: a lexical check is enough and costs no realpath per pair on every shell call (P-079). */
export function shownTargets(shown, targets) {
  if (!shown?.length || !targets.length) return [];
  return shown.filter((f) => targets.some((t) => lexicallyInside(t, f)) && fs.existsSync(f));
}

/** The refusal for a command that would take shown images away. */
export function shownDeny(hit, cwd) {
  const rel = (f) => { const r = path.relative(cwd, f); return r && !r.startsWith('..') ? r : f; };
  return `${hit.length} image(s) this thread showed in T3 (${hit.slice(0, 4).map(rel).join(', ')}${hit.length > 4 ? ', …' : ''}) would be removed or overwritten. `
    + 'T3 draws an image from its file each time the operator opens the message: the operator sees "Image unavailable", and later a newer image under the older message. '
    + `Write a new run into a new folder (v7 after v6) and leave the shown files; done --topic keeps them ${SHOWN_KEEP_DAYS} days and removes the other work files (operator 2026-12-13).`;
}
