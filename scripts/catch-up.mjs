// Catch-up of a thread (skill workflow:catch-up, operator 2026-12-21: "do vlákna napíšem iba „zhrnutie“ … a on spraví
// catchup"): the operator comes back to an old thread and does not know what it is about. Measured over 30 days: 80 returns
// to a thread after 8 h or more; 6 asked where the thread is ("aký je stav?", "neviem, či ešte platia tie otázky na mňa,
// flow a skilly sa medzičasom viackrát inovovali") and 4 dropped it ("téma done", "vlákno sa môže skartovať").
// The script collects, the agent judges: one call gives the handover of each held work topic, what changed in the brain
// and in the flow since its last work, the code copy, and the timers of the thread. Read only, no network.
import fs from 'node:fs';
import path from 'node:path';
import { readThreadState } from './config.mjs';
import { heldTopics, topicFinished, topicCopyPath } from './topic.mjs';
import { isMainTopic } from './comms.mjs';
import { sectionItems, HANDOVER_SECTIONS } from './brain-checks.mjs';
import { dataRel, hasData } from './layout.mjs';
import { installedWorkflow, changedSkills } from './update-notice.mjs';
import { activeTimer } from './waker.mjs';
import { git, PLUGIN_ROOT, localTime } from './util.mjs';

const DAY = 86_400_000;
/** Hotové lines shown: the newest ones, the rest only as a count (a topic had 135). */
export const DONE_SHOWN = 5;
/** Record names shown per kind; the rest as a count. */
export const NAMES_SHOWN = 6;
const RECORD_KINDS = ['decisions', 'rules', 'memory', 'skills'];
// A move of the data (migrate.mjs) is no change of a record: the move of a domain brain to data 2.1 touched every file (2026-12-21).
const MIGRATE_COMMIT = '^\\[brain-script\\] migrate';

const days = (ms) => Math.max(0, Math.floor(ms / DAY));
const ago = (ms) => (ms < DAY ? 'today' : `${days(ms)} d ago`);

/** When the work of the topic last moved: its record's `updated` (every handover save), else when it was taken or made. */
function lastWork(topic) {
  const at = Date.parse(topic.updated || topic.holder?.since || topic.created || '');
  return Number.isFinite(at) ? at : null;
}

