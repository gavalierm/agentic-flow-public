// The icon of a domain (operator 2026-12-21: own icons of domains, in git; a domain that cannot find its icon asks for it).
// It lives in the brain as DOMAIN_ICON (git, every machine); the domain root is no repository, so the session start and the
// adapter copy it to the root as ROOT_ICON, the first file T3 Code takes as a project's icon. The brain holds text only:
// a raster icon goes into the SVG as a data URI.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { domainRootBrainDir } from './layout.mjs';
import { domainRepos } from './repo-knowledge.mjs';
import { spawn } from 'node:child_process';
import { toPosix, PLUGIN_ROOT } from './util.mjs';
import { t3Projects } from './t3-projects.mjs';
import { rpcCall, issueToken } from './t3-move.mjs';
import { brainWrite } from './brain.mjs';

export const DOMAIN_ICON = 'icon.svg';
export const ROOT_ICON = 'favicon.svg';
const MAX_BYTES = 256 * 1024;
const RASTER = { '.png': 'image/png', '.ico': 'image/x-icon', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };

// Where a repo keeps its site icon: the list T3 Code searches in a project root, plus static/ and assets/img/ (two
// domains 2026-12-21). The first non-empty file wins (an empty favicon.ico stood in one site repo).
export const REPO_ICON_PATHS = [
  'favicon.svg', 'favicon.ico', 'favicon.png', 'public/favicon.svg', 'public/favicon.ico', 'public/favicon.png',
  'web/public/favicon.svg', 'web/public/favicon.ico', 'web/public/favicon.png', 'static/favicon.svg', 'static/favicon.ico',
  'static/favicon.png', 'app/favicon.ico', 'app/favicon.png', 'app/icon.svg', 'app/icon.png', 'src/favicon.ico',
  'src/favicon.svg', 'src/app/favicon.ico', 'src/app/icon.svg', 'src/app/icon.png', 'assets/img/favicon.svg',
  'assets/img/favicon.png', 'assets/icon.svg', 'assets/icon.png', 'assets/logo.svg', 'assets/logo.png',
];

/** The SVG text of an icon file: an SVG as it is, a raster image embedded as a data URI; null for anything else or too big. */
export function iconSvg(file, label = '') {
  let data;
  try { data = fs.readFileSync(file); } catch { return null; }
  if (!data.length || data.length > MAX_BYTES) return null;
  const ext = path.extname(file).toLowerCase();
  if (ext === '.svg') {
    const text = data.toString('utf8').replace(/^\uFEFF/, '');
    return /<svg[\s>]/i.test(text) ? text : null;
  }
  const mime = RASTER[ext];
  if (!mime) return null;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" role="img" aria-label="${escapeXml(label)}">\n  <image width="64" height="64" href="data:${mime};base64,${data.toString('base64')}"/>\n</svg>\n`;
}

/** A monogram icon: initials of the domain name on a color picked from the name (the icon of a domain with no logo). */
export function monogramSvg(name, { text = null, color = null } = {}) {
  const words = String(name).split(/[\s_.-]+/).filter(Boolean);
  const initials = (text || (words.length > 1 ? words.slice(0, 2).map((w) => w[0]) .join('') : (words[0] || '?')[0])).toUpperCase().slice(0, 3);
  const palette = ['#047857', '#1d4ed8', '#ea580c', '#6d28d9', '#475569', '#b45309', '#be123c', '#0e7490'];
  const fill = color || palette[crypto.createHash('sha1').update(String(name)).digest()[0] % palette.length];
  const size = initials.length > 1 ? 28 : 36;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" role="img" aria-label="${escapeXml(name)}">\n  <rect width="64" height="64" rx="14" fill="${escapeXml(fill)}"/>\n  <text x="32" y="${initials.length > 1 ? 42 : 45}" text-anchor="middle" font-family="system-ui, -apple-system, Segoe UI, sans-serif" font-size="${size}" font-weight="700" fill="#ffffff">${escapeXml(initials)}</text>\n</svg>\n`;
}

/** The first icon a repo of the domain has: { repo, rel, file } or null. */
export function findRepoIcon(root, brainDir = domainRootBrainDir(root)) {
  for (const r of domainRepos({ root }, brainDir)) {
    for (const rel of REPO_ICON_PATHS) {
      const file = path.join(r.dir, rel);
      try { if (fs.statSync(file).size > 0 && iconSvg(file)) return { repo: r.name, rel, file }; } catch { /* not there */ }
    }
  }
  return null;
}

