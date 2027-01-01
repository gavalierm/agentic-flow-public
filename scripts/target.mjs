// Target repos and the target branch of a topic (flow v2 spec 4.5, 4.6, 4.1; plan B11, O12, O14, O18). A topic lists
// its target repos in `.tema.json` (`repos: { main, list }`); outputs and sources go to the main one. Without a list the
// default repo of the domain holds (`default_repo` in the policy of the domain brain, O18); a brain without one (the
// supervisor's) gives none, and a topic without a target repo has no outputs and no sources. Each repo names one target
// branch in its `.workflow.json` (`target_branch`, default `main`; O12: the one key, `knowledge_branch` is gone) and
// `target_protected: true` when only a human writes into it: non-code content then goes to `topic/<topic>--obsah` of
// the own clone, pushed, and done asks for the merge of both topic branches (gh when available, else the exact command,
// always an item in Úlohy pre operátora; O14).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { git, gitRemote, gitRemoteStart, readJson } from './util.mjs';
import { BRAIN_COMMIT_TAG, WORKFLOW_CONFIG, brainScriptEnv, mainCheckout, readWorkflowConfig, sameName } from './config.mjs';
import { dataPath, dataRel, hasData, hasScratch } from './layout.mjs';
import { cloneWrite, fastForwardCheckout } from './own-clone.mjs';
import { readTopicRecord } from './topic-files.mjs';
import { INDEX_FILE, refreshIndex, refreshDeployIgnores } from './data-index.mjs';
import { parseFrontmatter, serializeFrontmatter } from './frontmatter.mjs';
import { forkOf } from './fork.mjs';

/** Target branch of a repo without `target_branch` (spec 4.6). */
export const DEFAULT_TARGET_BRANCH = 'main';
/** Task name of the branch with the non-code content of a protected target branch: topic/<topic>--obsah (spec 4.6). */
export const CONTENT_TASK = 'obsah';
export const contentBranch = (id) => `topic/${id}--${CONTENT_TASK}`;
export const topicBranch = (id) => `topic/${id}`;

/** Target branch of a repo: `target_branch` of its .workflow.json, else main (O12: no other key is read). */
export function targetBranch(repoDir) {
  const b = readWorkflowConfig(repoDir).target_branch;
  return typeof b === 'string' && b.trim() ? b.trim() : DEFAULT_TARGET_BRANCH;
}

/** Only a human writes into the target branch of the repo (`target_protected: true`, spec 4.6). */
export const targetProtected = (repoDir) => readWorkflowConfig(repoDir).target_protected === true;

/**
 * A code repo public on GitHub (`"visibility": "public"` in its .workflow.json, written by connect): its knowledge and the
 * results of topics stay in the private brain. save --repo would have pushed project records, decisions and deploy runbooks
 * publicly (alice 2026-11-11); a result of a topic is internal data in the same way (2026-12-08).
 */
export const repoPublic = (dir) => readJson(path.join(dir, WORKFLOW_CONFIG), {})?.visibility === 'public';

/**
 * Branch the non-code content of topic `id` is written to in a repo (spec 4.6): its target branch, or for a protected one
 * topic/<id>--obsah (started from the target branch). A protected repo without a topic is refused.
 */
export function contentTarget(repoDir, id) {
  const target = targetBranch(repoDir);
  // A fork of another developer's repo takes no commit of the workflow: its target branch equals the upstream's and its
  // branches go there by pull requests (scripts/fork.mjs).
  const upstream = forkOf(mainCheckout(repoDir));
  if (upstream) throw new Error(`${path.basename(mainCheckout(repoDir))} is a fork of ${upstream}: the workflow writes no content (outputs, sources, INDEX.md) into it; keep the file in the topic of the brain (save.mjs result) or name another target repo of the topic, nothing written`);
  if (!targetProtected(repoDir)) return { branch: target, target, protected: false };
  if (!id) throw new Error(`${path.basename(mainCheckout(repoDir))}: its target branch ${target} is protected (target_protected in .workflow.json), so non-code content goes to topic/<topic>--${CONTENT_TASK} of a topic this thread holds; hold the topic first, nothing written`);
  return { branch: contentBranch(id), target, protected: true };
}

/** Data layout 3 of a brain: no scratch and no outputs of its own (spec 4): triage by type into the target repo. */
export const hasTypeTriage = (brainDir) => !!brainDir && !hasScratch(brainDir) && !hasData(brainDir, 'docs');

/** `default_repo` of a brain policy (O18): the folder name of a repo of the domain; migrate --to 3 writes it in this form. */
export function defaultRepoName(policy) {
  const v = policy?.default_repo;
  return typeof v === 'string' && v.trim() ? path.basename(v.trim()) : null;
}

