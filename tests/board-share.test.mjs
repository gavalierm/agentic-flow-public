// keep: guarded
// A link that opens a file of a brain without a login (operator 2026-12-31): it opens that one file and nothing else, it
// ends, and an agent makes none without the operator's yes. Guards scripts/board/share.mjs and board.mjs share.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createBoardServer, writeBoardConfig } from '../scripts/board/server.mjs';
import { pagePath } from '../scripts/board/link.mjs';
import { createShare, revokeShare } from '../scripts/board/share.mjs';

const TOKEN = 'a'.repeat(48);
const noThreads = { enabled: false, version: () => '', all: () => ({}), refresh: async () => false };

test('a share link opens one file with no login, never the board, a private file or a secret, and it ends', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'share-')));
  const env = { ...process.env, HOME: root, XDG_CACHE_HOME: path.join(root, 'cache'), XDG_CONFIG_HOME: path.join(root, 'config') };
  const dom = path.join(root, 'dom'), brain = path.join(dom, 'b');
  const put = (rel, text) => { const f = path.join(brain, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
  fs.mkdirSync(brain, { recursive: true });
  fs.writeFileSync(path.join(dom, '.agentic-domain'), '{"brain":"b"}');
  put('policy.json', '{"data_layout":"2.1"}');
  spawnSync('git', ['init', '-q'], { cwd: brain });
  const page = put('topics/t/tmp/navrh.html', '<p>návrh</p>'), md = put('topics/t/x.md', '---\ntopic: t\n---\n# Nadpis\n<script>1</script>');
  const video = put('topics/t/v.mp4', Buffer.from([0, 1, 2, 3, 4, 5]));
  const server = createBoardServer({ root, env, token: TOKEN, port: 0, threads: noThreads });
  const port = await server.listen();
  const at = (p, init) => fetch(`http://127.0.0.1:${port}${p}`, init);
  const post = (body, k = TOKEN) => at('/api/share', { method: 'POST', headers: { 'x-board-k': k }, body: JSON.stringify(body) });
  const open = (file, init) => at(`/s/${createShare(file, { env }).token}`, init);
  try {
    // No public address (its self-check would call it), then one that answers nothing.
    assert.equal((await (await post({ page: pagePath(page, TOKEN) })).json()).ok, false);
    writeBoardConfig({ url: 'https://127.0.0.1:1', token: TOKEN }, env);
    assert.equal((await post({ page: pagePath(page, TOKEN) }, 'b'.repeat(48))).status, 403, 'the token of the board shares, nobody else');
    assert.equal((await (await post({ page: `/page/${'A'.repeat(22)}${page}` })).json()).ok, false, 'an unsigned page');
    const made = await (await post({ page: pagePath(page, TOKEN) })).json();
    assert.equal(made.ok, true); assert.equal(made.open, false, 'a link nobody outside can open is told');
    const link = new URL(made.link).pathname;
    const res = await at(link);
    assert.equal(res.status, 200); assert.match(await res.text(), /návrh/);
    const csp = res.headers.get('content-security-policy');
    assert.match(csp, /^sandbox /); assert.doesNotMatch(csp, /allow-same-origin/);
    assert.equal(res.headers.get('set-cookie'), null);
    assert.equal((await at('/api/state', { headers: { cookie: `board_k=${link.slice(3)}` } })).status, 403, 'the token of a share opens no board');
    for (const p of ['/s/', '/s/x', `${link}/../../api/state`, `${link}x`, `/s/${'A'.repeat(24)}`, `${link}/x`]) assert.notEqual((await at(p)).status, 200, p);
    const text = await (await open(md)).text();
    assert.match(text, /<h1>Nadpis/); assert.doesNotMatch(text, /<script>|topic: t/);
    const part = await open(video, { headers: { range: 'bytes=2-3' } });
    assert.equal(part.status, 206); assert.deepEqual([...new Uint8Array(await part.arrayBuffer())], [2, 3]);
    // Also a record made past the check of the command shows none of these; a link swapped in later neither.
    fs.writeFileSync(path.join(root, 'out.txt'), 'von');
    const swapped = put('topics/t/s.txt', 'a'), swap = createShare(swapped, { env }).token;
    fs.rmSync(swapped); fs.symlinkSync(path.join(root, 'out.txt'), swapped);
    assert.equal((await at(`/s/${swap}`)).status, 404, 'a link out of the brain');
    for (const f of [path.join(root, 'out.txt'), put('local/tajomstva/k.txt', 'Heslo-9x7k'), put('topics/t/h.md', 'vstup: Heslo-9x7k'), put('.git/config', 'x'), put('.env', 'A=1'), put('topics/t/k.txt', `ghp_${'a1B2'.repeat(9)}`)]) assert.equal((await open(f)).status, 404, f);
    const old = createShare(video, { env, days: 1, now: Date.now() - 2 * 86400e3 });
    assert.equal((await at(`/s/${old.token}`)).status, 404, 'ended');
    revokeShare(made.id, env);
    const gone = await at(link);
    assert.equal(gone.status, 404); assert.equal(await gone.text(), await (await at(`/s/${'A'.repeat(24)}`)).text());
    // The command of an agent: refused with no yes of the operator in a dialog.
    const cli = spawnSync(process.execPath, [new URL('../bin/board.mjs', import.meta.url).pathname, 'share', page, '--root', root], { env: { ...env, CLAUDE_CODE_SESSION_ID: '' }, encoding: 'utf8' });
    assert.notEqual(cli.status, 0); assert.match(cli.stderr, /has not approved/); assert.doesNotMatch(cli.stdout, /\/s\//);
  } finally { await server.close(); }
  fs.rmSync(root, { recursive: true, force: true });
});
