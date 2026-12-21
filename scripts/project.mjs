// Project wizard (skill workflow:project): find a project on disk and on GitHub, restore it, connect its
// repositories, adopt an older setup, or create a new one. Repositories live under the operator's account; probe and
// connect with `owner` find and clone those of another account or organization where the operator is a collaborator.
// Layout (operator 2026-11-04): ~/agentic/<Project>/ (upper case first letter, domainDirName, operator 2026-11-07)
// holds the code repositories of the project and one shared brain ~/agentic/<Project>/<project>-brain; the folder is one T3
// project (t3ProjectDir, operator 2026-12-21), T3 finds the repositories inside. Older projects sit flat in
// ~/agentic (<name> next to <name>-brain); restore still handles them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { PLUGIN_ROOT, git, gitRemote, exists, readJson, toPosix, escapeRe, realPathLoose } from './util.mjs';
import { WORKFLOW_CONFIG, BRAIN_COMMIT_TAG, brainScriptEnv, domainDir, domainDirName, checkDomainName, DOMAIN_MARKER, machineRoot, classifyNames, brainExists } from './config.mjs';
import { LAYOUT, ALL_MAPS, dataPath, dataLayoutVersion, dataName, layoutFor, splitRoles, VERSION_FILES, ROLE_REPO, domainRootBrainDir } from './layout.mjs';
// The projects root saved for this machine lives in config.mjs: the write hook reads it without this module's GitHub code.
export { ROOT_FILE, rootFile, machineRoot, setMachineRoot } from './config.mjs';
import { brainInit } from '../bin/brain-init.mjs';
import { brainSync } from './brain.mjs';
import { ensureLineEndings, EOL_RULE } from './eol.mjs';
import { forkOf, setupFork } from './fork.mjs';
import { redactUrl } from './secrets.mjs';
import { servicesClient, machineMailFile } from './comms.mjs';
import { gh, ghOwner, emptyRepo, ghOwnedRepos, ghOwnerRepos, ghRootNames, grantAgentAccess, checkOwner, readToken, sshRemote, DEFAULT_TOKEN_FILE, DEFAULT_AGENT_TOKEN_FILE, DEFAULT_API_URL } from './github.mjs';

export const DEFAULT_ROOT = path.join(os.homedir(), 'agentic');
const NAME_RE = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;

export function checkName(name) {
  if (!NAME_RE.test(String(name || ''))) throw new Error(`project name must be lowercase letters, digits and dashes (3-50 chars), got "${name}"`);
  return name;
}

// Kind of a repository from the names in its root (brain detection): one implementation in config.mjs.
export { classifyNames, BRAIN_MARKS, LEGACY_MARKS } from './config.mjs';

function localNames(dir) {
  try { return fs.readdirSync(dir).filter((n) => n !== '.git' && n !== LAYOUT.local); } catch { return []; }
}

function subdirs(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort(); } catch { return []; }
}

/** Name for matching: case, spaces, dashes and underscores ignored ("Home assistant" = "home-assistant"). */
export const matchKey = (s) => String(s || '').toLowerCase().replace(/[\s_-]+/g, '');

/**
 * Folder holding the projects of the session's machine, from the session project: <root>/<name>/<repo> next to
 * <root>/<name>/<name>-brain, else the older flat <root>/<repo> (operator 2026-11-07: a Windows instance keeps its
 * projects in "D:\Claude projekty", probe looked only in ~/agentic and reported nothing).
 */
export function sessionRoot(projectDir, brainDir) {
  if (!projectDir) return null;
  const proj = path.resolve(projectDir);
  const parent = path.dirname(proj);
  const brain = brainDir ? path.resolve(brainDir) : null;
  // The domain may be a chosen folder name with spaces (`Home assistant` holding home-assistant-brain).
  const nested = brain && brain !== proj && path.dirname(brain) === parent && (path.basename(brain).toLowerCase().startsWith(`${path.basename(parent).toLowerCase()}-`)
    || matchKey(path.basename(brain).replace(/-brain$/i, '')) === matchKey(path.basename(parent)));
  return nested ? path.dirname(parent) : parent;
}

/**
 * Roots to search, the first is where new projects and personas go: --root, WORKFLOW_PROJECTS_ROOT, the root saved for this
 * machine (machineRoot), ~/agentic when it exists, the session's root.
 */
export function projectRoots({ explicit = [], env = process.env, projectDir = null, brainDir = null, home = DEFAULT_ROOT } = {}) {
  const list = [...explicit, env.WORKFLOW_PROJECTS_ROOT, machineRoot(env), exists(home) ? home : null, sessionRoot(projectDir, brainDir)].filter(Boolean).map((d) => path.resolve(d));
  const uniq = [...new Set(list)];
  return uniq.length ? uniq : [home];
}

/** Repositories on disk whose directory name contains the stem; a project folder lists its repositories. */
export function probeLocal(root, stem) {
  const names = [];
  for (const name of subdirs(root).filter((n) => matchKey(n).includes(matchKey(stem)))) {
    const dir = path.join(root, name);
    if (!exists(path.join(dir, '.git')) && subdirs(dir).some((c) => exists(path.join(dir, c, '.git')))) {
      names.push(...subdirs(dir).map((c) => `${name}/${c}`));
    } else names.push(name);
  }
  return names.map((name) => {
    const dir = path.join(root, name);
    const repo = exists(path.join(dir, '.git'));
    const remote = repo ? redactUrl(git(['remote', 'get-url', 'origin'], { cwd: dir }).stdout) || null : null;
    const kind = classifyNames(localNames(dir));
    const brain = kind === 'workflow-project' ? readJson(path.join(dir, WORKFLOW_CONFIG), {})?.brain ?? null : null;
    return { name, dir, root, repo, remote, kind, brain };
  });
}

/** Access of the token to a repository of another owner, from the listing's permissions: admin, push or read. */
const accessOf = (r) => (r.permissions?.admin ? 'admin' : r.permissions?.push ? 'push' : 'read');

/**
 * Repositories whose name contains the stem: of the operator's GitHub account, or with `owner` of that account or
 * organization where the operator is a collaborator or member (each with the operator's access).
 */
export async function probeGithub(stem, { apiUrl = DEFAULT_API_URL, tokenFile = DEFAULT_TOKEN_FILE, owner: ownerOpt = null } = {}) {
  const token = readToken(tokenFile);
  const me = await ghOwner(apiUrl, token);
  const foreign = !!ownerOpt && String(ownerOpt).toLowerCase() !== me.toLowerCase();
  const listed = foreign ? await ghOwnerRepos(apiUrl, token, checkOwner(ownerOpt)) : await ghOwnedRepos(apiUrl, token);
  const owner = foreign ? listed[0]?.owner?.login || ownerOpt : me;
  const repos = listed.filter((r) => matchKey(r.name).includes(matchKey(stem)));
  const out = [];
  for (const r of repos) {
    const names = await ghRootNames(apiUrl, token, owner, r.name);
    out.push({ full: `${owner}/${r.name}`, name: r.name, private: !!r.private, archived: !!r.archived, pushed: r.pushed_at || null, description: r.description || '', branch: r.default_branch || 'main', kind: classifyNames(names), ...(foreign ? { access: accessOf(r) } : {}) });
  }
  return { owner, repos: out };
}

