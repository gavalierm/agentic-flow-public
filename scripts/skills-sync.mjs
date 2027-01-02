// Copy brain skills into the project's generated skills directory (P-017, P-032). No symlinks.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { PLUGIN_ROOT, copyDir, readJson, writeJson, readText, writeText, escapeRe } from './util.mjs';
import { withLock } from './lock.mjs';
import { dataPath, dataRel, domainRootBrainDir } from './layout.mjs';
import { resolveBrain } from './config.mjs';
import { PERSONA_REPO_RE, PERSONA_PREFIX } from './persona-name.mjs';
import { forkOf, excludeLocal } from './fork.mjs';
import { parseFrontmatter } from './frontmatter.mjs';

export const GENERATED_MARKER = '.workflow-generated.json';
export const PROJECT_SKILLS_DIR = path.join('.claude', 'skills');
export const CODEX_SKILLS_DIR = path.join('.agents', 'skills');
// The lock of a sync, a folder in the generated skills directory (ignored by git with it). A sync takes milliseconds; a
// session start waits for another one at most 10 s, and a lock older than 2 min belongs to a killed process.
const SYNC_LOCK = '.workflow-sync.lock';
// The new and the replaced copies of a sync, beside the lock and not in it: a replaced copy that a running program still
// holds open (Windows) must not keep the lock from being released.
const SYNC_STAGE = '.workflow-sync';
const SYNC_WAIT = { waitMs: 10_000, staleMs: 120_000, sleepMs: 20 };

/**
 * A part of a skill system (operator 2026-12-03): a skill with `part_of: <root>` in its frontmatter is not a skill of
 * its own for the harness. Its folder is deployed under the same name (scripts and paths stay), but its guide is the
 * file PART_GUIDE, not SKILL.md: the harness lists and loads only the root, whose text names the part and the file.
 * Measured on the 18 skills of one shop system: the listing held 4 881 chars of 17 descriptions the root repeats, and
 * in 14 of 26 sessions a part was entered without the common rules of the root. Hidden with the harness's own field
 * (`disable-model-invocation`) a call of the part answers "ask the user ... do not replicate this skill's workflow by
 * other means"; a folder without SKILL.md answers "Unknown skill" and the agent goes on through the root (9 of 9 trials).
 */
export const PART_GUIDE = 'PART.md';
export const SKILL_GUIDE = 'SKILL.md';
/** The root a skill folder names in `part_of`, or null. */
export function skillPartOf(dir) {
  const root = parseFrontmatter(readText(path.join(dir, SKILL_GUIDE), '')).data.part_of;
  return root ? String(root).trim() || null : null;
}

/** Generated skills directory of a harness (relative to the project) and whether workflow skills are copied too. */
export function harnessSkills(harness = 'claude-code') {
  // Codex has no plugin loader: workflow skills are copied next to the brain skills (P-017, Codex).
  if (harness === 'codex') return { dir: CODEX_SKILLS_DIR, gitignore: '.agents/skills/', withWorkflowSkills: true };
  return { dir: PROJECT_SKILLS_DIR, gitignore: '.claude/skills/', withWorkflowSkills: false };
}

export function workflowSkillNames() {
  const dir = path.join(PLUGIN_ROOT, 'skills');
  return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
}

export function brainSkillDirs(brainDir) {
  const out = [];
  for (const owner of ['operator', 'agentic']) {
    const dir = dataPath(brainDir, 'skills', owner);
    if (!fs.existsSync(dir)) continue;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory() && fs.existsSync(path.join(dir, e.name, 'SKILL.md'))) out.push({ name: e.name, owner, dir: path.join(dir, e.name) });
    }
  }
  return out;
}

/** Skills of repo knowledge folders (`<repo>/agentic/skills/<name>/SKILL.md`); agentic only (P-032). */
export function repoSkillDirs(sources = []) {
  const out = [];
  for (const src of sources) {
    const dir = dataPath(src.dir, 'skills');
    if (!fs.existsSync(dir)) continue;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (src.only && !src.only.has(e.name)) continue; // a skill the topic did not change: main's copy (withTopicSkills)
      if (e.isDirectory() && fs.existsSync(path.join(dir, e.name, 'SKILL.md'))) out.push({ name: e.name, owner: 'agentic', repo: src.repo, dir: path.join(dir, e.name) });
    }
  }
  return out;
}

