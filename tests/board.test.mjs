// keep: guarded
// Brain board (operator 2026-12-07), the safety of its server: the machine has more users and a port of 127.0.0.1 is
// open to all of them, so no route answers without the token; the page opens a record only by a ref the board made,
// never by a path; nothing is written by a request; the file with the token is readable by its owner only. A link to a
// cited rule (operator 2026-12-10) names a file: it opens only when the file is one the board lists.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createBoardServer, writeBoardConfig, boardFile, boardConfig, tokenOk } from '../scripts/board/server.mjs';
import { ruleLinks, boardLink } from '../scripts/board/link.mjs';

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

test('a link to a cited rule opens only a file the board lists; the dialog gets the board address of a rule file', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'board-'));
  const env = { ...process.env, HOME: root, XDG_CACHE_HOME: path.join(root, 'cache') };
  const dom = path.join(root, 'dom'), brain = path.join(dom, 'b'), skill = path.join(brain, 'skills', 'agentic', 's');
  fs.mkdirSync(skill, { recursive: true });
  fs.mkdirSync(path.join(brain, 'topics'));
  fs.writeFileSync(path.join(dom, '.agentic-domain'), '{"brain":"b"}');
  spawnSync('git', ['init', '-q', brain]);
  fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: s\ndescription: d\n---\n');
  const rules = path.join(skill, 'writing-rules.md');
  fs.writeFileSync(rules, 'Tón: krátke vety.\nZnačky: X nepropaguj.\n');
  fs.writeFileSync(path.join(brain, 'README.md'), 'not a rule\n');
  fs.symlinkSync('/etc/passwd', path.join(skill, 'evil.md'));
  const server = createBoardServer({ root, env, token: TOKEN, port: 0, threads: noThreads });
  const port = await server.listen();
  const text = (file) => fetch(`http://127.0.0.1:${port}/api/text?k=${TOKEN}&file=${encodeURIComponent(file)}`);
  try {
    const ok = await text(rules);
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { ref: 'b:skill-text:skills/agentic/s/writing-rules.md', text: 'Tón: krátke vety.\nZnačky: X nepropaguj.\n', cut: false });
    for (const file of [path.join(brain, 'README.md'), path.join(skill, 'evil.md'), '/etc/passwd', boardFile(env), `${skill}/../../../../b/README.md`, 'skills/agentic/s/writing-rules.md']) {
      const res = await text(file);
      assert.equal(res.status, 404, file);
      assert.doesNotMatch(await res.text(), /root:|not a rule/);
    }
  } finally { await server.close(); }
  // The board address of a rule file a dialog cites; none without a public address, none for a file that is no rule.
  const url = 'https://brain.example.org';
  const cited = `Pravidlo [writing-rules.md:2](${rules}:2), https://github.com/a/README.md, ${path.join(brain, 'README.md')}`;
  assert.deepEqual(ruleLinks(cited, { brainDir: brain, url }), [{ file: rules, line: 2, link: `${url}/#s=file:${rules}:2` }]);
  assert.deepEqual(ruleLinks(cited, { brainDir: brain, url: null }), []);
  assert.equal(boardLink('/a b/c#d+e.md', { url }), `${url}/#s=file:/a%20b/c%23d%2Be.md`);
  // The public address stays when the server writes its pid.
  writeBoardConfig({ url }, env);
  writeBoardConfig({ port: 1, token: TOKEN, pid: 2 }, env);
  assert.equal(boardConfig(env).url, url);
  fs.rmSync(root, { recursive: true, force: true });
});