/**
 * Branch of the wizard: restore (a workflow project on disk), adopt (an older setup found), connect
 * (repositories exist in the workflow format or plain code), create (nothing found).
 */
export function decide(local, remote) {
  const all = [...local, ...remote];
  if (local.some((l) => l.kind === 'workflow-project')) return 'restore';
  if (all.some((r) => r.kind === 'legacy')) return 'adopt';
  if (all.length) return 'connect';
  return 'create';
}

export async function probe(stem, { root = DEFAULT_ROOT, roots = null, apiUrl, tokenFile, github = true, owner = null } = {}) {
  checkName(stem);
  if (owner) checkOwner(owner);
  const dirs = roots && roots.length ? roots : [root];
  const local = dirs.flatMap((r) => probeLocal(r, stem));
  let remote = { owner: null, repos: [] };
  let githubError = null;
  if (github) {
    try { remote = await probeGithub(stem, { apiUrl, tokenFile, owner }); } catch (err) { githubError = err.message; }
  }
  // Without GitHub the disk still decides when it found something; GitHub is needed only to connect or create.
  const branch = githubError && !local.length ? null : decide(local, remote.repos);
  return { stem, root: dirs[0], roots: dirs, branch, local, owner: remote.owner, github: remote.repos, githubError };
}

function runAdapter(projectDir, brainRel) {
  const args = [path.join(PLUGIN_ROOT, 'bin', 'adapter.mjs'), 'claude-code', '--project', projectDir];
  if (brainRel) args.push('--brain', brainRel);
  const r = spawnSync(process.execPath, args, { cwd: projectDir, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`adapter failed: ${(r.stderr || r.stdout).trim()}`);
  return (r.stdout || '').trim();
}

/**
 * The T3 project of a repository: the root of its domain when the repo lies in one (operator 2026-12-21: one T3 project
 * per domain, the operator writes to the domain and the agent picks the repo; T3 finds the repos inside on its own),
 * else the repository itself (a project outside a domain). A persona domain too (operator 2026-12-21, Bob: "presli sme
 * na doménový režim"; the exception left Bob's repos in projects of their own): its brain, the project its threads work
 * in, moves to the root with the repos; a session in the root still works in the brain (config.mjs domainRootProject).
 * The brain of a domain without a persona is no repo of the root's project.
 */
export function t3ProjectDir(dir) {
  const parent = path.dirname(path.resolve(dir));
  const brain = domainRootBrainDir(parent);
  if (!brain) return path.resolve(dir);
  const persona = readJson(path.join(brain, WORKFLOW_CONFIG), {})?.brain === '.';
  return persona || path.resolve(brain) !== path.resolve(dir) ? parent : path.resolve(dir);
}

/** Settings of a repository and, in a domain, of the domain root: the session of the domain's T3 project loads the plugin there. */
/** Settings and domain skills of a domain root (the project a T3 thread of the domain starts in), adapter output. */
export function rootSettings(root) {
  return runAdapter(root, null);
}

function adapter(projectDir, brainRel) {
  const out = runAdapter(projectDir, brainRel);
  const root = t3ProjectDir(projectDir);
  if (root !== path.resolve(projectDir)) rootSettings(root);
  return out;
}

/**
 * The data version of a new code repo of a domain whose brain is in data 2.1 (doma-pc 2026-11-16): a repo without a policy
 * file reads as data 1, and the session start refused it beside the brain ("one clone is not current; pull"), so every
 * repo connect or create brought in was blocked. The repo gets .brain/policy.json with the brain's data_layout, committed
 * and pushed. A repo with a policy keeps it; one with agentic/ of data 1 is moved by migrate.mjs, not stamped.
 */
/**
 * The files the adapter writes into a repo (.workflow.json, .claude/settings.json, .gitignore), committed and pushed: create
 * and connect left them untracked, so a clone on another machine had no brain and no plugin (domains created 2026-11-23
 * and 2026-12-19; migrate refused the dirty tree). A fork commits no workflow file (scripts/fork.mjs).
 */
export function commitSettings(projectDir) {
  if (forkOf(projectDir)) return null;
  const files = [WORKFLOW_CONFIG, '.claude/settings.json', '.gitignore'].filter((f) => exists(path.join(projectDir, ...f.split('/'))));
  if (!files.length || !git(['status', '--porcelain', '--', ...files], { cwd: projectDir }).stdout) return null;
  const add = git(['add', '--', ...files], { cwd: projectDir });
  const commit = add.ok ? git(['commit', '--quiet', '--no-verify', '-m', 'workflow settings (project.mjs)', '--', ...files], { cwd: projectDir }) : add;
  if (!commit.ok) return `settings: ${files.join(', ')} not committed (${(commit.stderr || '').split('\n')[0]}); commit and push them`;
  const push = gitRemote(['push', '--quiet'], { cwd: projectDir });
  return `settings: ${files.join(', ')} committed${push.ok ? ' and pushed' : `, push failed: ${(push.stderr || '').split('\n')[0]}`}`;
}

export function stampRepoLayout(projectDir, brainDir) {
  let bv;
  try { bv = dataLayoutVersion(brainDir); if (!splitRoles(bv)) return null; } catch { return null; }
  const rel = layoutFor(bv, ROLE_REPO).policy;
  const text = `${JSON.stringify({ data_layout: dataName(bv) }, null, 2)}\n`;
  const env = brainScriptEnv();
  // A run that stopped after the file was written, or whose push failed: the file was there, so the next run did nothing
  // and the stamp stayed on this machine only (audit 2026-11-22). The stamp this function writes is finished here.
  let half = null;
  try { half = !forkOf(projectDir) && fs.readFileSync(path.join(projectDir, rel), 'utf8') === text ? (git(['status', '--porcelain', '--', rel], { cwd: projectDir }).stdout ? 'file' : (git(['log', '--format=%h', '@{u}..HEAD', '--', rel], { cwd: projectDir }).stdout ? 'commit' : null)) : null; } catch { half = null; }
  if (half === 'commit') {
    const push = gitRemote(['push', '--quiet'], { cwd: projectDir });
    return `data: ${rel} with data ${dataName(bv)} of the brain, ${push.ok ? 'pushed now (an earlier push failed)' : `still not pushed: ${(push.stderr || '').split('\n')[0]}`}`;
  }
  if (!half && VERSION_FILES.some((file) => exists(path.join(projectDir, ...file.split('/'))))) return null;
  if (!half && exists(path.join(projectDir, LAYOUT.projectKnowledge))) return `data: ${path.basename(projectDir)} has ${LAYOUT.projectKnowledge}/ of data 1: move it first (migrate.mjs ${toPosix(projectDir)}, then --apply), the session refuses it beside a brain in data ${dataName(bv)}`;
  if (!half) {
    fs.mkdirSync(path.dirname(path.join(projectDir, rel)), { recursive: true });
    fs.writeFileSync(path.join(projectDir, rel), text);
  }
  if (forkOf(projectDir)) return `data: ${rel} with data ${dataName(bv)} of the brain, local (a fork commits no workflow file)`;
  const add = git(['add', '--', rel], { cwd: projectDir, env });
  const commit = add.ok ? git(['commit', '--quiet', '--no-verify', '-m', `${BRAIN_COMMIT_TAG} data ${dataName(bv)} of the domain's brain (project.mjs)`, '--', rel], { cwd: projectDir, env }) : add;
  if (!commit.ok) return `data: ${rel} written (data ${dataName(bv)}), commit failed: ${(commit.stderr || '').split('\n')[0]}; commit and push it`;
  const push = gitRemote(['push', '--quiet'], { cwd: projectDir });
  return `data: ${rel} with data ${dataName(bv)} of the brain, committed${push.ok ? ' and pushed' : `, push failed: ${(push.stderr || '').split('\n')[0]}`}`;
}

/**
 * The domain marker (D-0002, P-052): the project folder holding the code repositories and the brain is the domain.
 * Without it resolveDomain returns null and a code topic falls back to the legacy clone ../<repo>-topics/ next to the
 * project instead of a worktree in <domain>/.worktrees/ (home-assistant adopted on Windows, 2026-11-07). Written when
 * missing; a marker naming another brain is refused (a domain has one brain).
 */
export function ensureDomainMarker(base, brainName) {
  const marker = path.join(base, DOMAIN_MARKER);
  if (exists(marker)) {
    const named = readJson(marker, {})?.brain;
    if (named && named !== brainName) throw new Error(`${marker} names brain ${named}, not ${brainName}; a domain has one brain`);
    return null;
  }
  fs.mkdirSync(base, { recursive: true });
  fs.writeFileSync(marker, JSON.stringify({ brain: brainName }, null, 2) + '\n');
  return `domain marker written: ${path.basename(base)}/${DOMAIN_MARKER} (brain ${brainName})`;
}

/**
 * The brain a domain marker names, changed (alice report-df0677df: a domain rename moved its brain folder, the marker kept
 * the old name and no agent may write it, D-0002). `brain`: a folder of the domain root that holds a brain. The marker's
 * brain under a new name (the old name a link to it, left by the rename) changes no right: written at once. Another
 * brain brings its own policy (allow_outside, sudo): only after the operator's yes in a dialog of this turn that names
 * the marker and the new brain (`lifts`, bypass.mjs turnLifts), or from the operator's terminal. Returns
 * { marker, from, to, same, written, repos } (repos: .workflow.json files of the domain that still name the old brain).
 */
export function setDomainBrain(domain, brain, { lifts = [], operator = false } = {}) {
  const root = path.resolve(domain);
  const marker = path.join(root, DOMAIN_MARKER);
  if (!exists(marker)) throw new Error(`${toPosix(root)} has no ${DOMAIN_MARKER}: it is no domain`);
  if (!brain || /[\\/]/.test(brain) || brain === '.' || brain === '..') throw new Error(`--brain takes the name of a folder in ${toPosix(root)}, not a path`);
  const dir = path.join(root, brain);
  if (!brainExists(dir)) throw new Error(`${toPosix(dir)} is no brain (a git repository with topics/)`);
  const cfg = readJson(marker, {}) || {};
  const from = typeof cfg.brain === 'string' ? cfg.brain : null;
  const old = from ? path.resolve(root, from) : null;
  const same = !!old && realPathLoose(old) === realPathLoose(dir);
  const asked = lifts.some((l) => String(l?.text || '').includes(DOMAIN_MARKER) && new RegExp(`(^|[^\\w.-])${escapeRe(brain)}($|[^\\w.-])`).test(String(l.text)));
  if (!same && !operator && !asked) {
    throw new Error(`${toPosix(marker)} names brain ${from || '(none)'}, and ${brain} is another brain: its policy sets what agents in the domain may do (D-0002, P-052). Nothing written. Only the operator decides: ask in one AskUserQuestion that names the marker and the brain, e.g. "Zmeniť brain domény v ${DOMAIN_MARKER} na ${brain}?", options "Zmeniť" and "Nie, nemeniť", and run the step again in the same turn after a yes; the operator's own way is the same command in a terminal`);
  }
  const written = from !== brain;
  if (written) fs.writeFileSync(marker, JSON.stringify({ ...cfg, brain }, null, 2) + '\n');
  // A repo whose brain is the old name or a link to the brain: right while the link stays, wrong once it goes.
  const stale = (f) => { const b = readJson(f, null)?.brain; const p = typeof b === 'string' ? path.resolve(path.dirname(f), b) : null; return !!p && p !== dir && (p === old || realPathLoose(p) === realPathLoose(dir)); };
  const repos = fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => path.join(root, e.name, WORKFLOW_CONFIG)).filter(stale);
  return { marker, from, to: brain, same, written, repos };
}

