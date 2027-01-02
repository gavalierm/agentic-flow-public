// Error report to the workflow maintainer (spec 7.3 to 7.5, P-003 step 5), decided by code, not by the agent. The
// maintainer is one T3 thread outside the workflow, named by the mail server (instance.json maintainer.thread), so a report
// is mail straight into that thread (comms send --maintainer, operator 2026-11-16). When this mail server names no
// maintainer thread, or the thread does not exist any more (the mail bounces: no reply / undelivered, error.mjs report
// --from), the report goes to an issue in the public workflow repo (policy maintainer repo). Only when both fail: a draft
// in the held topic (git) and a task for the operator. Only a delivered message or a created issue counts as reported (operator 2026-11-07).
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { DEFAULT_TOKEN_FILE, DEFAULT_API_URL, gh } from './github.mjs';
import { recordIssue } from './issue-watch.mjs';
import { commsSettings, runClient, mailClientHas, MAIL_ONCE_VERSION, parseAddress, formatAddress, addressArgs, ambiguousLine, markMaintainerMail, MAIL_FIX } from './comms.mjs';
import { PLUGIN_ROOT, toPosix, writeJson, escapeRe } from './util.mjs';
import { withLock } from './lock.mjs';
import { channelOf } from './config.mjs';
import { parseFrontmatter, asList } from './frontmatter.mjs';
import { LAYOUT, dataPath, dataRel } from './layout.mjs';
import { workDir } from './topic-files.mjs';
import { heldTopics } from './topic.mjs';
import { brainWrite } from './brain.mjs';
import { isMainTopic } from './comms.mjs';

// The maintainer's thread is no workflow setting: the mail server names it (instance.json maintainer.thread). The issue
// repo is the default below; `policy.maintainer.repo` of the brain overrides it (a fork), null turns issues off.
export const MAINTAINER = { repo: 'https://github.com/gavalierm/agentic-flow-public.git' };

export function maintainerOf(policy = {}) {
  const m = policy && typeof policy.maintainer === 'object' && policy.maintainer ? policy.maintainer : {};
  return { repo: m.repo === undefined ? MAINTAINER.repo : m.repo };
}

export function repoSlug(url) {
  const m = /github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(String(url || ''));
  return m ? `${m[1]}/${m[2]}` : null;
}

/**
 * Names of people the brain knows (memory of type person or operator: name and aliases), for scrub. D-0009 (operator
 * 2026-11-11): flow-public#27 carried the first name of the instance's operator. A generic name ("operator") is no name.
 */
export function peopleNames(brainDir) {
  if (!brainDir) return [];
  let files = [];
  try { files = fs.readdirSync(dataPath(brainDir, 'memory')).filter((f) => f.endsWith('.md')); } catch { return []; }
  const names = new Set();
  for (const f of files) {
    let data;
    try { ({ data } = parseFrontmatter(fs.readFileSync(dataPath(brainDir, 'memory', f), 'utf8'))); } catch { continue; }
    if (!['person', 'operator'].includes(data.type)) continue;
    for (const n of [data.name, ...asList(data.aliases)]) {
      for (const w of String(n || '').split(/[\s,]+/)) if (/^\p{Lu}\p{L}{2,}$/u.test(w)) names.add(w);
    }
  }
  return [...names];
}

/** A name with its Slovak and Czech case endings ("Štepán", "Štepánovi"; "Hana", "Hany"). */
function nameRe(name) {
  const stem = name.length >= 4 && /[aeiouyáéíóúý]$/iu.test(name) ? name.slice(0, -1) : name;
  return new RegExp(`(?<!\\p{L})${escapeRe(stem)}\\p{L}*`, 'gu');
}

