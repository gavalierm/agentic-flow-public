// Shared helpers: filesystem, JSON, git process execution. No harness dependency (P-017, P-034).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * What an agent does with a conflict in content (operator 2026-12-09: "the agent settles it, why ask the operator how to
 * settle a conflict"). One text for every place that reports one (brain sync, own clone, merge of a topic, outputs).
 */
export const SETTLE_CONFLICT = 'settle it yourself, with no question to the operator: read both versions, keep what is right, else the newer one (P-040)';
/** Folder of the machine files of the workflow (projects root, pins, mail of the machine, timer and watch indexes). */
export const machineConfigDir = (env = process.env) => path.join(env.HOME || os.homedir(), '.config', 'agentic-flow');
/** The configuration file of the installation; WORKFLOW_INSTALL_CONFIG replaces it (tests never read the real one). */
export const installConfigFile = (env = process.env) => env.WORKFLOW_INSTALL_CONFIG || path.join(machineConfigDir(env), 'config.json');
/** Folder of machine files the workflow can make again (the browser driver of scripts/browser.mjs); not in git, not config. */
export function machineCacheDir(env = process.env, platform = process.platform) {
  const home = env.HOME || os.homedir();
  if (platform === 'win32') return path.join(env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'agentic-flow');
  return path.join(env.XDG_CACHE_HOME || path.join(home, '.cache'), 'agentic-flow');
}

// A closed pipe (e.g. `| head`) must not crash a script.
process.stdout.on('error', (err) => { if (err.code === 'EPIPE') process.exit(0); });

/** A text as a literal inside a RegExp. The one copy: the same line stood in 18 places of 13 files (2026-11-28); the migrations keep theirs. */
export const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Lower case without diacritics: the text the word patterns of the hooks are written for. */
export const plainText = (s) => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/** A text without its links: an address holds words nobody said. */
export const withoutUrls = (s) => String(s ?? '').replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, ' ');

export function readJson(file, fallback = undefined) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (fallback !== undefined && (err.code === 'ENOENT' || err instanceof SyntaxError)) return fallback;
    throw err;
  }
}

/**
 * Atomic: the JSON goes to a temporary file and a rename puts it in place, so a reader never meets a truncated file.
 * The hooks of one thread run at the same time (parallel tool calls; every call of a Code Mode script): a hook that read
 * the thread state while another one wrote it got `{}` from readJson and wrote that back, which reset the whole state
 * (own_edits, refusals, wakers; reproduced 2026-11-21). The new file keeps the permission bits of the one it replaces.
 * Two writers that read the same state still lose one update: that needs a lock around read and write, not this.
 */
export function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const text = JSON.stringify(data, null, 2) + '\n';
  let old = null;
  try { old = fs.lstatSync(file); } catch { /* a new file */ }
  // A link stays a link: the write goes through it to its target, a rename would put a file in its place.
  if (old?.isSymbolicLink()) return fs.writeFileSync(file, text);
  const tmp = `${file}.${process.pid}.tmp`;
  // The copy beside the file must be complete before anything touches the file: a full disk (or a size limit) that
  // refused the copy went on to the direct write, which cut the file to nothing first and left the thread state as
  // invalid JSON (audit 2026-11-22). Now it fails and the file stays as it was.
  try {
    fs.writeFileSync(tmp, text);
    if (old) fs.chmodSync(tmp, old.mode & 0o777);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
  try {
    fs.renameSync(tmp, file);
  } catch {
    // The system refused the rename (Windows: the target is open elsewhere): the direct write, as before.
    fs.rmSync(tmp, { force: true });
    fs.writeFileSync(file, text);
  }
}

export function readText(file, fallback = null) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw err;
  }
}

export function writeText(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

export function exists(file) {
  return fs.existsSync(file);
}

export function listFiles(dir, filter = () => true, { recursive = true } = {}) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (recursive) out.push(...listFiles(full, filter, { recursive }));
    } else if (filter(full)) {
      out.push(full);
    }
  }
  return out.sort();
}

