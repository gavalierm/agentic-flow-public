#!/usr/bin/env node
// The stops of the sites of a project (scripts/site-session.mjs; report-d319d39a 2026-12-15: after a block an agent sent
// about 15 own requests with curl and fetch to the blocked domains; the hook now refuses them and names this command).
//   site.mjs status [<domain>]   the stopped and blocked domains of this project, until when and why, and the logins of
//                                the last 24 h per domain
import fs from 'node:fs';
import path from 'node:path';
import { fail } from '../scripts/util.mjs';
import { projectRoot, webStops, loginDir, bareDomain } from '../scripts/site-session.mjs';

const USAGE = 'usage: site.mjs status [<domain>]';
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

try {
  if (cmd === 'status') status(rest);
  else fail(USAGE);
} catch (err) { fail(`site.mjs ${cmd}: ${String(err.message).split('\n')[0]}`); }
