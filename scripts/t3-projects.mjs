// The projects of T3 and the account (provider instance) a new thread of a project gets there, read from the files of T3:
// its store `statev2.sqlite` (read-only, in this process, ~2 ms) and `settings.json`. The CLI of T3 prints neither.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { isInside, readJson, threadLink } from './util.mjs';
import { t3Home } from './t3-clear.mjs';

const readJsonText = (text) => { try { return JSON.parse(text); } catch { return null; } };

/** One read of the store of T3 (read-only, in this process): the result of `read(db)`, null when it cannot be read. */
export function t3Query(read, home = t3Home()) {
  const warn = process.emitWarning;
  try {
    // node:sqlite says once that it is experimental: no news for the reader of a command.
    process.emitWarning = (w, ...a) => (a[0] === 'ExperimentalWarning' ? undefined : warn.call(process, w, ...a));
    let sqlite;
    try { sqlite = createRequire(import.meta.url)('node:sqlite'); } finally { process.emitWarning = warn; }
    const db = new sqlite.DatabaseSync(path.join(home, 'statev2.sqlite'), { readOnly: true });
    try { return read(db); } finally { db.close(); }
  } catch { return null; }
}

/** The name of a thread as the operator sees it in T3 (they may rename it), or null: no store, another machine, no such thread. */
export function t3ThreadTitle(thread, home = t3Home()) {
  if (!thread) return null;
  const title = t3Query((db) => db.prepare('select title from orchestration_v2_projection_threads where thread_id = ? and deleted_at is null').get(String(thread))?.title, home);
  return String(title || '').replace(/[\[\]\s]+/g, ' ').trim().slice(0, 100) || null;
}

/**
 * The threads this thread works for, nearest first: T3 records the thread that gave it its task (delegate_task, a worker on
 * any provider). Empty: the thread is its own (a fork or a launched thread too), or the store cannot be read.
 */
export function t3Leads(thread, home = t3Home()) {
  if (!thread) return [];
  return t3Query((db) => {
    const read = db.prepare("select json_extract(payload_json,'$.lineage.parentThreadId') as lead from orchestration_v2_projection_threads where thread_id = ? and json_extract(payload_json,'$.lineage.relationshipToParent') = 'subagent'");
    const leads = [];
    for (let lead = read.get(String(thread))?.lead; lead && !leads.includes(lead); lead = read.get(lead)?.lead) leads.push(lead);
    return leads;
  }, home) || [];
}

/** Link to a thread under its name in T3, else under `label`; null when `thread` is no thread id. */
export const namedThreadLink = (thread, label = null, home = t3Home()) => { const name = t3ThreadTitle(thread, home) || label; return name ? threadLink(name, thread) : null; };

/** Rows of the projects T3 knows: [{ id, title, root, icon, favicon, model, scripts }] (icon and model, the default one of new threads: JSON text or null; scripts: their count; favicon: the path set on the project, not the one T3 found itself); null without a store or with another shape of it. */
export function t3Projects(home = t3Home()) {
  // select *: a store of an older T3 has no favicon_path, and a named column would make the whole read null.
  return t3Query((db) => db.prepare('select * from projection_projects where deleted_at is null').all()
    .map((r) => ({ id: r.project_id, title: r.title, root: r.workspace_root || null, icon: r.project_icon_json, favicon: r.favicon_path || null, model: r.default_model_selection_json || null, scripts: (readJsonText(r.scripts_json) || []).length, archived: !!r.archived_at })), home);
}

/** The colour names of a project icon in T3, in the order of T3: the default colour of a project is an index into it. */
export const T3_COLORS = ['gray', 'red', 'orange', 'amber', 'yellow', 'lime', 'green', 'emerald', 'teal', 'cyan', 'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink', 'rose'];
/**
 * The colour T3 shows for a project without a chosen icon: the monogram takes it from the title (the client of T3
 * 0.1.14, read 2026-12-07). The store holds no colour then, so the board counts it the same way.
 */
export function t3DefaultColor(title) {
  const text = String(title || '').normalize('NFKC').trim().toLocaleLowerCase('en-US') || 'project';
  let n = 0;
  for (const ch of text) n = (n * 31 + ch.codePointAt(0)) % T3_COLORS.length;
  return T3_COLORS[n];
}

/**
 * The icon T3 shows for a project without a chosen one (T3 0.1.17, read 2026-12-25): letters and colour of the title. The
 * letters: the first of the first word, and a digit of that word, else the first of the last word, else the last of the only one.
 */
export function t3Monogram(title) {
  const words = String(title || '').normalize('NFKC').match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu) || ['PR'];
  const first = [...words[0]];
  const second = first.slice(1).find((c) => /\p{N}/u.test(c)) ?? (words.length > 1 ? [...words.at(-1)][0] : first.at(-1));
  return { kind: 'monogram', text: `${first[0]}${second}`.toUpperCase(), color: t3DefaultColor(title) };
}