export function ensureGitignore(projectDir, entries) {
  // A domain root is no repository: nothing there is committed, a .gitignore would only be a stray file.
  if (domainRootBrainDir(projectDir)) return false;
  // A fork: .gitignore is the upstream's file, the lines go to info/exclude (scripts/fork.mjs).
  if (forkOf(projectDir)) { excludeLocal(projectDir, entries); return false; }
  const file = path.join(projectDir, '.gitignore');
  const current = readText(file, '');
  const lines = current.split('\n');
  const missing = entries.filter((e) => !lines.some((l) => l.trim() === e || l.trim() === e.replace(/\/$/, '') || l.trim() === '/' + e));
  if (!missing.length) return false;
  const next = current.replace(/\s*$/, '') + (current.trim() ? '\n' : '') + missing.join('\n') + '\n';
  writeText(file, next);
  return true;
}

/** Replace the Claude Code plugin variable in copied skill texts with the real clone path (local copies only, P-017). */
function substitutePluginRoot(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) substitutePluginRoot(p);
    else if (e.name.endsWith('.md')) fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replaceAll('${CLAUDE_PLUGIN_ROOT}', PLUGIN_ROOT.split(path.sep).join('/')));
  }
}

/**
 * Name prefix of the persona's own brain skills in the deployed copies (D-0065): "<persona>-" in a persona (a project whose
 * brain is ".", P-024) whose repository is agent-<persona> (the same name as its mail name), else "". The name comes from
 * the project configuration, never from a guess: a persona repo not named agent-<name> gets no prefix.
 */
export function personaSkillPrefix(projectDir) {
  const info = projectDir ? resolveBrain(projectDir) : null;
  if (!info?.persona || !info.brain) return '';
  const repo = path.basename(info.brain);
  return PERSONA_REPO_RE.test(repo) ? `${repo.slice(PERSONA_PREFIX.length)}-` : '';
}

/** Deployed name of a skill of the persona's own brain (D-0065); other skills keep their name. */
export function deployedSkillName(projectDir, name) {
  return personaSkillPrefix(projectDir) + name;
}

/**
 * Paths to an own skill folder of the persona (D-0065): .claude/skills/<name> or .agents/skills/<name> whose segment before
 * .claude is the persona repo folder (any root: literal, $H, $HOME, ~), or that is relative (starts the path token, also
 * ./), followed by "/", the end of the token or a quote. Group 1: the path through "skills/", group 2: the name. A path
 * into another project's skills (another segment before .claude) does not match.
 */
export function skillPathRe(projectDir, names) {
  const alt = [...names].sort((a, b) => b.length - a.length).map(escapeRe).join('|');
  const repo = escapeRe(path.basename(String(projectDir).replace(/[\\/]+$/, '')));
  const edge = '(?:^|[^\\w./\\-])';
  const start = `(?:${edge}(?:\\./|${repo}/)?|/${repo}/)`;
  return new RegExp(`(?<=${start})(\\.(?:claude|agents)/skills/)(${alt})(?![\\w-]|\\.\\w)`, 'g');
}

