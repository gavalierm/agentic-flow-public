// Resolution of project, brain, policy and thread identity (P-024, P-017, P-038, P-047).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PLUGIN_ROOT, readJson, writeJson, gitToplevel, git, isInside, realPathLoose, toPosix, machineConfigDir } from './util.mjs';
import { tightenPolicy, RIGHTS_SECTIONS } from './policy-layers.mjs';
import { withLock, LockBusy } from './lock.mjs';
import { LAYOUT, dataPath, dataRel, dataLayoutVersion, layoutFor, isWorkPath, topicWorkLabel, hasData, hasScratch } from './layout.mjs';

export const WORKFLOW_CONFIG = '.workflow.json';
// Operator's local config of a repository: the local folder has the same path in layout 1 and 2.
export const LOCAL_CONFIG = path.join(LAYOUT.local, 'workflow.json');
export const PLUGIN_NAME = 'workflow';
export const PLUGIN_KEY = 'workflow@skills-dir';
// P-048 channels: stable = clone in ~/.claude/skills/workflow (skills-dir plugin, pinned release tag);
// dev = clone on branch dev loaded through CLAUDE_CODE_PLUGIN_DIRS (inline plugin). The project picks one
// in its committed .claude/settings.json; the other id is set to false so it never shadows or doubles.
export const PLUGIN_KEY_DEV = 'workflow@inline';
export const CHANNELS = ['stable', 'dev'];
export function enabledPluginsFor(channel) {
  if (!CHANNELS.includes(channel)) throw new Error(`unknown channel ${channel}; use ${CHANNELS.join(' or ')}`);
  return channel === 'dev' ? { [PLUGIN_KEY]: false, [PLUGIN_KEY_DEV]: true } : { [PLUGIN_KEY]: true, [PLUGIN_KEY_DEV]: false };
}
/** Channel of existing project settings, or null. */
export function channelOf(settings) {
  return settings?.enabledPlugins?.[PLUGIN_KEY_DEV] === true ? 'dev' : settings?.enabledPlugins?.[PLUGIN_KEY] === true ? 'stable' : null;
}
// P-024: a persona is a project whose repository is its brain (`"brain": "."`).
export const PERSONA_BRAIN = '.';
const REPO_FILES = ['.githooks/**', '.gitattributes', '.gitignore', '.workflow.json', 'README.md'];
/**
 * Template entries of a brain in layout `version`; in a persona they are protected like `<brain>/**` (P-013, P-024).
 * A layout without scratch/ (2, 3) protects the workflow data (layout 2 .brain/ and decisions, layout 3 the record folders
 * and policy.json in the root) and of a topic only its record and handover: the other files of the topic folder are its
 * work files, which the agent writes itself.
 */
export function brainEntriesFor(version = 1) {
  const L = layoutFor(version);
  if (L.scratch !== null) return [...['memory', 'decisions', 'rules', 'skills', 'topics', 'logs'].map((n) => `${L[n]}/**`), L.policy, ...REPO_FILES];
  const data = L.policy.includes('/') ? [`${L.policy.split('/')[0]}/**`, `${L.decisions}/**`] : [...['memory', 'decisions', 'rules', 'skills', 'logs', 'notes'].map((n) => `${L[n]}/**`), L.policy];
  return [...data, `${L.topics}/*/${L.topicFile}`, `${L.topics}/*/${L.handover}`, ...REPO_FILES];
}
/** Template entries of the brain at root, by its layout. */
export const brainEntries = (root) => brainEntriesFor(dataLayoutVersion(root));
// Layout 1 (the tests of today import it); code reads brainEntries(root).
export const BRAIN_ENTRIES = brainEntriesFor(1);
// P-052: work files of the agent; P-018: operator's local files. Writable in a persona. Layout 1; workDirFor(root) per version.
export const SCRATCH_DIR = LAYOUT.scratch;
/**
 * Work files of a session as a message names them: `scratch` (layout 1), `temy/<topic>/tmp` (layout 2), in the topic home
 * (D-0056: `brain temy/<topic>/tmp` when a brain in layout 2 beside the project holds them).
 */
export const scratchDir = (root, topic = null, brainDir = null) => topicWorkLabel(brainDir, root, topic).replace(/\/$/, '');

// The folder of this machine's projects (domains) as the operator chose it (carol 2026-11-09: the operator keeps domains in
// another folder, the persona was created in ~/agentic and its move was refused by P-052; the choice was stored nowhere).
// One line in ~/.config/agentic-flow/projects-root, written by `project.mjs root <dir>` or by the first explicit --root.
export const ROOT_FILE = 'projects-root';
export const rootFile = (env = process.env) => env.WORKFLOW_ROOT_FILE || path.join(machineConfigDir(env), ROOT_FILE);

/** The projects root saved for this machine, or null. */
export function machineRoot(env = process.env) {
  try {
    const dir = fs.readFileSync(rootFile(env), 'utf8').trim();
    return dir ? path.resolve(dir.replace(/^~(?=$|[\\/])/, env.HOME || os.homedir())) : null;
  } catch { return null; }
}