function pullIfClean(dir, label) {
  if (!exists(path.join(dir, '.git'))) return `${label}: not a git repository`;
  const dirty = git(['status', '--porcelain'], { cwd: dir }).stdout;
  if (dirty) return `${label}: uncommitted changes, not pulled (${dirty.split('\n').length} files)`;
  if (!git(['remote', 'get-url', 'origin'], { cwd: dir }).ok) return `${label}: no remote origin`;
  const before = git(['rev-parse', 'HEAD'], { cwd: dir }).stdout;
  const r = gitRemote(['pull', '--ff-only', '--quiet'], { cwd: dir });
  if (!r.ok) return `${label}: pull failed: ${r.stderr.split('\n')[0]}`;
  return before === git(['rev-parse', 'HEAD'], { cwd: dir }).stdout ? `${label}: up to date` : `${label}: updated`;
}

/**
 * Activation of a brain clone on restore, the same as `brain-init.mjs --attach` (P-024): core.hooksPath, executable
 * hooks (a 100644 hook gets 100755 in a brain script commit), local/. What the attach committed goes to origin with brainSync. A brain that
 * cannot be attached is a "not" line with the command, restore goes on.
 */
function attachBrain(brainDir, label) {
  let res;
  try { res = brainInit(brainDir, { attach: true }); } catch (err) {
    return [`${label}: brain not attached (${err.message.split('\n')[0]}): node ${toPosix(path.join(PLUGIN_ROOT, 'bin', 'brain-init.mjs'))} ${toPosix(brainDir)} --attach`];
  }
  const lines = [`${label}: brain attached (core.hooksPath .githooks; ${res.created.join('; ')})`];
  // brainSync, not a bare push: a brain left unpulled above (only the hook modes made it dirty) is behind origin.
  if (res.created.some((c) => c.startsWith('committed')) && git(['remote', 'get-url', 'origin'], { cwd: brainDir }).ok) {
    const sync = brainSync(brainDir);
    lines.push(sync.pushed ? `${label}: attach commit pushed (brain synced with origin)`
      : `${label}: attach commit not pushed (${sync.error || `disagreement with origin: ${(sync.conflict || []).join(', ')}`}); the next brain write pushes it`);
  }
  return lines;
}

