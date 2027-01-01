#!/usr/bin/env node
// Threads of the old T3 projects of a domain (one project per repo) move to the domain project at its root (domain mode,
// operator 2026-12-21), with the RPC of the T3 menu "Move to project…". --dry lists them only.
//   t3-move.mjs <domain root> [--dry]
import path from 'node:path';
import { parseArgs, fail } from '../scripts/util.mjs';
import { moveDomainThreads, moveLines } from '../scripts/t3-move.mjs';

const args = parseArgs(process.argv.slice(2), { words: 1 });
const root = args._[0];
if (!root) fail('usage: t3-move.mjs <domain root> [--dry]');
try {
  const dry = !!args.dry;
  const res = await moveDomainThreads(path.resolve(root), { dry });
  for (const l of moveLines(res, { dry })) process.stdout.write(`${l}\n`);
  if (res.failed.length) process.exitCode = 1;
} catch (err) {
  fail(`t3-move: ${err.message}`);
}