/** Save the projects root of this machine; the folder must exist. Returns the saved absolute path. */
export function setMachineRoot(dir, env = process.env) {
  const abs = path.resolve(String(dir).replace(/^~(?=$|[\\/])/, env.HOME || os.homedir()));
  if (!fs.existsSync(abs) || !fs.statSync(abs).isDirectory()) throw new Error(`${abs} is not a folder`);
  const file = rootFile(env);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${abs}\n`);
  return abs;
}
const NAME_RE = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;
// Brain layout of the workflow template (P-024).
// exceptions/ is no mark since the exceptions are not read (P-035, 2026-12-10): git keeps no empty folder, so a clone of a
// brain without exceptions/.gitkeep was classified as code.
export const BRAIN_MARKS = [LAYOUT.topics, LAYOUT.logs];
// Layout 2: the data folder (.brain) and the topics (temy) in the root, beside .githooks.
const BRAIN_MARKS_2 = [layoutFor(2).policy.split('/')[0], layoutFor(2).topics];
// Files of older agent setups: rules and memory kept outside the workflow brain format.
export const LEGACY_MARKS = ['RULES.md', 'CLAUDE.md', 'AGENTS.md', 'errors', 'artifacts', 'agentic-brain'];

export function checkName(name) {
  if (!NAME_RE.test(String(name || ''))) throw new Error(`project name must be lowercase letters, digits and dashes (3-50 chars), got "${name}"`);
  return name;
}

/** Kind of a repository from the names in its root: workflow-project, workflow-brain, legacy, code, empty. */
export function classifyNames(names) {
  const set = new Set(names);
  if (!names.length) return 'empty';
  if (set.has(WORKFLOW_CONFIG)) return 'workflow-project';
  if (set.has('.githooks') && (BRAIN_MARKS.every((m) => set.has(m)) || BRAIN_MARKS_2.every((m) => set.has(m)))) return 'workflow-brain';
  if (LEGACY_MARKS.some((m) => set.has(m))) return 'legacy';
  return 'code';
}

function localNames(dir) {
  try { return fs.readdirSync(dir).filter((n) => n !== '.git' && n !== LAYOUT.local); } catch { return []; }
}

function subdirs(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort(); } catch { return []; }
}

/** Two names are one name: the workflow does not depend on the case of a name (operator 2026-12-25). */
export const sameName = (a, b) => String(a ?? '').toLowerCase() === String(b ?? '').toLowerCase();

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
// docs/: lasting documents of a persona (research, reports); written directly, committed by save.mjs docs (alice 2026-11-03).
export const PERSONA_DOCS = LAYOUT.docs;
// materialy/: what came from outside and the results of a topic (save.mjs source, save.mjs result), committed by save.mjs docs like docs/
// (D-0011: 2 refusals on 11-11, the result stayed outside git).
export const PERSONA_MATERIALS = LAYOUT.materialy;
export const PERSONA_WRITABLE = [SCRATCH_DIR, LAYOUT.local, PERSONA_DOCS, PERSONA_MATERIALS];
/**
 * Folders a persona agent writes directly, relative to its repository, by layout: layout 1 scratch/, local/, docs/,
 * materialy/; layout 2 local/, vystupy/dokumenty/, zdroje/ and the work files of the topics (isWorkPath).
 */
export function personaWritableDirs(root) {
  if (hasScratch(root)) return [...PERSONA_WRITABLE];
  // Layout 3: a brain has no documents and sources (spec 4), local/ only.
  return ['local', 'docs', 'materialy'].filter((n) => hasData(root, n)).map((n) => dataRel(root, n));
}

/** Main checkout of the repository containing dir (never a worktree), P-024 persona. */
export function mainCheckout(dir) {
  const r = git(['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: dir });
  if (!r.ok) return path.resolve(dir);
  const common = r.stdout.trim();
  return path.basename(common) === '.git' ? path.dirname(common) : path.resolve(dir);
}

/**
 * Brain deny patterns for harness settings: `<brain>/x` -> `<brainRel>/x`; in a persona the template entries (P-024).
 * A brain in layout 2 (`version`): `<brain>/**` is its protected entries (brainEntriesFor), not the whole brain, so the
 * agent still writes the work files of its topics there.
 */
export function expandBrainPath(p, brainRel, version = 1) {
  if (!p.startsWith('<brain>')) return [p];
  if (!brainRel) return [];
  const entries = brainEntriesFor(version);
  if (brainRel === PERSONA_BRAIN) return p === '<brain>/**' ? [...entries] : [p.slice('<brain>/'.length)];
  if (layoutFor(version).scratch === null && p === '<brain>/**') return entries.map((e) => `${brainRel}/${e}`);
  return [`${brainRel}${p.slice('<brain>'.length)}`];
}

/** True when abs lies in a directory a persona agent may write directly (scratch/, local/; layout 2 also topic work files). */
export function personaWritable(ctx, abs) {
  if (!ctx.brainInfo?.persona) return false;
  return personaWritableDirs(ctx.projectDir).some((d) => isInside(path.join(ctx.projectDir, ...d.split('/')), abs)) || (!hasScratch(ctx.projectDir) && isWorkPath(ctx.projectDir, abs));
}

/**
 * The agent may write abs in its brain directly (P-013): a persona's writable folders; in a brain of layout 2 also the
 * work files of its topics (temy/<id>/ but .tema.json and handover.md) and vystupy/dokumenty/. Everything else in the
 * brain goes through save, topic or done.
 */
export function brainWritable(ctx, abs) {
  if (personaWritable(ctx, abs)) return true;
  const b = ctx.brainDir;
  if (!b || hasScratch(b)) return false;
  return isWorkPath(b, abs) || (hasData(b, 'docs') && isInside(dataPath(b, 'docs'), abs));
}

export const BRAIN_COMMIT_TAG = '[brain-script]';
export const BRAIN_SCRIPT_ENV = 'WORKFLOW_BRAIN_SCRIPT';
/** Mark of the commit of a data layout move (migrate.mjs, D-0048): the brain pre-commit skips content checks of files it only moves. */
export const MIGRATE_MOVE_ENV = 'WORKFLOW_MIGRATE_MOVE';
/** Env for git in brain: script tag plus the root of the running plugin, so the brain hooks check with the same version (stable or dev). */
export function brainScriptEnv() {
  return { [BRAIN_SCRIPT_ENV]: '1', WORKFLOW_PLUGIN_ROOT: PLUGIN_ROOT };
}

/** Project root: explicit, CLAUDE_PROJECT_DIR, git toplevel of cwd, or cwd. */
/**
 * Target project of a command that generates the project's own files (adapter): --project, else the directory it runs in.
 * Neither CLAUDE_PROJECT_DIR nor WORKFLOW_PROJECT_DIR: SessionStart exports the session's project into every Bash command
 * (exportProjectDir), so a persona session editing another project would regenerate the persona (alice 2026-11-03: adapter
 * run in agentic-flow targeted alice). Brain commands keep resolveProject (they write to the persona's brain).
 */
export function resolveTargetProject(explicit) {
  if (explicit) return path.resolve(explicit);
  return gitToplevel(process.cwd()) || process.cwd();
}

export function resolveProject(explicit) {
  if (explicit) return path.resolve(explicit);
  if (process.env.WORKFLOW_PROJECT_DIR) return domainRootProject(path.resolve(process.env.WORKFLOW_PROJECT_DIR));
  if (process.env.CLAUDE_PROJECT_DIR) return domainRootProject(path.resolve(process.env.CLAUDE_PROJECT_DIR));
  return gitToplevel(process.cwd()) || process.cwd();
}

/**
 * A session whose project is a domain root (no WORKFLOW_CONFIG, only DOMAIN_MARKER) works in the domain brain's project.
 * Sessions started before a persona moved into its domain keep the old dir, which became the domain root (alice
 * 2026-11-04: ~/agentic/alice -> ~/agentic/alice/agent-alice; hook mail "comms unavailable", save "no brain configured").
 */
export function domainRootProject(dir) {
  if (fs.existsSync(path.join(dir, WORKFLOW_CONFIG))) return dir;
  const cfg = readJson(path.join(dir, DOMAIN_MARKER), null);
  if (!cfg || typeof cfg.brain !== 'string' || path.isAbsolute(cfg.brain)) return dir;
  const brain = path.resolve(dir, cfg.brain);
  return path.dirname(brain) === dir && fs.existsSync(path.join(brain, WORKFLOW_CONFIG)) ? brain : dir;
}

/**
 * The folder the harness of this session runs in: it reads `.claude/skills` and settings there. The same as projectDir,
 * but for a session at the root of a persona domain, whose project is the brain (domainRootProject). The skills were
 * deployed into the brain then, and the sessions of two personas read copies from 2026-12-21 (audit 2027-01-01). Both
 * variables hold the folder before domainRootProject; a command for another project (--project) works in that project.
 */
export function harnessDir(projectDir, env = process.env) {
  const raw = env.WORKFLOW_PROJECT_DIR || env.CLAUDE_PROJECT_DIR;
  const dir = raw ? path.resolve(raw) : projectDir;
  return domainRootProject(dir) === projectDir ? dir : projectDir;
}

/**
 * The T3 project of a repository: the root of its domain when the repo lies in one (operator 2026-12-21: one T3 project
 * per domain, the operator writes to the domain and the agent picks the repo; T3 finds the repos inside on its own),
 * else the repository itself (a project outside a domain). A persona domain too (operator 2026-12-21, Bob: "presli sme
 * na doménový režim"; the exception left Bob's repos in projects of their own): its brain, the project its threads work
 * in, moves to the root with the repos; a session in the root still works in the brain (domainRootProject above).
 * The brain of a domain without a persona is no repo of the root's project.
 */
export function t3ProjectDir(dir) {
  const parent = path.dirname(path.resolve(dir));
  const brain = domainRootBrainDir(parent);
  if (!brain) return path.resolve(dir);
  const persona = readJson(path.join(brain, WORKFLOW_CONFIG), {})?.brain === '.';
  return persona || path.resolve(brain) !== path.resolve(dir) ? parent : path.resolve(dir);
}

/** Read .workflow.json and local/workflow.json. Returns { brainRel, brain, source } or null when config is missing. */
export function resolveBrain(projectDir) {
  const localFile = path.join(projectDir, LOCAL_CONFIG);
  const mainFile = path.join(projectDir, WORKFLOW_CONFIG);
  let cfg = null;
  let source = null;
  if (fs.existsSync(localFile)) {
    cfg = readJson(localFile, {});
    source = LOCAL_CONFIG;
  }
  if (!cfg || typeof cfg.brain !== 'string') {
    if (fs.existsSync(mainFile)) {
      cfg = readJson(mainFile, {});
      source = WORKFLOW_CONFIG;
    }
  }
  if (!cfg || typeof cfg.brain !== 'string') return domainRootBrain(projectDir) || domainRepoBrain(projectDir);
  if (path.isAbsolute(cfg.brain) || /^[A-Za-z]:[\\/]/.test(cfg.brain)) {
    return { error: `absolute brain path is not allowed in ${source} (P-024)`, brainRel: cfg.brain, source };
  }
  if (cfg.brain.replace(/\/+$/, '') === PERSONA_BRAIN) return { brainRel: PERSONA_BRAIN, brain: mainCheckout(projectDir), source, persona: true };
  // Relative to the main checkout: in a topic worktree (`<domain>/.worktrees/<repo>/<id>`) `../<brain>` means the same brain.
  return { brainRel: cfg.brain, brain: path.resolve(mainCheckout(projectDir), cfg.brain), source };
}

/**
 * The brain of a domain root (the T3 project of a whole domain, operator 2026-12-21: the operator writes to the domain,
 * the agent picks the repo): the domain brain its DOMAIN_MARKER names. Without it a session there had no brain, no
 * topics and read the folder as data 1. `domainRoot` marks it: the project is the domain folder, not a repository.
 */
function domainRootBrain(dir) {
  const brain = domainRootBrainDir(dir);
  return brain ? { brainRel: toPosix(path.relative(dir, brain)), brain, source: DOMAIN_MARKER, domainRoot: true } : null;
}

/**
 * The brain of a repo of a domain that has no WORKFLOW_CONFIG of its own (made by git, or the file is in its .gitignore):
 * the brain its domain names. The domain listed such a repo and `topic create --project <repo>` found no brain for it
 * (2026-12-31, 4 repos in 3 domains). The brain folder itself is no project (null, as before).
 */
function domainRepoBrain(dir) {
  const git = fs.statSync(path.join(dir, '.git'), { throwIfNoEntry: false });
  if (!git) return null;
  const main = git.isDirectory() ? path.resolve(dir) : mainCheckout(dir);
  const brain = domainRootBrainDir(path.dirname(main));
  return brain && path.resolve(brain) !== main ? { brainRel: toPosix(path.relative(main, brain)), brain, source: DOMAIN_MARKER } : null;
}

/** Ensure <project>/.workflow.json exists with a relative brain path (P-024). Returns { brainInfo, written }. */
export const NO_BRAIN_NOTE = `no brain: project without its own brain (optional, P-024); topics and memory stay in the brain of the persona that manages it. Create one only on the operator's instruction: adapter.mjs <harness> --brain ../<name>, then brain-init.mjs ../<name> --project .`;

// A brain is optional (P-024): without --brain and without a configured one nothing is written and brainInfo is null
// (a project managed from a persona keeps its topics and memory in the persona's brain).
export function ensureWorkflowConfig(projectDir, brainRelArg = null) {
  let brainInfo = resolveBrain(projectDir);
  let written = false;
  if (brainRelArg || brainInfo?.error) {
    const rel = (brainRelArg || brainInfo.brainRel).replace(/\\/g, '/');
    if (path.isAbsolute(rel) || /^[A-Za-z]:\//.test(rel)) throw new Error('brain path must be relative to the project root (P-024)');
    // Other keys (comms) are kept; only brain is set.
    const current = readJson(path.join(projectDir, WORKFLOW_CONFIG), {});
    writeJson(path.join(projectDir, WORKFLOW_CONFIG), { ...(current && typeof current === 'object' ? current : {}), brain: rel });
    written = true;
    brainInfo = resolveBrain(projectDir);
  }
  // The domain (D-0025), relative to the main checkout like brain: a code topic copy finds the same one. A "domain" that
  // does not match the domain found above the project throws here (resolveDomain), so the adapter stops with both paths.
  const file = path.join(projectDir, WORKFLOW_CONFIG);
  if (fs.existsSync(file)) {
    const domain = resolveDomain(projectDir);
    const current = readJson(file, {});
    if (domain && current && typeof current === 'object' && typeof current.domain !== 'string') {
      writeJson(file, { ...current, domain: toPosix(path.relative(mainCheckout(projectDir), domain.root)) || '.' });
      written = true;
    }
  }
  return { brainInfo, written };
}

/** Merged workflow configuration: .workflow.json with local/workflow.json on top (shallow). Never throws. */
export function readWorkflowConfig(projectDir) {
  const main = readJson(path.join(projectDir, WORKFLOW_CONFIG), {});
  const local = readJson(path.join(projectDir, LOCAL_CONFIG), {});
  const cfg = { ...(main && typeof main === 'object' ? main : {}), ...(local && typeof local === 'object' ? local : {}) };
  return cfg;
}

export function brainExists(brainDir) {
  return !!brainDir && fs.existsSync(dataPath(brainDir, 'topics')) && fs.existsSync(path.join(brainDir, '.git'));
}

/** Policy of one brain: the plugin policy with `<brain>/policy.json` merged over it (brain-level commands, the domain brain). */
export function loadPolicy(brainDir) {
  return policyOver(brainDir ? brainPolicy(brainDir).policy : null);
}

/**
 * The policy file of a brain as it takes effect: { policy, uncommitted }. The sections that set the agent's rights
 * (RIGHTS_SECTIONS) count only as committed: a change of them that lies uncommitted in the file (a script whose target the
 * hook cannot read, an editor, `git checkout` of an older version) has no effect, HEAD decides, and `uncommitted` names
 * the sections (broad test 2026-11-23: such a write changed the rights at once, past the gate of the brain writer).
 * Cost (P-079): one stat per read; git runs only after the file changed, and its result is kept in local/ of the brain.
 */
export function brainPolicy(brainDir) {
  const file = dataPath(brainDir, 'policy');
  const disk = readJson(file, {}) || {};
  let st;
  try { st = fs.statSync(file); } catch { return { policy: disk, uncommitted: [] }; }
  const seenFile = dataPath(brainDir, 'local', 'policy-seen.json');
  const seen = readJson(seenFile, null);
  if (seen && seen.mtime === st.mtimeMs && seen.size === st.size) return { policy: disk, uncommitted: [] };
  const rel = dataRel(brainDir, 'policy');
  const status = git(['status', '--porcelain', '--', rel], { cwd: brainDir });
  if (!status.ok) return { policy: disk, uncommitted: [] }; // no repository: nothing is committed, the file decides
  if (!status.stdout.trim()) {
    try { writeJson(seenFile, { mtime: st.mtimeMs, size: st.size }); } catch { /* checked again at the next read */ }
    return { policy: disk, uncommitted: [] };
  }
  const head = git(['show', `HEAD:${rel}`], { cwd: brainDir });
  let committed = {};
  try { committed = head.ok ? JSON.parse(head.stdout) || {} : {}; } catch { committed = {}; }
  const uncommitted = RIGHTS_SECTIONS.filter((k) => JSON.stringify(disk?.[k]) !== JSON.stringify(committed[k]));
  if (!uncommitted.length) return { policy: disk, uncommitted };
  const policy = { ...(disk && typeof disk === 'object' && !Array.isArray(disk) ? disk : {}) };
  for (const k of uncommitted) { if (committed[k] === undefined) delete policy[k]; else policy[k] = committed[k]; }
  return { policy, uncommitted };
}
/** The plugin policy with the content of a brain policy file merged over it (also a content not on disk: the rights check of the brain writer). */
/**
 * This machine's switch of the recall (operator 2026-12-20: the trial runs on one machine of a shared brain, on the account
 * of that machine): <brain>/local/recall.json { check, scout } over the policy of the brain; never committed (P-039).
 * bin/recall.mjs set writes it.
 */
export const recallSwitchFile = (brainDir) => dataPath(brainDir, 'local', 'recall.json');
function withMachineRecall(policy, brainDir) {
  const own = brainDir ? readJson(recallSwitchFile(brainDir), null) : null;
  return own && typeof own === 'object' && !Array.isArray(own) ? { ...policy, recall: { ...(policy?.recall || {}), ...own } } : policy;
}

export function policyOver(extra) {
  const base = readJson(path.join(PLUGIN_ROOT, 'policy', 'policy.json'));
  return extra ? deepMerge(base, extra) : base;
}

const samePath = (a, b) => !!a && !!b && realPathLoose(a) === realPathLoose(b);
// Knowledge folder of a project repo (<repo>/agentic/); repo-knowledge.mjs exports the same value as PROJECT_KNOWLEDGE.
export const REPO_KNOWLEDGE_DIR = LAYOUT.projectKnowledge;

/**
 * Layers of a project's policy, rules and skills (D-0016, D-0025). In a domain whose brain exists: the domain brain, the
 * project's own brain when it is another one, and the repo of the session (`<repo>/agentic/`, the checkout it runs in,
 * a code topic copy included) when the project is a repo of the domain and not a brain. Outside a domain (or without its
 * brain) inDomain is false and the project's brain is the only layer, as before.
 */
export function policyLayers({ projectDir, brainDir = null, domain = null }) {
  if (!domain?.brain || !brainExists(domain.brain)) return { inDomain: false, domainBrain: null, projectBrain: null, repo: null };
  const projectBrain = brainDir && !samePath(brainDir, domain.brain) ? brainDir : null;
  let repo = null;
  if (projectDir) {
    const main = mainCheckout(projectDir);
    if (!samePath(main, domain.brain) && !samePath(main, brainDir) && samePath(path.dirname(main), domain.root)) {
      repo = { name: path.basename(main), dir: path.resolve(projectDir), knowledge: dataPath(path.resolve(projectDir), 'projectKnowledge') };
    }
  }
  return { inDomain: true, domainBrain: domain.brain, projectBrain, repo };
}

/**
 * Policy of a project (D-0025): plugin -> domain brain (merged) -> project layer (its own brain's policy.json when it is
 * not the domain brain, then `<repo>/agentic/policy.json`), the project layer only tightening (tightenPolicy). Outside a
 * domain: plugin -> project brain, as loadPolicy. Returns { policy, ignored: [{ key, why, source }], layers }.
 */
export function projectPolicy({ projectDir, brainDir = null, domain = null, layers = policyLayers({ projectDir, brainDir, domain }) }) {
  if (!layers.inDomain) return { policy: loadPolicy(brainDir), ignored: [], layers };
  let policy = loadPolicy(layers.domainBrain);
  const ignored = [];
  const files = [];
  if (layers.projectBrain) files.push({ file: dataPath(layers.projectBrain, 'policy'), source: `${path.basename(layers.projectBrain)}/${dataRel(layers.projectBrain, 'policy')}` });
  if (layers.repo) files.push({ file: dataPath(layers.repo.knowledge, 'policy'), source: [layers.repo.name, path.relative(path.dirname(layers.repo.dir), layers.repo.knowledge) === layers.repo.name ? null : path.basename(layers.repo.knowledge), dataRel(layers.repo.knowledge, 'policy')].filter(Boolean).join('/') });
  for (const { file, source } of files) {
    if (!fs.existsSync(file)) continue;
    const layer = readJson(file, null);
    if (layer === null) { ignored.push({ key: '(file)', why: 'not valid JSON', source }); continue; }
    const res = tightenPolicy(policy, layer);
    policy = res.policy;
    ignored.push(...res.ignored.map((i) => ({ ...i, source })));
  }
  return { policy, ignored, layers };
}

function deepMerge(a, b) {
  if (Array.isArray(a) || Array.isArray(b) || typeof a !== 'object' || typeof b !== 'object' || !a || !b) return b ?? a;
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = k in a ? deepMerge(a[k], v) : v;
  return out;
}

/** Stable thread identity (P-038). */
export function threadId() {
  return process.env.WORKFLOW_THREAD_ID || process.env.T3CODE_THREAD_ID || null;
}

/** Subagent detection for scripts started from the model's shell (P-025). Hooks pass agent_id explicitly. */
export function inSubagent() {
  return !!(process.env.WORKFLOW_AGENT_ID || process.env.CLAUDE_AGENT_ID);
}

/** A model harness runs this process (Claude Code sets CLAUDECODE in its shell, Codex its CODEX_* variables); cron does not. */
export function inHarness(env = process.env) {
  return !!(env.CLAUDECODE || env.CODEX_HOME || env.CODEX_SANDBOX || env.CODEX_THREAD_ID);
}

/**
 * Stable machine id (holder.json `machine`, logs/<machine>/, machine exceptions). The hostname at first use is kept in
 * ~/.config/agentic-flow/machine-id, so a later hostname change does not make this machine a stranger to its own topics.
 * WORKFLOW_MACHINE_ID overrides; WORKFLOW_MACHINE_FILE moves the file (tests, a second machine simulated on one host).
 */
export function machineName(env = process.env) {
  if (env.WORKFLOW_MACHINE_ID) return safeMachine(env.WORKFLOW_MACHINE_ID);
  const file = env.WORKFLOW_MACHINE_FILE || path.join(machineConfigDir(env), 'machine-id');
  try {
    const id = fs.readFileSync(file, 'utf8').trim();
    if (id) return safeMachine(id);
  } catch { /* first use */ }
  const id = safeMachine(os.hostname());
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `${id}\n`); } catch { /* read-only home: hostname each time */ }
  return id;
}

