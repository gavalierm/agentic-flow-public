#!/usr/bin/env node
// find.mjs <query> | --relates-to <path> | --similar <key>   [--json]
// A text query also lists the scripts of the skills that hold its words in the file name or the first comment line.
// Searches every knowledge store of the machine (D-0028); a match outside the session brain names its store.
// An exact match does not hide the other records with the words: they follow under "also:", skills first (ALSO_MAX).
// No match in key, name, title, aliases or description: the record bodies (D-0029), each path with its lines that hold the most query words.
import { parseArgs, fail } from '../scripts/util.mjs';
import { loadContext } from '../scripts/config.mjs';
import { findAll, findWordsAll, findBodyAll, findClosestAll, findRelatesToAll, findSimilarAll, formatMatches, withAuthors } from '../scripts/find.mjs';
import { recordAuthors } from '../scripts/authors.mjs';
import { catalogConfig } from '../scripts/catalog/config.mjs';
import { findCatalog, formatCatalogBlock } from '../scripts/catalog/find.mjs';
import { listTopicRecords } from '../scripts/topic-files.mjs';
import { findScripts } from '../scripts/skill-scripts.mjs';
import path from 'node:path';
import { toPosix } from '../scripts/util.mjs';
import { readConflicts } from '../scripts/conflicts.mjs';

/** Word matches printed after an exact match (2026-12-19: `find dataforseo` gave one memory record and hid both skills). */
const ALSO_MAX = 8;
const DECISION_ID = /(^|\/)D-\d{4}$/i;
/** The open conflicts (scripts/conflicts.mjs) of the records shown: the check of a save found them, nobody settled them. */
function conflictLines(brainDir, shown) {
  const paths = new Set(shown.map((m) => m.path));
  return readConflicts(brainDir).filter((c) => paths.has(c.a) || paths.has(c.b)).map((c) => `open conflict (${c.relation}): ${c.a} <> ${c.b}: ${c.why || c.quote}`);
}
function alsoMatches(ctx, q, exact) {
  if (DECISION_ID.test(q.trim())) return [];
  const seen = new Set(exact.map((m) => m.path));
  const rest = findWordsAll(ctx, q).filter((m) => !seen.has(m.path));
  return [...rest.filter((m) => m.kind === 'skill'), ...rest.filter((m) => m.kind !== 'skill')];
}

/** Topics of the session brain with the id `q`, open or closed (a closed one also in the hidden archive, D-0060). */
function topicMatches(brainDir, q) {
  if (!brainDir || !q) return [];
  return [...listTopicRecords(brainDir), ...listTopicRecords(brainDir, { closed: true })]
    .filter((t) => t.id === q)
    .map((t) => `${toPosix(path.relative(brainDir, t.dir))}/: topic ${t.id} (${t.topic.state || 'open'}${t.hidden ? ', hidden archive' : ''})`);
}

const args = parseArgs(process.argv.slice(2));
try {
  const ctx = loadContext({ project: args.project });
  let matches;
  let label;
  let catalog = null; // data catalog block (only for a text query and a repo with a source)
  let topics = []; // topic folders of that id (text query, not in --json)
  let also = []; // word matches beside an exact match (text query, not in --json)
  let scripts = []; // scripts of the skills by file name and first comment line (text query, not in --json)
  if (args['relates-to']) {
    matches = findRelatesToAll(ctx, args['relates-to']);
    label = `relates-to ${args['relates-to']}`;
  } else if (args.similar) {
    matches = findSimilarAll(ctx, args.similar);
    label = `similar ${args.similar}`;
  } else {
    const q = args._.join(' ');
    if (!q) fail('usage: find.mjs <query> | --relates-to <path> | --similar <key>');
    matches = findAll(ctx, q);
    label = q;
    try { topics = topicMatches(ctx.brainDir, q.trim()); } catch { topics = []; }
    try { scripts = args.json ? [] : findScripts(ctx.brainDir, q); } catch { scripts = []; }
    if (matches.length && !args.json) also = alsoMatches(ctx, q, matches);
    if (!matches.length) {
      matches = findWordsAll(ctx, q);
      if (matches.length && !args.json) process.stdout.write(`no exact match: ${q}; word matches:\n`);
    }
    if (!matches.length) {
      matches = findBodyAll(ctx, q);
      if (matches.length && !args.json) process.stdout.write(`no match in key, name, aliases or description: ${q}; in the body of:\n`);
    }
    if (!matches.length) {
      matches = findClosestAll(ctx, q);
      if (matches.length && !args.json) process.stdout.write(`no record has all the words: ${q}; closest:\n`);
    }
    try {
      const cfg = catalogConfig(ctx.projectDir);
      if (cfg.enabled) catalog = { cfg, res: findCatalog(cfg, q, { limit: ctx.policy?.limits?.catalog_find_lines ?? cfg.find.max_lines }) };
    } catch { /* the catalog never breaks the brain search */ }
  }
  // A record of another operator carries their name (scripts/authors.mjs); a brain of one author prints as before.
  if (matches.length && ctx.brainDir) matches = withAuthors(matches, recordAuthors(ctx.brainDir));
  if (args.json) {
    // without a catalog the output is the same array as before; with one, a catalog key joins it
    process.stdout.write(JSON.stringify(catalog ? { matches, catalog: catalog.res.matches } : matches) + '\n');
  } else {
    if (matches.length || !(topics.length || scripts.length)) process.stdout.write((matches.length ? formatMatches(matches) : `no match: ${label}`) + '\n');
    if (also.length) process.stdout.write(`also:\n${formatMatches(also.slice(0, ALSO_MAX))}\n${also.length > ALSO_MAX ? `+${also.length - ALSO_MAX} more: add a word to the query\n` : ''}`);
    if (topics.length) process.stdout.write(topics.join('\n') + '\n');
    if (scripts.length) process.stdout.write(scripts.join('\n') + '\n');
    let conflicts = [];
    try { conflicts = conflictLines(ctx.brainDir, [...matches, ...also.slice(0, ALSO_MAX)]); } catch { /* derived data never breaks the search */ }
    if (conflicts.length) process.stdout.write(`${conflicts.join('\n')}\n`);
    if (catalog && catalog.res.total) process.stdout.write(formatCatalogBlock(catalog.res, catalog.cfg) + '\n');
  }
} catch (err) {
  fail(err.message);
}
