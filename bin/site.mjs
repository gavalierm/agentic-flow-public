#!/usr/bin/env node
// Web sites of a project: reading a page by the ladder of tools, the entry step of a site, and the stops (scripts/web.mjs,
// operator 2026-12-23; scripts/site-session.mjs; report-d319d39a 2026-12-15: after a block an agent sent
// about 15 own requests with curl and fetch to the blocked domains; the hook now refuses them and names this command).
//   site.mjs get <url> [<url> ...] [--out <dir>] [--html] [--expect "<text>"]
//       the text of each page by fetch, then curl, then the browser with the profile of the site; the script climbs, prints
//       the step that passed and stops at 429, 503 and a captcha. --expect: a text the page must have (else the next step)
//   site.mjs entry [<domain> [fetch|curl|browser|blocked|none] --why "<reason with a date>"]
//       the step the ladder starts with on a site (policy web.entry of the brain, for all machines); without a domain: list
//   site.mjs status [<domain>]   the stopped and blocked domains of this project, until when and why, and the logins of
//                                the last 24 h per domain
import fs from 'node:fs';
import path from 'node:path';
import { fail, parseFlags } from '../scripts/util.mjs';
import { loadContext } from '../scripts/config.mjs';
import { readPolicyFile, writePolicyFile } from '../scripts/brain.mjs';
import { projectRoot, webStops, loginDir, bareDomain, domainOfUrl } from '../scripts/site-session.mjs';
import { browserPool, pageFileName, profileDir } from '../scripts/browser.mjs';
import { ENTRY_STEPS, createLadder } from '../scripts/web.mjs';

const USAGE = 'usage: site.mjs get <url> [<url> ...] [--out <dir>] [--html] [--expect "<text>"] | entry [<domain> [fetch|curl|browser|blocked|none] --why "<reason>"] | status [<domain>]';
const [cmd, ...rest] = process.argv.slice(2);
const out = (s) => process.stdout.write(`${s}\n`);
const when = (t) => new Date(t).toLocaleString('sk-SK');

function status(args) {
  const only = args[0] ? bareDomain(args[0]) : null;
  const root = projectRoot();
  const stops = webStops(root).filter((s) => !only || s.domain === only);
  for (const s of stops) out(`${s.domain} stopped until ${when(s.until)} (${s.kind}: ${s.reason})`);
  let logins = [];
  try { logins = fs.readdirSync(loginDir(root)).filter((f) => f.endsWith('.json') && !f.endsWith('-blok.json')); } catch { /* no login yet */ }
  for (const f of logins) {
    const d = f.slice(0, -5);
    if (only && d !== only) continue;
    let st = {};
    try { st = JSON.parse(fs.readFileSync(path.join(loginDir(root), f), 'utf8')); } catch { continue; }
    const tries = (st.attempts ?? []).filter((a) => Date.now() - a.at < 24 * 3600 * 1000);
    const stop = (st.stopUntil ?? 0) > Date.now() ? `; logins stopped until ${when(st.stopUntil)} (${st.reason})` : '';
    if (tries.length || stop) out(`${d} logins in 24 h: ${tries.length} (${tries.filter((a) => !a.ok).length} failed)${stop}`);
  }
  if (!stops.length && !logins.length) out(`no stop${only ? ` for ${only}` : ''} (${path.join(root, 'local')})`);
}