/** A holder recorded on this machine (or without a machine, older records). */
export function sameMachine(name, env = process.env) {
  return !name || safeMachine(name) === machineName(env);
}

/**
 * Who approves skills (policy skills.approver) and on which machines they answer (skills.approver_machine, one id or a
 * list): { who, machines, here } (here: this is one of them), or null without an approver (P-005).
 */
export function approverOf(policy) {
  const who = String(policy?.skills?.approver || '').trim();
  if (!who) return null;
  const machines = [].concat(policy.skills.approver_machine ?? []).filter(Boolean).map(safeMachine);
  return { who, machines, here: machines.some((m) => sameMachine(m)) };
}

/** The saved skills whose edits the approver leaves to the agent (policy skills.free_edits, brain.mjs approver --free). */
export const freeEdits = (policy) => [].concat(policy?.skills?.free_edits ?? []).filter(Boolean).map(String);

const safeMachine = (s) => String(s).trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[.-]+/, '') || 'machine';

// A thread id can hold characters Windows forbids in file names (`mcp:launch:…`, `thread:delegated-task:…`); the file
// name is encoded the way comms names turns/ (encodeURIComponent, plus `*`), so a UUID keeps its plain name.
const threadFileName = (id) => encodeURIComponent(String(id)).replace(/\*/g, '%2A');

