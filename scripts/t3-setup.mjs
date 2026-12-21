// A project repository becomes usable in T3: Claude Code trust for its folder, the T3 project and its welcome thread.
// These were manual steps at the end of the project skill and an agent skipped them after create/connect (Windows,
// 2026-11-08: no T3 project, no thread, trust written by hand into ~/.claude.json), so project.mjs does them itself.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { spawnTarget } from './topic.mjs';
import { toPosix } from './util.mjs';
import { domainRootBrainDir } from './layout.mjs';
import { domainRepos } from './repo-knowledge.mjs';
import { pluginInstallDir, PLUGIN_NAME } from './config.mjs';
import { t3Home } from './t3-clear.mjs';
import { claudeHomes } from './t3-projects.mjs';
import { ensureIssueWatchJob, ensureTimerCheckJob, ensureOverviewJob } from './wake-job.mjs';
export { pendingT3Line } from './wizard.mjs';

export const WELCOME_TITLE = 'vitaj';

/** Claude Code keeps per-folder state in <config>/.claude.json (CLAUDE_CONFIG_DIR, else the home folder). */
export function claudeConfigFile(env = process.env) {
  return path.join(env.CLAUDE_CONFIG_DIR || os.homedir(), '.claude.json');
}

/** Key of a folder in .claude.json `projects`: forward slashes on Windows (C:/Users/...), the path as is elsewhere. */
export function trustKey(dir, platform = process.platform) {
  return platform === 'win32' ? String(dir).replace(/\\/g, '/') : String(dir);
}

/**
 * Accept the trust dialog for a folder (hasTrustDialogAccepted), so the first session there starts the hooks without a
 * prompt. An existing entry is matched in any slash spelling (and any letter case on Windows); the file is backed up to
 * <file>.workflow-bak and replaced atomically. A missing or unreadable file is left alone (no Claude Code there).
 */
