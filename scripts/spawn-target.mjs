// One way to start a program of the machine (the `t3` CLI above all) on every platform. A direct spawn('t3') failed on
// Windows in two places that nobody saw (doma-pc 2026-12-31): the sweep of finished topics never got an answer from T3.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

/**
 * The T3 CLI when `t3` is not in PATH (doma-pc 2026-11-16: connect said "t3 not found on this machine"): T3 gives its
 * threads T3CODE_CLI_PATH and installs the CLI as ~/.t3/bin/t3 (Windows t3.cmd) without adding it to PATH; the mail's
 * wake module finds it the same way. null when `t3` is in PATH or no fallback exists.
 */
export function t3Cli({ platform = process.platform, env = process.env, exists = fs.existsSync } = {}) {
  const win = platform === 'win32';
  const sep = win ? ';' : ':';
  const exts = win ? String(env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean) : [''];
  const join = win ? path.win32.join : path.posix.join;
  for (const dir of String(env.PATH || env.Path || '').split(sep).filter(Boolean)) for (const ext of exts) if (exists(join(dir, `t3${ext}`))) return null;
  const home = env.USERPROFILE || env.HOME || '';
  return [env.T3CODE_CLI_PATH, home && join(home, '.t3', 'bin', win ? 't3.cmd' : 't3')].find((f) => f && exists(f)) || null;
}

/**
 * Command to spawn on this platform. Windows: spawnSync finds only `<name>.exe` by itself, an npm shim `t3.cmd` gives
 * ENOENT (Windows instance 2026-11-07, agentic-flow-public#10): the name is resolved over PATH and PATHEXT, a .cmd/.bat runs
 * through the shell with quoted arguments.
 */
export function spawnTarget(name, args, { platform = process.platform, env = process.env, exists = fs.existsSync } = {}) {
  if (name === 't3') name = t3Cli({ platform, env, exists }) || name;
  if (platform !== 'win32') return { file: name, args, shell: false };
  // A .cmd/.bat spawns only through a shell (EINVAL without one, CVE-2024-27980), also with its full path (t3.cmd).
  const quoted = (a) => `"${String(a).replace(/"/g, '""')}"`;
  const target = (file) => (/\.(cmd|bat)$/i.test(file) ? { file: [file, ...args].map(quoted).join(' '), args: [], shell: true } : { file, args, shell: false });
  const isPath = /[\\/]/.test(name);
  if (isPath && path.extname(name)) return target(name);
  const exts = path.extname(name) ? [''] : String(env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  const dirs = isPath ? [''] : String(env.PATH || env.Path || '').split(';').filter(Boolean);
  for (const dir of dirs) for (const ext of exts) {
    const full = dir ? path.win32.join(dir, name + ext) : name + ext;
    if (exists(full)) return target(full);
  }
  return { file: name, args, shell: false };
}

/** spawnSync of argv `cmd` (program first) through spawnTarget, with text output; `opts` go to spawnSync. */
export function runCommand(cmd, { run = spawnSync, platform = process.platform, env = process.env, ...opts } = {}) {
  const t = spawnTarget(cmd[0], cmd.slice(1), { platform, env });
  return run(t.file, t.args, { encoding: 'utf8', env, shell: t.shell, windowsHide: true, ...opts });
}