/**
 * Restore a project on disk: pull its repositories and brain when clean, attach the brain (attachBrain), regenerate the
 * settings. The name is a project folder (all its workflow repositories) or an older flat workflow project. brains: each
 * separate brain with its first repository, for the mail key (bin/project.mjs restore, as `project.mjs mail`).
 */
export function restore(name, { root = DEFAULT_ROOT, domain = null } = {}) {
  checkName(name);
  const base = domainDir(root, name, domain);
  const repos = exists(path.join(base, WORKFLOW_CONFIG)) ? [base] : subdirs(base).map((c) => path.join(base, c)).filter((d) => exists(path.join(d, WORKFLOW_CONFIG)));
  if (!repos.length) throw new Error(`${base} holds no workflow project (no ${WORKFLOW_CONFIG}); use connect or adopt`);
  const lines = [];
  const brains = new Map();
  for (const projectDir of repos) {
    const label = path.basename(projectDir);
    lines.push(pullIfClean(projectDir, label));
    const eol = ensureLineEndings(projectDir, { label });
    if (eol) lines.push(eol);
    const brainRel = readJson(path.join(projectDir, WORKFLOW_CONFIG), {})?.brain ?? null;
    const brainDir = brainRel && brainRel !== '.' ? path.resolve(projectDir, brainRel) : null;
    // A persona repository is its own brain ("brain": "."): pulled above, attached here.
    if (brainRel === '.') lines.push(...attachBrain(projectDir, label));
    if (brainDir && !brains.has(brainDir)) {
      brains.set(brainDir, projectDir);
      lines.push(pullIfClean(brainDir, path.basename(brainDir)));
      if (exists(path.join(brainDir, '.git'))) lines.push(...attachBrain(brainDir, path.basename(brainDir)));
      // A project folder adopted before the marker existed becomes a domain on restore (D-0002).
      if (base !== projectDir && path.dirname(brainDir) === base) { const m = ensureDomainMarker(base, path.basename(brainDir)); if (m) lines.push(m); }
    }
    adapter(projectDir, brainRel);
    lines.push(`${label}: settings regenerated`);
  }
  return { projectDir: repos[0], projectDirs: repos, brains: [...brains].map(([brainDir, projectDir]) => ({ brainDir, projectDir })), lines };
}

/**
 * One repository in any spelling: git@host:o/r.git, ssh://git@host/o/r, https://host/o/r -> host/o/r. `git remote get-url`
 * returns the address after url.<base>.insteadOf (ssh rewritten to https), so an exact match refused an existing clone
 * of the same repository (flow-public#13).
 */
export function remoteKey(url) {
  const u = String(url || '').trim().replace(/\/+$/, '').replace(/\.git$/i, '');
  const m = /^(?:[a-z+]+:\/\/)?(?:[^@/]+@)?([^/:]+)(?::\d+)?[:/](.+)$/i.exec(u);
  return m ? `${m[1].toLowerCase()}/${m[2].replace(/^\/+/, '').toLowerCase()}` : u.toLowerCase();
}

function cloneInto(remote, dir, label) {
  if (exists(dir)) {
    // The configured address and the rewritten one: either names the repository.
    const urls = [git(['config', '--get', 'remote.origin.url'], { cwd: dir }).stdout, git(['remote', 'get-url', 'origin'], { cwd: dir }).stdout];
    if (!urls.some((u) => u && remoteKey(u) === remoteKey(remote))) throw new Error(`${dir} exists and is not a clone of ${redactUrl(remote)} (origin ${redactUrl(urls[1] || urls[0]) || 'none'}); nothing is overwritten (P-018)`);
    return `${label}: already cloned`;
  }
  const r = gitRemote(['clone', '--quiet', remote, dir], { cwd: path.dirname(dir) });
  if (!r.ok) throw new Error(`clone of ${redactUrl(remote)} failed: ${redactUrl(r.stderr.split('\n')[0])}`);
  return `${label}: cloned`;
}

/**
 * Connect existing repositories into the project folder: clone the code repository, use the project brain
 * <project>-brain (rename an older brain repository to it with renameBrain, or create it), adopt an older brain,
 * generate the settings. brainBranch: the older brain keeps its current content on another branch.
 */
/**
 * --set-aside <a,b>: older folders of the setup being adopted (e.g. "Home assistant") renamed to <x>.pre-adopt in
 * the projects root. The project skill does this, not the agent: the folders are outside its domain (P-052, issue #8).
 * All names are checked before anything is renamed; a workflow domain is never set aside.
 */
function isWorkflowDomain(dir) {
  if (exists(path.join(dir, DOMAIN_MARKER)) || exists(path.join(dir, WORKFLOW_CONFIG))) return true;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return false; }
  return entries.some((e) => e.isDirectory() && exists(path.join(dir, e.name, WORKFLOW_CONFIG)));
}

function setAsideNamed(root, setAside) {
  if (typeof setAside !== 'string') return { lines: [], from: [] };
  const names = setAside.split(',').map((s) => s.trim()).filter(Boolean);
  const plan = names.map((n) => {
    if (n !== path.basename(n) || n === '.' || n === '..') throw new Error(`--set-aside takes folder names in ${root}, got "${n}"`);
    const from = path.join(root, n);
    const to = `${from}.pre-adopt`;
    if (!exists(from)) throw new Error(`${from} does not exist`);
    if (isWorkflowDomain(from)) throw new Error(`${from} is a workflow domain; it is not set aside`);
    if (exists(to)) throw new Error(`${to} already exists; resolve it first`);
    return { n, from, to };
  });
  const lines = plan.map(({ n, from, to }) => { fs.renameSync(from, to); return `set aside: ${n} -> ${path.basename(to)}`; });
  return { lines, from: plan.map((x) => x.from) };
}

