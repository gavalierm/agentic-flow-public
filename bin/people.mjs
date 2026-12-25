#!/usr/bin/env node
// Skill people (spec 6, 8): persons in osoby/ of the operator repo (configuration of the installation, plan O9).
//   people.mjs find <alias> [--domain [<domain>]] [--json]
//   people.mjs new <id> --name "<name>" [--aliases a,b] [--domains d1,d2] --content "<who, relation, preferences>" [--new]
//   people.mjs change <alias|id> [--domain [<domain>]] [--name ..] [--aliases a,b] [--domains d1,d2] [--content ..]
//   people.mjs fact <alias|id> --text "<one fact>" [--section kto|komunikacia|preferencie|roly|fakty|sukromne] [--source <operátor|url|...>] [--replaces "<part of the old fact>"]
//       adds one fact with its date; --replaces changes that one fact, with --text '' it removes it
//   people.mjs mentions <alias|id>   where the brains of the machine name the person: decisions, memory, topics, notes
//   people.mjs contacts <name>   the contacts of the operator by that name (sources of the installation, scripts/contacts.mjs)
//   people.mjs contacts --status | --add <source> --type carddav|vcard|command [--url <https>] [--site <domain>] [--secret <file.env>] [--user-key <k>] [--password-key <k>] [--path <file.vcf|folder>] [--command '["program","argument"]'] | --remove <source>
//       --status: does each source work, and how many contacts it gives (never who)
//   people.mjs harvest [--days <n>] [--out <plan.json>] | harvest --apply <plan.json>   facts about people the conversations hold
//   people.mjs field <alias|id> <key> [--value <v>]   an identifier or contact as a field: prints it, or writes it ('' removes)
//   people.mjs collect [--domain <d>] [--out <plan.json>] | collect --apply <plan.json>      (spec 11.8, plan O10)
//     --domain: only the brains of that domain (a domain migrates on its own); the plan names it and --apply checks it
// --domain without a value is the domain of the session. find with 0 or 2+ matches only reports; new and change refuse
// then: the agent chooses by the conversation and asks the operator only when it does not tell who it is.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, fail, toPosix } from '../scripts/util.mjs';
import { loadContext } from '../scripts/config.mjs';
import { contactLines, sourceLines, setSource } from '../scripts/contacts.mjs';
import { requireOperatorRepo, readPeople, findPeople, collectPlan, planLines, applyPlan, newPerson, changePerson, personFact, personField, peopleMentions, showPerson as show } from '../scripts/people.mjs';

const args = parseArgs(process.argv.slice(2));
const [cmd, ...rest] = args._;
const out = (s) => process.stdout.write(s + '\n');
const USAGE = 'usage: people.mjs find <alias> [--domain [<d>]] | new <id> --name "<name>" --content "..." [--aliases a,b] [--domains d1,d2] | fact <alias|id> --text "..." [--section <s>] [--source <s>] [--replaces "<part>"] | mentions <alias|id> | contacts <name> | contacts --status | contacts --add <source> --type carddav|vcard|command ... | contacts --remove <source> | harvest [--days <n>] [--out <plan.json>] [--apply <plan.json>] | change <alias|id> [--name] [--aliases] [--domains] | field <alias|id> <key> [--value <v>] | collect [--domain <d>] [--out <plan.json>] | collect --apply <plan.json>';

/** The domain the search is limited to: --domain <name>, bare --domain = the domain of the session, none = all. */
function domainOf() {
  if (args.domain === undefined) return null;
  if (args.domain !== true) return String(args.domain);
  const ctx = loadContext({ project: args.project, requireBrain: false });
  if (!ctx.domain?.root) fail('--domain without a name: this session has no domain; name it: --domain <domain>');
  return path.basename(ctx.domain.root);
}

async function find(repo) {
  const alias = rest.join(' ');
  if (!alias) fail(USAGE);
  const domain = domainOf();
  const hits = findPeople(readPeople(repo.dir), alias, domain);
  if (args.json) return out(JSON.stringify(hits.map(({ abs, data, ...p }) => p), null, 2));
  const where = domain ? ` in domain ${domain} or without a domain` : '';
  if (!hits.length) for (const line of await contactLines(alias)) out(line);
  if (!hits.length) return out(`no person "${alias}"${where}: go on without a record; what the conversation says about them makes a new one: people.mjs new; ask the operator who it is only when you cannot tell`);
  if (hits.length > 1) return out(`${hits.length} persons "${alias}"${where}: ${hits.map(show).join('; ')}\nchoose by the conversation; ask the operator which one only when it does not tell`);
  out(`${show(hits[0])}\n${fs.readFileSync(hits[0].abs, 'utf8').trim()}`);
}

function create(repo) {
  const id = rest[0];
  if (!id || rest.length > 1) fail(USAGE);
  for (const line of newPerson(repo, { id, name: args.name, aliases: args.aliases, domains: args.domains, content: args.content, source: args.source, another: !!args.new })) out(line);
}

function change(repo) {
  const alias = rest.join(' ');
  if (!alias) fail(USAGE);
  for (const line of changePerson(repo, { alias, domain: domainOf(), name: args.name, aliases: args.aliases, domains: args.domains, content: args.content, another: !!args.new })) out(line);
}

function fact(repo) {
  const alias = rest.join(' ');
  if (!alias || args.text === undefined) fail(USAGE);
  const str = (v) => (v === undefined || v === true ? undefined : String(v));
  for (const line of personFact(repo, { alias, domain: domainOf(), section: str(args.section), text: str(args.text) ?? '', source: str(args.source), replaces: str(args.replaces) ?? null })) out(line);
}

