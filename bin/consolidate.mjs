#!/usr/bin/env node
// Support script for skill consolidate (P-010, P-003, P-009): deterministic report of limits, stale derived records,
// duplicate subjects and mergeable agentic skills. The subagent reviews, the main agent writes via save.
//   consolidate.mjs report [--json]
import fs from 'node:fs';
import path from 'node:path';
import { fingerprint } from '../scripts/fingerprint.mjs';
import { readConflicts } from '../scripts/conflicts.mjs';
import { parseArgs, fail, toPosix } from '../scripts/util.mjs';
import { loadContext } from '../scripts/config.mjs';
import { readMemory, readSkills, projectRecords } from '../scripts/records.mjs';
import { domainRepos } from '../scripts/repo-knowledge.mjs';
import { dataPath, dataRel, layoutOf, topicWorkLabel } from '../scripts/layout.mjs';
import { untrackedKnowledge, topicResultsLabel } from '../scripts/materialy.mjs';
import { buildIndexes, indexLimit } from '../scripts/index.mjs';
import { tokens } from '../scripts/keys.mjs';
import { assembleRules } from '../scripts/rules.mjs';
import { checkProject } from '../scripts/skill-check.mjs';
import { readDenials, topDenials, denialsLine } from '../scripts/denials.mjs';
import { isDecisionLink, linkProblem, linkFix, FORMS, sourceProblem, scratchPaths, SOURCE_FORMS } from '../scripts/links.mjs';
import { operatorRepo, readPeople, peopleProblems } from '../scripts/people.mjs';
import { machineStores, sessionStores, machineRecords, storeRecords, sameStore, subjectMatch, subjectNames, recordType, decisionRefs, refProblem, removedDecisions, refFiles, displayPath, isTombstone, SUBJECT_TYPES, ID_LINE } from '../scripts/stores.mjs';

const args = parseArgs(process.argv.slice(2));
/** Days of hook refusals the report counts (P-076). */
const DENIAL_DAYS = 7;
const out = (s) => process.stdout.write(s + '\n');


/**
 * Repo knowledge of the domain (D-0002): counts per repo, HANDOVER.md over its limit, stale derived records (sources are
 * repo paths) and keys or skill names that live both in brain and in a repo (one subject, one home).
 */
export function repoReport(ctx, brainRecords) {
  if (!ctx.domain) return { repos: [], limits: [], stale: [], both: [] };
  const recs = projectRecords(ctx.domain, ctx.brainDir).filter((r) => !r.topic && (r.kind !== 'skill' || r.path.endsWith('/SKILL.md')));
  const max = ctx.policy?.limits?.repo_handover_lines ?? 150;
  const repos = [];
  const limits = [];
  for (const repo of domainRepos(ctx.domain, ctx.brainDir)) {
    const mine = recs.filter((r) => r.repo === repo.name);
    if (!mine.length) continue;
    const count = (k) => mine.filter((r) => r.kind === k).length;
    repos.push({ repo: repo.name, memory: count('memory'), decisions: count('decision'), runbooks: count('runbook'), skills: count('skill'), handover: mine.some((r) => r.kind === 'handover') });
    const kdir = dataPath(repo.dir, 'projectKnowledge');
    const ho = dataPath(kdir, 'repoHandover');
    if (fs.existsSync(ho)) {
      const lines = fs.readFileSync(ho, 'utf8').split('\n').length;
      if (lines > max) limits.push(`${repo.name}/${dataRel(repo.dir, 'projectKnowledge', dataRel(kdir, 'repoHandover'))} ${lines} lines > ${max}`);
    }
  }
  const stale = recs.filter((r) => r.origin === 'derived' && r.data.fingerprint && fingerprint(path.join(ctx.domain.root, r.repo), r.data.sources || []) !== r.data.fingerprint).map((r) => r.path);
  const brainKeys = new Map(brainRecords.map((r) => [`${r.kind}:${r.key}`, r.path]));
  const both = recs.filter((r) => r.kind !== 'handover' && brainKeys.has(`${r.kind}:${r.key}`)).map((r) => `${r.key}: ${brainKeys.get(`${r.kind}:${r.key}`)} + ${r.path}`);
  return { repos, limits, stale, both };
}