/**
 * Text for a public issue: machine paths, project and brain names, names of known people, addresses and secrets of this
 * instance removed. Client data in the wording (categories, figures) code cannot tell: the agent writes the report in
 * general terms (skill error, step 5, D-0009). Idempotent: the mail path scrubs the report and the issue path scrubs it
 * again (a project named `project` turned `<project>` into `<<project>>`), so placeholders already in the text stay.
 */
const PLACEHOLDERS = ['<project>', '<brain>', '<person>', '<email>', '<secret>', '<ip>'];
export function scrub(text, ctx = {}, env = process.env) {
  let s = String(text || '');
  PLACEHOLDERS.forEach((p, i) => { s = s.split(p).join(`\u0002${i}\u0002`); });
  const home = env.HOME || os.homedir();
  const swap = (from, to) => { if (from && from.length > 1) s = s.split(from).join(to); };
  // Paths first, as sentinels the name pass below cannot touch; longer brain path before the project it may contain.
  const [B, P] = ['\u0001B\u0001', '\u0001P\u0001'];
  for (const [dir, mark] of [[ctx.brainDir, B], [ctx.projectDir, P]].sort((a, b) => String(b[0] || '').length - String(a[0] || '').length)) {
    if (dir) { swap(toPosix(dir), mark); swap(dir, mark); }
  }
  if (home) { swap(toPosix(home), '~'); swap(home, '~'); }
  // Bare project and brain names, longest first (`shop-brain` before `shop`).
  const names = [ctx.projectDir, ctx.brainDir].filter(Boolean).map((d) => path.basename(d)).filter((n) => n.length > 3).sort((a, b) => b.length - a.length);
  for (const name of names) s = s.replace(new RegExp(`\\b${escapeRe(name)}\\b`, 'g'), '<project>');
  for (const name of peopleNames(ctx.brainDir).sort((a, b) => b.length - a.length)) s = s.replace(nameRe(name), '<person>');
  s = s.split(B).join('<brain>').split(P).join('<project>');
  s = s
    .replace(/\/home\/[\w.-]+|\/Users\/[\w.-]+|[A-Za-z]:\\Users\\[\w.-]+/g, '~')
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '<email>')
    .replace(/ghp_[A-Za-z0-9]{20,}|github[_]pat_\w+|gho_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_-]{20,}|xox[bap]-[\w-]+|AKIA[0-9A-Z]{16}/g, '<secret>')
    // A private IPv4 has four parts; three (a Windows release such as 10.0.x in the meta line, #24) is no address.
    .replace(/\b(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})\b/g, '<ip>');
  PLACEHOLDERS.forEach((p, i) => { s = s.split(`\u0002${i}\u0002`).join(p); });
  return s;
}

export function version() {
  try { return `v${JSON.parse(fs.readFileSync(path.join(PLUGIN_ROOT, 'package.json'), 'utf8')).version}`; } catch { return '?'; }
}

/**
 * Reporter environment for the audit of a report, one `meta: k=v ...` line (the maintainer's issue list reads it): workflow
 * version and channel, os with its version, arch, node, git, harness, shell, T3. No host, user or path (scrub rules).
 */