/** Convert an OS path into a '/'-separated relative path. */
export function toPosix(p) {
  return p.split(path.sep).join('/');
}

/** A path for a reader: the home folder as `~`. */
export const shortPath = (p, env = process.env) => toPosix(p).replace(toPosix(env.HOME || os.homedir()), '~');

/**
 * A Markdown link to a file or a folder, with its line. A path with a space or a bracket stands in <…>: bare it is no link
 * (CommonMark), and T3 showed the raw text on a machine whose projects are in "D:/Claude projekty" (operator 2026-12-19).
 */
export const LINK_NEEDS_BRACKETS = /[\s()<>]/;
export function fileLink(name, file, line = 0) {
  const at = `${toPosix(file)}${line ? `:${line}` : ''}`;
  return `[${name}](${LINK_NEEDS_BRACKETS.test(at) ? `<${at.replace(/[<>]/g, encodeURIComponent)}>` : at})`;
}

export function relPosix(from, to) {
  return toPosix(path.relative(from, to));
}

/** `child` is `parent` or lies under it, by the path alone (no realpath: cheap for many pairs). */
export function lexicallyInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/** Real path of p: realpath of its nearest existing ancestor plus the missing tail (a file about to be written). */
export function realPathLoose(p) {
  let cur = path.resolve(p);
  const tail = [];
  for (;;) {
    try { return path.join(fs.realpathSync(cur), ...tail); } catch { /* missing: go up */ }
    const up = path.dirname(cur);
    if (up === cur) return path.resolve(p);
    tail.unshift(path.basename(cur));
    cur = up;
  }
}

/**
 * True when child lies in parent. Lexically first; on a miss, compared by real paths, so a symlinked folder
 * (~/agentic/alice -> Alice after the domain rename) and its target are the same place: a session started on the old
 * path had a write to <Alice>/agent-alice/scratch denied as a brain write (brain matched, scratch on the old path did not).
 */
export function isInside(parent, child) {
  const p = path.resolve(parent);
  const c = path.resolve(child);
  if (lexicallyInside(p, c)) return true;
  return lexicallyInside(realPathLoose(p), realPathLoose(c));
}

export function today() {
  return new Date().toISOString().slice(0, 10);
}

export function nowIso() {
  return new Date().toISOString();
}

/** Markdown link that opens a T3 thread (the form of the mail bell's link), or null when `thread` is no thread id. */
export function threadLink(label, thread) {
  return /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/.test(String(thread ?? '')) ? `[${label}](t3-thread://v1/${thread})` : null;
}

/** The sentence a thread that only handed a request over gives its operator (operator 2026-11-30); `link` from threadLink. */
export const passedLine = (link) => `tell the operator: "Tvoja úloha beží vo vlákne ${link}, ďalej komunikuj priamo tam." The request is that thread's now, with all it needs (research, a rule or persona change): do not work on it here, wait for it, watch it or pass its result on; end the turn with that sentence unless the operator asked for more here (operator 2026-11-30; P-079, Alice 2026-12-22: 130 s of work after the start)`;

/**
 * A time for a human (agent text the operator reads): the machine's local time with its zone, "2026-11-14 00:30 CET".
 * Stored data (state JSON, mail, logs) stays ISO UTC; only text changes. Takes an ISO string, ms or Date; anything
 * unparsable comes back as given. `timeZone` overrides the process zone (tests).
 */
