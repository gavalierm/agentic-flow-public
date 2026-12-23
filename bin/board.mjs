#!/usr/bin/env node
// Brain board: one live page over every brain of this machine (what waits for the operator, the open topics, the
// notes, the knowledge, the disk). Read only. The page is served on 127.0.0.1 (with `lan on` also in the local network)
// and every link carries the token.
//   board.mjs start [--port <n>] [--root <dir>]     start the server in the background (or find the running one), print the link
//   board.mjs serve [--port <n>] [--root <dir>] [--follow-release]   run the server in this process; --follow-release
//                                                   (under a service manager that restarts it) ends it when the plugin
//                                                   moves to another version, so the page and the server are one code
//   board.mjs url                                   print the link of the board; starts it when none runs (not under a
//                                                   public address: a service keeps that one)
//   board.mjs stop                                  stop the server
//   board.mjs snapshot --out <page.html> [--root <dir>]   the page with the state inside, no server
//   board.mjs public [<https://…>|--clear]          the public address of the board (a tunnel): print, set or clear it
//   board.mjs lan [on|off]                          the board also in the local network of the machine (plain http, the
//                                                   token in the clear there; off by default): print, turn on or off
//   board.mjs page <page.html>                      the address that opens an HTML page of this machine in the browser (P-077);
//                                                   starts the board when none runs
//   board.mjs link <file>[:<line>]                  the address of a rule file on the board (P-061: a cited rule opens
//                                                   with one click, also from a dialog)
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs, fail } from '../scripts/util.mjs';
import { createBoardServer, boardConfig, writeBoardConfig, boardFile, BOARD_HOST } from '../scripts/board/server.mjs';
import { boardLink, publicUrl, boardHost, lanLinks, pageLink, alive, flowVersion, fileOutsideLoads, outsideLine } from '../scripts/board/link.mjs';

const args = parseArgs(process.argv.slice(2));
const cmd = args._[0];
const root = typeof args.root === 'string' ? args.root : null;
/** The link of this machine, then the links in the local network (`lan`), one a line. */
const link = (cfg) => [`http://${BOARD_HOST}:${cfg.port}/?k=${cfg.token}`, ...lanLinks(cfg)].join('\n');
/** How often a board under --follow-release looks at the version of the plugin (one small file). */
const FOLLOW_MS = 60_000;
/** The running board answers on its port with its token: a pid alone can be another process after a restart of the machine. */
async function answers(cfg) {
  try { const r = await fetch(`http://${BOARD_HOST}:${cfg.port}/api/state?k=${cfg.token}`, { signal: AbortSignal.timeout(1500), headers: { 'if-none-match': '"-"' } }); return r.ok; } catch { return false; }
}
/** Starts the board in the background and waits until it answers; fails when it does not. */
async function startBoard(cfg) {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'serve', '--port', String(cfg.port), ...(root ? ['--root', root] : [])], { detached: true, stdio: 'ignore' });
  child.unref();
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 100));
    if (await answers(boardConfig())) return;
  }
  fail(`board: the server did not start on port ${cfg.port}; run \`board.mjs serve\` to see why`);
}