/**
 * One subject, one record (D-0028), over the stores of this session (its brain, the domain brain, the domain repos):
 * a project, service, person or tool record whose key, name or alias another store of the machine has too (both
 * paths); tombstones (a memory or decision body under 300 characters that only says where the record went); decision
 * references that do not resolve: a bare D-NNNN its own store lacks, a <store>/D-NNNN the named store lacks (path:line);
 * a bare D-NNNN its own store deleted (replaced, or removed on an operator order) is history (with the commit), not one of them;
 * IDs two decisions of one store share;
 * relates_to links of memory and decisions that resolve to none of the four forms, each with the save command that
 * drops or replaces it (D-0029; a decision link is in the decision reference list).
 */
export function identityReport(ctx) {
  const stores = machineStores(ctx);
  const mine = sessionStores(ctx);
  const others = machineRecords(ctx).filter((r) => r.kind === 'memory' && !r.topic && SUBJECT_TYPES.includes(recordType(r)));
  const duplicates = [];
  const seen = new Set();
  const tombstones = [];
  const refs = [];
  const history = [];
  const links = [];
  const ids = [];
  const sources = [];
  const scratch = [];
  for (const s of mine) {
    const recs = storeRecords(s, ctx.brainDir).filter((r) => !r.topic);
    // Two decisions with one ID in a store: two threads saving at once both got D-0033 (decision-id-race, 2026-11-13);
    // a bare D-NNNN reference then names two choices.
    const byId = new Map();
    for (const r of recs.filter((x) => x.kind === 'decision')) {
      const id = String(r.id || r.key || '').toUpperCase();
      if (id) byId.set(id, [...(byId.get(id) || []), displayPath(r)]);
    }
    for (const [id, paths] of byId) if (paths.length > 1) ids.push({ id, store: s.name, paths });
    for (const r of recs.filter((x) => x.kind === 'memory' && SUBJECT_TYPES.includes(recordType(x)))) {
      for (const o of others) {
        if (sameStore(o.storeOf, s)) continue;
        const how = subjectMatch(o, { key: r.key, names: subjectNames(r) });
        const pair = [displayPath(r), displayPath(o)].sort().join(' + ');
        if (!how || seen.has(pair)) continue;
        seen.add(pair);
        duplicates.push({ key: r.key, how, store: s.name, other: o.storeOf.name, paths: [displayPath(r), displayPath(o)] });
      }
    }
    for (const r of recs.filter((x) => (x.kind === 'memory' || x.kind === 'decision') && isTombstone(x.body))) tombstones.push(displayPath(r));
    for (const f of refFiles(s)) {
      for (const ref of decisionRefs(fs.readFileSync(f, 'utf8'), { skip: ID_LINE })) {
        const problem = refProblem(stores, s, ref, ctx.brainDir, { history: false });
        if (!problem) continue;
        // A bare D-NNNN the own store deleted (replaced, or removed on an operator order) is history: the
        // successor's supersedes and body keep it, and another store's D-NNNN of that number is not what it meant.
        const removedIn = !ref.store && removedDecisions(s).get(ref.id);
        if (removedIn) history.push(`${toPosix(f)}:${ref.line} ${ref.id} removed in ${removedIn}`);
        else refs.push(`${toPosix(f)}:${ref.line} ${problem}`);
      }
    }
    for (const r of recs.filter((x) => x.kind === 'memory' || x.kind === 'decision')) {
      for (const v of r.relates_to || []) {
        if (isDecisionLink(v)) continue;
        const problem = linkProblem(ctx, s, v);
        if (problem) links.push({ path: displayPath(r), value: v, problem, fix: linkFix(ctx, r, v) });
      }
      // D-0036: a source must outlive the work files, and a body naming scratch/ points at what the cleaning removes.
      for (const v of [r.data?.sources ?? r.sources ?? []].flat().filter((x) => x !== undefined && x !== null)) {
        const problem = sourceProblem(ctx, s, String(v));
        if (problem) sources.push(`${displayPath(r)}: ${problem}`);
      }
      const named = scratchPaths(r.body);
      if (named.length) scratch.push(`${displayPath(r)}: ${named.join(', ')}`);
    }
  }
  return { duplicates, tombstones, refs: [...new Set(refs)], removed: [...new Set(history)], links, ids, sources, scratch };
}