export function localTime(value, { timeZone } = {}) {
  if (value === null || value === undefined || value === '') return value;
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short',
  }).formatToParts(d).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute} ${parts.timeZoneName}`;
}

/**
 * Paths as they are, never quoted: under core.quotepath (git's default) a name with diacritics comes as
 * "Detsk\303\251 …" and every caller that reads paths took it literally (doma-pc 2026-11-16: project.mjs inventory, ENOENT).
 */
export const GIT_NO_QUOTE = Object.freeze(['-c', 'core.quotepath=false']);

/** Run git synchronously. Returns { status, stdout, stderr, ok }. Paths in the output are never quoted (GIT_NO_QUOTE). */
// P-079 (speed): one brain write ran 49 git commands, ~8 ms each; the same queries came 5-6 times (remote get-url,
// rev-parse of HEAD's branch, top level, git dir). Their answers stay the same while this process changes nothing of the
// repo: kept per cwd until a command that can change them (checkout, remote, commit, config ...) runs through here.
const GIT_STABLE = [['remote', 'get-url'], ['rev-parse', '--show-toplevel'], ['rev-parse', '--git-dir'], ['rev-parse', '--git-common-dir'], ['rev-parse', '--path-format=absolute', '--git-common-dir'], ['rev-parse', '--abbrev-ref', 'HEAD']];
const GIT_CHANGES = new Set(['remote', 'checkout', 'switch', 'init', 'clone', 'worktree', 'commit', 'branch', 'symbolic-ref', 'config', 'merge', 'rebase', 'reset', 'pull', 'stash']);
const gitMemo = new Map();
const stableQuery = (args) => GIT_STABLE.some((q) => (q[0] === 'remote' ? args.length === 3 : args.length === q.length) && q.every((a, i) => args[i] === a));

// The git hook of the repo a command runs: its time is part of the command (a timeout above names it, report-b06e5017).
const GIT_HOOKED = { commit: 'pre-commit', push: 'pre-push', merge: 'pre-merge-commit' };

export function git(args, { cwd, env, input, maxBuffer } = {}) {
  const memo = !env && input === undefined && stableQuery(args) ? `${path.resolve(cwd || process.cwd())}\0${args.join('\0')}` : null;
  if (memo && gitMemo.has(memo)) return { ...gitMemo.get(memo) };
  if (GIT_CHANGES.has(args[0])) gitMemo.clear();
  const run = () => spawnSync('git', [...GIT_NO_QUOTE, ...args], {
    windowsHide: true,
    cwd,
    env: { ...process.env, ...env, GIT_TERMINAL_PROMPT: '0' },
    encoding: 'utf8',
    input,
    ...(maxBuffer ? { maxBuffer } : {}),
    // In a hook (hooks/run.mjs): git ends before the harness kills the hook; git removes its lock files when it is ended.
    timeout: globalThis.workflowHookDeadline ? Math.max(1000, globalThis.workflowHookDeadline - Date.now()) : undefined,
  });
  // Another git holds the index for a moment (P-040 item 4): the call did nothing, so it runs again, about 1 s in all.
  let res = run();
  for (let i = 0; i < 5 && res.status !== 0 && /index\.lock/.test(res.stderr || '') && !(globalThis.workflowHookDeadline - Date.now() < 2000); i++) {
    sleepSync(50 + Math.floor(Math.random() * 250));
    res = run();
  }
  const out = {
    status: res.status,
    stdout: (res.stdout || '').trim(),
    stderr: res.error?.code === 'ETIMEDOUT' ? `git ${args[0]} was stopped: the workflow hook ran out of its time${GIT_HOOKED[args[0]] ? ` (the ${GIT_HOOKED[args[0]]} hook of the repo runs inside git ${args[0]})` : ''}` : (res.stderr || '').trim(),
    ok: res.status === 0,
    error: res.error,
  };
  if (memo && out.ok) gitMemo.set(memo, out);
  return out;
}

/**
 * Removes the files under a path and the folders that let go; never throws, returns the files left. Windows refuses a
 * file or a folder a program holds (a shell stands in it, a viewer shows it); a folder that stays without a file is
 * nothing to git and nothing to the workflow, so the removal is complete when this returns 0.
 */
export function removeTree(abs) {
  try { fs.rmSync(abs, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }); return 0; } catch { /* file by file below */ }
  let st;
  try { st = fs.lstatSync(abs); } catch { return 0; }
  if (!st.isDirectory()) return 1;
  let left = 0;
  let names = [];
  try { names = fs.readdirSync(abs); } catch { return 1; }
  for (const e of names) left += removeTree(path.join(abs, e));
  if (!left) { try { fs.rmdirSync(abs); } catch { /* held open: an empty folder stays */ } }
  return left;
}

/** removeTree that leaves the files of `keep` (absolute paths) and the folders that hold them. Returns the files held open. */
export function removeTreeExcept(abs, keep = []) {
  const inside = keep.filter((f) => lexicallyInside(abs, f));
  if (!inside.length) return removeTree(abs);
  if (inside.includes(abs)) return 0;
  let names = [];
  try { names = fs.readdirSync(abs); } catch { return 0; }
  return names.reduce((left, e) => left + removeTreeExcept(path.join(abs, e), inside), 0);
}

/** The file `rel` of `dir` holds only the start of the blob `ref`: git was writing it when it died. */
export function cutShort(dir, ref, rel) {
  try { return git(['cat-file', 'blob', ref], { cwd: dir }).stdout.startsWith(fs.readFileSync(path.join(dir, rel), 'utf8').trimEnd()); } catch { return false; }
}

/**
 * Removes the lock files a killed git left in `dir` (index.lock, HEAD.lock, packed-refs.lock, a ref lock: git fails on
 * each of them for good, "Unable to create '….lock': File exists"). Only files older than staleMs: a git that runs holds
 * its lock for a moment, and a git child outlives its killed parent for that moment. `since`: files older than this
 * time are not the caller's (a person's commit with its editor open). `wait`: stay until every younger lock is gone or
 * old enough, at most staleMs (a write that went on at once failed on the young lock and left more behind). The caller
 * knows that the workflow's own process died in this repo (a note in .git, the lock of a dead holder, the own clone);
 * a checkout without such a sign is not touched. Returns the names removed.
 */
export function dropStaleGitLocks(dir, { staleMs = 60000, since = 0, wait = false } = {}) {
  const gitDir = path.join(dir, '.git');
  const gone = [];
  const files = [];
  const list = (folder, deep) => {
    let entries = [];
    try { entries = fs.readdirSync(folder, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.isDirectory()) { if (deep) list(path.join(folder, e.name), true); } else if (e.isFile() && e.name.endsWith('.lock')) files.push(path.join(folder, e.name));
    }
  };
  for (;;) {
    files.length = 0;
    list(gitDir, false);
    list(path.join(gitDir, 'refs'), true);
    let young = 0;
    for (const abs of files) {
      try {
        const ms = fs.statSync(abs).mtimeMs;
        if (ms < since) continue;
        if (Date.now() - ms <= staleMs) { young += 1; continue; }
        fs.rmSync(abs, { force: true });
        gone.push(toPosix(path.relative(gitDir, abs)));
      } catch { /* held or gone meanwhile */ }
    }
    if (!wait || !young) return gone;
    Atomics.wait(lockSleeper, 0, 0, 200);
  }
}
const lockSleeper = new Int32Array(new SharedArrayBuffer(4));

/**
 * The way out for a git call that failed on a lock file, or '' for another failure: git only says "File exists", and
 * the step and its repeat failed with it for good.
 */
export function gitLockHint(stderr) {
  const file = /Unable to create '([^']+\.lock)'/.exec(String(stderr || ''))?.[1];
  if (!file) return '';
  let age = null;
  try { age = Date.now() - fs.statSync(file).mtimeMs; } catch { return '; the git lock is gone now: run the step again'; }
  return age > 60000
    ? `; the lock ${toPosix(file)} is ${Math.round(age / 60000)} min old: a git that was killed left it. When no git runs in that repo, remove the file and run the step again`
    : '; another git command runs in that repo, or one was killed a moment ago: run the step again in a minute';
}

// Remote failures that pass on a later try: flaky ssh auth or network, and "cannot lock ref … is at A but expected B",
// where another git of the machine moved the same remote ref during this fetch (two threads at once; done --topic left the
// topic open on it, report-21a57cfb, 2026-12-07). Retried with a short wait.
const TRANSIENT_REMOTE = /cannot lock ref|Permission denied \(publickey\)|Could not read from remote|Connection (reset|closed|refused|timed out)|kex_exchange_identification|ssh_exchange_identification|Could not resolve host|Operation timed out|early EOF|remote end hung up/i;

export function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * One ssh connection for the fetches and pushes of the workflow (report-f9d14bac, 2026-12-07: of the 1.5 s of every fetch
 * and push 1.4 s was the new ssh connection; over an open one they take 0.6 s). OpenSSH keeps the first connection open
 * SSH_SHARE_S after its last use and the next git command of this user goes over it. Returns the env for git, or null
 * where the connection is not the workflow's to share: Windows (no shared connection in its OpenSSH), an ssh command the
 * machine or the repo chose itself (GIT_SSH, GIT_SSH_COMMAND, core.sshCommand: it may carry another key), no private
 * folder for the socket. The socket name holds the host as the remote names it (%n): two names of one server with two
 * keys in the ssh config never share a connection.
 */
const SSH_SHARE_S = 30;
export function sshShareEnv({ cwd, env } = {}) {
  const set = { ...process.env, ...env };
  if (process.platform === 'win32' || set.GIT_SSH || set.GIT_SSH_COMMAND || set.WORKFLOW_SSH_SHARE === 'off') return null;
  if (git(['config', '--get', 'core.sshCommand'], { cwd }).stdout) return null;
  const dir = [set.XDG_RUNTIME_DIR, path.join(os.homedir(), '.ssh')].find((d) => { try { return !!d && fs.statSync(d).isDirectory() && (fs.statSync(d).mode & 0o077) === 0; } catch { return false; } });
  if (!dir) return null;
  // A dead network ends the open connection in 10 s (2 x 5 s), so a later command does not wait on it.
  return { GIT_SSH_COMMAND: `ssh -o ControlMaster=auto -o ControlPath='${path.join(dir, 'wf-%C-%n').replace(/'/g, `'\\''`)}' -o ControlPersist=${SSH_SHARE_S} -o ServerAliveInterval=5 -o ServerAliveCountMax=2` };
}

