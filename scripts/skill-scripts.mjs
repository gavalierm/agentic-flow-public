// Scripts of the skills as records an agent can find (operator 2026-11-29: a skill has a name and a "Použi, keď …"
// line, a script had only a file name; nothing listed the scripts, find did not see them, and a topic wrote its own
// check-… beside the script of a skill). The record of a script is its file name and its first comment line (what it
// does): 98 to 100 % of the skill scripts of four brains already had that line, nothing read it.
// Read on demand only (find, save skill of a new script): the list is not in the start context (P-022).
import fs from 'node:fs';
import path from 'node:path';
import { readSkills } from './records.mjs';
import { stems } from './rule-gate.mjs';
import { isTestFile } from './test-header.mjs';
import { toPosix } from './util.mjs';

export const SCRIPT_FILE = /\.(mjs|js|py|sh|ps1)$/;
/** Least characters of the first comment line of a new script. */
export const ABOUT_MIN = 20;
const HEAD_BYTES = 1200;
const COMMENT = /^\s*(?:\/\/+|#+|\/\*+|\*+|"""|'''|<#)\s?(.*?)\s*(?:\*\/|"""|'''|#>)?\s*$/;
const oneLine = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

/**
 * What the script does: its first comment (the lines up to the first line that is no comment, without the shebang and a
 * test header `keep:` / `ttl:`), as one line; '' when the script starts with code.
 */
export function scriptAbout(text) {
  const out = [];
  for (const raw of String(text || '').split('\n').slice(0, 12)) {
    if (!raw.trim()) { if (out.length) break; continue; }
    if (raw.startsWith('#!')) continue;
    const m = COMMENT.exec(raw);
    if (!m) break;
    if (/^(keep|ttl):/.test(m[1])) continue;
    if (m[1]) out.push(m[1]);
    if (out.join(' ').length > 240) break;
  }
  return oneLine(out.join(' '), 240);
}

function head(file) {
  let fd = null;
  try { fd = fs.openSync(file, 'r'); const buf = Buffer.alloc(HEAD_BYTES); return buf.toString('utf8', 0, fs.readSync(fd, buf, 0, HEAD_BYTES, 0)); }
  catch { return ''; }
  finally { if (fd !== null) fs.closeSync(fd); }
}

/** Scripts of the skills of the brain, tests left out: [{ skill, file, rel, about }]. */
export function skillScripts(brainDir) {
  const out = [];
  for (const s of readSkills(brainDir)) {
    const dir = path.join(brainDir, path.dirname(s.path));
    let files = [];
    try { files = fs.readdirSync(dir); } catch { continue; }
    for (const file of files) {
      if (!SCRIPT_FILE.test(file) || isTestFile(file)) continue;
      out.push({ skill: s.skillName, file, rel: toPosix(path.join(path.dirname(s.path), file)), about: scriptAbout(head(path.join(dir, file))) });
    }
  }
  return out;
}

const scriptStems = (s) => stems(`${s.file.replace(SCRIPT_FILE, '')} ${s.about}`);

/** Lines of find for the scripts that hold every word of the query in the file name or the first comment line. */
export function findScripts(brainDir, query, { limit = 5 } = {}) {
  const asked = stems(query);
  if (!brainDir || !asked.size) return [];
  const hits = skillScripts(brainDir).filter((s) => { const own = scriptStems(s); return [...asked].every((x) => own.has(x)); });
  return [...hits.slice(0, limit).map((s) => `${s.rel}: script of skill ${s.skill}${s.about ? `: ${oneLine(s.about, 140)}` : ''}`), ...(hits.length > limit ? [`+${hits.length - limit} more scripts: narrow the query`] : [])];
}

/** Share of the stems of the new script (file name and first comment line) another script must hold to do the same job. */
export const SCRIPT_MATCH = 0.6;

/** Scripts of other skills that share the words of the new script ({ file, about }), best first. */
export function similarScripts(scripts, script, { skill = null, at = SCRIPT_MATCH, limit = 3 } = {}) {
  const mine = scriptStems(script);
  if (mine.size < 4) return [];
  return scripts.filter((s) => s.skill !== skill && s.file !== script.file)
    .map((s) => { const own = scriptStems(s); let shared = 0; for (const x of mine) if (own.has(x)) shared++; return { ...s, share: shared / mine.size }; })
    .filter((s) => s.share >= at).sort((a, b) => b.share - a.share).slice(0, limit);
}

/** The line save skill prints for a new script that shares its words with scripts of other skills, or null. */
export function similarScriptsLine(brainDir, script, skill) {
  const hits = similarScripts(skillScripts(brainDir), script, { skill });
  if (!hits.length) return null;
  return `script ${script.file} against the scripts of other skills (shared words, not checked): ${hits.map((s) => `${s.rel}${s.about ? ` "${oneLine(s.about, 120)}"` : ''}`).join('; ')}. One job has one script: if it does the job of ${script.file}, call it by its deployed path (or add the missing case to it) and remove ${script.file} (save.mjs skill ${skill} --remove-script ${script.file}); a different job stays`;
}