/** The default repo of the domain (O18): `default_repo` in the policy of the domain brain (the session brain without a domain). */
export function defaultRepo(ctx) {
  const brain = ctx?.domain?.brain || ctx?.brainDir;
  if (!brain) return null;
  let file;
  try { file = dataPath(brain, 'policy'); } catch { return null; }
  return defaultRepoName(readJson(file, {}));
}

/**
 * Target repos of a topic (spec 4.5): { main, list, from }; from = 'topic' (its .tema.json), 'project' (the repo of the
 * domain its `project` names, create --project <repo>), 'default' (the default repo of the domain) or 'none' (no target
 * repo: no outputs, no sources). The project goes before the default: a topic created for a client's repo saved its result
 * into the default repo of the domain and pushed it to main (Bob 2026-12-21, report-ace83b81). The repo of the topic's code copy is always in the
 * list: `topic.mjs copy` of a discussion topic records `copy` and `repo` and leaves repos.list empty, so done --topic
 * closed the topic with its pushed branch unmerged and the copy left (mail 20261130T221122724Z).
 */
export function targetRepos(ctx, topic) {
  const own = Array.isArray(topic?.repos?.list) ? [...new Set(topic.repos.list.filter((r) => typeof r === 'string' && r))] : [];
  const proj = own.length ? null : projectRepoName(ctx, topic);
  const def = own.length || proj ? null : defaultRepo(ctx);
  const base = own.length ? own : proj ? [proj] : def ? [def] : [];
  const copyRepo = topic?.copy && typeof topic.repo === 'string' && topic.repo && !base.includes(topic.repo) ? [topic.repo] : [];
  const list = [...base, ...copyRepo];
  if (!list.length) return { main: null, list, from: 'none' };
  return { main: own.includes(topic.repos.main) ? topic.repos.main : list[0], list, from: def ? 'default' : proj ? 'project' : 'topic' };
}

/** The repo of the domain the topic's `project` names (the mail project of a repo is its folder name), not the brain; or null. */
function projectRepoName(ctx, topic) {
  // Domain only: outside a domain there is no default repo to win over, and resultsRepo reads the project itself.
  const name = ctx?.domain && typeof topic?.project === 'string' && topic.project ? topic.project : null;
  const dir = name ? targetRepoDir(ctx, name) : null;
  return dir && !(ctx?.brainDir && path.resolve(mainCheckout(dir)) === path.resolve(ctx.brainDir)) ? name : null;
}

/** Checkout of a target repo by name: the repo of the domain, else the session's repo of that name; null when absent. */
export function targetRepoDir(ctx, name) {
  if (!name) return null;
  if (ctx?.domain?.root) {
    let entries = [];
    try { entries = fs.readdirSync(ctx.domain.root); } catch { /* no domain folder */ }
    const dir = path.join(ctx.domain.root, entries.includes(name) ? name : entries.find((e) => sameName(e, name)) || name);
    if (fs.existsSync(path.join(dir, '.git'))) return dir;
  }
  const main = ctx?.projectDir ? mainCheckout(ctx.projectDir) : null;
  return main && sameName(path.basename(main), name) && fs.existsSync(path.join(main, '.git')) ? main : null;
}

/** The main target repo of a topic as { name, dir }, or an error text (no target repo, or not on this machine). */
export function mainTargetRepo(ctx, topic) {
  const t = targetRepos(ctx, topic);
  if (!t.main) return { error: `topic ${topic?.id} has no target repo (no repos in its .tema.json and no default_repo in the policy of the domain brain, spec 4.5): a topic without a project has no outputs and no sources` };
  const dir = targetRepoDir(ctx, t.main);
  if (!dir) return { error: `target repo ${t.main} of topic ${topic?.id} is not on this machine (expected in the domain beside the brain)` };
  return { name: t.main, dir };
}

/**
 * The repo that holds the results of a topic's work, or null when the brain holds them (operator 2026-12-08: the data of
 * a topic belongs to its project; the brain keeps the index of topics). The main target repo of the topic (spec 4.5, with
 * the repo of its code copy), else the project the topic was created in, when that repo is on this machine in data 2.1.
 * The brain holds the results of a topic without such a repo, and of a repo the workflow writes no content into or only
 * onto a side branch (a fork, a protected target branch: a result there would lie on topic/<id>--obsah, where no other
 * thread reads it), and of a public repo (repoPublic). Returns { name, dir (the main checkout), branch (the target branch) }.
 */
