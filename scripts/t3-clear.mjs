// T3 server helpers (home, running version) and real session folders of the Claude history (realSessionDirs).
// The /clear workaround (t3-clear-cursor, pingdotgg/t3code#24152) left this module 2026-12-13: T3 0.1.10 resumes the session
// /clear started (t3code#35054) and every machine runs a newer T3 (operator 2026-12-13: T3 is updated everywhere at once).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';


/** Data dir of the T3 server (T3CODE_HOME/userdata, else ~/.t3/userdata). */
export const t3Home = (env = process.env) => path.join(env.T3CODE_HOME || path.join(os.homedir(), '.t3'), 'userdata');

/** The running T3 server from <t3-home>/server-runtime.json: version, start time, host and port (null fields when missing). */
export function t3Runtime(home = t3Home()) {
  let d = {};
  try { d = JSON.parse(fs.readFileSync(path.join(home, 'server-runtime.json'), 'utf8')); } catch { /* no server wrote it */ }
  return { version: d.serverVersion ?? null, startedAt: d.startedAt ?? null, host: d.host ?? null, port: d.port ?? null };
}

/** Version of the running T3 server, null when unknown. */
export const t3ServerVersion = (home) => t3Runtime(home).version;

/** a >= b for dotted versions (0.1.10 > 0.1.9); false when either is unknown. */
export function versionAtLeast(a, b) {
  if (!a || !b) return false;
  const x = String(a).replace(/^v/, '').split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const y = String(b).replace(/^v/, '').split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i += 1) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return true;
}

const SID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * alice 2026-11-10: the folder <id>/ beside a transcript (tool-results, subagents) was a symlink into another history
 * folder; Claude Code refuses to persist a large hook output or tool result through a linked folder ("tool-results
 * path refused: … is a link or not a directory") and cuts it to 10 000 chars. The real folder moves under the session's
 * own name and the old place becomes a symlink to it, so paths already written in transcripts still resolve.
 * Returns one note line per folder made real.
 */
export function realSessionDirs(dir, ids) {
  const notes = [];
  for (const id of new Set(ids.filter((x) => SID.test(x || '')))) {
    const p = path.join(dir, id);
    // The swap has three parts. The real folder waits under this name between them, so a run that stopped in the middle
    // is finished here: before, the folder was at neither place and the tool results of the session were out of reach
    // (audit 2026-11-22).
    const moving = `${p}.moving`;
    let st = null;
    try { st = fs.lstatSync(p); } catch { /* none */ }
    if (fs.existsSync(moving) && (!st || st.isSymbolicLink())) {
      try {
        const old = st ? path.resolve(dir, fs.readlinkSync(p)) : null;
        // lstat: the link at the old place can be there already and point back here (it reads as missing through existsSync).
        if (old && old !== path.resolve(p) && !fs.lstatSync(old, { throwIfNoEntry: false })) fs.symlinkSync(p, old, 'dir');
        if (st) fs.unlinkSync(p);
        fs.renameSync(moving, p);
        notes.push(`história: priečinok session ${id.slice(0, 8)} je skutočný (prerušená výmena je dokončená).`);
      } catch (err) { notes.push(`história: prerušenú výmenu priečinka session ${id.slice(0, 8)} sa nepodarilo dokončiť (${err.code || err.message}); priečinok je v ${moving}.`); }
      continue;
    }
    if (!st?.isSymbolicLink()) continue;
    let target;
    try { target = fs.realpathSync(p); } catch { continue; } // dangling link: Claude Code makes the folder itself once it is gone
    if (!fs.statSync(target).isDirectory() || target === path.resolve(p)) continue;
    const back = fs.readlinkSync(p);
    try {
      fs.renameSync(target, moving);
      fs.symlinkSync(p, target, 'dir');
      fs.unlinkSync(p);
      fs.renameSync(moving, p);
      notes.push(`história: priečinok session ${id.slice(0, 8)} bol odkaz na ${target}; teraz je skutočný (staré miesto odkazuje naň), výstupy nástrojov sa znova ukladajú celé.`);
    } catch (err) {
      // Back to the start: the folder at its old place, the link to it here.
      try {
        if (fs.existsSync(moving)) { try { if (fs.lstatSync(target).isSymbolicLink()) fs.unlinkSync(target); } catch { /* none */ } fs.renameSync(moving, target); }
        if (!fs.existsSync(p)) { try { fs.unlinkSync(p); } catch { /* none */ } fs.symlinkSync(back, p, 'dir'); }
      } catch { /* best effort: the next start finishes the swap */ }
      notes.push(`história: priečinok session ${id.slice(0, 8)} je odkaz a nepodarilo sa ho nahradiť (${err.code || err.message}); veľké výstupy sa orežú.`);
    }
  }
  return notes;
}