/** Thread state file in <brain>/local/threads/<encoded id>.json (P-047 turn source, pending signals). */
export function threadStateFile(brainDir, id) {
  return dataPath(brainDir, 'local', 'threads', `${threadFileName(id)}.json`);
}

export function readThreadState(brainDir, id) {
  if (!brainDir || !id) return { thread: id, turn_source: 'operator', pending_signals: [] };
  // No read of a state file under the raw id (written before v0.9.15): a thread that came back after 22 days took its
  // timer from 2026-11-07 out of it, and Stop asked for "čakám" on an alarm long past (report of alice 2026-11-29).
  const state = readJson(threadStateFile(brainDir, id), null) || {};
  return { thread: id, turn_source: 'operator', pending_signals: [], ...state };
}

/** Replaces the whole state. Only for a seed and inside updateThreadState: a change of the state goes through updateThreadState. */
export function writeThreadState(brainDir, id, state) {
  if (!brainDir || !id) return;
  writeJson(threadStateFile(brainDir, id), { ...state, thread: id, updated: new Date().toISOString() });
}

// The lock is held for one read and one write (under a millisecond), so the pause between attempts is short and a lock
// older than 10 s belongs to a killed process. No owner file: one write less at every change (P-079).
const THREAD_LOCK = { waitMs: 2000, staleMs: 10_000, sleepMs: 2, owner: false };

