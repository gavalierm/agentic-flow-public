// keep: guarded
// Brain board (operator 2026-12-07), the safety of its server: the machine has more users and a port of 127.0.0.1 is
// open to all of them, so no route answers without the token; the page opens a record only by a ref the board made,
// never by a path; nothing is written by a request; the file with the token is readable by its owner only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBoardServer, writeBoardConfig, boardFile, tokenOk } from '../scripts/board/server.mjs';

const TOKEN = 'a'.repeat(48);
const noThreads = { enabled: false, refresh: async () => false, version: () => '', all: () => ({}) };

test('the board answers only with its token, reads only, and opens no file by a path', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'board-'));
  const env = { ...process.env, HOME: root, XDG_CACHE_HOME: path.join(root, 'cache') };
  const server = createBoardServer({ root, env, token: TOKEN, port: 0, threads: noThreads });
  const port = await server.listen();
  const get = (p, init) => fetch(`http://127.0.0.1:${port}${p}`, init);
  try {
    for (const route of ['/', '/api/state', '/api/threads', '/api/scan', '/api/events', '/api/text?ref=x']) {
      assert.equal((await get(route)).status, 403, `${route} without the token`);
      assert.equal((await get(`${route}${route.includes('?') ? '&' : '?'}k=${'b'.repeat(48)}`)).status, 403, `${route} with a wrong token`);
    }
    assert.equal((await get(`/api/state?k=${TOKEN}`, { method: 'POST' })).status, 405);
    const state = await get(`/api/state?k=${TOKEN}`);
    assert.equal(state.status, 200);
    assert.deepEqual((await state.json()).topics, []);
    for (const ref of ['/etc/passwd', '../../etc/passwd', 'brain:decision:../../../etc/passwd', boardFile(env)]) {
      const res = await get(`/api/text?k=${TOKEN}&ref=${encodeURIComponent(ref)}`);
      assert.equal(res.status, 404, ref);
      assert.doesNotMatch(await res.text(), /root:/);
    }
    const page = await get(`/?k=${TOKEN}`);
    assert.equal(page.status, 200);
    assert.match(page.headers.get('content-security-policy'), /default-src 'none'/);
    // The cookie of the page opens the board with no `k` (a tunnel address); a wrong cookie, or a wrong `k` beside the right cookie, does not.
    const cookie = page.headers.get('set-cookie').split(';')[0];
    assert.match(page.headers.get('set-cookie'), /HttpOnly; SameSite=Lax$/);
    assert.equal((await get('/api/state', { headers: { cookie } })).status, 200);
    assert.equal((await get('/api/state', { headers: { cookie: `board_k=${'b'.repeat(48)}` } })).status, 403);
    assert.equal((await get(`/api/state?k=${'b'.repeat(48)}`, { headers: { cookie } })).status, 403);
  } finally { await server.close(); }
  assert.equal(tokenOk(TOKEN.slice(1), TOKEN), false);
  writeBoardConfig({ port, token: TOKEN, pid: 1 }, env);
  assert.equal(fs.statSync(boardFile(env)).mode & 0o777, 0o600);
  fs.rmSync(root, { recursive: true, force: true });
});