async function get(argv) {
  const { opts, pos } = parseFlags(argv, ['out', 'expect'], ['html'], USAGE);
  if (!pos.length) fail(USAGE);
  const urls = pos.map((u) => (/^https?:\/\//i.test(u) ? u : `https://${u}`));
  const root = projectRoot();
  if (opts.out) fs.mkdirSync(opts.out, { recursive: true });
  const pool = browserPool();
  const ladder = createLadder({ root, policy: loadContext({ requireBrain: false }).policy, browser: (domain, fn) => pool.use(profileDir(root, `web-${domain}`), fn) });
  // Sites beside each other, the pages of one site in order: a stop of the site then holds for the rest of its pages.
  const results = new Array(urls.length);
  const sites = Map.groupBy ? Map.groupBy(urls.keys(), (i) => domainOfUrl(urls[i])) : urls.reduce((m, u, i) => m.set(domainOfUrl(u), [...(m.get(domainOfUrl(u)) ?? []), i]), new Map());
  const queue = [...sites.values()];
  const worker = async () => { for (let list = queue.shift(); list; list = queue.shift()) for (const i of list) { try { results[i] = await ladder.get(urls[i], { expect: opts.expect }); } catch (err) { results[i] = { error: String(err.message) }; } } };
  try { await Promise.all(Array.from({ length: Math.min(4, queue.length) }, worker)); } finally { await pool.close(); }
  let failed = 0;
  const refused = new Map();
  urls.forEach((url, i) => {
    const r = results[i];
    if (r.error) { failed += 1; out(`${url} FAILED: ${r.error}`); return; }
    if (r.missing) failed += 1;
    if (r.tried.some((t) => t.includes('refuses this tool'))) refused.set(domainOfUrl(url), r.step);
    const file = r.html === undefined;
    const body = file ? r.body : opts.html ? r.html : r.text;
    const note = `${r.step}${r.url === url ? '' : `, from ${r.url}`}${r.missing ? `, INCOMPLETE: ${r.missing}` : ''}`;
    if (opts.out) {
      const ext = !file ? (opts.html ? 'html' : 'txt') : /^[a-z0-9]{1,5}$/i.exec(path.extname(new URL(r.url).pathname).slice(1))?.[0] ?? (/\/([a-z0-9]+)/i.exec(r.type)?.[1] || 'bin');
      const name = path.join(opts.out, pageFileName(url, i, ext));
      fs.writeFileSync(name, body);
      out(`${url} -> ${name} (${body.length} ${file ? 'bytes' : 'chars'}, ${note})`);
    } else if (file && !/json|text|xml|javascript/i.test(r.type)) { failed += 1; out(`${url} is a file (${r.type || 'no type'}, ${body.length} bytes): run again with --out <dir>`); } else out(`## ${url} (${note})\n${String(body)}`);
  });
  for (const [d, step] of refused) out(`${d} takes only the step ${step}; when that is lasting, keep it: site.mjs entry ${d} ${step} --why "<reason with a date>"`);
  if (failed) { out(`${failed} of ${urls.length} page(s) not read: that is not a page without the content; name it in Failures`); process.exitCode = 1; }
}

function entry(argv) {
  const { opts, pos } = parseFlags(argv, ['why'], [], USAGE);
  const ctx = loadContext({});
  const [site, step] = pos;
  if (!step) {
    const list = Object.entries(ctx.policy.web?.entry ?? {}).filter(([d]) => !site || d === bareDomain(site));
    out(list.length ? list.map(([d, e]) => `${d} ${e.step} (${e.why})`).join('\n') : `no entry${site ? ` for ${site}` : ''}: the ladder starts with fetch`);
    return;
  }
  const d = bareDomain(/^https?:/i.test(site) ? domainOfUrl(site) : site);
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) || ![...ENTRY_STEPS, 'none'].includes(step)) fail(USAGE);
  if (step !== 'none' && !opts.why) fail('--why "<reason with a date>" is missing: the next agent must know why the lighter steps are skipped');
  const policy = readPolicyFile(ctx.brainDir);
  const map = { ...policy.web?.entry };
  if (step === 'none') delete map[d]; else map[d] = { step, why: opts.why };
  out(writePolicyFile(ctx.brainDir, ctx.thread, { ...policy, web: { ...policy.web, entry: map } }, `web entry ${d}: ${step}`));
}

try {
  if (cmd === 'status') status(rest);
  else if (cmd === 'get') await get(rest);
  else if (cmd === 'entry') entry(rest);
  else fail(USAGE);
} catch (err) { fail(`site.mjs ${cmd}: ${String(err.message).split('\n')[0]}`); }