/** Paths to skill folders of projectDir (skillPathRe) in the job lines of a crontab: { line, text, path, name } each. */
function crontabSkillPaths(crontab, projectDir, names) {
  const token = new RegExp(`[^\\s"'\`=;|&()]*?${skillPathRe(projectDir, names).source}`, 'g');
  return String(crontab || '').split('\n').flatMap((text, i) => (/^\s*#/.test(text) ? [] : [...text.matchAll(token)].map((m) => ({ line: i + 1, text, path: m[0], name: m[2] }))));
}

/** The OS user's crontab (`crontab -l`), or null when it has none (Windows, no crontab). */
function readCrontab(run = spawnSync) {
  const r = run('crontab', ['-l'], { encoding: 'utf8', windowsHide: true });
  return r.error || r.status !== 0 ? null : r.stdout;
}

/**
 * Deploy references outside skills (D-0065): a warning per crontab line that names a path to an own skill folder of the
 * persona under its old (unprefixed) name, old -> new. The crontab is never changed.
 */
export function crontabSkillWarnings(crontab, { projectDir, prefix, names }) {
  if (!prefix || !names?.length) return [];
  return crontabSkillPaths(crontab, projectDir, names).map((h) => `crontab line ${h.line}: ${h.path}/ -> ${h.path.slice(0, -h.name.length)}${prefix}${h.name}/ (skill renamed by the persona prefix, D-0065; crontab not changed)`);
}

/** Warnings of crontabSkillWarnings for the OS user's crontab (none when it has no crontab) after a sync. */
export function crontabSkillNotes(projectDir, sync, run = spawnSync) {
  if (!sync?.prefix || !sync.renamed?.length) return [];
  const tab = readCrontab(run);
  return tab == null ? [] : crontabSkillWarnings(tab, { projectDir, prefix: sync.prefix, names: sync.renamed });
}

/**
 * A crontab line that names a repo copy dropRepoCopies removed (`<repo>/<skill>` in dropped), old -> the copy of the
 * domain root. report-162928c4 (2026-12-23): a job ran `cd <repo> && node .claude/skills/<skill>/...`,
 * the drop went without a word, and the next run would have failed. A relative path counts only on a line that names
 * the repo. The crontab is never changed.
 */
export function crontabDropWarnings(crontab, { root, repoDirs, dropped, harness = 'claude-code' }) {
  const rel = harnessSkills(harness).dir;
  const out = [];
  for (const dir of repoDirs) {
    const repo = path.basename(dir);
    const names = dropped.filter((d) => d.startsWith(`${repo}/`)).map((d) => d.slice(repo.length + 1));
    if (!names.length) continue;
    const named = new RegExp(`(?:^|[\\s/"'=])${escapeRe(repo)}(?=[/\\s"';&|)]|$)`);
    for (const h of crontabSkillPaths(crontab, dir, names).filter((x) => named.test(x.text))) {
      // A persona brain held its copies as <persona>-<name>; the root has the plain name.
      const own = brainRepoSkillPrefix(dir);
      const now = path.join(root, rel, own && h.name.startsWith(own) ? h.name.slice(own.length) : h.name);
      out.push(`crontab line ${h.line}: ${h.path}/ of ${repo} is gone -> ${fs.existsSync(now) ? `${now.split(path.sep).join('/')}/` : `no copy of that name in ${path.join(root, rel)}`}; the domain root deploys the skills of its repos and a repo copy no sync renewed for a day goes (report-547bb76c); crontab not changed`);
    }
  }
  return out;
}

/** Warnings of crontabDropWarnings for the OS user's crontab; `crontab -l` runs only when a copy went. */
export function crontabDropNotes(root, repoDirs, dropped, { harness = 'claude-code', run = spawnSync } = {}) {
  if (!dropped?.length) return [];
  const tab = readCrontab(run);
  return tab == null ? [] : crontabDropWarnings(tab, { root, repoDirs, dropped, harness });
}

const VAR_RE = '\\$(?:\\{[A-Za-z_]\\w*\\}|[A-Za-z_]\\w*)';
const FILE_RE = '[\\w.\\-]+(?:/[\\w.\\-]+)*';
const hasSkillFile = (files, name, file) => {
  const list = files instanceof Map ? files.get(name) : files[name];
  return Boolean(list && (list instanceof Set ? list.has(file) : list.includes(file)));
};

/** Relative paths (posix) of the files in a skill folder. */
export function skillFiles(dir, base = dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...skillFiles(p, base));
    else out.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return out;
}

/** Signature of a skill source: its files with size and time of change (an edit, a new or a removed file changes it). */
function sourceSignature(dir) {
  return skillFiles(dir).sort().map((rel) => { const st = fs.statSync(path.join(dir, rel)); return `${rel}:${st.size}:${Math.round(st.mtimeMs)}`; }).join('|');
}

/**
 * Paths a deployed copy still names under an unprefixed own skill folder (D-0065): "$<var>/<name>/<file>" (also
 * "${<var>}", a quote before "/") where the target has no folder <name> but has <prefix><name>/<file>, a form
 * prefixSkillText did not cover. One line per hit: "skill <deployed>: <file>:<line> path <path> has no folder (D-0065)".
 */
export function unprefixedPathWarnings(dir, { target, prefix, names, deployed }) {
  if (!prefix || !names?.length) return [];
  const alt = [...names].sort((a, b) => b.length - a.length).map(escapeRe).join('|');
  const re = new RegExp(`${VAR_RE}["']?/(${alt})/(${FILE_RE})`, 'g');
  const out = [];
  for (const rel of skillFiles(dir)) {
    const buf = fs.readFileSync(path.join(dir, rel));
    if (buf.includes(0)) continue;
    buf.toString('utf8').split('\n').forEach((line, i) => {
      for (const m of line.matchAll(re)) {
        if (fs.existsSync(path.join(target, m[1])) || !fs.existsSync(path.join(target, prefix + m[1], m[2]))) continue;
        out.push(`skill ${deployed}: ${rel}:${i + 1} path ${m[0]} has no folder (D-0065)`);
      }
    });
  }
  return out;
}

/**
 * Text of a deployed copy of a persona's own skill (D-0065): the name: field (self), every path to an own skill folder
 * (skillPathRe), a path "$<var>/<name>/<file>" or "${<var>}/<name>/<file>" whose <file> is in the brain source of that
 * skill (files: name -> relative paths, however the variable is assigned) and mentions "skill `<name>`" or "skill <name>"
 * (Slovak endings too) of the persona's own skills get the prefix. The brain keeps the names without it.
 */
export function prefixSkillText(text, { projectDir, prefix, names, self = null, files = null }) {
  if (!prefix || !names?.length) return String(text);
  let out = String(text);
  if (self) {
    out = out.replace(/^(---\r?\n[\s\S]*?^name:[ \t]*)(["']?)([^"'\r\n]+?)\2[ \t]*$/m, (m, head, q, n) => (n === self ? `${head}${q}${prefix}${n}${q}` : m));
  }
  const alt = [...names].sort((a, b) => b.length - a.length).map(escapeRe).join('|');
  out = out.replace(skillPathRe(projectDir, names), (m, dir, name) => `${dir}${prefix}${name}`);
  // A sibling skill folder from a script of a skill: "$here/../<name>/", "$(cd "$(dirname "$0")/.." && pwd)/<name>/"
  // (alice-fix old-code-test.sh 2026-11-14).
  out = out.replace(new RegExp(`(?<=(?:(?:^|[^\\w.])\\.\\.|/\\.\\.["']?\\s*&&\\s*pwd\\))/)(${alt})(?=/)`, 'g'), `${prefix}$1`);
  // A variable holding the skills folder (alice-fix test-clone.sh 2026-11-15); only when <file> is in that skill, so
  // "repos/$r/issues/$n" of the GitHub API stays.
  if (files) {
    out = out.replace(new RegExp(`(${VAR_RE}/)(${alt})/(${FILE_RE})`, 'g'), (m, v, name, file) => (hasSkillFile(files, name, file) ? `${v}${prefix}${name}/${file}` : m));
  }
  out = out.replace(new RegExp(`(\\bskill(?:om|u|y|ov|och|mi|e)?\\s+)(\`?)(${alt})\\2(?![\\w-])`, 'gi'), (m, w, q, n) => `${w}${q}${prefix}${n}${q}`);
  return out;
}

/** Prefix of the skills a persona brain deploys in its own repo (D-0065): "<persona>-" for a brain repo agent-<persona>, else "". */
export function brainRepoSkillPrefix(brainDir) {
  const repo = brainDir ? path.basename(String(brainDir).replace(/[\\/]+$/, '')) : '';
  return PERSONA_REPO_RE.test(repo) ? `${repo.slice(PERSONA_PREFIX.length)}-` : '';
}

/**
 * Text of a copy of a persona brain's skill deployed in another project (not the persona, whose copies keep the plain
 * name): a path into the brain repo's skills, "<brain repo>/.claude/skills/<name>" (any root), names the folder the
 * persona deploys there, <persona>-<name> (D-0065); without it the copy called a script in a folder that does not exist
 * (report-117ef1b9). Relative paths and paths into other repos stay.
 */
export function brainSkillPathText(text, { brainDir, prefix, names }) {
  if (!prefix || !names?.length || !brainDir) return String(text);
  const alt = [...names].sort((a, b) => b.length - a.length).map(escapeRe).join('|');
  const repo = escapeRe(path.basename(String(brainDir).replace(/[\\/]+$/, '')));
  const re = new RegExp(`(?<=(?:^|[^\\w.\\-]|/)${repo}/)(\\.(?:claude|agents)/skills/)(${alt})(?![\\w-]|\\.\\w)`, 'g');
  return String(text).replace(re, (m, dir, name) => `${dir}${prefix}${name}`);
}

/**
 * Text of a copy deployed at the domain root: a path into the skills of a repo of the domain or of the brain,
 * "<repo>/.claude/skills/<name>", names the copy of the root, "<root>/.claude/skills/<name>". The repo copies are not
 * renewed there: paths of a persona brain named its prefixed copies, frozen since the domain mode (2026-12-25).
 */
export function rootSkillPathText(text, { repos, names, prefix = '' }) {
  if (!repos?.length || !names?.length) return String(text);
  const alt = (list) => [...list].sort((a, b) => b.length - a.length).map(escapeRe).join('|');
  const re = new RegExp(`(?<=^|[^\\w.\\-])(?:${alt(repos)})/(\\.(?:claude|agents)/skills/)${prefix ? `(?:${escapeRe(prefix)})?` : ''}(?=(?:${alt(names)})(?![\\w-]|\\.\\w))`, 'g');
  return String(text).replace(re, '$1');
}

/** Rewrite the text files of a deployed copy (rewrite(text, isTopSkillMd)); binary files (a NUL byte) stay as copied. */
function rewriteSkillDir(dir, rewrite, top = dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { rewriteSkillDir(p, rewrite, top); continue; }
    const buf = fs.readFileSync(p);
    if (buf.includes(0)) continue;
    const text = buf.toString('utf8');
    const next = rewrite(text, e.name === 'SKILL.md' && dir === top);
    if (next !== text) fs.writeFileSync(p, next);
  }
}

/** Rewrite the text files of a deployed copy of a persona's own skill (prefixSkillText). */
function prefixSkillDir(dir, opts) {
  rewriteSkillDir(dir, (text, top) => prefixSkillText(text, { ...opts, self: top ? opts.self : null }));
}

/**
 * Copy brain skills (and, for Codex, workflow skills) into the generated skills directory of the harness. Layers in order
 * (D-0025): workflow, the domain brain (domainBrainDir, when the project has another brain of its own), the project brain,
 * the repos; one name has one home, a collision throws. In a persona its own brain skills are deployed as
 * <persona>-<name> (D-0065, personaSkillPrefix); the collision checks use the brain names, and the old unprefixed copies
 * go with the marker's previous list.
 * Returns { copied: [names], removed: [names], conflicts: [names] }. Throws on name conflict with workflow skills (P-024).
 *
 * The threads of a project deploy into one folder at the same time (every session start, every save.mjs skill). Before
 * 2026-11-22 a sync removed every copy and copied all again without a lock: two of them failed in each other's files
 * (ENOTEMPTY, ENOENT) and left skills out, and a skill did not exist while a sync ran (error report doma-pc: a brain
 * skill missing in .claude/skills). Now one sync runs at a time (the lock is a folder in the target), only a skill
 * whose source changed is deployed (the marker keeps the signature of each source), and its new copy takes the place of
 * the old one by a rename. Where the rename is refused (Windows: a program watches the folder or holds a file of it
 * open), the files of the copy are replaced in place; before report-a297087e the copy stayed old without a word and
 * save.mjs skill said "deployed". `inUse` of the result names every skill whose copy could not be updated at all.
 * `rename`: tests only, a rename that fails as on Windows.
 */
/**
 * Domain mode (v2.0.287): the session at the domain root deploys the skills of every repo of the domain, and no session
 * starts in a repo root any more, so the copy a repo-root session made earlier stays old. report-547bb76c (Skarper
 * 2026-12-22): skarper-web/.claude/skills held ftp-deploy.sh from 12-16, which read the removed local/ftp.env, and an
 * agent ran it. A sync rewrites its marker each time, so a copy whose marker is a day old has no session that keeps it:
 * it goes. A session that starts in that repo root again deploys it again. Returns `<repo>/<skill>` of what went.
 */
export const REPO_COPY_IDLE_MS = 24 * 3600 * 1000;
export function dropRepoCopies(repoDirs, { harness = 'claude-code', now = Date.now() } = {}) {
  const target = (dir) => path.join(dir, harnessSkills(harness).dir);
  const dropped = [];
  for (const dir of repoDirs) {
    const marker = path.join(target(dir), GENERATED_MARKER);
    let age;
    try { age = now - fs.statSync(marker).mtimeMs; } catch { continue; }
    if (age < REPO_COPY_IDLE_MS) continue;
    const names = (readJson(marker, {}).generated || []).filter((n) => typeof n === 'string' && n && !/[\\/]|^\.\.?$/.test(n));
    try {
      withLock(path.join(target(dir), SYNC_LOCK), { waitMs: 0, staleMs: SYNC_WAIT.staleMs }, () => {
        for (const n of names) fs.rmSync(path.join(target(dir), n), { recursive: true, force: true });
        fs.rmSync(marker, { force: true });
      });
      dropped.push(...names.map((n) => `${path.basename(dir)}/${n}`));
    } catch { /* a sync runs there now, or a copy is open: the next start tries again */ }
  }
  return dropped;
}

export function syncBrainSkills({ projectDir, brainDir, harness = 'claude-code', repoSources = [], domainBrainDir = null, rename = fs.renameSync }) {
  const h = harnessSkills(harness);
  const target = path.join(projectDir, h.dir);
  const marker = path.join(target, GENERATED_MARKER);
  const domainSkills = domainBrainDir && path.resolve(domainBrainDir) !== path.resolve(brainDir || '') ? brainSkillDirs(domainBrainDir) : [];
  const own = brainDir ? brainSkillDirs(brainDir) : [];
  const workflowNames = workflowSkillNames();
  const conflicts = [...domainSkills, ...own].filter((s) => workflowNames.includes(s.name)).map((s) => s.name);
  if (conflicts.length) throw new Error(`brain skill name(s) collide with workflow skills: ${conflicts.join(', ')} (rename in brain, P-024)`);
  const seen = new Set();
  const twice = (list) => list.filter((s) => (seen.has(s.name) ? true : (seen.add(s.name), false))).map((s) => s.name);
  const duplicates = twice(domainSkills);
  if (duplicates.length) throw new Error(`same skill name in skills/operator and skills/agentic of the domain brain: ${duplicates.join(', ')} (P-032)`);
  const inDomain = new Set(seen);
  const ownTwice = twice(own);
  const overDomain = ownTwice.filter((n) => inDomain.has(n));
  if (overDomain.length) throw new Error(`project brain skill name(s) collide with domain brain skills: ${[...new Set(overDomain)].join(', ')}; one name per domain, keep one (rename or --remove, D-0025)`);
  if (ownTwice.length) throw new Error(`same skill name in skills/operator and skills/agentic: ${ownTwice.join(', ')} (P-032)`);
  const prefix = personaSkillPrefix(projectDir);
  const ownNames = own.map((s) => s.name);
  const skills = [...domainSkills, ...own.map((s) => (prefix ? { ...s, deployed: prefix + s.name } : s))];
  const deployedOwn = new Set(skills.filter((s) => s.deployed).map((s) => s.deployed));
  // Skills of the session repo and of held code-topic worktrees (D-0002); one name has one home.
  const fromRepos = repoSkillDirs(repoSources);
  const clash = fromRepos.filter((s) => workflowNames.includes(s.name) || seen.has(s.name) || deployedOwn.has(s.name)).map((s) => `${s.repo}/${s.name}`);
  const repoSeen = new Map();
  for (const s of fromRepos) {
    if (repoSeen.has(s.name) && repoSeen.get(s.name) !== s.repo) clash.push(`${s.repo}/${s.name} (also ${repoSeen.get(s.name)})`);
    repoSeen.set(s.name, s.repo);
  }
  if (clash.length) throw new Error(`repo skill name(s) collide with brain, workflow or another repo skill: ${[...new Set(clash)].join(', ')}; keep one (save.mjs move or --remove, D-0002)`);
  const unique = new Set();
  skills.push(...fromRepos.filter((s) => (unique.has(s.name) ? false : (unique.add(s.name), true))));
  // Another project on a persona brain: paths into the brain repo's skills point to its prefixed copies (report-117ef1b9).
  const rootBrain = domainRootBrainDir(projectDir);
  const atRoot = Boolean(rootBrain && brainDir && path.resolve(rootBrain) === path.resolve(brainDir));
  // The repos of the domain: folders of the root with git. A repo named like the root is left out (its paths are the root's).
  const rootRepos = atRoot ? fs.readdirSync(projectDir, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== path.basename(projectDir) && fs.existsSync(path.join(projectDir, e.name, '.git'))).map((e) => e.name) : [];
  const brainPrefix = prefix || atRoot ? '' : brainRepoSkillPrefix(brainDir);
  // A persona brain in a domain: once a session at the domain root deployed its copies there, the ones in the brain repo go
  // (dropRepoCopies).
  const brainRoot = brainPrefix ? path.dirname(path.resolve(brainDir)) : '';
  const copiesAtRoot = Boolean(brainRoot && fs.existsSync(path.join(brainRoot, h.dir, GENERATED_MARKER)) && domainRootBrainDir(brainRoot) && path.resolve(domainRootBrainDir(brainRoot)) === path.resolve(brainDir));
  const ownFiles = prefix ? new Map(own.map((s) => [s.name, new Set(skillFiles(s.dir))])) : null;
  // A part is deployed as one only when its root is deployed too: else nobody would name its guide.
  const rootNames = new Set(skills.map((s) => s.name));
  const partOf = (s) => { const root = skillPartOf(s.dir); return root && root !== s.name && rootNames.has(root) ? root : null; };
  const items = skills.map((s) => ({
    name: s.deployed || s.name,
    src: s.dir,
    part: partOf(s),
    rewrite: s.deployed ? (dest) => prefixSkillDir(dest, { projectDir, prefix, names: ownNames, self: s.name, files: ownFiles })
      : brainPrefix && own.includes(s) ? (dest) => rewriteSkillDir(dest, (text) => (copiesAtRoot ? rootSkillPathText(text, { repos: [path.basename(path.resolve(brainDir))], names: ownNames, prefix: brainPrefix }) : brainSkillPathText(text, { brainDir, prefix: brainPrefix, names: ownNames })))
        : null,
  }));
  if (atRoot) {
    const names = items.map((it) => it.name);
    for (const it of items) it.rewrite = (dest) => rewriteSkillDir(dest, (text) => rootSkillPathText(text, { repos: rootRepos, names, prefix: brainRepoSkillPrefix(brainDir) }));
  }
  if (h.withWorkflowSkills) for (const name of workflowNames) items.push({ name, src: path.join(PLUGIN_ROOT, 'skills', name), rewrite: substitutePluginRoot });
  const generated = items.map((it) => it.name);
  // What the text of a copy depends on besides its source: a change of it deploys every skill again.
  const context = JSON.stringify([readJson(path.join(PLUGIN_ROOT, 'package.json'), {}).version || '', PLUGIN_ROOT, prefix, brainPrefix, copiesAtRoot, prefix || brainPrefix ? ownNames : [], rootRepos, ownFiles ? [...ownFiles].map(([n, f]) => [n, [...f]]) : []]);
  fs.mkdirSync(target, { recursive: true });
  const lock = path.join(target, SYNC_LOCK);
  const { previous, inUse } = withLock(lock, { ...SYNC_WAIT, busy: (dir, age) => `skills: another process deploys them into ${target} for ${Math.round(age / 1000)} s; nothing deployed by this one, the next session start or save.mjs skill deploys them` }, () => {
    const before = readJson(marker, { generated: [] });
    const previous = before.generated || [];
    const sources = {};
    const inUse = [];
    // One folder per sync: what an earlier sync could not remove does not stand in the way.
    const stage = path.join(target, SYNC_STAGE, `${process.pid}-${Date.now()}`);
    for (const it of items) {
      const dest = path.join(target, it.name);
      const guide = it.part ? PART_GUIDE : SKILL_GUIDE;
      const sig = crypto.createHash('sha1').update(context).update(it.part ? `part of ${it.part}` : '').update(sourceSignature(it.src)).digest('hex');
      if (before.sources?.[it.name] === sig && fs.existsSync(path.join(dest, guide))) { sources[it.name] = sig; continue; }
      // The new copy is built beside the deployed one and takes its place by a rename: the skill is there the whole time.
      const fresh = path.join(stage, 'new', it.name);
      const old = path.join(stage, 'old', it.name);
      copyDir(it.src, fresh);
      it.rewrite?.(fresh);
      if (it.part) fs.renameSync(path.join(fresh, SKILL_GUIDE), path.join(fresh, PART_GUIDE));
      try {
        // A folder of this name the sync did not make (a hand-written project skill) is never moved away: the copy goes
        // over it, as before, and its other files stay.
        if (fs.existsSync(dest) && !previous.includes(it.name)) { copyDir(fresh, dest); if (it.part) fs.rmSync(path.join(dest, SKILL_GUIDE), { force: true }); }
        else {
          fs.mkdirSync(path.dirname(old), { recursive: true });
          if (fs.existsSync(dest)) rename(dest, old);
          rename(fresh, dest);
        }
        sources[it.name] = sig;
      } catch {
        if (!fs.existsSync(dest) && fs.existsSync(old)) { try { rename(old, dest); } catch { /* replaced in place below */ } }
        // The folder cannot be moved: its files are replaced in place (not atomic, but the copy does not stay old). Files
        // the source no longer has go too; a hand-written folder keeps its other files.
        try {
          copyDir(fresh, dest);
          if (previous.includes(it.name)) {
            const keep = new Set(skillFiles(fresh));
            for (const rel of skillFiles(dest)) if (!keep.has(rel)) fs.rmSync(path.join(dest, rel), { force: true });
          }
          sources[it.name] = sig;
        } catch (err) {
          inUse.push(`skill ${it.name}: its deployed copy is in use, not updated (${err.code || err.message}); the next session start or save.mjs skill deploys it`);
        }
      }
    }
    for (const name of previous.filter((n) => !generated.includes(n))) {
      try { fs.rmSync(path.join(target, name), { recursive: true, force: true }); } catch (err) { inUse.push(`skill ${name}: removed from the brain, its deployed copy is in use (${err.code || err.message}); remove ${path.join(target, name)} by hand`); }
    }
    writeJson(marker, { generated, sources, note: 'generated from brain skills at session start; do not edit' });
    ensureGitignore(projectDir, [h.gitignore, `${dataRel(projectDir, 'local')}/`]);
    try { fs.rmSync(path.join(target, SYNC_STAGE), { recursive: true, force: true, maxRetries: 2, retryDelay: 50 }); } catch { /* a copy still open somewhere: the next sync removes it */ }
    return { previous, inUse };
  });
  // All copies in place: a path the prefix did not reach names a folder that does not exist (alice-fix 2026-11-15).
  const warnings = [...inUse, ...skills.filter((s) => s.deployed).flatMap((s) => unprefixedPathWarnings(path.join(target, s.deployed), { target, prefix, names: ownNames, deployed: s.deployed }))];
  return { copied: generated, removed: previous.filter((p) => !generated.includes(p)), conflicts: [], prefix, renamed: prefix ? ownNames : [], warnings, inUse };
}