/**
 * Change the thread state: `fn(state)` gets the current state under the lock of the thread and returns the new one
 * (nothing: no write). The hooks of parallel tool calls, a background agent and the wake job change the same file at the
 * same time; without the lock the later writer put back what it read before the earlier write, and that change was lost
 * (2026-11-22). Keep `fn` short and without I/O: the other writers of the thread wait for it, so compute before the call
 * and read inside it only what must be current (a list you add to, a counter). A lock that cannot be taken within 2 s
 * does not stop a hook: the change runs without it, as before the lock. Returns the state after the change.
 */
export function updateThreadState(brainDir, id, fn) {
  const step = () => {
    const cur = readThreadState(brainDir, id);
    const next = fn(cur);
    if (!next) return cur;
    writeThreadState(brainDir, id, next);
    return next;
  };
  if (!brainDir || !id) return step();
  const lock = `${threadStateFile(brainDir, id)}.lock`;
  try {
    return withLock(lock, THREAD_LOCK, step);
  } catch (err) {
    if (!(err instanceof LockBusy) || err.dir !== lock) throw err;
    return step();
  }
}

/** Set the keys of `patch` in the thread state; the other keys keep their current value (updateThreadState). */
export function patchThreadState(brainDir, id, patch) {
  return updateThreadState(brainDir, id, (state) => ({ ...state, ...patch }));
}