// owner: the account or organization of the code repository when it is not the operator's (the operator is a
// collaborator there). Its brain is cloned from that owner when it has one, else it is the operator's (found or created
// there: a new repository can be created only in the token's own account). The agent account gets push access where the
// operator's token can give it; where it cannot (not owner or admin), a "not" line says the step, connect goes on.
export async function connect({ project, repo = null, brain = null, renameBrain = false, adopt = false, brainBranch = null, setAside = false, domain = null, owner: ownerOpt = null, root = DEFAULT_ROOT, apiUrl = DEFAULT_API_URL, tokenFile = DEFAULT_TOKEN_FILE, agentTokenFile = DEFAULT_AGENT_TOKEN_FILE, remoteFor = sshRemote }) {
  const token = readToken(tokenFile);
  const me = await ghOwner(apiUrl, token);
  if (ownerOpt) checkOwner(ownerOpt);
  const foreign = !!ownerOpt && ownerOpt.toLowerCase() !== me.toLowerCase();
  const owner = foreign ? ownerOpt : me;
  const name = checkName(project);
  const repoName = checkName(repo || name);
  const brainName = `${name}-brain`;
  if (domain) checkDomainName(domain);
  if (foreign && (await gh(apiUrl, token, 'GET', `/repos/${owner}/${repoName}`)).status !== 200) throw new Error(`${owner}/${repoName} not found with the operator's token (is the operator a collaborator there?); probe --owner ${owner} lists what it can reach`);
  const brainOwner = foreign && (await gh(apiUrl, token, 'GET', `/repos/${owner}/${brain || brainName}`)).status !== 200 ? me : owner;
  // A repo joining a domain that exists (doma-pc 2026-11-16: the marketing repo of a shop into the domain of the shop):
  // the domain has one brain, named by its marker, and the repo uses it; no <name>-brain is cloned or created.
  const joinBase = domain ? domainDir(root, name, domain) : null;
  const joinBrain = joinBase && exists(path.join(joinBase, DOMAIN_MARKER)) ? readJson(path.join(joinBase, DOMAIN_MARKER), {})?.brain || null : null;
  if (joinBrain && joinBrain !== brainName) {
    if (brain && brain !== joinBrain) throw new Error(`domain ${path.basename(joinBase)} has the brain ${joinBrain} (${DOMAIN_MARKER}); a domain has one brain, --brain ${brain} does not fit it`);
    if (!exists(path.join(joinBase, joinBrain, '.git'))) throw new Error(`domain ${path.basename(joinBase)} names the brain ${joinBrain}, which is not in ${joinBase}: restore the domain first (project.mjs restore)`);
    // A folder of the repo that exists is judged by the clone step: a clone of this repository goes on (a join that
    // stopped after its clone, a network error 2026-11-23, could not be repeated: "exists; nothing is overwritten");
    // any other folder is refused there and nothing is overwritten (P-018).
    return joinDomain({ base: joinBase, brainName: joinBrain, owner, me, repoName, foreign, setAside, root, apiUrl, token, agentTokenFile, remoteFor });
  }
  const aside0 = setAsideNamed(root, setAside);
  const setAsideLines = aside0.lines || [];
  const previous = [...(aside0.from || [])];
  let base = domainDir(root, name, domain);
  // A chosen domain name may be the old setup's own folder (`Home assistant`): it is not taken over as the domain.
  if (domain && exists(base) && !exists(path.join(base, '.git')) && !isWorkflowDomain(base) && subdirs(base).length) {
    throw new Error(`${base} exists and is not a workflow domain; nothing is overwritten (P-018). Set it aside first (--set-aside "${path.basename(base)}", renamed to ${path.basename(base)}.pre-adopt, nothing is deleted)`);
  }
  // An older flat clone at <root>/<name> takes the domain's name (on Windows and macOS also <Name>: case-insensitive).
  // The agent may not rename it (outside its domain, P-052, public issue #8), so connect does it on --set-aside,
  // which the operator approves in the adoption summary. Nothing is deleted.
  if (exists(base) && exists(path.join(base, '.git'))) {
    const aside = `${base}.pre-adopt`;
    if (!setAside) throw new Error(`${base} is a repository, not a project folder; nothing is overwritten (P-018). Run again with --set-aside to rename it to ${path.basename(aside)} (nothing is deleted)`);
    if (exists(aside)) throw new Error(`${aside} already exists; resolve it first`);
    fs.renameSync(base, aside);
    setAsideLines.push(`set aside: ${path.basename(base)} -> ${path.basename(aside)}`);
    previous.push(base);
    base = path.join(root, domain || domainDirName(name));
  }
  fs.mkdirSync(base, { recursive: true });
  const projectDir = path.join(base, repoName);
  const brainDir = path.join(base, brainName);
  const lines = [...setAsideLines];
  lines.push(...(await cloneCodeRepo({ apiUrl, token, owner, repoName, agentTokenFile, foreign, remoteFor, projectDir })));

  if (brain && brain !== brainName) {
    // A run that stopped after the rename (the clone failed) could not be repeated: with --rename-brain it said
    // "already exists; resolve it first", without it "run again with --rename-brain" (audit 2026-11-22). The old name
    // is asked first: GitHub answers it with the renamed repository (its redirect).
    const old = await gh(apiUrl, token, 'GET', `/repos/${brainOwner}/${brain}`);
    if (old.status === 200 && old.json?.name === brainName) lines.push(`brain repository ${brain} is ${brainName} already (renamed by an earlier run)`);
    else {
      const taken = await gh(apiUrl, token, 'GET', `/repos/${brainOwner}/${brainName}`);
      if (old.status === 404) throw new Error(taken.status === 200
        ? `brain repository ${brainOwner}/${brain} does not exist and ${brainOwner}/${brainName} does: when an earlier run renamed it, run the command again without --brain (it takes ${brainName})`
        : `brain repository ${brainOwner}/${brain} does not exist`);
      if (!renameBrain) throw new Error(`brain repository ${brainOwner}/${brain} must be named ${brainName}; run again with --rename-brain (renames it on GitHub, the old name redirects)`);
      if (taken.status === 200) throw new Error(`${brainOwner}/${brainName} already exists and ${brainOwner}/${brain} is another repository: one of them must go or get another name before the rename`);
      const r = await gh(apiUrl, token, 'PATCH', `/repos/${brainOwner}/${brain}`, { name: brainName });
      if (r.status !== 200 || r.json.name !== brainName) throw new Error(`renaming ${brainOwner}/${brain} failed (HTTP ${r.status}): ${r.json.message || ''}`);
      lines.push(`brain repository renamed: ${brain} -> ${brainName}`);
    }
  }
  if (foreign) lines.push(brainOwner === owner ? `brain: from ${owner}/${brainName}` : `brain: in the operator's account, ${me}/${brainName} (${owner} has no ${brain || brainName})`);
  const brainExists = brain || exists(brainDir) || (await gh(apiUrl, token, 'GET', `/repos/${brainOwner}/${brainName}`)).status === 200;
  if (brainExists) {
    const brainAccess = foreign && brainOwner === owner ? await grantAgentAccess(apiUrl, token, owner, brainName, agentTokenFile, { foreign: true }) : null;
    if (brainAccess) lines.push(brainAccess);
    lines.push(cloneInto(remoteFor(brainOwner, brainName), brainDir, 'brain'));
    if (brainBranch && brainBranch !== 'main') {
      // Each git step is checked: an unchecked one said "fast-forwarded" over a brain that stayed where it was (audit
      // 2026-11-22). The steps leave what is done as it is, so the same command runs again after a failure.
      const must = (r, what) => { if (!r.ok) throw new Error(`brain: ${what} failed: ${redactUrl(String(r.stderr || r.stdout).split('\n')[0])}; nothing is lost, run the command again`); };
      must(gitRemote(['fetch', '--quiet', 'origin'], { cwd: brainDir }), 'fetch from origin');
      const target = `origin/${brainBranch}`;
      if (!git(['rev-parse', '--verify', '--quiet', target], { cwd: brainDir }).ok) throw new Error(`brain branch ${brainBranch} not found`);
      const hasMain = git(['rev-parse', '--verify', '--quiet', 'origin/main'], { cwd: brainDir }).ok;
      if (!hasMain || git(['merge-base', '--is-ancestor', 'origin/main', target], { cwd: brainDir }).ok) {
        must(git(['checkout', '--quiet', '-B', 'main', target], { cwd: brainDir }), `checkout of main at ${brainBranch}`);
        lines.push(`brain main fast-forwarded to ${brainBranch}`);
      } else {
        // main has only merge commits of the branch (the older "merge dev" habit): merging adds no content of main.
        must(git(['checkout', '--quiet', '-B', 'main', 'origin/main'], { cwd: brainDir }), 'checkout of main');
        const merge = git(['merge', '--no-ff', '--quiet', '-m', `${BRAIN_COMMIT_TAG} adopt brain into the workflow: merge ${brainBranch}`, target], { cwd: brainDir, env: brainScriptEnv() });
        if (!merge.ok || !git(['diff', '--quiet', 'HEAD', target], { cwd: brainDir }).ok) {
          git(['merge', '--abort'], { cwd: brainDir });
          git(['reset', '--quiet', '--hard', 'origin/main'], { cwd: brainDir });
          throw new Error(`brain main has content that ${brainBranch} lacks: decide with the operator which content is current`);
        }
        lines.push(`brain main merged with ${brainBranch} (main had only merge commits)`);
      }
    }
    const res = brainInit(brainDir, { attach: true, adopt });
    lines.push(...res.created.map((c) => `brain: ${c}`));
    const ahead = git(['rev-list', '--count', 'origin/main..HEAD'], { cwd: brainDir });
    if (!ahead.ok || ahead.stdout !== '0') {
      const push = gitRemote(['push', '--quiet', '-u', 'origin', 'main'], { cwd: brainDir });
      lines.push(push.ok ? 'brain: pushed' : `brain: push failed: ${push.stderr.split('\n')[0]}`);
    } else git(['branch', '--quiet', '--set-upstream-to', 'origin/main'], { cwd: brainDir });
  } else {
    lines.push(...(await createRepo(apiUrl, token, brainOwner, brainName, agentTokenFile)));
    const res = brainInit(brainDir, { remote: remoteFor(brainOwner, brainName) });
    lines.push(...res.created.map((c) => `brain: ${c}`));
  }
  const marker = ensureDomainMarker(base, brainName);
  if (marker) lines.push(marker);
  adapter(projectDir, `../${brainName}`);
  lines.push('settings generated');
  const settingsCommit = commitSettings(projectDir);
  if (settingsCommit) lines.push(settingsCommit);
  const stamp = stampRepoLayout(projectDir, brainDir);
  if (stamp) lines.push(stamp);
  // A public code repo keeps no workflow knowledge (repoPublic): records, decisions and runbooks would be pushed publicly
  // (alice 2026-11-11, an adopted static web).
  const info = await gh(apiUrl, token, 'GET', `/repos/${owner}/${repoName}`);
  if (info.status === 200 && info.json?.private === false) {
    const cfgFile = path.join(projectDir, WORKFLOW_CONFIG);
    fs.writeFileSync(cfgFile, `${JSON.stringify({ ...(readJson(cfgFile, {}) || {}), visibility: 'public' }, null, 2)}\n`);
    const visibilityCommit = commitSettings(projectDir);
    if (visibilityCommit) lines.push(visibilityCommit);
    lines.push(`visibility: ${owner}/${repoName} is PUBLIC: its knowledge stays in brain (save --repo refuses it), secrets in local/; check its history for secrets and that its deploy leaves out the workflow files (skill project, public repo)`);
  }
  return { owner, projectDir, brainDir, lines, previous };
}

