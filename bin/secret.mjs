#!/usr/bin/env node
// Renews a stored access (P-059, P-018): <command of the service> | secret.mjs renew <file in local/tajomstva/> [--key <NAME>]
// The new value comes on stdin and is never printed; the old one stays beside the file. --key: one line of a .env file.
import fs from 'node:fs';
import { parseArgs, fail } from '../scripts/util.mjs';
import { renewSecret } from '../scripts/secrets.mjs';

const args = parseArgs(process.argv.slice(2));
const [cmd, file] = args._;
if (cmd !== 'renew' || !file || args.key === true) fail('usage: <command of the service> | secret.mjs renew <file in local/tajomstva/> [--key <NAME>]');
if (process.stdin.isTTY) fail('the new value comes on stdin; nothing written');
try {
  const kept = renewSecret(file, fs.readFileSync(0, 'utf8'), { key: args.key || null });
  process.stdout.write(`renewed ${file}${args.key ? ` (${args.key})` : ''}; the old value is kept in ${kept}. Check the new one with a read-only call\n`);
} catch (err) { fail(err.message); }