export function trustFolder(dir, { file = claudeConfigFile(), platform = process.platform } = {}) {
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); } catch { return { ok: false, line: `trust: ${file} not found; accept the trust dialog at the first session in ${dir}` }; }
  let data;
  try { data = JSON.parse(raw); } catch { return { ok: false, line: `trust: ${file} is not valid JSON, not changed; accept the trust dialog at the first session in ${dir}` }; }
  const want = trustKey(dir, platform);
  const norm = (k) => { const s = String(k).replace(/\\/g, '/').replace(/\/+$/, ''); return platform === 'win32' || platform === 'darwin' ? s.toLowerCase() : s; };
  const projects = data.projects && typeof data.projects === 'object' ? data.projects : (data.projects = {});
  const key = Object.keys(projects).find((k) => norm(k) === norm(want)) ?? want;
  if (projects[key]?.hasTrustDialogAccepted === true) return { ok: true, line: 'trust: already accepted' };
  projects[key] = { ...(projects[key] || {}), hasTrustDialogAccepted: true };
  fs.writeFileSync(`${file}.workflow-bak`, raw);
  const tmp = `${file}.workflow-tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
  return { ok: true, line: `trust: accepted for ${key} (backup ${path.basename(file)}.workflow-bak)` };
}


/**
 * Workflow in every Claude account of T3 (operator 2026-11-29). A T3 provider instance with its own `homePath` (a second
 * account, CLAUDE_CONFIG_DIR) has its own skills/ folder, and the stable clone is only in ~/.claude/skills/workflow: a
 * thread of such an account worked 5 days in a workflow project without hooks, topic and handover, and nothing said so
 * (the project settings enable a plugin the account does not have). The account gets a link to the one clone, so an
 * update reaches every account. Anything already at the path (a clone, a link, a file of the operator) is left alone.
 * Cost (P-079): one small file read and one lstat for an account, at a session start in T3.
 */
export function linkPluginToProviders({ env = process.env, settingsFile = path.join(t3Home(env), 'settings.json'), install = pluginInstallDir(), home = env.HOME || os.homedir() } = {}) {
  const accounts = claudeHomes({ env, settingsFile, home });
  if (!accounts.length || !fs.existsSync(path.join(install, '.claude-plugin'))) return [];
  const lines = [];
  for (const { id, dir } of accounts) {
    if (!fs.existsSync(dir)) continue;
    const target = path.join(dir, 'skills', PLUGIN_NAME);
    if (fs.lstatSync(target, { throwIfNoEntry: false })) continue;
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.symlinkSync(install, target, 'junction');
      lines.push(`workflow linked into the Claude account ${id} of T3 (${toPosix(target)}): its threads ran without workflow, they load it at their next start`);
    } catch (err) {
      lines.push(`workflow not linked into the Claude account ${id} of T3 (${err.message}): its threads run without workflow`);
    }
  }
  return lines;
}


// An adopted project: the adoption topic tidies the older setup (CLAUDE.md, an older brain); the welcome thread proposed
// the same work and both threads deleted CLAUDE.md and edited the same skills (alice 2026-11-11).
export const ADOPTED_NOTE = 'Projekt je prevzatý zo staršieho nastavenia: upratanie starých súborov (CLAUDE.md, starý brain, staré skilly) robí téma prevzatia; nenavrhuj ho ani nerob, navrhni prácu na samotnom projekte.';

export function welcomeMessage(name, repo, { adopted = false, repos = null } = {}) {
  return [
    // The T3 project of a domain root covers the whole domain: the agent picks the repo of each work (operator 2026-12-21).
    repos ? `Vitaj v doméne ${name} (repá: ${repos.join(', ') || 'zatiaľ žiadne'}; repo práce vyberáš podľa úlohy).` : `Vitaj v projekte ${name} (repo ${repo}).`,
    ...(adopted ? [ADOPTED_NOTE] : []),
    'Toto je uvítacie vlákno projektu: over kontext session (brain, pravidlá, témy) a v jednej odpovedi zhrň účel projektu, čo je v repe a v brain, a navrhni prvú tému práce. Nič nemeň.',
    // A summary by reading the data file by file ran into the hooks (doma-pc 2026-11-16): records through find, sources
    // through the catalog, and a denial names its own way (P-031, P-054).
    'Záznamy brainu (pamäť, rozhodnutia, pravidlá, skilly) hľadaj cez find. Súbory repa (výstupy vystupy/, zdroje zdroje/, témy) a obsah dát hľadaj cez catalog.mjs find a show. Oba vrátia cesty a popisy. Potom čítaj iba to, čo zhrnutie potrebuje, po jednom. Ak hook čítanie zamietne, choď cestou, ktorú menuje, a nehľadaj inú.',
    // Spec 10.1: a thread without a held topic has no blocks Otázky and Úlohy; the proposal is part of the result text and
    // the operator chooses the topic with his next message (Alice 2026-11-09: the welcome thread created the topic itself).
    'Tému nezakladaj ani nezaberaj: voľbu má operátor. Návrh témy (<id> – <predmet>) napíš do textu odpovede, bez bloku "**Otázky na operátora:**" (vlákno nedrží tému), a odpoveď skonči riadkom "**Stav:** hotovo".',
  ].join('\n');
}

export function runCli(command, extra, { run = spawnSync, platform = process.platform, input } = {}) {
  const cmd = String(command || '').trim().split(/\s+/).filter(Boolean);
  if (!cmd.length) return { ok: false, reason: 'command not set' };
  const t = spawnTarget(cmd[0], [...cmd.slice(1), ...extra], { platform });
  const r = run(t.file, t.args, { encoding: 'utf8', input, timeout: 30000, shell: t.shell });
  if (r.error) return { ok: false, reason: r.error.code === 'ENOENT' ? `${cmd[0]} not found on this machine` : r.error.message };
  return { ok: r.status === 0, status: r.status, stdout: String(r.stdout || ''), stderr: String(r.stderr || ''), reason: (String(r.stderr || '') || `exit ${r.status}`).trim().split('\n').find((l) => /error|exists/i.test(l)) || `exit ${r.status}` };
}

/**
 * The T3 project for a repository folder and, when the project is new, its welcome thread. Commands come from the brain
 * policy (`project.t3_project_add_command`, `topics.thread_start_command`). Without the CLI (T3 Code without `t3` in PATH)
 * the result lists the same steps for the T3 tools, and `pending` names them for the Stop hook.
 */
export function setupT3(dir, { name, repo = path.basename(dir), policy = {}, welcome = true, deferWelcome = false, run = spawnSync, platform = process.platform, trustFile, wakeJob = null, previous = [] } = {}) {
  const lines = [trustFolder(dir, { file: trustFile, platform }).line];
  // The reporter's issue check (D-0024): job issue-watch in this machine's wake.json (opt-in: `wakeJob` = the project ctx).
  if (wakeJob) { try { lines.push(ensureIssueWatchJob(wakeJob).line); } catch (err) { lines.push(`wake job issue-watch not written (${err.message})`); } }
  if (wakeJob) { try { lines.push(ensureTimerCheckJob(wakeJob).line); } catch (err) { lines.push(`wake job timer-check not written (${err.message})`); } }
  if (wakeJob) { try { lines.push(ensureOverviewJob(wakeJob).line); } catch (err) { lines.push(`wake job overview not written (${err.message})`); } }
  const pending = [];
  // The setup being adopted was set aside (connect --set-aside): its T3 project (with the threads of the operator) points
  // at the old folder. It is moved to the new clone, not replaced by a new empty project (doma-pc 2026-11-16).
  if (previous.length) {
    const olds = previous.map((p) => toPosix(p)).join(' or ');
    pending.push(`t3_project_update (project with workspaceRoot ${olds}): workspaceRoot ${toPosix(dir)}; t3_project_create (title ${repo}, workspaceRoot ${toPosix(dir)}) only when no T3 project has that workspaceRoot`);
    lines.push(`t3: project not added: the setup set aside may have a T3 project with its threads at ${olds}; with the T3 tools: t3_project_list, then t3_project_update its workspaceRoot to ${toPosix(dir)} (its threads stay) when no T3 project has that workspaceRoot yet (a domain has one project, the threads of the other stay where they are); t3_project_create (title ${repo}, workspaceRoot ${toPosix(dir)}) only when none points there; then project.mjs t3 ${toPosix(dir)} --registered`);
    if (deferWelcome) lines.push(`t3: welcome thread "${WELCOME_TITLE}" starts at wizard end (adoption: records and tidying come first)`);
    return { lines, pending, added: false, deferred: !!(welcome && deferWelcome) };
  }
  const addCmd = policy?.project?.t3_project_add_command ?? 't3 project add';
  const add = runCli(addCmd, ['--title', repo, dir], { run, platform });
  const exists = !add.ok && /already exists/i.test(`${add.stderr || ''}${add.stdout || ''}`);
  let added = false;
  if (add.ok) { added = true; lines.push(`t3: project ${repo} added`); }
  // A setup that stopped after the project was added never came back to the welcome thread, and this line did not say how
  // (audit 2026-11-22): the thread is not started again here, the project may have it.
  else if (exists) lines.push(`t3: project ${repo} already in T3${welcome && !deferWelcome ? `; its welcome thread "${WELCOME_TITLE}" is not started again: when the project has none (a setup that stopped), start it with project.mjs t3 ${toPosix(dir)} --welcome` : ''}`);
  else {
    pending.push(`t3_project_create (title ${repo}, workspaceRoot ${dir})`);
    lines.push(`t3: project not added (${add.reason}): create it with the T3 tool t3_project_create (title ${repo}, workspaceRoot ${dir})`);
  }
  if (!welcome || exists) return { lines, pending, added };
  if (deferWelcome) {
    lines.push(`t3: welcome thread "${WELCOME_TITLE}" starts at wizard end (adoption: records and tidying come first)`);
    return { lines, pending, added, deferred: true };
  }
  const w = startWelcome(dir, { name, repo, policy, run, platform, ready: added });
  return { lines: [...lines, ...w.lines], pending: [...pending, ...w.pending], added };
}

/**
 * The welcome thread "vitaj" of a project already in T3 (`ready`). An adopted project starts it at `wizard end`, after
 * the records and the adoption topic exist: started with connect, it proposed the adoption's own tidying (alice 2026-11-11).
 */
export function startWelcome(dir, { name, repo = path.basename(dir), policy = {}, run = spawnSync, platform = process.platform, ready = true, adopted = false } = {}) {
  const domainBrain = domainRootBrainDir(dir);
  const repos = domainBrain ? domainRepos({ root: dir }, domainBrain).map((r) => r.name) : null;
  const message = welcomeMessage(domainBrain ? path.basename(dir) : name || repo, repo, { adopted, repos });
  const startCmd = policy?.topics?.thread_start_command ?? 't3 thread start --json';
  const start = ready ? runCli(startCmd, ['--title', WELCOME_TITLE, dir, '-'], { run, platform, input: message }) : { ok: false, reason: 'the T3 project is not added yet' };
  if (start.ok) return { lines: [`t3: welcome thread "${WELCOME_TITLE}" started`], pending: [] };
  return {
    lines: [`t3: welcome thread not started (${start.reason}): start it with the T3 tool t3_thread_launch in project ${dir}, title "${WELCOME_TITLE}", message:\n${message}`],
    pending: [`t3_thread_launch (project ${dir}, title ${WELCOME_TITLE}, message: ${message.split('\n')[0]} …)`],
  };
}