/** Origin refused the push because it holds commits this clone lacks: no failure of the connection. */
export const PUSH_REFUSED = /rejected|fetch first|non-fast-forward|failed to push/;

/** git fetch/push over the shared ssh connection: retries transient remote failures (ssh auth, network) after short waits. */
export function gitRemote(args, opts = {}, waits = [500, 1500, 3000]) {
  const share = sshShareEnv(opts);
  let res = git(args, share ? { ...opts, env: { ...opts.env, ...share } } : opts);
  // A failure over the shared connection (a socket path too long, an old ssh, a connection that died) is tried at once on a
  // connection of its own; the waits below are for the remote.
  if (share && !res.ok && !PUSH_REFUSED.test(res.stderr)) res = git(args, opts);
  for (const wait of waits) {
    if (res.ok || !TRANSIENT_REMOTE.test(res.stderr)) return res;
    sleepSync(wait);
    res = git(args, opts);
  }
  return res;
}

/**
 * The first try of a `git push` as a promise of the result of git() (own-clone.mjs: the push of the results of a topic runs
 * beside the push of the brain). It never rejects. A failure that is no refusal of origin is tried again by gitRemote
 * (the shared connection, the waits), so the caller reads one result as from gitRemote. `retry: false` gives the result of
 * the first try as it is (the fetch of a session start, which must not wait on the network).
 */