export function resultsRepo(ctx, topic) {
  const name = targetRepos(ctx, topic).main;
  const found = name ? targetRepoDir(ctx, name) : null;
  if (!found) return null;
  const dir = mainCheckout(found);
  if (ctx?.brainDir && path.resolve(dir) === path.resolve(ctx.brainDir)) return null;
  if (!hasData(dir, 'outputs') || repoPublic(dir) || targetProtected(dir) || forkOf(dir)) return null;
  return { name, dir, branch: targetBranch(dir) };
}

/** The results repos of the topics `ids`, each repo once. */
function resultsRepos(ctx, ids) {
  const repos = new Map();
  for (const id of ctx?.brainDir ? ids : []) {
    const topic = readTopicRecord(ctx.brainDir, id);
    const repo = topic ? resultsRepo(ctx, { ...topic, id }) : null;
    if (repo && !repos.has(repo.dir)) repos.set(repo.dir, repo);
  }
  return [...repos.values()];
}

const originTip = (repo) => git(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${repo.branch}`], { cwd: repo.dir }).stdout;
const resultsFetch = (repo) => ['fetch', '--quiet', 'origin', repo.branch];

/** After the fetch: a checkout whose origin got a new commit moves forward (no exchange with origin, a few local commands). */
function followFetch(repo, before, fetch) {
  if (!fetch.ok || originTip(repo) === before) return null;
  const note = fastForwardCheckout(repo.dir, repo.branch, null, { fetched: true });
  return note ? `${repo.name}: ${note}` : null;
}

/**
 * Several machines on one domain (P-040, operator 2026-12-08): the results of a topic lie in the repo of its project, and
 * a session start pulls only the brain. `refreshResults` fetches the results repos of the topics `ids` and moves their
 * checkouts forward when origin had a new commit (the reader of results reads origin/<branch> of the checkout, the agent
 * its files). It returns the notes of the checkouts that could not follow. A fetch that fails is not retried and gives no
 * line: a session start must not wait on the network, and a write fetches on its own.
 */
export function refreshResults(ctx, ids) {
  return resultsRepos(ctx, ids).map((repo) => { const before = originTip(repo); return followFetch(repo, before, gitRemote(resultsFetch(repo), { cwd: repo.dir }, [])); }).filter(Boolean);
}

/**
 * refreshResults with the fetches started at once, a child process each: they run while the caller pulls the brain
 * (synchronously), so the session start waits for the slower of the two exchanges, not for their sum (P-079). The caller
 * awaits the promise of the notes after its pull.
 */
export function startResultsRefresh(ctx, ids) {
  const started = resultsRepos(ctx, ids).map((repo) => ({ repo, before: originTip(repo), fetch: gitRemoteStart(resultsFetch(repo), { cwd: repo.dir }, { retry: false }) }));
  return Promise.all(started.map(async (s) => followFetch(s.repo, s.before, await s.fetch))).then((notes) => notes.filter(Boolean));
}

/**
 * Write non-code content (sources, outputs of the triage, results of a topic) into a target repo through the own clone of
 * the workflow (spec 4.1, 4.6): on its target branch, or on topic/<id>--obsah of a protected one (pushed, created from the
 * target branch), INDEX.md and the deploy ignore files in the same commit. ops: [{ path, content }] relative to the repo,
 * or a function (cloneDir) -> ops. `lazyFetch`, `overlap`: as cloneWrite (with overlap the result is a promise). Returns
 * the cloneWrite result with { branch, target, protected }.
 */
export function contentWrite(ctx, repoDir, id, { ops, message, lazyFetch = false, overlap = false }) {
  const where = contentTarget(repoDir, id);
  const env = brainScriptEnv();
  const res = cloneWrite(repoDir, {
    branch: where.branch,
    base: where.protected ? where.target : null,
    message: `${BRAIN_COMMIT_TAG} ${message}`,
    env,
    indexFiles: [INDEX_FILE],
    ops,
    lazyFetch,
    overlap,
    index: (dir) => { refreshIndex(dir, env); refreshDeployIgnores(dir, env); },
  });
  return overlap ? res.then((r) => ({ ...r, ...where })) : { ...res, ...where };
}

/** How a write result names where it went: `<branch>, pushed from the own clone` (+ the protected note). */
export function contentWhere(res) {
  if (!res?.committed) return `${res?.branch}, unchanged`;
  return `${res.branch}, pushed from the own clone of the workflow${res.protected ? `; target branch ${res.target} is protected: done asks for the merge of ${res.branch}` : ''}`;
}

/** The types of outputs a repo has (folders of vystupy/ on origin/<target>, else in its checkout). */
export function outputTypes(repoDir) {
  const root = dataRel(repoDir, 'outputs');
  const target = targetBranch(repoDir);
  const ref = git(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${target}`], { cwd: repoDir }).ok ? `origin/${target}` : null;
  if (ref) {
    const ls = git(['ls-tree', '-d', '--name-only', `${ref}:${root}`], { cwd: repoDir });
    if (ls.ok) return ls.stdout.split('\n').filter(Boolean).sort();
  }
  try { return fs.readdirSync(dataPath(repoDir, 'outputs'), { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort(); } catch { return []; }
}

/** A name of a type of outputs: lowercase letters, digits and hyphens (a folder of vystupy/, P-049). */
export const validType = (t) => typeof t === 'string' && /^[a-z0-9][a-z0-9-]*$/.test(t);

/**
 * Content of an output with the topic in its header (spec 4: "téma v hlavičke súboru"): a markdown file gets the front
 * matter key `topic:` (an existing one is kept, other keys stay); another file has no header and is copied as it is.
 */
export function withTopicHeader(rel, content, id) {
  if (!/\.md$/i.test(rel)) return { content, header: false };
  const text = Buffer.isBuffer(content) ? content.toString('utf8') : String(content);
  const { data, body, hasFrontmatter } = parseFrontmatter(text);
  if (hasFrontmatter && data.topic) return { content: text, header: true };
  return { content: serializeFrontmatter({ topic: id, ...data }, body), header: true };
}

/** The branch is on origin of the repo (after a fetch by the caller). */
export const onOrigin = (repoDir, branch) => git(['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`], { cwd: repoDir }).ok;

/**
 * The branch on origin is merged into <remote>/<target> (true also when it is not on origin: nothing to merge); remote
 * `upstream` for a fork, whose work is merged there.
 */
export function mergedInto(repoDir, branch, target, remote = 'origin') {
  if (!onOrigin(repoDir, branch)) return true;
  return git(['merge-base', '--is-ancestor', `refs/remotes/origin/${branch}`, `refs/remotes/${remote}/${target}`], { cwd: repoDir }).ok;
}

const GH = () => process.env.WORKFLOW_GH_CLI || 'gh';
const quote = (s) => `"${String(s).replace(/(["\\$`])/g, '\\$1')}"`;