/**
 * connect into a domain that exists: the code repository is cloned into the domain folder beside its brain, the settings
 * point at that brain (`../<brain>`), the brain itself is not touched. The setup being adopted (an older folder in the
 * projects root) is set aside as in connect; its own records are moved by the adoption topic (tidy), as in connect --adopt.
 */
/**
 * Clone a code repository of connect: the agent account gets push access first (also in the operator's own account: a
 * fork made with the operator's token has no collaborator, the push said "Permission denied", a shop app
 * 2026-11-19); a fork gets its upstream remote and keeps its files as they are (scripts/fork.mjs); others get the
 * line-ending rule.
 */
async function cloneCodeRepo({ apiUrl, token, owner, repoName, agentTokenFile, foreign, remoteFor, projectDir }) {
  const lines = [];
  const access = await grantAgentAccess(apiUrl, token, owner, repoName, agentTokenFile, { foreign });
  if (access) lines.push(access);
  try { lines.push(cloneInto(remoteFor(owner, repoName), projectDir, repoName)); } catch (err) { throw new Error(access && / not accepted /.test(access) ? `${err.message}; ${access}` : err.message); }
  const info = await gh(apiUrl, token, 'GET', `/repos/${owner}/${repoName}`);
  const parent = info.status === 200 && info.json?.fork ? info.json.parent?.full_name : null;
  if (parent) {
    const [pOwner, pRepo] = parent.split('/');
    lines.push(setupFork(projectDir, { upstream: parent, url: remoteFor(pOwner, pRepo) }));
  }
  const eol = ensureLineEndings(projectDir, { label: repoName });
  if (eol) lines.push(eol);
  return lines;
}

async function joinDomain({ base, brainName, owner, me, repoName, foreign, setAside, root, apiUrl, token, agentTokenFile, remoteFor }) {
  const aside = setAsideNamed(root, setAside);
  const lines = [...(aside.lines || [])];
  lines.push(`domain ${path.basename(base)}: the repo joins its brain ${brainName} (${DOMAIN_MARKER}); no brain of its own`);
  const projectDir = path.join(base, repoName);
  const brainDir = path.join(base, brainName);
  lines.push(...(await cloneCodeRepo({ apiUrl, token, owner, repoName, agentTokenFile, foreign, remoteFor, projectDir })));
  adapter(projectDir, `../${brainName}`);
  lines.push('settings generated');
  const settingsCommit = commitSettings(projectDir);
  if (settingsCommit) lines.push(settingsCommit);
  const stamp = stampRepoLayout(projectDir, brainDir);
  if (stamp) lines.push(stamp);
  lines.push(`brain ${brainName}: add ${repoName} to topics.shared_checkouts of its policy if threads of the domain work in it (a topic names its repos itself)`);
  const info = await gh(apiUrl, token, 'GET', `/repos/${owner}/${repoName}`);
  if (info.status === 200 && info.json?.private === false) {
    const cfgFile = path.join(projectDir, WORKFLOW_CONFIG);
    fs.writeFileSync(cfgFile, `${JSON.stringify({ ...(readJson(cfgFile, {}) || {}), visibility: 'public' }, null, 2)}\n`);
    const visibilityCommit = commitSettings(projectDir);
    if (visibilityCommit) lines.push(visibilityCommit);
    lines.push(`visibility: ${owner}/${repoName} is PUBLIC: its knowledge stays in brain (save --repo refuses it), secrets in local/`);
  }
  return { owner: owner || me, projectDir, brainDir, lines, joined: true, previous: aside.from || [] };
}