export function isWakeTurn(brainDir, id) {
  return readThreadState(brainDir, id).turn_source === 'wake';
}

/**
 * The turn was started by a bell for mail that all came from the supervisor (policy supervisor, plan O7): its message is
 * an instruction (spec 2.2), so done --topic may run in it within the mandate; the other P-047 locks (takeover, rules)
 * stay. The prompt hook records it as turn_supervisor of a wake turn.
 */
export function supervisorTurn(brainDir, id) {
  const st = readThreadState(brainDir, id);
  return st.turn_source === 'wake' && st.turn_supervisor === true;
}

/** One of these fields of the thread state holds a time in the running turn. */
function inTurn(brainDir, id, fields) {
  const st = readThreadState(brainDir, id);
  const at = fields.map((f) => st[f]).filter(Boolean).sort().pop();
  return !!at && !!st.turn_started_at && at >= st.turn_started_at;
}

/**
 * The operator answered a dialog (AskUserQuestion) in the running turn (PostToolUse sets dialog_answered_at, D-0011), or
 * the thread read in it a message whose whole text an operator approved in a dialog (stamp_at, comms receive; operator
 * 2026-12-09). Any answer, also a "no": only where it matters that they spoke. A chained dialog counts
 * dialog_answered_at alone.
 */
export const dialogAnsweredInTurn = (brainDir, id) => inTurn(brainDir, id, ['dialog_answered_at', 'stamp_at']);
/** As above, for a step that needs their consent: an approving option was chosen (dialog_approved_at, scripts/consent.mjs). */
export const dialogApprovedInTurn = (brainDir, id) => inTurn(brainDir, id, ['dialog_approved_at', 'stamp_at']);

