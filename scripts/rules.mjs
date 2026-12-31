// Assemble rules from layers: core (workflow) -> rules of the domain brain, the project brain and the repo (P-035, P-022,
// D-0025). A layer adds rules; none replaces a core rule. Exception files are not read (operator 2026-12-10: an exception
// lets the agent decide on its own; the one saved exception was a stale copy of P-003 that contradicted the core).
import path from 'node:path';
import { PLUGIN_ROOT, listFiles, readText } from './util.mjs';
import { parseFrontmatter } from './frontmatter.mjs';
import { byTag } from './authors.mjs';
import { serverPersona } from './secrets.mjs';
import { LAYOUT, dataPath, dataRel } from './layout.mjs';

export function splitBlocks(text) {
  const parts = String(text).replace(/\r\n/g, '\n').split(/^(?=### )/m);
  const preamble = parts[0]?.startsWith('### ') ? '' : parts.shift() || '';
  return { preamble, blocks: parts.filter((b) => b.startsWith('### ')).map((b) => ({ id: /^###\s+(P-\d{3})/.exec(b)?.[1] || null, text: b.replace(/\s*$/, '\n') })) };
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
/** Heading of the rules of a brain, with its rules folder by layout (dataRel of rules). */
const projectRules = (root) => `Pravidlá projektu (brain \`${root ? dataRel(root, 'rules') : LAYOUT.rules}/\`):`;
const ruleFiles = (dir) => listFiles(dir, (f) => f.endsWith('.md') && path.basename(f) !== 'README.md', { recursive: false });

/**
 * Who runs the servers of this installation, as a sentence of P-058 (operator 2026-12-31: "agent mi dáva úlohy ohľadom
 * Cloudflare, pritom má Bob"). The core rule says "not what an agent can do", but nothing in the context of a thread named
 * that agent: it wrote "I have no access to Cloudflare, it is your step". A rule and not a line of the start: a running
 * thread gets it as a changed section. Null without `server_persona` and in the brain of that persona.
 */
export function serverRule(brainDir, env = process.env) {
  const name = serverPersona(env);
  if (!name || (brainDir && path.basename(brainDir).toLowerCase().replace(/^agent-/, '') === name)) return null;
  return `Servery, hosting, Cloudflare a DNS spravuje agent @${name}: krok aj prístup žiadaj poštou od neho (\`comms send --to @${name}/main\`), nie od operátora; operátorovi ho daj, až keď odpovie, že ho urobiť nemôže.`;
}

/**
 * `layers` (loadContext): in a domain the rules of every layer of ruleLayers; without layers, or outside a domain, the
 * rules of brainDir.
 *
 * `foreign(rel)`: name of the operator who added the project rule `rules/<file>` when it is another one (scripts/authors.mjs);
 * `shown` then carries `[by <name>]` on its heading. `text` stays without it: the hash, the sections and the limits are the
 * same on every machine.
 */
export function assembleRules({ brainDir = null, policy, coreDir = path.join(PLUGIN_ROOT, 'rules'), foreign = null, layers = null } = {}) {
  const core = listFiles(coreDir, (f) => f.endsWith('.md') && path.basename(f) !== 'README.md', { recursive: false });
  const blocks = [];
  const preambles = [];
  for (const file of core) {
    const { preamble, blocks: b } = splitBlocks(readText(file, ''));
    if (preamble.trim()) preambles.push(preamble.trim());
    blocks.push(...b);
  }
  // Chars of the workflow rules alone, before a project layer changes them: the project budget counts only what a project adds.
  const coreChars = [...preambles.length ? [preambles.join('\n\n')] : [], ...blocks.map((b) => b.text.trimEnd())].join('\n\n').length + 1;
  // The fact of this machine is no text of the core nor of a project: it counts in no budget.
  const server = serverRule(brainDir);
  const target = server && blocks.find((b) => b.id === 'P-058');
  if (target) target.text = `${target.text.trimEnd()} ${server}\n`;
  const machineChars = target ? server.length + 1 : 0;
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
    return parts.join('\n\n') + '\n';
  };
  const text = compose('text');
  const shown = compose('shown');
  const lines = text.split('\n').length - 1;
  const chars = text.length;
  const limits = policy?.limits || {};
  const overLimit = [];
  // The limits live in policy/policy.json only (DRY); every caller passes a policy composed over it (loadPolicy).
  if (lines > limits.rules_lines) overLimit.push(`rules ${lines} lines > ${limits.rules_lines}`);
  // Two budgets (report-9f221972): the workflow rules filled the one shared limit, so a project with one rule of 726 chars
  // was told to condense its rules and could save none. A project can shorten only what it added.
  const projectChars = chars - coreChars - machineChars;
  const projectLimit = limits.project_rules_chars;
  if (coreChars > limits.rules_chars) overLimit.push(`workflow rules ${coreChars} chars > ${limits.rules_chars}`);
  if (projectChars > projectLimit) overLimit.push(`project rules ${projectChars} chars > ${projectLimit}`);
  return { text, shown, lines, chars, coreChars, projectChars, projectLimit, overLimit };
}
