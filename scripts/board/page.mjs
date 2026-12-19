// A page the agent made for the operator, served by the board at /page/<signature>/<path> (link.mjs pageLink; operator
// 2026-12-19: artifacts local, open in the system browser, on claude.ai only when the operator says to share).
//   - the signature in the address is the permission; the route asks for no token, so the link opens in any browser that
//     reaches the board, and it gives that one file;
//   - the page is served in a sandbox (its own opaque origin): its script cannot read the board, its cookie or its token;
//   - a page of the work files is gone when its topic closes: the link then shows the last result saved from it (P-078),
//     read from the history of git, so an old reply keeps a working link. One git log, only when such a link is opened.
import fs from 'node:fs';
import path from 'node:path';
import { git, isInside, toPosix } from '../util.mjs';
import { dataRel } from '../layout.mjs';
import { anyTopicRecord } from '../topic-files.mjs';
import { tmpOwner, RESULTS_FIELD } from '../results.mjs';
import { pageSig, PAGE_FILE_RE } from './link.mjs';

/** System fonts and data inside the page; the fonts of Google are the one outside source the pages use (22 of 32 pages, 2026-12-19). */
export const PAGE_CSP = "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads; default-src 'none'; "
  + "script-src 'unsafe-inline'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src data: https://fonts.gstatic.com; "
  + "img-src data: blob:; media-src data: blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const SKELETON = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">\n';

/** { file, sig } of the path of a request, or null when it is no page address. */
export function pageRequest(pathname) {
  const m = /^\/page\/([\w-]{22})(\/.+)$/.exec(pathname);
  if (!m) return null;
  let file;
  try { file = decodeURIComponent(m[2]); } catch { return null; }
  return { file: file.replace(/^\/(?=[A-Za-z]:\/)/, ''), sig: m[1] };
}

/** The last content of `rel` in the history of a repo, or null. */
function lastInGit(dir, rel) {
  const sha = git(['log', '-1', '--all', '--diff-filter=AMR', '--format=%H', '--', rel], { cwd: dir }).stdout;
  const r = sha ? git(['show', `${sha}:${rel}`], { cwd: dir, maxBuffer: 64 * 1024 * 1024 }) : null;
  return r?.ok ? r.stdout : null;
}

/** The text of a page: its file, else the result saved from it; null when neither is there. `repos(b)`: the repos of a brain. */
export function pageText(file, brains, repos) {
  try { return fs.readFileSync(file, 'utf8'); } catch { /* gone or moved */ }
  for (const b of brains) {
    const owner = tmpOwner(b.dir, file);
    const dirs = [...repos(b).map((r) => r.dir), b.dir];
    if (owner) {
      const bound = Object.entries(anyTopicRecord(b.dir, owner.topic)?.topic?.[RESULTS_FIELD] || {}).find(([, r]) => r?.from === owner.from);
      for (const dir of bound ? dirs : []) { const text = lastInGit(dir, `${dataRel(dir, 'topics')}/${owner.topic}/${bound[0]}`); if (text) return text; }
      return null;
    }
    const dir = dirs.find((d) => isInside(d, file));
    if (dir) return lastInGit(dir, toPosix(path.relative(dir, file)));
  }
  return null;
}

/** The answer to a page request: { code, headers, body }. `same(a, b)` compares in constant time. */
export function pageAnswer({ file, sig }, { token, same, brains, repos }) {
  const base = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' };
  const say = (code, body) => ({ code, headers: { ...base, 'content-type': 'text/plain; charset=utf-8' }, body });
  if (!same(sig, pageSig(file, token)) || !PAGE_FILE_RE.test(file)) return say(403, 'brain board: this link opens no page\n');
  const text = pageText(file, brains, repos);
  if (text === null) return say(404, 'Stránka už neexistuje: jej súbor bol odstránený a výsledok témy z nej nevznikol.\n');
  return { code: 200, headers: { ...base, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': PAGE_CSP }, body: /^\s*(?:<!--[\s\S]*?-->\s*)*<!doctype/i.test(text) ? text : SKELETON + text };
}