/**
 * Domain (v3, D-0002): the folder that bounds where agents write, ~/agentic/<domain>/. Its root holds DOMAIN_MARKER
 * (`{"brain": "<dir of the domain brain>"}`); the nearest marker above the project (also above a topic worktree inside
 * the domain) decides. Exceptions outside the domain come only from the domain brain policy
 * (`domain.allow_outside`: paths, `~/` allowed, and the word "sudo"). Returns null without a marker (not migrated yet).
 */
/**
 * Policy `domain.allow_outside`: the operator's explicit exceptions to the write boundary (D-0002): absolute or `~/`
 * paths (a filesystem root is ignored) and the word "sudo". Relative paths are ignored: they would depend on the cwd.
 */
export function allowOutside(policy, home = os.homedir()) {
  const allow = Array.isArray(policy?.domain?.allow_outside) ? policy.domain.allow_outside.filter((x) => typeof x === 'string') : [];
  const paths = allow.filter((x) => x !== 'sudo' && (x.startsWith('~/') || path.isAbsolute(x)))
    .map((x) => path.resolve(x.startsWith('~/') ? path.join(home, x.slice(2)) : x)).filter((x) => x !== path.parse(x).root);
  return { paths, sudo: allow.includes('sudo') };
}

export { DOMAIN_MARKER } from './layout.mjs';
import { DOMAIN_MARKER, domainRootBrainDir } from './layout.mjs';
/**
 * Folder name of a domain, the folder wrapping a persona's or a project's repositories: always with an upper case
 * first letter ("bob" -> "Bob", operator 2026-11-07). Repository names inside stay lower case (agent-bob, bob-brain).
 */
