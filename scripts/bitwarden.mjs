// Bitwarden Secrets Manager as the first store of secrets (P-018, operator 2026-12-30: "ak existuje napojený Bitwarden, tajomstvá sa musia
// v prvom rade uložiť tam, lebo sa stalo, že sa stratil token": a client secret given through a card on 3 Dec was gone by
// 30 Dec, its only copy was the temporary file of the card). The file in local/tajomstva/ stays the copy programs read.
// Connected: `~/.config/agentic-flow/config.json` has "bitwarden": {"token_file": "<.env with BWS_ACCESS_TOKEN>",
// "project": "<project id>"} and the CLI `bws` runs. Without it nothing here does anything.
// One secret per file, named `<repo>/<path in local/tajomstva>`. secret.mjs save writes here first, then the file; the end
// of a turn sends every new or changed file in the background (syncLater), whoever wrote it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { installConfigFile, machineCacheDir, readJson } from './util.mjs';
import { isMain } from './hooks-io.mjs';
import { secretsDir } from './secrets.mjs';
import { withLock } from './lock.mjs';

const MAX_BYTES = 16 * 1024; // the server takes 25 000 characters of the encrypted value
// What a login makes again, an old copy beside its file, and a backup of a system: no secret the operator would have to give.
const SKIP_RE = /(^|\/)(prehliadac|[^/]*(zaloh|backup)[^/]*)\/|(^|\/)\.|[-_.](session|cookies)\b[^/]*$|\.(stary|new)-|\.(bak|dump)$/i;