function mentions(repo) {
  const all = readPeople(repo.dir);
  const hits = findPeople(all, rest.join(' '), domainOf());
  if (hits.length !== 1) return find(repo);
  const found = peopleMentions(loadContext({ project: args.project, requireBrain: false }), hits[0], all);
  out(found.length ? found.map((m) => `${m.date} ${m.path}:${m.line}${m.more ? ` (+${m.more})` : ''}: ${m.text}`).join('\n') : `no brain of this machine names ${hits[0].name}`);
}

async function contacts() {
  const str = (v) => (v === undefined || v === true ? undefined : String(v));
  if (args.add !== undefined) {
    const file = (v) => (str(v) === undefined ? undefined : toPosix(path.resolve(str(v))));
    let command;
    try { command = str(args.command) === undefined ? undefined : JSON.parse(str(args.command)); } catch { fail('--command: a JSON list, e.g. \'["node","/path/contacts.mjs"]\'; nothing written'); }
    const source = { name: str(args.add), type: str(args.type), url: str(args.url), site: str(args.site), secret_file: file(args.secret), user_key: str(args['user-key']), password_key: str(args['password-key']), path: file(args.path), command };
    setSource(source.name, Object.fromEntries(Object.entries(source).filter(([, v]) => v !== undefined)));
  } else if (args.remove !== undefined) setSource(str(args.remove), null);
  if (args.add !== undefined || args.remove !== undefined || args.status) return out((await sourceLines()).join('\n'));
  if (!rest.length) fail(USAGE);
  const lines = await contactLines(rest.join(' '));
  out((lines.length ? lines : await sourceLines()).join('\n'));
}

async function harvest(repo) {
  const h = await import('../scripts/people-harvest.mjs');
  if (args.apply !== undefined) {
    if (args.apply === true) fail('harvest --apply <plan.json>');
    for (const line of h.applyHarvest(repo, JSON.parse(fs.readFileSync(path.resolve(String(args.apply)), 'utf8')).items)) out(line);
    return;
  }
  const days = Number(args.days === undefined ? 1 : args.days);
  if (!(days > 0)) fail('harvest --days <n>');
  const res = await h.harvest(repo, { from: Date.now() - days * 86_400_000 });
  if (args.out && args.out !== true) fs.writeFileSync(path.resolve(String(args.out)), JSON.stringify(res, null, 2) + '\n');
  for (const i of res.items) out(h.itemLine(i));
  out(`${res.items.length} item(s) from ${res.chars} characters of conversations, $${res.usd.toFixed(3)}${res.failed ? `, ${res.failed} part(s) failed` : ''}; nothing written, harvest --apply <plan.json> writes them`);
}

async function field(repo) {
  if (rest.length < 2) fail(USAGE);
  const key = rest[rest.length - 1];
  const alias = rest.slice(0, -1).join(' ');
  try {
    for (const line of personField(repo, { alias, domain: domainOf(), key, value: args.value })) out(line);
  } catch (err) {
    // A phone or e-mail the record does not hold: the contacts of the operator are the next place, shown at once.
    const hits = args.value === undefined && ['phone', 'email'].includes(key) ? findPeople(readPeople(repo.dir), alias, domainOf()) : [];
    fail([err.message, ...(hits.length === 1 ? await contactLines(hits[0].name) : [])].join('\n'));
  }
}

function collect(repo) {
  // Run inside a brain too (no .workflow.json there): the brains of the machine are found from it (mojprojekt 2026-11-16:
  // "brain unavailable: no brain configured" in the brain itself).
  const ctx = loadContext({ project: args.project, requireBrain: false });
  const domain = args.domain === undefined ? null : domainOf();
  if (args.apply !== undefined) {
    if (args.apply === true) fail('collect --apply <plan.json>: the list the operator approved');
    const plan = JSON.parse(fs.readFileSync(path.resolve(String(args.apply)), 'utf8'));
    for (const line of applyPlan(ctx, repo, plan)) out(line);
    return;
  }
  const plan = collectPlan(ctx, repo, { domain });
  if (args.out && args.out !== true) {
    fs.writeFileSync(path.resolve(String(args.out)), JSON.stringify(plan, null, 2) + '\n');
    out(`plan: ${toPosix(path.resolve(String(args.out)))} (${plan.people.length} person(s))`);
  }
  out(plan.people.length ? planLines(plan).join('\n') : `no records about people in the brains of ${domain ? `domain ${domain}` : 'this machine'}`);
  if (domain) out(`domain ${domain} only: the people of the other domains are collected when their domain migrates (collect --domain <d>)`);
  if (plan.people.length) out(`show this list to the operator; after the approval (edit the plan: id, name, aliases, domains, body; a record that is no person goes to "dropped" with a reason): people.mjs collect --apply <plan.json> writes it in one commit`);
}

try {
  const repo = requireOperatorRepo();
  if (cmd === 'find') await find(repo);
  else if (cmd === 'new') create(repo);
  else if (cmd === 'change') change(repo);
  else if (cmd === 'fact') fact(repo);
  else if (cmd === 'mentions') mentions(repo);
  else if (cmd === 'contacts') await contacts();
  else if (cmd === 'harvest') await harvest(repo);
  else if (cmd === 'field') await field(repo);
  else if (cmd === 'collect') collect(repo);
  else fail(USAGE);
} catch (err) {
  fail(err.message);
}