/** Copies the brain icon to the root (only copied: a root file without a brain icon stays). The copied path or null. */
export function syncDomainIcon(root) {
  const brain = domainRootBrainDir(root);
  if (!brain) return null;
  let data;
  try { data = fs.readFileSync(path.join(brain, DOMAIN_ICON)); } catch { return null; }
  const dst = path.join(root, ROOT_ICON);
  try { if (fs.readFileSync(dst).equals(data)) return null; } catch { /* no copy yet */ }
  fs.writeFileSync(dst, data);
  return dst;
}

export function hasDomainIcon(root) {
  const brain = domainRootBrainDir(root);
  return !!brain && fs.existsSync(path.join(brain, DOMAIN_ICON));
}

/** Writes the icon to the brain (one commit through the brain writer) and copies it to the root. */
export function writeDomainIcon(ctx, svg, why) {
  const res = brainWrite(ctx, { ops: [{ path: DOMAIN_ICON, content: svg }], message: `icon of the domain (${why})` });
  if (res?.errors?.length) throw new Error(res.errors.join('; '));
  syncDomainIcon(ctx.projectDir);
  return res;
}

/**
 * The session start of a domain root: the brain icon goes to the root; a domain without one takes the icon of its repos,
 * else the agent is told to find it (the site of the domain) or ask the operator. Returns the notice lines.
 */
export function ensureDomainIcon(ctx) {
  const root = ctx.projectDir;
  if (!domainRootBrainDir(root)) return [];
  if (hasDomainIcon(root)) { if (syncDomainIcon(root)) t3ProjectIconLater(root); return []; }
  const found = findRepoIcon(root, ctx.brainDir);
  if (found) {
    writeDomainIcon(ctx, iconSvg(found.file, path.basename(root)), `${found.repo}/${found.rel}`);
    t3ProjectIconLater(root);
    return [`ikona domény: ${found.repo}/${found.rel} uložená do brainu (${DOMAIN_ICON}); T3 ju ukáže ako ikonu projektu`];
  }
  return [missingIconLine(root)];
}

export function missingIconLine(root) {
  const cli = 'node <plugin>/bin/domain-icon.mjs';
  return `doména nemá ikonu projektu T3 (${DOMAIN_ICON} v braine) a repá domény ju nemajú: vezmi favicon webu domény (web, ktorý operátor spomenul, alebo web z pamäti domény; stránku otvor prehliadačom flow, hosting často blokuje curl) bez úprav a ulož ${cli} set <súbor>; keď web domény nepoznáš, spýtaj sa operátora na adresu webu (otázka na operátora); keď doména web nemá, ${cli} monogram. Ikonu upravuj iba na pokyn operátora (${toPosix(root)})`;
}

/**
 * The T3 project at the root shows the copied icon: T3 finds a root favicon only when the project is added, so a project
 * added before its icon existed gets the path set (RPC projects.mutate, as the icon menu of T3). A project with an icon or a
 * path of its own (the operator's choice) is left alone. Returns a line, or null when nothing was to do.
 */
export async function t3ProjectIcon(root, { projects = t3Projects(), call = rpcCall, token } = {}) {
  const dst = path.join(root, ROOT_ICON);
  if (!fs.existsSync(dst) || !projects) return null;
  const at = projects.filter((p) => p.root && path.resolve(p.root) === path.resolve(root));
  if (at.length !== 1 || at[0].icon || at[0].favicon) return null;
  token ??= issueToken();
  await call('projects.mutate', { type: 'project.update', commandId: crypto.randomUUID(), projectId: at[0].id, faviconPath: dst }, { token });
  return `T3: projekt ${at[0].title} ukazuje ikonu ${toPosix(dst)}`;
}

/** The same in a detached process: the session start does not wait for T3 (one RPC, only when an icon was just written). */
export function t3ProjectIconLater(root) {
  try {
    spawn(process.execPath, [path.join(PLUGIN_ROOT, 'bin', 'domain-icon.mjs'), 't3', '--project', root], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  } catch { /* the icon shows at the next project add or by domain-icon.mjs t3 */ }
}

function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