export function reportMeta(ctx = {}, env = process.env, { run = spawnSync, platform = process.platform } = {}) {
  const out = (cmd, args) => {
    try { const r = run(cmd, args, { encoding: 'utf8', timeout: 5000, env, windowsHide: true }); return r.status === 0 ? String(r.stdout || '').trim().split('\n')[0] : null; } catch { return null; }
  };
  let settings = null;
  try { settings = JSON.parse(fs.readFileSync(path.join(ctx.projectDir || '.', '.claude', 'settings.json'), 'utf8')); } catch { /* no claude settings */ }
  let osName = null;
  if (platform === 'linux') {
    try { osName = (fs.readFileSync('/etc/os-release', 'utf8').match(/^PRETTY_NAME="?([^"\n]+)"?$/m) || [])[1] || null; } catch { /* keep null */ }
  } else {
    try { osName = os.version(); } catch { /* keep null */ }
  }
  const harness = env.CLAUDECODE ? 'claude-code' : (env.CODEX_HOME || env.CODEX_SANDBOX || env.CODEX_THREAD_ID) ? 'codex' : null;
  const fields = {
    workflow: version(),
    channel: channelOf(settings),
    os: platform,
    os_name: osName,
    os_release: os.release(),
    arch: process.arch,
    node: process.version,
    git: (out('git', ['--version']) || '').replace(/^git version /, '') || null,
    harness,
    harness_version: harness === 'claude-code' ? (out('claude', ['--version']) || '').replace(/\s*\(Claude Code\)/, '') || null : null,
    shell: path.basename(env.SHELL || env.ComSpec || '') || null,
    t3: env.T3CODE_THREAD_ID ? 'yes' : 'no',
  };
  return `meta: ${Object.entries(fields).filter(([, v]) => v).map(([k, v]) => `${k}=${String(v).trim().replace(/\s+/g, '_')}`).join(' ')}`;
}

export function reportsFile(ctx) {
  return dataPath(ctx.brainDir || ctx.projectDir, 'local', 'error-reports.json');
}
export function readReports(ctx) {
  try { return JSON.parse(fs.readFileSync(reportsFile(ctx), 'utf8')) || {}; } catch { return {}; }
}
// Every thread of the brain writes this one file: read, change and write under a lock, in one piece (writeJson). Two
// reports at the same moment lost one record, and its --from then said "send it again": a second report (audit 2026-11-22).
function writeReport(ctx, id, rec) {
  try {
    withLock(`${reportsFile(ctx)}.lock`, { waitMs: 3000, staleMs: 30000 }, () => {
      const all = readReports(ctx);
      all[id] = { ...(all[id] || {}), ...rec };
      writeJson(reportsFile(ctx), all);
    });
  } catch { /* the record only helps the late fallback */ }
}

/**
 * Key of a report (3b, D-0022): `report-<fp>`, fp = first 8 hex of sha256(lower-case scrubbed title | workflow version),
 * the supersede key of its mail. No client data; a release with the fix starts a new key.
 */
export function reportTopic(title, ctx = {}, env = process.env, ver = version()) {
  const t = scrub(String(title || ''), ctx, env).trim().toLowerCase();
  return `report-${crypto.createHash('sha256').update(`${t}|${ver}`).digest('hex').slice(0, 8)}`;
}

// A skill that works around an error of the workflow lives until the release with the fix (operator 2026-12-01: two
// such skills of one brain stayed after the fix, one was loaded 12 times in 20 days). No age and no count decides: the
// report names its skill (error.mjs report --skill), the maintainer ships the key of the fixed report as the file
// policy/fixed/<key>, and session start names the skill. An edit of the skill after the fix arrived ends the line
// (file times, no state). The cost (P-079): one read of local/error-reports.json per session start.
export const FIXED_DIR = path.join(PLUGIN_ROOT, 'policy', 'fixed');
const REPORT_KEY_RE = /^report-[0-9a-f]{8}$/;
export const skillFile = (brainDir, name) => dataPath(brainDir, 'skills', 'agentic', name, 'SKILL.md');

/** Lines for session start: skills of this brain whose reported workflow error the installed workflow fixed. */
export function fixedWorkarounds(ctx, fixedDir = FIXED_DIR) {
  const lines = [];
  const seen = new Set();
  for (const rec of Object.values(readReports(ctx))) {
    if (!rec?.skill || !REPORT_KEY_RE.test(String(rec.key)) || seen.has(rec.skill)) continue;
    let fixedAt; let skillAt;
    try { fixedAt = fs.statSync(path.join(fixedDir, rec.key)).mtimeMs; skillAt = fs.statSync(skillFile(ctx.brainDir, rec.skill)).mtimeMs; } catch { continue; }
    if (skillAt > fixedAt) continue;
    seen.add(rec.skill);
    lines.push(`workaround: skill ${rec.skill} works around a workflow error that workflow ${version()} fixed (${rec.key}: ${rec.title}); the workflow does that step itself now: remove the skill (save.mjs skill ${rec.skill} --remove --reason "fixed in ${version()}") or, when it holds more than the workaround, cut the workaround out (save.mjs skill ${rec.skill} --content "<whole body>" --replace --origin routine), after the current unit of work (P-003)`);
  }
  return lines;
}

/**
 * Mail of a report to the maintainer's T3 thread (comms send --maintainer: the server names the thread); delivered =
 * accepted pending (not queued in the outbox). `key` supersedes an unpicked copy of the same report. A server that names
 * no maintainer thread (404) or does not know the address (an older server, 400) is no delivery: the caller files an issue.
 */
// A report that does not reach the mail now goes another way (to the maintainer, an issue). Queued in the outbox, it
// arrived a second time at the next flush (audit 2026-11-22): the send is not queued (--no-queue, mail 2.0.37; an older
// client queues as before and the caller reads `queued`).
const notQueued = (ctx) => (mailClientHas(ctx, MAIL_ONCE_VERSION) ? ['--no-queue'] : []);

export function mailReport(ctx, text, { key = null, thread = null } = {}) {
  const s = commsSettings(ctx);
  if (!s.enabled) return { ok: false, why: `mail not configured (${s.reason || 'off'})` };
  const res = runClient(ctx, ['send', '--maintainer', ...(thread ? ['--to-thread', thread] : []), '--text', '-', '--level', 'assist', ...(key ? ['--supersede-key', key] : []), ...notQueued(ctx)], { input: text });
  if (!res.ok) return { ok: false, why: res.unavailable ? 'mail unavailable (not queued)' : `no maintainer thread on this mail server (${res.error || 'failed'})` };
  const d = res.data || {};
  // A brain without its mail key queues everything (agentic-flow-public#62: a domain brain attached without project.mjs mail).
  if (d.queued) return { ok: false, why: `mail unavailable (queued in the outbox)${s.configFile ? '' : `; this brain has no mail key (<brain>/${LAYOUT.local}/comms.json): project.mjs mail <project dir>`}`, queued: d.id || null };
  if (d.status !== 'pending' || !d.id) return { ok: false, why: `maintainer thread not reached (message ${d.status || '?'})` };
  return { ok: true, id: d.id, expires_at: d.expires_at || null, to: `thread ${d.to_thread || 'maintainer'}` };
}

const issueNumber = (url) => Number((/\/issues\/(\d+)/.exec(url) || [])[1]) || null;

/**
 * Issue in the maintainer repo (policy maintainer repo) with this machine's GitHub access: token file, else the gh CLI.
 * Title and body scrubbed (D-0009); the footer names why mail did not reach the maintainer thread
 * (agentic-flow-public#62).
 */
export async function issueReport(ctx, title, body, maintainer = maintainerOf(ctx.policy), env = process.env, why = []) {
  const slug = repoSlug(maintainer.repo);
  if (!slug) return { ok: false, why: 'no maintainer repo configured' };
  const t = scrub(title, ctx, env).slice(0, 120);
  const reason = why.length ? scrub(why.join('; '), ctx, env) : 'the maintainer thread was not reachable';
  const b = `${scrub(body, ctx, env)}\n\n---\nreported by error.mjs report (maintainer thread not reached: ${reason})`;
  const tokenFile = env.WORKFLOW_GITHUB_TOKEN_FILE || DEFAULT_TOKEN_FILE;
  let token = null;
  try { token = fs.readFileSync(tokenFile, 'utf8').trim() || null; } catch { /* try gh */ }
  if (token) {
    try {
      const r = await gh(env.WORKFLOW_GITHUB_API || DEFAULT_API_URL, token, 'POST', `/repos/${slug}/issues`, { title: t, body: b });
      if (r.status === 201 && r.json.html_url) return { ok: true, url: r.json.html_url, slug, number: r.json.number || issueNumber(r.json.html_url), id: r.json.id || null, login: r.json.user?.login || null };
      return { ok: false, why: `GitHub issue in ${slug} failed (HTTP ${r.status})` };
    } catch (err) { return { ok: false, why: `GitHub issue in ${slug} failed (${err.message})` }; }
  }
  const cli = spawnSync(env.WORKFLOW_GH_CLI || 'gh', ['issue', 'create', '-R', slug, '--title', t, '--body-file', '-'], { windowsHide: true, input: b, encoding: 'utf8', timeout: 30000, env });
  const url = /https:\/\/\S+\/issues\/\d+/.exec(cli.stdout || '');
  if (cli.status === 0 && url) return { ok: true, url: url[0], slug, number: issueNumber(url[0]), id: null, login: null };
  return { ok: false, why: cli.error ? `no GitHub access (no ${toPosix(tokenFile).replace(env.HOME || os.homedir(), '~')}, no gh)` : `gh issue create in ${slug} failed: ${(cli.stderr || '').trim().split('\n')[0]}` };
}

/**
 * Mail of a report straight to the topic whose thread did the work (`--to`, report-3fdc7bf3: a report about a data
 * migration went to a new report topic and an issue while its thread was reachable by mail). Delivered = accepted pending
 * in a registered topic; anything else (no such topic here, held, queued) is not delivered and the report goes on to the
 * maintainer. A held copy leaves a notice the caller withdraws.
 */
export function mailTopicReport(ctx, text, to) {
  const s = commsSettings(ctx);
  if (!s.enabled) return { ok: false, why: `mail not configured (${s.reason || 'off'})` };
  const addr = parseAddress(to, s.project);
  if (!addr || addr.persona) return { ok: false, why: `bad topic address ${to} (use [<brain>[@<machine>]:]<project>/<topic> or [<project>/]<topic>)` };
  // Mail model 3: a brain-qualified address (developed_in of a shared skill) goes as the client's --to; a bare one is
  // resolved by the mail (own brain first, else the one brain that has the topic open).
  const res = runClient(ctx, ['send', '--text', '-', '--level', 'assist', ...addressArgs(addr), ...notQueued(ctx)], { input: text });
  if (!res.ok) return { ok: false, why: ambiguousLine(res) || `mail to ${to} ${res.error || 'failed'}` };
  const d = res.data || {};
  if (d.queued) return { ok: false, why: `mail to ${to} unavailable (queued in the outbox)`, queued: d.id || null };
  if (d.status !== 'pending' || !d.id) return { ok: false, why: `topic ${formatAddress(addr)} not reachable by mail (message ${d.status || '?'})`, notice: d.status === 'held' ? d.notice_id || null : null };
  return { ok: true, id: d.id, expires_at: d.expires_at || null, to: `${formatAddress(addr)}${d.resolved ? ` (${d.resolved})` : ''}` };
}

/** The heading of the operator's tasks in the handover (spec 7.4, 7.5; the section B2 adds to save handover). */
export const OPERATOR_TASKS = 'Úlohy pre operátora';

/** The line that gives the agent the operator task: its text and the step that records it in the handover. */
function taskLine(ctx, item) {
  const topic = heldWork(ctx);
  return `task for the operator (${OPERATOR_TASKS}): ${item}; record it: save.mjs handover ${topic || '<topic>'} --tasks "${item.replace(/"/g, "'")}"`;
}

/** The work topic this thread holds (a draft goes into its folder), else null. */
function heldWork(ctx) {
  if (!ctx.brainDir || !ctx.thread) return null;
  try { return heldTopics(ctx.brainDir, ctx.thread).find((t) => !isMainTopic(t))?.id || null; } catch { return null; }
}

/**
 * Spec 7.5: mail cannot be sent, so the report is kept as a draft in the folder of the held topic (topics/<id>/, in git,
 * written by the brain writer); a thread without a work topic keeps it in its work dir. Returns the path to name.
 */
function draft(ctx, title, body, why) {
  const name = `error-report-${new Date().toISOString().replace(/[:.]/g, '-').toLowerCase()}.md`; // P-049: lowercase
  const content = `# ${title}\n\n${body}\n\nnot sent: ${why.join('; ')}\n`;
  const topic = heldWork(ctx);
  if (topic) {
    const rel = dataRel(ctx.brainDir, 'topics', topic, name);
    try {
      brainWrite(ctx, { internal: true, ops: [{ path: rel, content }], message: `error report draft in topic ${topic} (mail unavailable)` });
      return toPosix(path.join(ctx.brainDir, rel));
    } catch (err) { why.push(`draft not written into topic ${topic} (${err.message.split('\n')[0]}), kept in the work dir`); }
  }
  const file = path.join(workDir(ctx), name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return toPosix(file);
}

/** The issue fallback, its watch and the line for the agent; null when no issue could be created (`why` gets the reason). */
async function issueLine(ctx, title, text, m, env, why, fromId) {
  const issue = await issueReport(ctx, title, text, m, env, why);
  if (!issue.ok) { why.push(issue.why); return null; }
  if (fromId) writeReport(ctx, fromId, { issue: issue.url });
  // The reporter watches its own issue (3c.1): the wake job issue-watch rings this topic on the maintainer's answer.
  let watched = '';
  try { if (recordIssue(ctx, issue, env)) watched = `; watched: the answer rings this topic, then error.mjs confirm|reopen ${issue.url} --text "..."`; } catch { /* reported anyway; only the watch is missing */ }
  return `reported: issue ${issue.url} (${why.join('; ')}); tell the operator the link (P-003)${watched}`;
}

/**
 * One report, sent once (spec 7.4): mail (to the thread that did the work with `to`, else to the maintainer's T3 thread
 * the mail server names), else an issue in the public workflow repo, else a draft and an operator task. Returns the line for the
 * agent; `reported` only after delivery or a created issue. `fromId`: a mailed report that got no reply or bounced
 * (no-reply / undelivered bell): the thread is gone or did not take it, so the report goes to an issue, never mailed again.
 * `thread`: the maintainer thread the operator named (operator 2026-12-10: a report for the board went to the mail's
 * maintainer thread, not to the maintainer thread that worked on the board); the mail rings it on the maintainer machine.
 */
export async function report(ctx, { text, title, fromId, to, skill, thread } = {}, env = process.env) {
  const m = maintainerOf(ctx.policy);
  const why = [];
  if (fromId) {
    const rec = readReports(ctx)[fromId];
    if (!rec) return { reported: false, line: `no error report ${fromId} recorded on this machine; send it again: error.mjs report --title "..." --text "..." (P-003)` };
    if (rec.issue) return { reported: true, line: `error report ${fromId} already reported: ${rec.issue}; nothing more to do (P-003)` };
    writeReport(ctx, fromId, { not_picked: new Date().toISOString() });
    why.push(`mail ${fromId} -> ${rec.to} not picked up (the thread does not exist or did not take it)`);
    const line = await issueLine(ctx, rec.title, rec.text, m, env, why, fromId);
    if (line) return { reported: true, line };
    return { reported: false, line: `error report ${fromId} not picked up and no issue (${why.join('; ')}); it is never mailed again (spec 7.4). ${taskLine(ctx, `hlásenie chyby workflow nebolo prevzaté ani založené ako issue: ${rec.title} (${fromId} -> ${rec.to})`)} (P-003)` };
  }
  // The environment travels with the text: the mail, the issue and the draft carry it. D-0009 holds for mail too: the
  // maintainer's thread and the record get the text an issue would.
  title = scrub(String(title || ''), ctx, env).trim();
  text = scrub(`${String(text || '').trimEnd()}\n\n${reportMeta(ctx, env)}`, ctx, env);
  // The key travels in the text: the maintainer ships it as policy/fixed/<key> with the fix (fixedWorkarounds).
  const key = reportTopic(title, ctx, env);
  const workaround = skill ? { key, skill } : {};
  if (to) {
    // The thread that did the work hears it first; the maintainer only when it is not reachable.
    const direct = mailTopicReport(ctx, `title: ${title}\n\n${text}`, to);
    if (direct.ok) {
      writeReport(ctx, direct.id, { text, title, at: new Date().toISOString(), to: direct.to });
      return { reported: true, line: `reported: mail ${direct.id} -> ${direct.to} (the thread that did the work); sent once: without pickup by ${direct.expires_at || 'the deadline'} the bell says no reply / undelivered, then error.mjs report --from ${direct.id} files it as an issue (P-003)` };
    }
    why.push(direct.why);
    if (direct.notice) runClient(ctx, ['decide', '--notice', direct.notice, '--decision', 'discard']);
  }
  // The key names the brain, not the project or topic that reports (operator 2026-11-18: the maintainer took a report of
  // one project's topic for another project): the mail to the maintainer names them (private mail; the issue does not).
  let fromLine = '';
  try { const p = commsSettings(ctx).project; const t = ctx.brainDir && ctx.thread ? heldTopics(ctx.brainDir, ctx.thread).find((x) => !isMainTopic(x))?.id : null; if (p) fromLine = `from: ${p}${t ? `/${t}` : ''}\n`; } catch { fromLine = ''; }
  text = `${text}\nkey: ${key}`;
  let mail = mailReport(ctx, `title: ${title}\n${fromLine}\n${text}`, { key, thread });
  if (!mail.ok && thread && !mail.queued) {
    // A mail client or server older than the named thread (agentic-comms 2.0.43) refuses it: the maintainer thread of the
    // mail server gets the report with the thread the operator named, and passes it on.
    why.push(`thread ${thread}: ${mail.why}`);
    mail = mailReport(ctx, `title: ${title}\nfor thread: ${thread} (the operator named it)\n${fromLine}\n${text}`, { key });
  }
  if (mail.ok) {
    markMaintainerMail(null, env);
    writeReport(ctx, mail.id, { text, title, at: new Date().toISOString(), to: mail.to, ...workaround });
    const pre = why.length ? `${why.join('; ')}; ` : '';
    return { reported: true, line: `${pre}reported: mail ${mail.id} -> ${mail.to} (the maintainer thread); sent once: without pickup by ${mail.expires_at || 'the deadline'} the bell says no reply / undelivered, then error.mjs report --from ${mail.id} files it as an issue (P-003)` };
  }
  why.push(mail.why);
  const line = await issueLine(ctx, title, text, m, env, why, null);
  if (line && skill) writeReport(ctx, key, { title, at: new Date().toISOString(), to: 'issue', ...workaround });
  // Operator 2026-11-18: the issue is a fallback, not the channel; an agent that took it quietly left the broken mail
  // unfixed. The machine keeps the mark (session start says it until a report is mailed again) and the line asks for it.
  markMaintainerMail(mail.why, env);
  if (line) return { reported: true, line: `${line}. The mail to the maintainer does not work (${mail.why}): say it to the operator in this reply; ${taskLine(ctx, `pošta k správcovi workflow nefunguje (${mail.why}): nastav poštu stroja, ${MAIL_FIX(mail.why)}`)}` };
  const file = draft(ctx, title, text, why);
  const item = `hlásenie chyby workflow sa nedalo odoslať ani založiť ako issue (${title}): koncept ${file}`;
  return { reported: false, line: `not reported: ${why.join('; ')}. ${taskLine(ctx, item)}; do not write "reported" (spec 7.5, P-019)` };
}