// The machine's agent account gets push access before the first push (Repository not found otherwise, Alice 2026-11-09).
async function createRepo(apiUrl, token, owner, repo, agentTokenFile = DEFAULT_AGENT_TOKEN_FILE) {
  const probeRes = await gh(apiUrl, token, 'GET', `/repos/${owner}/${repo}`);
  const reuse = probeRes.status === 200 && await emptyRepo(apiUrl, token, owner, repo);
  if (probeRes.status === 200 && !reuse) throw new Error(`repository ${owner}/${repo} already exists; connect it instead`);
  if (!reuse && probeRes.status !== 404) throw new Error(`cannot verify that ${owner}/${repo} is free (HTTP ${probeRes.status})`);
  if (!reuse) {
    const made = await gh(apiUrl, token, 'POST', '/user/repos', { name: repo, private: true });
    if (made.status !== 201 || made.json.name !== repo) throw new Error(`creating ${owner}/${repo} failed (HTTP ${made.status}): ${made.json.message || made.json.name || ''}`);
  }
  const access = await grantAgentAccess(apiUrl, token, owner, repo, agentTokenFile);
  return [reuse ? `repository ${owner}/${repo} exists and is empty (an earlier create made it): used` : `repository created: ${owner}/${repo} (private)`, ...(access ? [access] : [])];
}

/** New project: folder, private code and brain repositories, a first commit with the purpose, settings. */
export async function create({ name, repo = null, purpose, domain = null, root = DEFAULT_ROOT, apiUrl = DEFAULT_API_URL, tokenFile = DEFAULT_TOKEN_FILE, agentTokenFile = DEFAULT_AGENT_TOKEN_FILE, remoteFor = sshRemote }) {
  checkName(name);
  const repoName = checkName(repo || name);
  if (!String(purpose || '').trim()) throw new Error('create needs --purpose "<one sentence>"');
  const base = domainDir(root, name, domain);
  if (exists(base)) throw new Error(`${base} already exists; nothing is overwritten (P-018). When an earlier create of this project stopped and the folder holds nothing of yours, remove the folder and run create again: the empty repositories it made on GitHub are used again`);
  const projectDir = path.join(base, repoName);
  const brainDir = path.join(base, `${name}-brain`);
  const token = readToken(tokenFile);
  const owner = await ghOwner(apiUrl, token);
  const lines = [...(await createRepo(apiUrl, token, owner, repoName, agentTokenFile)), ...(await createRepo(apiUrl, token, owner, `${name}-brain`, agentTokenFile))];
  fs.mkdirSync(projectDir, { recursive: true });
  fs.writeFileSync(path.join(projectDir, 'README.md'), `# ${repoName}\n\n${String(purpose).trim()}\n`);
  fs.writeFileSync(path.join(projectDir, '.gitattributes'), `${EOL_RULE}\n`);
  for (const args of [['init', '--quiet', '-b', 'main'], ['add', 'README.md', '.gitattributes'], ['commit', '--quiet', '-m', `Start ${repoName}`], ['remote', 'add', 'origin', remoteFor(owner, repoName)]]) {
    const r = git(args, { cwd: projectDir });
    if (!r.ok) throw new Error(`git ${args[0]} failed: ${r.stderr}`);
  }
  const push = gitRemote(['push', '--quiet', '-u', 'origin', 'main'], { cwd: projectDir });
  lines.push(push.ok ? 'project: pushed' : `project: push failed: ${push.stderr.split('\n')[0]}`);
  const res = brainInit(brainDir, { remote: remoteFor(owner, `${name}-brain`) });
  lines.push(...res.created.map((c) => `brain: ${c}`));
  lines.push(ensureDomainMarker(base, `${name}-brain`));
  adapter(projectDir, `../${name}-brain`);
  lines.push('settings generated');
  const settingsCommit = commitSettings(projectDir);
  if (settingsCommit) lines.push(settingsCommit);
  const stamp = stampRepoLayout(projectDir, brainDir);
  if (stamp) lines.push(stamp);
  return { owner, projectDir, brainDir, lines };
}

// First folder of a path in the brain layout (inventoryGroup).
// Every layout (D-0048): layout 1 rules/, decisions/, ...; layout 2 .brain/rules/, vystupy/rozhodnutia/, ..., work files
// temy/<id>/tmp/; layout 3 as layout 1, work files topics/<id>/tmp/; a project repo of layout 3 .brain/decisions/.
const MAPS = ALL_MAPS;
const any = (rels) => [...new Set(rels)].map((r) => escapeRe(r)).join('|');
const UNDER = Object.fromEntries(['rules', 'decisions', 'skills', 'memory'].map((n) => [n, new RegExp(`^(?:${any(MAPS.map((L) => L[n]))})/`)]));
const TOPIC_WORK = [...new Set(MAPS.filter((L) => L.topicTmp).map((L) => `${escapeRe(L.topics)}/[^/]+/${escapeRe(L.topicTmp)}`))];
UNDER.scratch = new RegExp(`^(?:${[escapeRe(LAYOUT.scratch), ...TOPIC_WORK].join('|')})/`);

// Absolute paths in text (older setups pointed at /opt, /root or other homes).
const ABS_PATH = /(?<![\w.:/-])(\/(?:opt|root|home|srv|var|etc|usr)\/[\w.@-]+(?:\/[\w.@-]+)*)/g;

