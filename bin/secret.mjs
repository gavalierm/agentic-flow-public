#!/usr/bin/env node
// Secrets of local/tajomstva/ and their copy in Bitwarden (P-018, P-059). Values come on stdin and are never printed.
//   secret.mjs save <file in local/tajomstva/> [--key <NAME>] < <value>    a value the operator gave or you made: Bitwarden
//                                                       first, when it is connected, then the file (new or changed)
//   secret.mjs renew <file> [--key <NAME>] < <value>    a new value of an access already stored; the old one stays beside
//   secret.mjs list [<word>]                            names in Bitwarden
//   secret.mjs restore <name in Bitwarden> <file>       writes a lost file again; never over an existing one
//   secret.mjs sync                                     sends what the end of a turn could not (all repos of the domain)
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, fail } from '../scripts/util.mjs';
import { secretText, writeSecret } from '../scripts/secrets.mjs';
import { bitwarden, listSecrets, storeFirst, syncSecrets, secretFilesOf, skipped } from '../scripts/bitwarden.mjs';

const args = parseArgs(process.argv.slice(2), { words: { save: 2, renew: 2, list: 2, restore: 3 } });
const [cmd, a, b] = args._;
const USAGE = 'usage: secret.mjs save|renew <file in local/tajomstva/> [--key <NAME>] < <value> | list [<word>] | restore <name> <file> | sync';
const out = (s) => process.stdout.write(`${s}\n`);
const bw = bitwarden();
const store = () => bw || fail('Bitwarden is not connected on this machine ("bitwarden" in ~/.config/agentic-flow/config.json: token_file, project)');
try {
  if ((cmd === 'save' || cmd === 'renew') && a && args.key !== true) {
    if (process.stdin.isTTY) fail('the value comes on stdin; nothing written');
    const next = secretText(a, fs.readFileSync(0, 'utf8'), { key: args.key || null, create: cmd === 'save' });
    // Bitwarden first (operator 2026-12-30). When it fails the file is written anyway: the value must not be lost twice.
    let kept = 'Bitwarden is not connected';
    if (bw) { try { kept = `Bitwarden: ${storeFirst(bw, next.real, next.text)}`; } catch (err) { kept = `NOT in Bitwarden (${err.message}); the end of the turn tries again`; } }
    const old = writeSecret(next);
    out(`${cmd === 'save' ? 'saved' : 'renewed'} ${a}${args.key ? ` (${args.key})` : ''}; ${kept}${old ? `; the old value is kept in ${old}` : ''}. Check it with a read-only call`);
  } else if (cmd === 'list') {
    const names = listSecrets(store()).map((s) => s.key).filter((k) => !a || k.toLowerCase().includes(a.toLowerCase())).sort();
    out(names.length ? names.join('\n') : 'no such name');
  } else if (cmd === 'restore' && a && b) {
    const hit = listSecrets(store()).find((s) => s.key === a);
    if (!hit) fail(`no secret "${a}" in Bitwarden (secret.mjs list)`);
    if (fs.existsSync(b)) fail(`${b} exists; nothing written`);
    writeSecret({ ...secretText(b, hit.value, { create: true }), text: hit.value });
    out(`restored ${b}`);
  } else if (cmd === 'sync') {
    const { loadContext } = await import('../scripts/config.mjs');
    const { domainRepos } = await import('../scripts/repo-knowledge.mjs');
    const ctx = loadContext();
    const files = secretFilesOf([ctx.brainDir, ctx.projectDir, ctx.domain?.root, ...domainRepos(ctx.domain, ctx.brainDir).map((r) => r.dir)]);
    const { stored, failed } = syncSecrets(store(), files);
    for (const n of stored) out(`Bitwarden: ${n}`);
    for (const f of files) { const why = skipped(f, bw); if (why) out(`left out: ${path.basename(f)} (${why})`); }
    for (const l of failed) out(`NOT stored: ${l}`);
    if (failed.length) process.exitCode = 1;
  } else fail(USAGE);
} catch (err) { fail(err.message); }