/** Records of the brain changed since `since` (ms): { decisions: [names], rules: [...], ... }, data moves left out. */
export function recordsSince(brainDir, since) {
  const dirs = RECORD_KINDS.filter((k) => hasData(brainDir, k)).map((k) => [k, dataRel(brainDir, k)]);
  const out = Object.fromEntries(dirs.map(([k]) => [k, []]));
  if (!dirs.length || !since) return out;
  const r = git(['log', `--since=@${Math.floor(since / 1000)}`, '--invert-grep', `--grep=${MIGRATE_COMMIT}`, '-E', '--format=', '--name-only', '--', ...dirs.map(([, d]) => d)], { cwd: brainDir });
  if (!r.ok) return out;
  for (const rel of new Set(r.stdout.split('\n').filter(Boolean))) {
    const hit = dirs.find(([, d]) => rel.startsWith(`${d}/`));
    if (!hit) continue;
    const rest = rel.slice(hit[1].length + 1);
    // A skill is its folder under its owner (skills/<operator|agentic>/<name>/, scripts/skills-sync.mjs); a record is its
    // file without .md.
    const name = hit[0] === 'skills' ? rest.replace(/^(?:operator|agentic)\//, '').split('/')[0] : path.basename(rest).replace(/\.md$/, '');
    if (name && !out[hit[0]].includes(name)) out[hit[0]].push(name);
  }
  return out;
}

/** Releases of the installed flow after `since` (ms) and the flow skills they changed: { now, releases: [tags], skills }. */
export function flowSince(since, root = PLUGIN_ROOT) {
  const now = installedWorkflow().version;
  const r = git(['tag', '--list', 'v*', '--sort=creatordate', '--format=%(creatordate:unix) %(refname:short)'], { cwd: root });
  if (!r.ok || !since) return { now, releases: [], skills: [] };
  const tags = r.stdout.split('\n').filter(Boolean).map((l) => { const [t, tag] = l.split(' '); return { at: Number(t) * 1000, tag }; });
  const before = tags.filter((t) => t.at <= since).pop();
  const releases = tags.filter((t) => t.at > since).map((t) => t.tag);
  const skills = releases.length && before ? changedSkills(before.tag, 'HEAD', root) || [] : [];
  return { now, releases, skills };
}

/** The code copy of a topic: { path, dirty, ahead } (ahead: commits not on origin's default branch, local refs). */
function codeCopy(ctx, topic) {
  const dir = topicCopyPath(ctx, topic);
  if (!dir || !fs.existsSync(dir)) return dir ? { path: dir, missing: true } : null;
  const st = git(['status', '--porcelain'], { cwd: dir });
  const base = git(['rev-parse', '--abbrev-ref', 'origin/HEAD'], { cwd: dir });
  const ahead = base.ok ? git(['rev-list', '--count', `${base.stdout.trim()}..HEAD`], { cwd: dir }) : null;
  return { path: dir, dirty: st.ok ? st.stdout.split('\n').filter(Boolean).length : null, ahead: ahead?.ok ? Number(ahead.stdout.trim()) : null, base: base.ok ? base.stdout.trim() : null };
}

/** The catch-up facts of this thread: { thread, topics: [...], timer, main }. */
export function catchUp(ctx, { now = Date.now(), flowRoot = PLUGIN_ROOT } = {}) {
  const held = ctx.brainDir && ctx.thread ? heldTopics(ctx.brainDir, ctx.thread) : [];
  const state = ctx.brainDir && ctx.thread ? readThreadState(ctx.brainDir, ctx.thread) : null;
  const topics = held.filter((t) => !isMainTopic(t)).map((t) => {
    const at = lastWork(t);
    const sec = Object.fromEntries(HANDOVER_SECTIONS.map((h) => [h.slice(3), sectionItems(t.handover, h) || []]));
    return {
      id: t.id, subject: t.subject || '', title: t.title || '', cls: t.class || '', mode: t.mode || 'off', holderMode: t.holder?.mode || null, state: t.state || '',
      lastState: t.turn?.state || null, at, idleMs: at ? now - at : null, finished: topicFinished(t, state, now),
      sections: sec, records: recordsSince(ctx.brainDir, at), flow: flowSince(at, flowRoot), code: codeCopy(ctx, t),
    };
  });
  return { thread: ctx.thread || null, project: ctx.projectName || null, topics, main: held.some(isMainTopic), timer: activeTimer(state, now) };
}

const list = (items, n = items.length) => items.slice(0, n).join(', ') + (items.length > n ? ` (+${items.length - n})` : '');
const numbered = (items) => items.map((s, i) => `  ${i + 1}. ${s}`);

/**
 * Lines for the agent: facts only; the skill says how to judge them and the form of the reply. The topic mode and the
 * holder mode are named apart: a pilot thread read "mode discussion" as its claim mode auto and spent a step on .tema.json.
 */
export function catchUpLines(res) {
  const out = [];
  if (!res.topics.length) {
    out.push(`catch-up: this thread holds no work topic${res.main ? ' (only main)' : ''}: no handover; summarize from this conversation`);
    if (res.timer) out.push(`timer: ${localTime(res.timer.at)}: ${res.timer.then || ''}`.trim());
    return out;
  }
  for (const t of res.topics) {
    const s = t.sections;
    out.push(`topic ${t.id}: ${t.title || t.subject} (class ${t.cls}, topic mode ${t.mode}${t.holderMode ? `, holder mode ${t.holderMode}` : ''}${t.lastState ? `, last state ${t.lastState}` : ''}) | last work ${t.at ? `${localTime(t.at)} (${ago(t.idleMs)})` : 'unknown'}${t.finished ? ' | finished: owes nothing, no step' : ''}`);
    if (t.subject && t.subject !== t.title) out.push(`subject: ${t.subject}`);
    if (s.Zadanie.length) out.push(`Zadanie: ${s.Zadanie.join(' ')}`);
    out.push(`Hotové (${s['Hotové'].length}${s['Hotové'].length > DONE_SHOWN ? `, last ${DONE_SHOWN}` : ''}):`, ...numbered(s['Hotové'].slice(-DONE_SHOWN)));
    out.push(`Ďalší krok: ${s['Ďalší krok'].length ? s['Ďalší krok'].join('; ') : '-'}`);
    out.push(`Otvorené otázky (${s['Otvorené otázky'].length}):`, ...numbered(s['Otvorené otázky']));
    out.push(`Úlohy pre operátora (${s['Úlohy pre operátora'].length}):`, ...numbered(s['Úlohy pre operátora']));
    if (s['Súbory'].length) out.push(`Súbory: ${s['Súbory'].join('; ')}`);
    const rec = Object.entries(t.records).filter(([, names]) => names.length);
    out.push(`brain since last work: ${rec.length ? rec.map(([k, names]) => `${k} ${names.length} (${list(names, NAMES_SHOWN)})`).join('; ') : 'no record changed'}`);
    out.push(`flow since last work: ${t.flow.releases.length ? `${t.flow.releases.length} release(s) to v${t.flow.now}${t.flow.skills.length ? `, skills changed: ${t.flow.skills.join(', ')}` : ''}` : `none (v${t.flow.now})`}`);
    if (t.code) out.push(t.code.missing ? `code copy: ${t.code.path} missing` : `code copy: ${t.code.path} | uncommitted ${t.code.dirty ?? '?'} | ${t.code.ahead ?? '?'} commit(s) not on ${t.code.base || 'origin'} (local refs)`);
  }
  if (res.timer) out.push(`timer: ${localTime(res.timer.at)}: ${res.timer.then || ''}`.trim());
  return out;
}