/**
 * People of the operator repo (spec 6.5): duplicates (two persons of one name) and alias collisions (a name, id or alias
 * of one person is the alias of another), between persons a find of one domain sees both. null: no operator repo here.
 */
export function peopleReport(env = process.env) {
  const repo = operatorRepo(env);
  if (!repo) return null;
  if (repo.error) return { error: repo.error, duplicates: [], collisions: [] };
  return peopleProblems(readPeople(repo.dir));
}

export function report(ctx) {
  const idx = buildIndexes(ctx.brainDir, ctx.policy);
  const memory = readMemory(ctx.brainDir);
  const stale = memory.filter((r) => r.origin === 'derived' && r.data.fingerprint && fingerprint(ctx.projectDir, r.data.sources || []) !== r.data.fingerprint).map((r) => r.path);
  const groups = new Map();
  for (const r of memory) {
    for (const t of tokens(String(r.key).replace(/^[a-z]+-/, ''))) {
      const g = `${r.type || r.key.split('-')[0]}:${t}`;
      groups.set(g, [...(groups.get(g) || []), r.path]);
    }
  }
  const duplicates = [...groups.entries()].filter(([, v]) => new Set(v).size > 1).map(([g, v]) => ({ token: g, paths: [...new Set(v)] }));
  const agentic = readSkills(ctx.brainDir).filter((s) => s.owner === 'agentic');
  const skillGroups = new Map();
  for (const s of agentic) {
    for (const t of tokens(`${s.skillName} ${s.description}`).filter((t) => t.length > 3)) skillGroups.set(t, [...(skillGroups.get(t) || []), s.path]);
  }
  const mergeable = [...skillGroups.entries()].filter(([, v]) => new Set(v).size > 1).map(([t, v]) => ({ token: t, paths: [...new Set(v)] }));
  const byOrigin = { operator: [], derived: [], observed: [], unknown: [] };
  for (const r of memory) (byOrigin[r.origin] || byOrigin.unknown).push(r.path);
  // P-022: assembled rules (core + project) against the limit, with the project rules the agent may condense.
  const assembled = assembleRules({ brainDir: ctx.brainDir, policy: ctx.policy, layers: ctx.layers });
  const rulesDir = dataPath(ctx.brainDir, 'rules');
  const projectRules = fs.existsSync(rulesDir) ? fs.readdirSync(rulesDir).filter((f) => f.endsWith('.md') && f !== 'README.md').map((f) => ({ name: f.replace(/\.md$/, ''), chars: fs.readFileSync(path.join(rulesDir, f), 'utf8').length })).sort((a, b) => b.chars - a.chars) : [];
  const rules = { chars: assembled.chars, lines: assembled.lines, projectChars: assembled.projectChars, projectLimit: assembled.projectLimit, over: assembled.overLimit, project: projectRules };
  const health = checkProject(ctx).filter((r) => r.findings.length).map((r) => ({ name: r.name, errors: r.findings.filter((f) => f.level === 'error').length, warns: r.findings.filter((f) => f.level === 'warn').length }));
  const repos = repoReport(ctx, [...memory, ...readSkills(ctx.brainDir)]);
  // P-076 (agent-alice/D-0094): the hook refusals of the last week by kind, a refusal that keeps coming back is a skill or a
  // rule to fix (the hook is only the safety net).
  const denials = topDenials(readDenials(ctx.brainDir, { days: DENIAL_DAYS }), { top: 5 });
  // Decisions over the limit: where they stand, by topic (no valid decision is deleted; those of one thing are merged).
  const byTopic = new Map();
  if (idx.counts.decisions > indexLimit(ctx.policy, 'decisions')) for (const d of idx.records.decisions) byTopic.set(d.data?.topic || '(no topic)', [...(byTopic.get(d.data?.topic || '(no topic)') || []), d.id || d.key]);
  const decisionGroups = [...byTopic].sort((x, y) => y[1].length - x[1].length).map(([topic, ids]) => ({ topic, ids }));
  return { decisionGroups, limits: [...idx.warnings, ...assembled.overLimit, ...repos.limits], counts: idx.counts, stale: [...stale, ...repos.stale], conflicts: readConflicts(ctx.brainDir), duplicates, mergeable, byOrigin, rules, health, repos, identity: identityReport(ctx), untracked: untrackedReport(ctx), denials, people: peopleReport() };
}