/** Group of a file for the adoption brainstorm. */
export function inventoryGroup(rel) {
  const base = path.posix.basename(rel);
  if (/^(\.githooks|\.git|\.claude)\//.test(rel) || ['.gitignore', '.gitattributes', '.gitkeep', '.assetsignore'].includes(base)) return 'infra';
  if (/^(RULES|CLAUDE|AGENTS)\.md$/i.test(base) || UNDER.rules.test(rel)) return 'rules';
  if (UNDER.decisions.test(rel)) return 'decisions';
  if (UNDER.skills.test(rel)) return 'skills';
  if (/^errors\//.test(rel)) return 'errors';
  if (UNDER.memory.test(rel) && /\.(md|txt)$/.test(base)) return 'memory';
  if (UNDER.scratch.test(rel)) return 'scratch';
  return 'data';
}

/** Mechanical inventory of a repository: file, group, size, last change, dead absolute paths. */
export function inventory(dir) {
  if (!exists(path.join(dir, '.git'))) throw new Error(`${dir} is not a git repository`);
  const files = git(['ls-files'], { cwd: dir }).stdout.split('\n').filter(Boolean);
  const items = files.map((rel) => {
    const full = path.join(dir, rel);
    const bytes = fs.statSync(full).size;
    const changed = git(['log', '-1', '--format=%cs', '--', rel], { cwd: dir }).stdout || null;
    let dead = [];
    if (bytes < 512 * 1024 && /\.(md|txt|json|jsonc|js|mjs|sh|ya?ml|toml)$|^[^.]+$/.test(path.posix.basename(rel))) {
      const text = fs.readFileSync(full, 'utf8');
      dead = [...new Set([...text.matchAll(ABS_PATH)].map((m) => m[1]))].filter((p) => !exists(p));
    }
    return { path: toPosix(rel), group: inventoryGroup(toPosix(rel)), bytes, changed, dead };
  });
  const branches = git(['branch', '-a', '--format=%(refname:short)'], { cwd: dir }).stdout.split('\n').filter((b) => b && b !== 'origin' && !b.endsWith('/HEAD'));
  const commits = Number(git(['rev-list', '--count', '--all'], { cwd: dir }).stdout || 0);
  return { dir, kind: classifyNames(localNames(dir)), branches, commits, items };
}

export function formatInventory(inv) {
  const groups = {};
  for (const it of inv.items) (groups[it.group] ||= []).push(it);
  const out = [`${inv.dir} (${inv.kind}; ${inv.commits} commits; branches: ${inv.branches.join(', ')})`];
  for (const [g, items] of Object.entries(groups)) {
    out.push(`## ${g} (${items.length})`);
    for (const it of items) out.push(`- ${it.path} ${it.bytes} B ${it.changed || '-'}${it.dead.length ? ` dead: ${it.dead.join(', ')}` : ''}`);
  }
  return out.join('\n');
}

/**
 * Mail of a project's brain: a sender key for the project (its folder name, the mail project name) and
 * `<brain>/local/comms.json` with the instance of the session's mail config. connect and create left a new brain without
 * it: the project's topics were not registered and its mail stayed in local/outbox (alice 2026-11-11). The key is never
 * printed; a brain that has the config keeps it.
 */
/**
 * The mail config of this machine (machineMailFile, mode 600): a remote server (url) or an instance, its id and the key
 * read from a file (the key is never an argument or printed). Checked with `health`: the server must answer with that id.
 */
export function setMachineMail({ url = null, instance = null, instanceId, keyFile, client = servicesClient(), run = spawnSync }) {
  if (!instanceId || !keyFile || (!url && !instance)) throw new Error('usage: project.mjs mail-machine (--url <server url> | --instance <name>) --instance-id <id> --key-file <file>');
  const key = fs.readFileSync(keyFile, 'utf8').trim();
  if (!key) throw new Error(`${keyFile}: empty`);
  const file = machineMailFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ ...(url ? { url } : { instance }), key, instance_id: instanceId }, null, 2)}\n`, { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch { /* Windows */ }
  if (!exists(client)) return `mail: machine config written (${toPosix(file)}); not checked (mail client ${toPosix(client)} not found)`;
  const h = run(process.execPath, [client, 'health', '--config', file], { encoding: 'utf8', timeout: 15000 });
  let got = null; try { got = JSON.parse(String(h.stdout || '')).instance_id; } catch { got = null; }
  return got === instanceId
    ? `mail: machine config written (${toPosix(file)}), the server answers (instance ${instanceId}); brains without their own <brain>/local/comms.json use it`
    : `mail: machine config written (${toPosix(file)}), but the server did not answer with instance ${instanceId} (${String(h.stderr || h.stdout || `exit ${h.status}`).trim().split('\n')[0]}): check --url and the key`;
}

export function issueMailKey({ projectDir, brainDir, sessionBrain, client = servicesClient(), run = spawnSync }) {
  const target = dataPath(brainDir, 'local', 'comms.json');
  if (exists(target)) return `mail: config exists (<brain>/${LAYOUT.local}/comms.json)`;
  // A machine set up once for its mail server (a tunnel, project.mjs mail-machine) serves every brain without its own.
  if (exists(machineMailFile())) return `mail: the machine's config serves this brain (${toPosix(machineMailFile())})`;
  // The key is the brain's and signs every project of it (a domain, 2026-11-18: a brain of two projects signed all its
  // threads with the name of the project that set the mail up): the sender is the brain's name, not the project's.
  const sender = path.basename(path.resolve(brainDir));
  const how = `issue a key with node ${toPosix(client)} key add --instance <instance> --sender ${sender} and write {instance, key, instance_id} to ${toPosix(target)} (mode 600)`;
  // The instance of the session's mail: its brain's config, else WORKFLOW_COMMS_CONFIG of a session without a brain (the
  // maintainer's thread, as commsSettings; 2026-12-09: create of domain STERIO there left the new brain without mail).
  // Only instance and instance_id are read: the new brain gets a key of its own.
  const src = [sessionBrain && dataPath(sessionBrain, 'local', 'comms.json'), process.env.WORKFLOW_COMMS_CONFIG]
    .filter(Boolean).map((f) => readJson(path.resolve(f), null)).find((c) => c?.instance && c?.instance_id) || null;
  if (!src) return `mail: not set up (this session has no mail config with instance and instance_id): ${how}`;
  if (!exists(client)) return `mail: not set up (mail client ${toPosix(client)} not found): ${how}`;
  const json = (text) => { try { return JSON.parse(String(text || '')); } catch { return null; } };
  const r = run(process.execPath, [client, 'key', 'add', '--instance', src.instance, '--sender', sender], { encoding: 'utf8', timeout: 15000 });
  let res = json(r.stdout);
  if (r.status !== 0 || !res?.key) {
    // A run that stopped after the key was issued, before the config below: the mail has the key of this sender, no
    // file has it. A second "key add" is refused, and so was the command this message named (audit 2026-11-22). The
    // mail lists its keys: the one of this sender is taken.
    const list = json(run(process.execPath, [client, 'key', 'list', '--instance', src.instance], { encoding: 'utf8', timeout: 15000 }).stdout);
    const own = (list?.keys || []).find((k) => k?.sender === sender && k.key);
    if (own) res = { key: own.key };
  }
  if (!res?.key) {
    const why = json(r.stderr)?.error || String(r.stderr || r.error?.message || `exit ${r.status}`).trim().split('\n')[0];
    return `mail: not set up (key add failed: ${why}): ${how}`;
  }
  // Whole or not at all (a rename): a config cut short reads as "exists" and holds no key.
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(`${target}.tmp`, `${JSON.stringify({ instance: src.instance, key: res.key, instance_id: src.instance_id }, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(`${target}.tmp`, target);
  const h = run(process.execPath, [client, 'health', '--config', target], { encoding: 'utf8', timeout: 15000 });
  const ok = h.status === 0 && json(h.stdout)?.instance_id === src.instance_id;
  return `mail: key issued for sender ${sender} (<brain>/local/comms.json)${ok ? ', service answers' : '; the service did not answer: run comms.mjs status in the project'}`;
}