export function gitRemoteStart(args, opts = {}, { retry = true } = {}) {
  const share = sshShareEnv(opts);
  return new Promise((resolve) => {
    const child = spawn('git', [...GIT_NO_QUOTE, ...args], {
      windowsHide: true,
      cwd: opts.cwd,
      env: { ...process.env, ...opts.env, ...share, GIT_TERMINAL_PROMPT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: globalThis.workflowHookDeadline ? Math.max(1000, globalThis.workflowHookDeadline - Date.now()) : undefined,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    let ended = false;
    const end = (status, error) => {
      if (ended) return;
      ended = true;
      const res = { status, stdout: stdout.trim(), stderr: stderr.trim() || String(error?.message || ''), ok: status === 0, error };
      resolve(res.ok || !retry || PUSH_REFUSED.test(res.stderr) ? res : gitRemote(args, opts));
    };
    child.on('error', (error) => end(null, error));
    child.on('close', (status) => end(status));
  });
}

/** Short ssh diagnosis for an auth failure: what the agent can check, not only "unpushed". */
export function remoteDiagnosis(stderr, env = process.env) {
  if (!/publickey|Could not read from remote/i.test(String(stderr || ''))) return '';
  const home = env.HOME;
  const sshDir = home ? path.join(home, '.ssh') : null;
  const config = !!sshDir && fs.existsSync(path.join(sshDir, 'config'));
  let keys = 0;
  try { keys = fs.readdirSync(sshDir).filter((f) => /^id_/.test(f) && !f.endsWith('.pub')).length; } catch { /* no ssh dir */ }
  return `ssh: HOME ${home ? 'set' : 'unset'}, ssh config ${config ? 'present' : 'missing'}, default keys ${keys}, agent socket ${env.SSH_AUTH_SOCK ? 'set' : 'unset'}; failed after retries, check with ssh -vT <remote host>`;
}

export function gitToplevel(dir) {
  const res = git(['rev-parse', '--show-toplevel'], { cwd: dir });
  return res.ok ? path.resolve(res.stdout) : null;
}

export function shortSha(dir) {
  const res = git(['rev-parse', '--short', 'HEAD'], { cwd: dir });
  return res.ok ? res.stdout : 'unknown';
}

export function fail(message, code = 1) {
  process.stderr.write(message.endsWith('\n') ? message : message + '\n');
  process.exit(code);
}

/** Usage of a command: the comment header of its file (the lines after the shebang), without the comment marks. */
export function usageHeader(file) {
  const lines = fs.readFileSync(file, 'utf8').split('\n').slice(1);
  const end = lines.findIndex((l) => !l.startsWith('//'));
  return lines.slice(0, end < 0 ? lines.length : end).map((l) => l.replace(/^\/\/ ?/, ''));
}

/**
 * A call with --help or -h prints the usage and runs nothing. The option was ignored as unknown and the command wrote:
 * an empty handover (2026-11-12), a migration preview (2026-11-14), a memory record over a valid one (report-b733e1a4).
 * One place for every command, because each one parses its arguments here. With a subcommand, only its lines.
 */
function helpOnly(args) {
  const file = process.argv[1] || '';
  const base = path.basename(file);
  let lines = [];
  try { lines = usageHeader(file); } catch { /* no header: the first line still says nothing ran */ }
  const sub = args._.find((a) => a !== '-h');
  if (sub) {
    const picked = [];
    let on = false;
    for (const l of lines) {
      if (l.includes(`${base} `)) on = l.includes(`${base} ${sub}`);
      if (on) picked.push(l);
    }
    if (picked.length) lines = picked;
  }
  process.stdout.write(`${base}: --help, the command did not run, nothing written\n${lines.join('\n')}\n`);
  process.exit(0);
}

/**
 * Options of a call that the command does not know: an option is known when the source of the command reads it
 * (`args.x`, `opts['x-y']`) or names it (`--x-y` in its usage or a message). The source is the list, so there is no second
 * list to keep (the usage header of save.mjs lacked 11 options it reads). A typo no longer runs the command without it.
 */
export function unknownOptions(args, file) {
  const src = fs.readFileSync(file, 'utf8');
  const known = new Set((src.match(/--[a-z][a-z0-9-]*/gi) || []).map((o) => o.slice(2)));
  for (const m of src.matchAll(/\b(?:args|opts)(?:\.([A-Za-z_]\w*)|\['([^']+)'\])/g)) known.add(m[1] || m[2]);
  return Object.keys(args).filter((k) => k !== '_' && !known.has(k));
}

const OPTION_VALUES = new WeakMap();
/** Every value of an option in the order given (parseArgs keeps one value under `args[key]`). */
export const optionValues = (args, key) => OPTION_VALUES.get(args)?.[key] || [];

/** Named options with a value and flags out of the arguments, the rest in order: { opts, pos }; an unknown option fails (a flag never takes the next word, unlike parseArgs). */
export function parseFlags(argv, valued, flags, usage) {
  const opts = {}; const pos = [];
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i].startsWith('--') ? argv[i].slice(2) : null;
    if (k && valued.includes(k)) { if (argv[i + 1] === undefined) fail(`--${k} needs a value`); opts[k] = argv[i += 1]; } else if (k && flags.includes(k)) opts[k] = true; else if (k) fail(`unknown option --${k}\n${usage}`); else pos.push(argv[i]);
  }
  return { opts, pos };
}

/**
 * Minimal argv parser: positionals and --flag value / --flag (boolean). `help: false`: the caller prints its own help.
 * An option given more than once with different values kept only the last one, without a word (report-d0e80285: two
 * --done of one handover call, the first items were lost; before it --sed and --root, each read from argv by its command).
 * `repeat[key]`: a separator joins the values into one (a list option: ',' or '; '); `true` keeps the last one and the
 * command reads them all with optionValues. Any other repeated option stops the command before it does anything.
 * `words`: how many words without an option the command takes: a number, or { <command>: n } with the command itself
 * counted (a command not named there takes none besides itself). A word over it stops the call as well: it was dropped
 * without a word (report-0d7ad912: `--script a.mjs b.mjs` saved the first file and ended as saved; a text whose own
 * quotes ended it lost its rest). Without `words` the command takes any number (a search).
 */
export function parseArgs(argv, { help = true, repeat = {}, words = Infinity } = {}) {
  const args = { _: [] };
  const values = {};
  OPTION_VALUES.set(args, values);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (/^--[a-z]/i.test(a)) {
      const eq = a.indexOf('=');
      if (eq !== -1) {
        args[a.slice(2, eq)] = a.slice(eq + 1);
        (values[a.slice(2, eq)] ||= []).push(a.slice(eq + 1));
        continue;
      }
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !/^--[a-z]/i.test(next)) {
        args[key] = next;
        i++;
      } else {
        args[key] = true;
      }
      (values[key] ||= []).push(args[key]);
    } else {
      args._.push(a);
    }
  }
  // Topic ids are lower case by rule; an id typed with capitals names the same topic.
  for (const key of ['topic', 'topic-id']) if (typeof args[key] === 'string') args[key] = args[key].toLowerCase();
  if (help && (args.help !== undefined || args._.includes('-h'))) helpOnly(args);
  for (const [key, all] of Object.entries(values)) {
    if (new Set(all).size < 2 || repeat[key] === true) continue;
    if (typeof repeat[key] === 'string' && all.every((v) => typeof v === 'string')) { args[key] = all.join(repeat[key]); continue; }
    fail(`${path.basename(process.argv[1] || '')}: option --${key} is given ${all.length} times with different values and only one would be kept; give --${key} once${typeof repeat[key] === 'string' ? ' with a value' : ''}; nothing done`);
  }
  const most = typeof words === 'number' ? words : Object.hasOwn(words, args._[0]) ? words[args._[0]] : 1;
  if (args._.length > most) {
    const shown = (w) => `"${w.length > 60 ? `${w.slice(0, 59)}…` : w}"`;
    fail(`${path.basename(process.argv[1] || '')}: no place for ${args._.slice(most).map(shown).join(', ')}: an option takes one value (a list: a,b; a text with spaces or quotes in it: one quoted value); nothing done (usage: --help)`);
  }
  return args;
}

export function readStdin() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

export function copyDir(src, dest, { filter = () => true } = {}) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (!filter(s)) continue;
    if (entry.isDirectory()) copyDir(s, d, { filter });
    else fs.copyFileSync(s, d);
  }
}

/** git options that print a path with diacritics as it is (not quoted "\304\276"). */
export const GIT_PATHS = ['-c', 'core.quotepath=false'];