/**
 * A request to merge `head` into `base` of a repo (O14): a pull request through gh when gh runs there (an open one for the
 * same head is reused), else the exact command for the operator. Returns { url, command, how, merged }; url null without
 * gh. repo: the repo the request goes to when it is not origin (the upstream of a fork, head `<owner>:<branch>`). tip:
 * the commit of the head; a merged pull request of exactly that commit means the work is merged (merged true, no new
 * request): a squash or rebase merge leaves the branch outside the history of the base. create false (a fork): an
 * existing request is read, none is opened: a pull request in another developer's repo is a publication, opened only
 * with the operator's consent and with a title and a description of the agent, not with data of the topic.
 */
export function mergeRequest(repoDir, { head, base, title, body, repo = null, tip = null, create = true }) {
  const at = repo ? ['--repo', repo] : [];
  const command = `cd ${repoDir} && gh pr create${repo ? ` --repo ${repo}` : ''} --head ${head} --base ${base} --title ${quote(title)} --body ${quote(body)}`;
  const run = (args) => {
    const r = spawnSync(GH(), args, { windowsHide: true, cwd: repoDir, encoding: 'utf8', env: { ...process.env, GH_PROMPT_DISABLED: '1' } });
    return { ok: r.status === 0 && !r.error, out: String(r.stdout || '').trim(), err: String(r.stderr || r.error?.message || '').trim() };
  };
  if (!run(['--version']).ok) return { url: null, command, how: 'gh not available' };
  const seen = run(['pr', 'view', head, ...at, '--json', 'url,state,headRefOid']);
  let pr = null;
  try { pr = seen.ok ? JSON.parse(seen.out) : null; } catch { /* no pull request of this head */ }
  if (pr?.state === 'OPEN' && pr.url) return { url: pr.url, command, how: 'open pull request' };
  if (pr?.state === 'MERGED' && tip && pr.headRefOid === tip) return { url: pr.url, command, how: 'pull request merged', merged: true };
  if (!create) return { url: null, command, how: 'no pull request yet, none opened' };
  const made = run(['pr', 'create', ...at, '--head', head, '--base', base, '--title', title, '--body', body]);
  const url = made.ok ? (made.out.split('\n').find((l) => /^https?:\/\//.test(l.trim())) || made.out.split('\n')[0] || '').trim() : '';
  if (made.ok && url) return { url, command, how: 'pull request created' };
  return { url: null, command, how: `gh pr create failed (${(made.err || made.out).split('\n')[0] || 'no output'})` };
}