export function domainDirName(name) {
  const s = String(name || '');
  return s.charAt(0).toUpperCase() + s.slice(1);
}
// Characters no folder name may hold on Windows (and the separators everywhere).
const BAD_DOMAIN_CHARS = /[<>:"/\\|?*\u0000-\u001f]/;
/**
 * The domain folder name the operator chose (operator 2026-11-07: "a domain may have spaces, it is a folder name the
 * user picks"): any one folder name valid on Windows, macOS and Linux; spaces allowed.
 */
export function checkDomainName(domain) {
  const s = String(domain ?? '');
  if (!s.trim() || s === '.' || s === '..' || BAD_DOMAIN_CHARS.test(s) || /[ .]$/.test(s) || /^ /.test(s) || s.length > 100) {
    throw new Error(`domain must be one folder name (spaces allowed; not < > : " / \\ | ? *, no leading or trailing space, no trailing dot, at most 100 chars), got "${s}"`);
  }
  return s;
}
// A folder already used as a domain: its marker or a workflow project inside (not an old setup's own folder).
function heldDomain(dir) {
  if (fs.existsSync(path.join(dir, DOMAIN_MARKER))) return true;
  try { return fs.readdirSync(dir, { withFileTypes: true }).some((e) => e.isDirectory() && fs.existsSync(path.join(dir, e.name, WORKFLOW_CONFIG))); } catch { return false; }
}
const domainKey = (s) => String(s || '').toLowerCase().replace(/[\s_-]+/g, '');
/**
 * Domain folder of <name> under root. `domain` is the folder name the operator chose (spaces allowed); without it an
 * existing folder of the name in any case (older lower case domains are reused, not duplicated next to a capitalized
 * one; on Windows and macOS they are the same folder), then a domain (marker) whose name differs only in spaces and
 * dashes (`Home assistant` for home-assistant), else the capitalized name.
 */
export function domainDir(root, name, domain = null) {
  let entries = [];
  try { entries = fs.readdirSync(root); } catch { /* root does not exist yet */ }
  if (domain) {
    const want = checkDomainName(domain);
    return path.join(root, entries.includes(want) ? want : entries.find((e) => e.toLowerCase() === want.toLowerCase()) || want);
  }
  const want = domainDirName(name);
  const found = entries.includes(want) ? want : entries.find((e) => e.toLowerCase() === want.toLowerCase())
    || entries.find((e) => domainKey(e) === domainKey(name) && heldDomain(path.join(root, e)));
  return path.join(root, found || want);
}
/** Code topic worktrees of a domain: `<domain>/.worktrees/<repo>/<topic>/` (hidden: every visible folder is a repo). */
export const WORKTREES_DIR = '.worktrees';
/** Installed releases the running services use (v3, D-0003): `~/services/<repo>/`; WORKFLOW_SERVICES_DIR for tests. */
export function servicesDir(env = process.env) {
  return env.WORKFLOW_SERVICES_DIR || path.join(env.HOME || os.homedir(), 'services');
}
/**
 * The domain of a project (D-0002). `"domain"` in .workflow.json (written by the adapter, D-0025) decides first: relative
 * to the main checkout like brain, so a code topic copy (`<domain>/.worktrees/<repo>/<id>`) finds the same domain. A
 * "domain" folder without DOMAIN_MARKER, or one that is not the domain found above the project, throws with both paths;
 * `{ field: false }` skips the field (a hook keeps the domain above the project and reports the error instead).
 */
export function resolveDomain(projectDir, home = os.homedir(), { field = true } = {}) {
  // A worktree outside the domain folder (a T3 worktree under ~/.t3/worktrees, a scheduled task) belongs to the domain of
  // its main checkout: every script failed there with "no .agentic-domain lies above the project" (report-1e145d5c).
  const up = domainAbove(projectDir, home) || worktreeDomain(projectDir, home);
  const rel = field ? readWorkflowConfig(projectDir).domain : undefined;
  if (typeof rel !== 'string' || !rel.trim()) return up;
  const cfgFile = path.join(projectDir, WORKFLOW_CONFIG);
  if (path.isAbsolute(rel) || /^[A-Za-z]:[\\/]/.test(rel)) throw new Error(`absolute domain path "${rel}" is not allowed in ${cfgFile}; it is relative to the project like brain (P-024)`);
  const root = path.resolve(mainCheckout(projectDir), rel);
  const above = up ? `the domain found above the project is ${up.root}` : `no ${DOMAIN_MARKER} lies above the project`;
  if (!fs.existsSync(path.join(root, DOMAIN_MARKER))) throw new Error(`domain "${rel}" in ${cfgFile} is ${root}, which has no ${DOMAIN_MARKER}; ${above}: fix "domain" in ${WORKFLOW_CONFIG} (D-0025)`);
  if (!up || !samePath(up.root, root)) throw new Error(`domain "${rel}" in ${cfgFile} is ${root}, but ${above}: fix "domain" in ${WORKFLOW_CONFIG} or move the project into its domain (D-0025)`);
  return up;
}

/** Root, marker file and brain of the nearest domain above a folder, or null (no policy is read). */
export function markerAbove(dir) {
  for (let p = path.resolve(dir); ; p = path.dirname(p)) {
    const file = path.join(p, DOMAIN_MARKER);
    if (fs.existsSync(file)) {
      const cfg = readJson(file, {}) || {};
      return { root: p, marker: file, brain: typeof cfg.brain === 'string' && !path.isAbsolute(cfg.brain) ? path.resolve(p, cfg.brain) : null };
    }
    if (p === path.dirname(p)) return null;
  }
}

function worktreeDomain(projectDir, home) {
  const main = mainCheckout(projectDir);
  return samePath(main, projectDir) ? null : domainAbove(main, home);
}

function domainAbove(projectDir, home) {
  const found = markerAbove(projectDir);
  if (!found) return null;
  const policy = found.brain ? brainPolicy(found.brain).policy : {};
  const allow = allowOutside(policy, home);
  return { ...found, allowOutside: allow.paths, sudo: allow.sudo };
}

/** Full context for scripts: project, brain, policy, thread. */
/**
 * A brain command run from inside another workflow project with its own brain writes to the session's brain, because
 * the exported WORKFLOW_PROJECT_DIR wins over cwd (alice 2026-11-04: save from a client project wrote into the persona's
 * brain). Returns the reason to refuse, or null. An explicit --project decides; a dir whose brain is the same passes.
 */
export function foreignProjectCwd(ctx, explicit) {
  if (explicit || !ctx.brainDir) return null;
  const top = gitToplevel(process.cwd());
  if (!top || realPathLoose(top) === realPathLoose(ctx.projectDir)) return null;
  // cwd is another brain itself (a brain has no .workflow.json): brain.mjs write from <domain>/<x>-brain went to the
  // session's brain (alice 2026-11-07: path rewrite of other personas' brains wrote 11 files into agent-alice).
  if (brainExists(top) && realPathLoose(top) !== realPathLoose(ctx.brainDir)) {
    return `cwd is in brain ${path.basename(top)}, but the session's brain is ${path.basename(ctx.brainDir)}: this would write into ${path.basename(ctx.brainDir)}. Pass --project <the project whose brain is ${path.basename(top)}> to write there, or --project ${ctx.projectDir} (or run from the session dir) to write into ${ctx.projectName}`;
  }
  const info = resolveBrain(top);
  const other = info && !info.error ? info.brain : null;
  if (!other || !brainExists(other) || realPathLoose(other) === realPathLoose(ctx.brainDir)) return null;
  return `cwd is in project ${path.basename(top)} with its own brain, but the session project is ${ctx.projectName}: this would write into the brain of ${ctx.projectName}. Pass --project ${top} to write into ${path.basename(top)}, or --project ${ctx.projectDir} (or run from the session dir) to write into ${ctx.projectName}`;
}

export function loadContext({ project, requireBrain = true } = {}) {
  const projectDir = resolveProject(project);
  const brainInfo = resolveBrain(projectDir);
  const brainDir = brainInfo && !brainInfo.error ? brainInfo.brain : null;
  const ok = brainExists(brainDir);
  if (requireBrain && !ok) {
    const reason = !brainInfo
      ? `no brain configured for ${projectDir} (${WORKFLOW_CONFIG} without brain; optional, P-024)`
      : brainInfo.error || `brain not found at ${brainInfo.brainRel}`;
    throw new Error(`brain unavailable: ${reason}`);
  }
  // A wrong "domain" in .workflow.json stops a command; a hook (requireBrain false) keeps the domain above the project, so
  // its guards still bound the writes, and the start reports domainError.
  let domain = null;
  let domainError = null;
  try { domain = resolveDomain(projectDir); } catch (err) {
    if (requireBrain) throw err;
    domainError = err.message;
    domain = resolveDomain(projectDir, os.homedir(), { field: false });
  }
  const composed = projectPolicy({ projectDir, brainDir: ok ? brainDir : null, domain });
  // Write exceptions outside the domain from the composed policy: a project layer can only drop them (intersect).
  if (domain && composed.layers.inDomain) {
    const allow = allowOutside(composed.policy);
    domain = { ...domain, allowOutside: allow.paths, sudo: allow.sudo };
  }
  return {
    projectDir,
    harnessDir: harnessDir(projectDir),
    projectName: path.basename(projectDir),
    brainDir: ok ? brainDir : null,
    brainInfo,
    persona: !!brainInfo?.persona,
    config: readWorkflowConfig(projectDir),
    policy: withMachineRecall(composed.policy, ok ? brainDir : null),
    policyIgnored: composed.ignored,
    // Sections of rights changed in the policy file but not committed: they have no effect (brainPolicy); the start says so.
    policyUncommitted: (() => { const b = domain?.brain || (ok ? brainDir : null); try { return b ? brainPolicy(b).uncommitted : []; } catch { return []; } })(),
    layers: composed.layers,
    thread: threadId(),
    pluginRoot: PLUGIN_ROOT,
    domain,
    domainError,
  };
}

export function pluginInstallDir() {
  return process.env.WORKFLOW_PLUGIN_ROOT || path.join(os.homedir(), '.claude', 'skills', PLUGIN_NAME);
}
