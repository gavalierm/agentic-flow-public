// The projects of T3 and the account (provider instance) a new thread of a project gets there, read from the files of T3:
// its store `statev2.sqlite` (read-only, in this process, ~2 ms) and `settings.json`. The CLI of T3 prints neither.
import path from 'node:path';
import { createRequire } from 'node:module';
import { isInside, readJson } from './util.mjs';
import { t3Home } from './t3-clear.mjs';

/** Rows of the projects T3 knows: [{ id, title, root, icon }] (icon: its JSON text or null); null without a store or with another shape of it. */
export function t3Projects(home = t3Home()) {
  const warn = process.emitWarning;
  try {
    // node:sqlite says once that it is experimental: no news for the reader of a command.
    process.emitWarning = (w, ...a) => (a[0] === 'ExperimentalWarning' ? undefined : warn.call(process, w, ...a));
    let sqlite;
    try { sqlite = createRequire(import.meta.url)('node:sqlite'); } finally { process.emitWarning = warn; }
    const db = new sqlite.DatabaseSync(path.join(home, 'statev2.sqlite'), { readOnly: true });
    try {
      return db.prepare('select project_id, title, workspace_root, project_icon_json from projection_projects where deleted_at is null').all()
        .map((r) => ({ id: r.project_id, title: r.title, root: r.workspace_root || null, icon: r.project_icon_json }));
    } finally { db.close(); }
  } catch { return null; }
}

/**
 * The account of T3 for a new thread in `dirs` that needs `provider` (a kind of provider, e.g. claudeAgent): its instance id.
 * The default account of the project, in the order of T3 itself (resolveProjectSettings, T3 0.1.16 and 0.1.17): the setting
 * of the project, else the one of the machine; the first of `dirs` inside a project decides, the deepest project wins. null: the
 * default account is of another provider; undefined: the files of T3 cannot be read. A `provider` that is itself an account
 * (its kind has another name) is returned as it is.
 */
export function t3Account(provider, dirs, home = t3Home()) {
  const settings = readJson(path.join(home, 'settings.json'), null);
  const projects = settings && t3Projects(home);
  if (!projects) return undefined;
  // A built-in account has the id of its provider and needs no entry in the settings.
  const kind = (id) => settings.providerInstances?.[id]?.driver ?? id;
  if (provider && kind(provider) !== provider) return provider;
  const roots = projects.filter((p) => p.root).sort((a, b) => b.root.length - a.root.length);
  let project = null;
  for (const d of dirs) if ((project = roots.find((p) => isInside(p.root, d)))) break;
  const account = (settings.projectSettingsOverrides?.[project?.id]?.defaultModelSelection ?? settings.defaultModelSelection)?.instanceId;
  if (!account) return undefined;
  return !provider || kind(account) === provider ? account : null;
}