/** Untracked docs/ and materialy/ in the project and the domain repos (D-0032 C1): content there is not in git. */
function untrackedReport(ctx) {
  const dirs = new Map();
  if (ctx.projectDir) dirs.set(path.resolve(ctx.projectDir), path.basename(ctx.projectDir));
  for (const repo of domainRepos(ctx.domain, ctx.brainDir)) dirs.set(path.resolve(repo.dir), repo.name);
  const found = [];
  for (const [dir, name] of dirs) {
    const files = untrackedKnowledge(dir);
    if (files.length) found.push({ repo: name, dir, files });
  }
  return found;
}

try {
  const ctx = loadContext({ project: args.project });
  const r = report(ctx);
  if (args.json) {
    out(JSON.stringify(r, null, 2));
  } else {
    out(`counts: memory ${r.counts.memory}, decisions ${r.counts.decisions}, skills ${r.counts.skills}`);
    out(r.limits.length ? `over limit: ${r.limits.join('; ')}` : 'within limits');
    if (r.decisionGroups.length) out(`decisions by topic (merge the decisions of one thing into one new decision that keeps every rule still valid: save.mjs decision "<title>" --what ... --supersedes D-a,D-b; the replaced ones leave the index, git keeps them): ${r.decisionGroups.map((g) => `${g.topic} ${g.ids.length}${g.ids.length > 1 ? ` (${g.ids.join(' ')})` : ''}`).join('; ')}`);
    if (r.repos.repos.length) out(`repo knowledge: ${r.repos.repos.map((x) => `${x.repo} memory ${x.memory}, decisions ${x.decisions}, runbooks ${x.runbooks}, skills ${x.skills}${x.handover ? ', HANDOVER' : ''}`).join('; ')}`);
    out(`in brain and in a repo (keep one home: save.mjs move <path> --repo <repo>, or remove the repo copy with save --repo): ${r.repos.both.length ? r.repos.both.join('; ') : 'none'}`);
    out(`rules: ${r.rules.chars} chars, ${r.rules.lines} lines; project rules ${r.rules.projectChars} of ${r.rules.projectLimit} chars (condense, merge, remove those a core principle covers): ${r.rules.project.length ? r.rules.project.map((p) => `${p.name} ${p.chars}`).join(', ') : 'none'}`);
    out(`stale derived (fingerprint changed, re-derive or delete): ${r.stale.length ? r.stale.join(', ') : 'none'}`);
    if (r.conflicts.length) out(`open conflicts from the check of a save (settle: the script that owns the record that no longer holds changes it; an operator decision only on their word): ${r.conflicts.map((c) => `${c.a} <> ${c.b} (${c.relation}${c.why ? `: ${c.why}` : ''})`).join('; ')}`);
    out(`possible duplicate subjects (merge): ${r.duplicates.length ? r.duplicates.map((d) => `${d.token}: ${d.paths.join(' + ')}`).join('; ') : 'none'}`);
    out(`same subject in another store (one subject, one record: keep one, fold the other into it): ${r.identity.duplicates.length ? r.identity.duplicates.map((d) => `${d.key} (${d.how}, ${d.store} + ${d.other}): ${d.paths.join(' + ')}`).join('; ') : 'none'}`);
    out(`tombstones (short body pointing elsewhere: remove it with save.mjs memory <type> <name> --remove --reason "<why>", the record it names holds the subject): ${r.identity.tombstones.length ? r.identity.tombstones.join(', ') : 'none'}`);
    out(`decision IDs used twice in one store (renumber one to the next free ID and fix its references): ${r.identity.ids.length ? r.identity.ids.map((d) => `${d.id} (${d.store}): ${d.paths.join(' + ')}`).join('; ') : 'none'}`);
    out(`decision references that do not resolve (a bare D-NNNN is the own store, another store's decision is <store>/D-NNNN): ${r.identity.refs.length ? r.identity.refs.join('; ') : 'none'}`);
    if (r.identity.removed.length) out(`decision references to decisions the own store deleted, replaced or removed on an operator order (history, nothing to fix): ${r.identity.removed.join('; ')}`);
    out(`relates_to links that resolve to nothing (${FORMS}; run the command under each, a free word goes into the body): ${r.identity.links.length ? r.identity.links.map((l) => `\n  ${l.path}: ${l.problem}\n    ${l.fix}`).join('') : 'none'}`);
    out(`sources that do not last (${SOURCE_FORMS}; rewrite the record with --sources): ${r.identity.sources.length ? r.identity.sources.join('; ') : 'none'}`);
    const L = layoutOf(ctx.projectDir);
    // D-0056: the work files are in the topic home; data from outside goes to the sources of the project, a result to the work of the topic.
    const keep = topicResultsLabel(ctx.brainDir, ctx.projectDir, '<topic>');
    const sources = `${L.materialy}/<topic>/`;
    out(`work files named in a body (${topicWorkLabel(ctx.brainDir, ctx.projectDir)} is cleaned: save what matters to ${keep === sources ? sources : `${sources} (from outside) or ${keep} (a result of the work)`} and name that, or drop the path):${r.identity.scratch.length ? r.identity.scratch.join('; ') : 'none'}`);
    const pp = r.people;
    const pairs = (xs) => xs.map((x) => `${x.names.join(', ')}: ${x.paths.join(' + ')}`).join('; ') || 'none';
    out(!pp ? 'people (osoby/ of the operator repo): operator repo not configured (skill workflow:people)' : pp.error ? `people: ${pp.error}` : `people (osoby/ of the operator repo; propose the fix to the operator: merge a duplicate, change or drop the alias with people.mjs change): duplicates ${pairs(pp.duplicates)}; alias collisions ${pairs(pp.collisions)}`);
    out(`agentic skills sharing a tool/work token (merge only same tool): ${r.mergeable.length ? r.mergeable.map((m) => `${m.token}: ${m.paths.join(' + ')}`).join('; ') : 'none'}`);
    out(`skill health (skill-check.mjs <name> for details, skill workflow:skill-check): ${r.health.length ? r.health.map((h) => `${h.name} ${h.errors}e/${h.warns}w`).join(', ') : 'all ok'}`);
    out(`untracked ${L.docs}/ and ${L.materialy}/ (not in git, lost with the disk: commit them in that repo, keep one version of a document): ${r.untracked.length ? r.untracked.map((u) => `\n  ${u.repo}: ${u.files.slice(0, 5).join(', ')}${u.files.length > 5 ? `, … (+${u.files.length - 5})` : ''}\n    git -C ${u.dir} add ${dataRel(u.dir, 'docs')} ${dataRel(u.dir, 'materialy')} && git -C ${u.dir} commit -m "docs: track project knowledge"`).join('') : 'none'}`);
    out(`most frequent hook refusals in ${DENIAL_DAYS} d (P-076: a refusal that keeps coming back means the skill or rule that should lead the step does not; fix that skill or rule with save, or report a hook that is too strict to the workflow maintainer (error.mjs report); inputs: denials.mjs): ${denialsLine(r.denials)}`);
    out(`operator records (never deleted by the agent, only proposed): ${r.byOrigin.operator.length}`);
    out(`observed records (verify cheaply or delete): ${r.byOrigin.observed.length ? r.byOrigin.observed.join(', ') : 'none'}`);
  }
} catch (err) {
  fail(err.message);
}
