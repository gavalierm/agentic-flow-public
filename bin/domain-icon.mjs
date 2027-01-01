#!/usr/bin/env node
// The icon of a domain project in T3 (operator 2026-12-21): icon.svg in the brain (git), copied to the domain root as
// favicon.svg. The session start takes the icon of a repo by itself; this sets one by hand.
//   domain-icon.mjs status [--project <domain root>]
//   domain-icon.mjs set <file .svg|.png|.ico|.jpg|.webp> [--project <domain root>]
//   domain-icon.mjs monogram [--text <1-2 letters>] [--color <T3 colour name|#hex>] [--project <domain root>]   (default: as T3 shows the name)
//   domain-icon.mjs t3 [--project <domain root>]      the T3 project shows the root icon (when it has no icon of its own)
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, fail, toPosix } from '../scripts/util.mjs';
import { loadContext } from '../scripts/config.mjs';
import { domainRootBrainDir } from '../scripts/layout.mjs';
import { DOMAIN_ICON, ROOT_ICON, iconSvg, monogramSvg, findRepoIcon, hasDomainIcon, writeDomainIcon, syncDomainIcon, t3ProjectIcon, missingIconLine } from '../scripts/domain-icon.mjs';

const args = parseArgs(process.argv.slice(2), { words: { set: 2 } });
const cmd = args._[0];
if (!['status', 'set', 'monogram', 't3'].includes(cmd)) fail('usage: domain-icon.mjs status | set <file> | monogram [--text XY] [--color name|#hex] | t3   [--project <domain root>]');

// A repo of a domain names the root above it: the icon belongs to the domain project.
let root = path.resolve(typeof args.project === 'string' ? args.project : process.cwd());
if (!domainRootBrainDir(root) && domainRootBrainDir(path.dirname(root))) root = path.dirname(root);
if (!domainRootBrainDir(root)) fail(`${toPosix(root)} is no domain root (.agentic-domain with a brain): the icon belongs to a domain project`);

try {
  if (cmd === 'status') {
    const found = hasDomainIcon(root) ? null : findRepoIcon(root);
    process.stdout.write(hasDomainIcon(root)
      ? `icon: ${DOMAIN_ICON} in the brain, ${fs.existsSync(path.join(root, ROOT_ICON)) ? `copied to ${toPosix(path.join(root, ROOT_ICON))}` : 'not copied yet (session start or domain-icon.mjs t3)'}\n`
      : found ? `no icon in the brain; the next session start takes ${found.repo}/${found.rel}\n` : `${missingIconLine(root)}\n`);
  } else if (cmd === 't3') {
    syncDomainIcon(root);
    process.stdout.write(`${(await t3ProjectIcon(root)) || 'T3: nothing to set (the project has an icon of its own, or no root icon)'}\n`);
  } else {
    const name = path.basename(root);
    let svg;
    if (cmd === 'set') {
      const file = args._[1];
      if (!file) fail('usage: domain-icon.mjs set <file .svg|.png|.ico|.jpg|.webp>');
      svg = iconSvg(path.resolve(file), name);
      if (!svg) fail(`${file}: no icon (an SVG, or a PNG, ICO, JPG, WEBP, GIF of at most 256 KB, not empty)`);
    } else svg = monogramSvg(name, { text: typeof args.text === 'string' ? args.text : null, color: typeof args.color === 'string' ? args.color : null });
    const ctx = loadContext({ project: root });
    writeDomainIcon(ctx, svg, cmd === 'set' ? path.basename(args._[1]) : 'monogram');
    const t3 = await t3ProjectIcon(root).catch((err) => `T3: icon path not set (${err.message}); the T3 menu of the project sets it`);
    process.stdout.write(`icon of ${name} written to the brain (${DOMAIN_ICON}) and copied to ${toPosix(path.join(root, ROOT_ICON))}${t3 ? `\n${t3}` : ''}\n`);
  }
} catch (err) {
  fail(`domain-icon: ${err.message}`);
}