try {
  const cfg = boardConfig();
  if (typeof args.port === 'string' && Number(args.port) > 0) cfg.port = Number(args.port);
  if (cmd === 'serve') {
    const server = createBoardServer({ root, token: cfg.token, port: cfg.port, host: boardHost(cfg) });
    try { await server.listen(); } catch (err) { fail(`board: port ${cfg.port} of ${boardHost(cfg)} is not free (${err.code || err.message}); the board may already run (board.mjs url), or give --port <n>`); }
    writeBoardConfig({ port: cfg.port, token: cfg.token, pid: process.pid, version: args['follow-release'] ? 'follow' : flowVersion() });
    process.stdout.write(`${link(cfg)}\n`);
    const stop = () => server.close().then(() => process.exit(0));
    process.on('SIGTERM', stop);
    process.on('SIGINT', stop);
    if (args['follow-release']) {
      const mine = flowVersion();
      // An unreadable file (the switch of the version runs) is no other version: wait for the next look.
      setInterval(() => { const now = flowVersion(); if (now && now !== mine) stop(); }, FOLLOW_MS).unref();
    }
  } else if (cmd === 'start') {
    if (!(await answers(cfg))) await startBoard(cfg);
    process.stdout.write(`${link(boardConfig())}\n`);
    process.exit(0);
  } else if (cmd === 'page') {
    const file = path.resolve(String(args._[1] || ''));
    if (!/\.html?$/i.test(file) || !fs.existsSync(file)) fail('usage: board.mjs page <page.html> (an existing HTML file)');
    // A board with a public address is kept running by a service; another one may run the version before an update.
    if (!cfg.url && !pageLink(file)) {
      if ((await answers(cfg)) && alive(cfg.pid)) { process.kill(cfg.pid, 'SIGTERM'); for (let i = 0; i < 30 && alive(cfg.pid); i++) await new Promise((r) => setTimeout(r, 100)); }
      await startBoard(cfg);
    }
    process.stdout.write(`${pageLink(file) || fail('board: no address of the page; see `board.mjs url`')}\n`);
    const out = fileOutsideLoads(file);
    if (out.length) process.stdout.write(`note: ${outsideLine(file, out)}\n`);
    process.exit(0);
  } else if (cmd === 'url') {
    // The operator asks for the page, not for a state (report-6b6b8054: "no board runs" and the agent said the page was down).
    if (!(await answers(cfg))) {
      if (cfg.url) fail('board: no board runs; its public address is kept by a service on this machine (board.mjs public), start that service');
      await startBoard(cfg);
    }
    process.stdout.write(`${link(boardConfig())}\n`);
  } else if (cmd === 'stop') {
    if (!(await answers(cfg)) || !alive(cfg.pid)) { process.stdout.write('board: no board runs\n'); process.exit(0); }
    process.kill(cfg.pid, 'SIGTERM');
    process.stdout.write(`board: stopped (pid ${cfg.pid})\n`);
  } else if (cmd === 'snapshot') {
    if (typeof args.out !== 'string') fail('usage: board.mjs snapshot --out <page.html> [--root <dir>]');
    const page = await createBoardServer({ root, token: cfg.token }).snapshot();
    fs.writeFileSync(args.out, page);
    process.stdout.write(`${path.resolve(args.out)}\n`);
    process.exit(0);
  } else if (cmd === 'public') {
    const given = args._[1];
    if (args.clear) { writeBoardConfig({ url: null }); process.stdout.write('board: no public address\n'); process.exit(0); }
    if (given !== undefined) {
      const url = publicUrl(String(given));
      if (!url) fail(`board: "${given}" is no https address (https://<host>)`);
      writeBoardConfig({ url });
    }
    process.stdout.write(`${boardConfig().url || 'board: no public address (board.mjs public https://<host>)'}\n`);
  } else if (cmd === 'lan') {
    // The address of the server changes only with a new server: a running one stops, a service manager starts it again,
    // else `board.mjs start` does.
    const want = args._[1];
    if (want !== undefined && want !== 'on' && want !== 'off') fail('usage: board.mjs lan [on|off]');
    if (want !== undefined && (want === 'on') !== cfg.lan) {
      writeBoardConfig({ lan: want === 'on' ? true : null });
      const running = (await answers(cfg)) && alive(cfg.pid);
      if (running) process.kill(cfg.pid, 'SIGTERM');
      process.stdout.write(`board: local network ${want}${running ? '; the running board was stopped, start it again: board.mjs start (a service starts it by itself)' : ''}\n`);
    }
    const now = boardConfig();
    process.stdout.write(now.lan ? `board: answers in the local network:\n${lanLinks(now).join('\n') || '(no IPv4 address of the machine)'}\n` : 'board: only this machine (127.0.0.1); board.mjs lan on opens it to the local network\n');
  } else if (cmd === 'link') {
    const m = /^(.*?)(?::(\d+))?$/.exec(String(args._[1] || ''));
    if (!m[1]) fail('usage: board.mjs link <file>[:<line>]');
    const link = boardLink(path.resolve(m[1]), { line: Number(m[2]) || 0 });
    if (!link) fail('board: no public address of the board (board.mjs public https://<host>); in the text of a reply link the file by its absolute path');
    process.stdout.write(`${link}\n`);
  } else fail(`usage: board.mjs start|serve|url|stop|snapshot|public|lan|page|link (board.mjs --help); state file ${boardFile()}`);
} catch (err) {
  fail(`board: ${err.message}`);
}