/**
 * The account of T3 for a new thread in `dirs` that needs `provider` (a kind of provider, e.g. claudeAgent): its instance id.
 * The default account of the project, in the order of T3 itself (resolveProjectSettings, T3 0.1.16 and 0.1.17): the setting
 * of the project, else the one of the machine; the first of `dirs` inside a project decides, the deepest project wins. null: the
 * default account is of another provider; undefined: the files of T3 cannot be read. A `provider` that is itself an account
 * (its kind has another name) is returned as it is.
 */
export function t3Account(provider, dirs, home = t3Home()) {
  const { settings, selection } = t3Default(dirs, home);
  if (!settings) return undefined;
  // A built-in account has the id of its provider and needs no entry in the settings.
  const kind = (id) => settings.providerInstances?.[id]?.driver ?? id;
  if (provider && kind(provider) !== provider) return provider;
  const account = selection?.instanceId;
  if (!account) return undefined;
  return !provider || kind(account) === provider ? account : null;
}

/** The settings of T3 and its default model selection for a new thread in `dirs` (see t3Account); {} when T3 cannot be read. */
function t3Default(dirs, home) {
  const settings = readJson(path.join(home, 'settings.json'), null);
  const projects = settings && t3Projects(home);
  if (!projects) return {};
  // An archived project takes no new thread (the domain project at the root does).
  const roots = projects.filter((p) => p.root && !p.archived).sort((a, b) => b.root.length - a.root.length);
  let project = null;
  for (const d of dirs) if ((project = roots.find((p) => isInside(p.root, d)))) break;
  return { settings, selection: settings.projectSettingsOverrides?.[project?.id]?.defaultModelSelection ?? settings.defaultModelSelection };
}

/**
 * The effort the operator chose in T3 for the model family `model` ("sonnet") in `dirs`; null when the default selection is
 * another family or carries no effort (T3 writes the option only when someone picks it).
 */
export function t3Effort(model, dirs, home = t3Home()) {
  const { selection } = t3Default(dirs, home);
  if (!String(selection?.model || '').toLowerCase().split(/[^a-z]+/).includes(String(model).toLowerCase())) return null;
  const value = Array.isArray(selection.options) ? selection.options.find((o) => o?.id === 'effort')?.value : null;
  return typeof value === 'string' && value ? value : null;
}

/**
 * The slug of a model family ("opus") on the T3 account `instance`: the model that T3 gives this name, its newest one
 * (the list of models of the account, `caches/<instance>.json` beside userdata). The policy names only the family
 * (operator 2026-12-31: a fixed claude-opus-5-5 started new threads on the old version). Without the list, or for a full
 * slug, the name stays as it is: the provider reads a family name as its newest model too.
 */
export function latestModel(model, instance, home = t3Home()) {
  const models = readJson(path.join(home, '..', 'caches', `${instance}.json`), null)?.models;
  return (Array.isArray(models) && models.find((m) => m?.aliases?.includes?.(model))?.slug) || model;
}

/** The Claude accounts of T3 with a home folder of their own (`homePath`, CLAUDE_CONFIG_DIR of their threads): [{ id, name, dir }]. */
export function claudeHomes({ env = process.env, settingsFile = path.join(t3Home(env), 'settings.json'), home = env.HOME || os.homedir() } = {}) {
  const instances = readJson(settingsFile, null)?.providerInstances;
  return Object.entries(instances && typeof instances === 'object' ? instances : {}).flatMap(([id, p]) => {
    const dir = p?.driver === 'claudeAgent' && typeof p.config?.homePath === 'string' ? p.config.homePath.trim().replace(/^~(?=$|[\\/])/, home) : '';
    return path.isAbsolute(dir) ? [{ id, name: p.displayName || id, dir }] : [];
  });
}

/**
 * The name of the Claude account of this session when it is not the operator's own (the one of ~/.claude.json), else null.
 * An artifact of another account opens for the operator only after they share it there by hand (operator 2026-12-19).
 * Two accounts are one when their id is the same. Read only when a page goes to claude.ai (the files have ~200 KB).
 */
export function foreignAccount(env = process.env) {
  const home = env.HOME || os.homedir();
  const dir = env.CLAUDE_CONFIG_DIR ? path.resolve(env.CLAUDE_CONFIG_DIR) : null;
  if (!dir || dir === path.join(home, '.claude')) return null;
  const idOf = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).oauthAccount?.accountUuid || null; } catch { return null; } };
  const here = idOf(path.join(dir, '.claude.json'));
  if (here && here === idOf(path.join(home, '.claude.json'))) return null;
  return claudeHomes({ env, home }).find((a) => path.resolve(a.dir) === dir)?.name || path.basename(dir);
}
