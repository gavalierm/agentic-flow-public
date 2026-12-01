// Assemble rules from layers: core (workflow) -> exceptions (harness, machine, project, local) -> rules of the domain brain,
// the project brain and the repo (P-035, P-022, D-0025).
import path from 'node:path';
import { PLUGIN_ROOT, listFiles, readText } from './util.mjs';
import { normalizeKey } from './keys.mjs';
import { machineName } from './config.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { byTag } from './authors.mjs';
import { LAYOUT, dataPath, dataRel } from './layout.mjs';

export const LAYERS = ['harness', 'machine', 'project', 'local'];

export function splitBlocks(text) {
  const parts = String(text).replace(/\r\n/g, '\n').split(/^(?=### )/m);
  const preamble = parts[0]?.startsWith('### ') ? '' : parts.shift() || '';
  return { preamble, blocks: parts.filter((b) => b.startsWith('### ')).map((b) => ({ id: /^###\s+(P-\d{3})/.exec(b)?.[1] || null, text: b.replace(/\s*$/, '\n') })) };
}

export function parseExceptions(text, file, immutable) {
  const entries = [];
  const errors = [];
  for (const block of splitBlocks(text).blocks) {
    const head = block.text.split('\n')[0];
    if (!block.id) {
      errors.push(`${file}: exception "${head.replace(/^###\s*/, '')}" has no principle ID; refused (P-035)`);
      continue;
    }
    const wording = /^Znenie:\s*(.+)$/m.exec(block.text)?.[1]?.trim();
    const reason = /^Dôvod:\s*(.+)$/m.exec(block.text)?.[1]?.trim();
    if (immutable.includes(block.id)) {
      errors.push(`${file}: ${block.id} is immutable; exception refused (P-035)`);
      continue;
    }
    if (!wording) { errors.push(`${file}: ${block.id} has no "Znenie:"; refused (P-035)`); continue; }
    if (!reason) { errors.push(`${file}: ${block.id} has no "Dôvod:"; refused (P-035)`); continue; }
    entries.push({ id: block.id, wording, reason, title: head.replace(/^###\s+P-\d{3}:?\s*/, '').trim() });
  }
  return { entries, errors };
}

export function layerFiles(brainDir, { harness = 'claude-code', machine = machineName() } = {}) {
  if (!brainDir) return [];
  return [
    { layer: 'harness', file: dataPath(brainDir, 'exceptions', `harness-${normalizeKey(harness)}.md`) },
    { layer: 'machine', file: dataPath(brainDir, 'exceptions', `machine-${normalizeKey(machine)}.md`) },
    { layer: 'project', file: dataPath(brainDir, 'exceptions', 'project.md') },
    { layer: 'local', file: dataPath(brainDir, 'local', 'exceptions.md') },
  ];
}

/** Folders of project rules in order (D-0025): domain brain, project brain when it is another one, `<repo>/agentic/rules/`. */
export function ruleLayers(brainDir, layers = null) {
  if (!layers?.inDomain) return brainDir ? [{ dir: dataPath(brainDir, 'rules'), root: brainDir, own: true, heading: projectRules(brainDir) }] : [];
  return [
    { dir: dataPath(layers.domainBrain, 'rules'), root: layers.domainBrain, own: !layers.projectBrain, heading: layers.projectBrain ? `Pravidlá domény (brain \`${dataRel(layers.domainBrain, 'rules')}/\`):` : projectRules(layers.domainBrain) },
    layers.projectBrain && { dir: dataPath(layers.projectBrain, 'rules'), root: layers.projectBrain, own: true, heading: projectRules(layers.projectBrain) },
    layers.repo && { dir: dataPath(layers.repo.knowledge, 'rules'), root: layers.repo.knowledge, own: false, repo: layers.repo.name, heading: `Pravidlá repa ${layers.repo.name} (\`${dataRel(layers.repo.dir, 'projectKnowledge', dataRel(layers.repo.knowledge, 'rules'))}/\`):` },
  ].filter(Boolean);
}
const NO_EXCEPTIONS = 'Výnimky: žiadne';
/** Heading of the rules of a brain, with its rules folder by layout (dataRel of rules). */
const projectRules = (root) => `Pravidlá projektu (brain \`${root ? dataRel(root, 'rules') : LAYOUT.rules}/\`):`;
const ruleFiles = (dir) => listFiles(dir, (f) => f.endsWith('.md') && path.basename(f) !== 'README.md', { recursive: false });

/**
 * `layers` (loadContext): in a domain the exceptions come only from the domain brain and the rules from every layer of
 * ruleLayers; the project layer (its own brain, the repo) has no exceptions, its exception files are reported as refused.
 * Without layers, or outside a domain: exceptions and rules of brainDir, as before.
 *
 * `foreign(rel)`: name of the operator who added the project rule `rules/<file>` when it is another one (scripts/authors.mjs);
 * `shown` then carries `[by <name>]` on its heading. `text` stays without it: the hash, the sections and the limits are the
 * same on every machine.
 */
export function assembleRules({ brainDir = null, policy, harness = 'claude-code', machine = machineName(), coreDir = path.join(PLUGIN_ROOT, 'rules'), foreign = null, layers = null } = {}) {
  const immutable = policy?.immutable_principles || [];
  const core = listFiles(coreDir, (f) => f.endsWith('.md') && path.basename(f) !== 'README.md', { recursive: false });
  const blocks = [];
  const preambles = [];
  for (const file of core) {
    const { preamble, blocks: b } = splitBlocks(readText(file, ''));
    if (preamble.trim()) preambles.push(preamble.trim());
    blocks.push(...b);
  }
  // Chars of the workflow rules alone, before a project layer changes them: the project budget counts only what a project adds.
  const coreChars = [...preambles.length ? [preambles.join('\n\n')] : [], ...blocks.map((b) => b.text.trimEnd()), NO_EXCEPTIONS].join('\n\n').length + 1;
  const applied = [];
  // The wording of each applied exception (the last layer wins), for the rule gate (scripts/rule-gate.mjs, agent-alice/D-0094).
  const wordings = new Map();
  const errors = [];
  const extra = [];
  const exceptionsBrain = layers?.inDomain ? layers.domainBrain : brainDir;
  for (const { layer, file } of layerFiles(exceptionsBrain, { harness, machine })) {
    const text = readText(file, null);
    if (text === null) continue;
    const rel = path.relative(exceptionsBrain, file).split(path.sep).join('/');
    const { entries, errors: e } = parseExceptions(text, rel, immutable);
    errors.push(...e);
    for (const entry of entries) {
      const target = blocks.find((b) => b.id === entry.id);
      const text = `### ${entry.id}${entry.title ? `: ${entry.title}` : ''} (výnimka: ${layer})\n${entry.wording}\n`;
      const extraTarget = extra.find((b) => b.id === entry.id);
      if (target) target.text = text;
      else if (extraTarget) extraTarget.text = text;
      else extra.push({ id: entry.id, text });
      const prev = applied.find((a) => a.id === entry.id);
      if (prev) prev.layer = layer; else applied.push({ id: entry.id, layer });
      wordings.set(entry.id, { id: entry.id, layer, wording: entry.wording });
    }
  }
  if (layers?.inDomain) {
    const refused = [];
    if (layers.projectBrain) refused.push(...layerFiles(layers.projectBrain, { harness, machine }).map((l) => l.file));
    if (layers.repo) refused.push(...ruleFiles(dataPath(layers.repo.knowledge, 'exceptions')));
    for (const file of refused.filter((f) => readText(f, null) !== null)) {
      errors.push(`${path.relative(path.dirname(layers.domainBrain), file).split(path.sep).join('/')}: the project layer has no exceptions, only the domain brain grants them; not applied (D-0025)`);
    }
  }
  // Project rules: one record per file in rules/ of each layer (written by `save rule`, P-024, P-039, D-0025).
  const ruleSections = ruleLayers(brainDir, layers).map(({ dir, root, own, heading }) => ({
    heading,
    rules: ruleFiles(dir).map((file) => {
      const { data, body } = parseFrontmatter(readText(file, ''));
      const title = data.title || path.basename(file, '.md');
      const by = foreign && own ? foreign(dataRel(root, 'rules', path.basename(file))) : null;
      return body.trim() ? { text: `### ${title}\n${body.trim()}`, shown: `### ${title}${byTag(by)}\n${body.trim()}` } : null;
    }).filter(Boolean),
  }));
  const compose = (which) => {
    const parts = [];
    if (preambles.length) parts.push(preambles.join('\n\n'));
    parts.push(...blocks.map((b) => b.text.trimEnd()));
    for (const { heading, rules } of ruleSections) if (rules.length) parts.push(heading, ...rules.map((r) => r[which]));
    if (extra.length) parts.push('Výnimky z princípov mimo jadra:', ...extra.map((b) => b.text.trimEnd()));
    parts.push(applied.length ? `Výnimky: ${applied.map((a) => `${a.id} (${a.layer})`).join(', ')}` : NO_EXCEPTIONS);
    if (errors.length) parts.push(`Odmietnuté výnimky: ${errors.join('; ')}`);
    return parts.join('\n\n') + '\n';
  };
  const text = compose('text');
  const shown = compose('shown');
  const lines = text.split('\n').length - 1;
  const chars = text.length;
  const limits = policy?.limits || {};
  const overLimit = [];
  if (lines > (limits.rules_lines ?? 200)) overLimit.push(`rules ${lines} lines > ${limits.rules_lines ?? 200}`);
  // Two budgets (report-9f221972): the workflow rules filled the one shared limit, so a project with one rule of 726 chars
  // was told to condense its rules and could save none. A project can shorten only what it added.
  const projectChars = chars - coreChars;
  const projectLimit = limits.project_rules_chars ?? 3000;
  if (coreChars > (limits.rules_chars ?? 10000)) overLimit.push(`workflow rules ${coreChars} chars > ${limits.rules_chars ?? 10000}`);
  if (projectChars > projectLimit) overLimit.push(`project rules ${projectChars} chars > ${projectLimit}`);
  return { text, shown, applied, exceptions: [...wordings.values()], errors, lines, chars, coreChars, projectChars, projectLimit, overLimit };
}