/** { env, project, tokenFile } of the connected Bitwarden, or null. */
export function bitwarden(env = process.env) {
  const conf = readJson(installConfigFile(env), null)?.bitwarden;
  if (!conf?.token_file || !conf?.project) return null;
  const tokenFile = String(conf.token_file).replace(/^~(?=\/)/, env.HOME || os.homedir());
  let vars = {};
  try { vars = Object.fromEntries([...fs.readFileSync(tokenFile, 'utf8').matchAll(/^(?:export\s+)?(BWS_\w+)=(['"]?)(.*)\2\s*$/gm)].map((m) => [m[1], m[3]])); } catch { return null; }
  return vars.BWS_ACCESS_TOKEN ? { env: { ...env, ...vars }, project: String(conf.project), tokenFile } : null;
}

/** Runs bws. An error names only the step: the message of execFileSync holds the command line, so the value. */
function bws(bw, args) {
  try { return JSON.parse(execFileSync('bws', ['--output', 'json', '--color', 'no', ...args], { env: bw.env, encoding: 'utf8', timeout: 20000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })); }
  catch (err) { throw new Error(`bws ${args.slice(0, 2).join(' ')}: ${err.code === 'ENOENT' ? 'the program is not installed' : err.code === 'ETIMEDOUT' ? 'no answer in 20 s' : `failed (exit ${err.status ?? '?'})`}`); }
}
export const listSecrets = (bw) => bws(bw, ['secret', 'list', bw.project]);
const create = (bw, key, value, note) => bws(bw, ['secret', 'create', `--note=${note}`, '--', key, value, bw.project]);
const edit = (bw, id, value, note) => bws(bw, ['secret', 'edit', `--value=${value}`, `--note=${note}`, id]);

const PREVIOUS = ' (predošlá hodnota)';
/** Writes the value under `key`; a value it replaces stays as `<key> (predošlá hodnota)`, so a bad file never destroys the good copy. */
function put(bw, all, { id = null, key, value, note }) {
  const cur = all.find((s) => s.id === id) || all.find((s) => s.key === key);
  if (!cur) { const made = create(bw, key, value, note); all.push(made); return made.id; }
  if (cur.value.trim() === value.trim()) return cur.id;
  const old = all.find((s) => s.key === cur.key + PREVIOUS);
  if (old) { edit(bw, old.id, cur.value, note); old.value = cur.value; } else all.push(create(bw, cur.key + PREVIOUS, cur.value, note));
  edit(bw, cur.id, value, cur.note || note);
  cur.value = value;
  return cur.id;
}

const real = (f) => { try { return fs.realpathSync(f); } catch { return path.resolve(f); } };
const slash = (p) => p.split(path.sep).join('/');
/** The name of a file in the store: `<repo>/<path in local/tajomstva>`. */
export function secretName(file) {
  const parts = slash(real(file)).split('/local/tajomstva/');
  return parts.length < 2 ? null : `${path.posix.basename(parts[0])}/${parts.slice(1).join('/local/tajomstva/')}`;
}
/** Why a file does not go to the store, or null. */
export function skipped(file, bw) {
  if (real(file) === real(bw.tokenFile)) return 'the token of the store itself';
  if (SKIP_RE.test(slash(real(file)).split('/local/tajomstva/')[1] || '')) return 'a session, an old copy or a backup';
  const st = fs.statSync(file);
  return !st.size ? 'empty' : st.size > MAX_BYTES ? 'over 16 kB' : null;
}
/** Files of local/tajomstva/ of the roots, each once (a linked repo has one real path). */
export function secretFilesOf(roots) {
  const out = new Set();
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) { if (e.name !== 'prehliadac') walk(f); } else if (e.isFile()) out.add(real(f)); } };
  for (const root of roots.filter(Boolean)) { try { walk(real(secretsDir(root))); } catch { /* no such folder */ } }
  return [...out];
}

// Which secret holds which file, with its time and size (no value, no hash): the end of a turn compares only these. Kept in
// the cache of the machine; without it the next sync reads the store again.
const indexFile = (env) => path.join(machineCacheDir(env), 'bitwarden.json');
const mark = (file) => { const st = fs.statSync(file); return `${st.mtimeMs}:${st.size}`; };
export const pendingSecrets = (files, bw) => { const index = readJson(indexFile(bw.env), {}); return files.filter((f) => { try { return index[real(f)]?.mark !== mark(f) && !skipped(f, bw); } catch { return false; } }); };

/** Under the lock of the store (one writer of this machine: two threads would create one secret twice). */
function locked(bw, fn) {
  return withLock(`${indexFile(bw.env)}.lock`, { waitMs: 60000, staleMs: 5 * 60 * 1000 }, () => {
    const index = readJson(indexFile(bw.env), {});
    const save = () => { const tmp = `${indexFile(bw.env)}.${process.pid}`; fs.writeFileSync(tmp, JSON.stringify(index), { mode: 0o600 }); fs.renameSync(tmp, indexFile(bw.env)); };
    return fn(index, save);
  });
}
const noteOf = (file) => `${os.hostname()}:${file}`;

/** Stores `text` as the content of `file` before the file is written. Returns its name in the store. */
export function storeFirst(bw, file, text) {
  if (!text.trim()) throw new Error('empty');
  if (Buffer.byteLength(text) > MAX_BYTES) throw new Error('over 16 kB');
  const f = real(file);
  return locked(bw, (index, save) => {
    const all = listSecrets(bw);
    const id = put(bw, all, { id: index[f]?.id, key: secretName(f), value: text, note: noteOf(f) });
    index[f] = { id }; // no mark yet: the file is written after this; the next sync finds the same value and only marks it
    save();
    return all.find((s) => s.id === id).key;
  });
}

/** Sends the files that are new or changed; returns { stored: [names], failed: [lines] }. */
export function syncSecrets(bw, files) {
  const res = { stored: [], failed: [] };
  if (!pendingSecrets(files, bw).length) return res;
  return locked(bw, (index, save) => {
    const all = listSecrets(bw);
    for (const f of pendingSecrets(files, bw)) {
      try {
        const at = mark(f);
        const buf = fs.readFileSync(f);
        const value = buf.toString('utf8');
        if (!Buffer.from(value).equals(buf) || value.includes('\0')) { index[f] = { mark: at, binary: true }; save(); continue; }
        // The same value may be there under another name (a skill stored it): take that one, unless another file has it.
        const owned = new Set(Object.entries(index).filter(([k]) => k !== f).map(([, v]) => v.id));
        const same = index[f]?.id || all.some((s) => s.key === secretName(f)) ? null : all.find((s) => !owned.has(s.id) && !s.key.endsWith(PREVIOUS) && s.value.trim() === value.trim());
        const id = same?.id || put(bw, all, { id: index[f]?.id, key: secretName(f), value, note: noteOf(f) });
        index[f] = { id, mark: at };
        save();
        res.stored.push(all.find((s) => s.id === id).key);
      } catch (err) { res.failed.push(`${f}: ${err.message}`); }
    }
    return res;
  });
}

/** The end of a turn: a detached process sends what is pending (the hook never waits for the network). */
export function syncLater(brainDir, roots, env = process.env) {
  const bw = bitwarden(env);
  if (!bw) return false;
  const files = pendingSecrets(secretFilesOf(roots), bw);
  if (!files.length) return false;
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), brainDir, ...files], { detached: true, stdio: 'ignore', windowsHide: true, env });
  child.on('error', () => {});
  child.unref();
  return true;
}

if (isMain(import.meta.url)) {
  const [brainDir, ...files] = process.argv.slice(2);
  const { leaveSyncTasks } = await import('./brain.mjs');
  const line = (why) => `secrets: not stored in Bitwarden (${why}); the files stay in local/tajomstva/ and the end of the next turn tries again. When it keeps failing: node <plugin>/bin/secret.mjs sync (P-018)`;
  try {
    const { failed } = syncSecrets(bitwarden(), files);
    if (failed.length) leaveSyncTasks(brainDir, [line(failed.join('; '))]);
  } catch (err) { leaveSyncTasks(brainDir, [line(err.message.split('\n')[0])]); }
}
