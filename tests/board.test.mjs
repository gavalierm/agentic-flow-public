// keep: guarded
// Brain board (operator 2026-12-07), the safety of its server: the machine has more users and a port of 127.0.0.1 is
// open to all of them, so no route answers without the token; the page opens a record only by a ref the board made,
// never by a path; nothing is written by a request; the file with the token is readable by its owner only. A link to a
// cited rule (operator 2026-12-10) names a file: it opens only when the file is one the board lists. The two writes to
// T3 (operator 2026-12-10), the thread of a topic and the instruction to discard it, need the token in a header; a held
// topic opens its holder, the instruction goes to the holder of this machine only, one write a topic. An archived holder
// opens nothing in T3 (operator 2026-12-15): a new thread takes its topic over. The order to process notes (operator
// 2026-12-15) needs the token in a header too and starts one thread a click.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createBoardServer, writeBoardConfig, boardFile, boardConfig, tokenOk } from '../scripts/board/server.mjs';
import { createThreads } from '../scripts/board/threads.mjs';
import { ruleLinks, boardLink, boardHost, pageLink, pagePath } from '../scripts/board/link.mjs';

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
  // The local network is the operator's choice of a machine (plain http there): off until `board.mjs lan on`.
  assert.equal(boardHost(boardConfig(env)), '127.0.0.1');
  writeBoardConfig({ lan: true }, env);
  assert.equal(boardHost(boardConfig(env)), '0.0.0.0');
  fs.rmSync(root, { recursive: true, force: true });
});

test('the thread of a topic and its discard: token in a header only, the holder of this machine, one write a topic', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'board-'));
  const env = { ...process.env, HOME: root, XDG_CACHE_HOME: path.join(root, 'cache'), WORKFLOW_MACHINE_ID: 'm' };
  const dom = path.join(root, 'dom'), brain = path.join(dom, 'b'), web = path.join(dom, 'web');
  const topic = (id, rec, holder = null) => {
    fs.mkdirSync(path.join(brain, 'topics', id), { recursive: true });
    fs.writeFileSync(path.join(brain, 'topics', id, 'topic.json'), JSON.stringify(rec));
    if (holder) fs.writeFileSync(path.join(brain, 'topics', id, 'holder.json'), JSON.stringify(holder));
  };
  topic('free', { title: 'Free', project: 'web' });
  topic('held', { title: 'Held', project: 'web' }, { thread: 't-1', machine: 'm' });
  topic('away', { title: 'Away', project: 'web' }, { thread: 't-2', machine: 'other' });
  topic('gone', { title: 'Gone', project: 'web' }, { thread: 't-3', machine: 'm' });
  topic('old', { title: 'Old', project: 'web' }, { thread: 't-4', machine: 'm' });
  fs.writeFileSync(path.join(dom, '.agentic-domain'), '{"brain":"b"}');
  spawnSync('git', ['init', '-q', brain]);
  spawnSync('git', ['init', '-q', web]);
  const calls = [];
  const threads = {
    ...noThreads,
    start: async (dir, message) => { calls.push([dir, message]); await new Promise((r) => setTimeout(r, 20)); return { id: 'n-1', link: 'https://t3/threads/e/n-1', app: 't3code://threads/e/n-1' }; },
    get: async (id) => ({ id, link: `https://t3/threads/e/${id}`, app: `t3code://threads/e/${id}`, archived: id === 't-3' || id === 't-4' }),
    send: async (id, message) => { calls.push([id, message]); await new Promise((r) => setTimeout(r, 20)); return { id, link: `https://t3/threads/e/${id}`, app: null }; },
  };
  const server = createBoardServer({ root, env, token: TOKEN, port: 0, threads });
  const port = await server.listen();
  const post = (kind) => (key, headers = { 'x-board-k': TOKEN }, q = '') => fetch(`http://127.0.0.1:${port}/api/${kind}${q}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ key }) });
  const start = post('start'), discard = post('discard');
  try {
    // The token of the address or of the cookie writes nothing: another site can send both.
    for (const send of [start, discard]) {
      assert.equal((await send('b/free', {})).status, 403);
      assert.equal((await send('b/free', { cookie: `board_k=${TOKEN}` }, `?k=${TOKEN}`)).status, 403);
      assert.equal((await send('b/free', { 'x-board-k': 'b'.repeat(48) })).status, 403);
    }
    // A held topic opens its holder, a topic held on another machine and an unknown one get nothing.
    assert.equal((await (await start('b/held')).json()).link, 'https://t3/threads/e/t-1');
    for (const send of [start, discard]) {
      assert.equal((await (await send('b/away')).json()).ok, false);
      assert.equal((await (await send('b/../../x')).json()).ok, false);
    }
    assert.deepEqual(calls, []);
    // Discard: two clicks at once give the holder the operator's instruction once.
    await Promise.all([discard('b/held'), discard('b/held')]);
    assert.deepEqual(calls, [['t-1', 'Pokyn operátora (brain board): tému held skartuj, nebudem sa jej venovať. Zruš ju bez triáže a zlúčenia: done --topic --cancel --topic-id held.']]);
    calls.length = 0;
    // T3 refuses a message to an archived holder: a new thread takes the topic over on the operator's click, then cancels it.
    await discard('b/gone');
    assert.deepEqual(calls, [[dom, 'Pokyn operátora (brain board): tému gone drží vlákno t-3, ktoré je archivované. Prevezmi ju: topic.mjs claim gone --force --operator-approved. Pokyn operátora (brain board): tému gone skartuj, nebudem sa jej venovať. Zruš ju bez triáže a zlúčenia: done --topic --cancel --topic-id gone.']]);
    calls.length = 0;
    // T3 opens no archived thread (operator 2026-12-15): the click on the thread of the topic starts one that takes it over.
    const taken = await (await start('b/old')).json();
    assert.deepEqual(calls, [[dom, 'Pokyn operátora (brain board): tému old drží vlákno t-4, ktoré je archivované. Prevezmi ju: topic.mjs claim old --force --operator-approved.']]);
    assert.equal(taken.link, 'https://t3/threads/e/n-1');
    calls.length = 0;
    // Two clicks at once start one thread, in the project of the domain (operator 2026-12-21), with the fixed message.
    const [a, b] = await Promise.all([start('b/free'), start('b/free')].map((p) => p.then((r) => r.json())));
    assert.deepEqual(calls, [[dom, 'Zaber tému free']]);
    assert.equal(a.app, 't3code://threads/e/n-1');
    assert.equal(b.id, 'n-1');
  } finally { await server.close(); }
  fs.rmSync(root, { recursive: true, force: true });
});

test('the order to process notes (operator 2026-12-15): token in a header only, one topic, open notes only, one thread a click', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'board-'));
  const env = { ...process.env, HOME: root, XDG_CACHE_HOME: path.join(root, 'cache'), WORKFLOW_MACHINE_ID: 'm' };
  const dom = path.join(root, 'dom'), brain = path.join(dom, 'b'), web = path.join(dom, 'web');
  fs.mkdirSync(path.join(brain, 'notes', 'shop'), { recursive: true });
  fs.mkdirSync(path.join(brain, 'topics'));
  fs.writeFileSync(path.join(brain, 'policy.json'), '{"data_layout":"2.1"}');
  const note = (id, state, topic) => fs.writeFileSync(path.join(brain, 'notes', 'shop', `${id}.md`), `---\ntitle: "${id}"\nstate: ${state}\ncreated: "2026-12-15T10:00:00.000Z"\n${topic ? `topic: ${topic}\n` : ''}---\ntext\n`);
  note('n1', 'open', 'x');
  note('n2', 'open', null);
  note('n3', 'processed', 'x');
  fs.writeFileSync(path.join(dom, '.agentic-domain'), '{"brain":"b"}');
  spawnSync('git', ['init', '-q', brain]);
  spawnSync('git', ['init', '-q', web]);
  // T3 starts a thread only in its project: the brain of a domain is none, its repo is one (2026-12-15).
  const calls = [];
  const threads = { ...noThreads, start: async (dir, message) => { if (dir === brain || dir === dom) return null; /* no project of T3 there: a domain that is not moved yet */ calls.push([dir, message]); await new Promise((r) => setTimeout(r, 20)); return { id: 'n-1', link: 'https://t3/threads/e/n-1', app: null }; } };
  const server = createBoardServer({ root, env, token: TOKEN, port: 0, threads });
  const port = await server.listen();
  const post = (body, headers = { 'x-board-k': TOKEN }) => fetch(`http://127.0.0.1:${port}/api/notes`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  try {
    assert.equal((await post({ brain: 'b', channel: 'shop' }, {})).status, 403);
    assert.equal((await post({ brain: 'b', channel: 'shop' }, { cookie: `board_k=${TOKEN}` })).status, 403);
    // A pile with no open note and an unknown channel start nothing.
    assert.equal((await (await post({ brain: 'b', channel: 'shop', topic: 'none' })).json()).ok, false);
    assert.equal((await (await post({ brain: 'b', channel: '../x' })).json()).ok, false);
    assert.deepEqual(calls, []);
    // A topic: its open notes by id; two clicks at once start one thread, in the repo of the domain T3 takes.
    await Promise.all([post({ brain: 'b', channel: 'shop', topic: 'x' }), post({ brain: 'b', channel: 'shop', topic: 'x' })]);
    assert.deepEqual(calls, [[web, 'Pokyn operátora (brain board): spracuj zápisky n1 kanála shop. Prečítaj ich (save.mjs note shop --list), každý vyrieš a uzavri: save.mjs note shop <id> --state processed|rejected --reason "…".']]);
    calls.length = 0;
    // No request orders a whole channel (operator 2026-12-15: "a dangerous button").
    assert.equal((await (await post({ brain: 'b', channel: 'shop' })).json()).ok, false);
    assert.deepEqual(calls, []);
  } finally { await server.close(); }
  fs.rmSync(root, { recursive: true, force: true });
});

test('a page opens by its signed address only, in a sandbox; a page of a closed topic shows its last result', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'board-'));
  const env = { ...process.env, HOME: root, XDG_CACHE_HOME: path.join(root, 'cache'), XDG_CONFIG_HOME: path.join(root, 'config') };
  const dom = path.join(root, 'dom'), brain = path.join(dom, 'b'), topic = path.join(brain, 'topics', 't');
  fs.mkdirSync(path.join(topic, 'tmp'), { recursive: true });
  fs.writeFileSync(path.join(dom, '.agentic-domain'), '{"brain":"b"}');
  const g = (...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: brain });
  g('init', '-q');
  fs.writeFileSync(path.join(brain, 'policy.json'), '{"data_layout":"2.1"}');
  const page = path.join(topic, 'tmp', 'report (1).html');
  fs.writeFileSync(page, '<title>R</title><p>verzia z tmp</p>');
  fs.writeFileSync(path.join(topic, '.tema.json'), JSON.stringify({ subject: 'S', results: { 'report.html': { from: 'topics/t/tmp/report (1).html', via: 'preview' } } }));
  fs.writeFileSync(path.join(topic, 'report.html'), '<!doctype html><p>uložený výsledok</p>');
  g('add', '-f', 'topics/t/.tema.json', 'topics/t/report.html'); g('commit', '-qm', 'r');
  const server = createBoardServer({ root, env, token: TOKEN, port: 0, threads: noThreads });
  const port = await server.listen();
  const get = (p) => fetch(`http://127.0.0.1:${port}${p}`);
  try {
    assert.equal(pageLink(page, env), null, 'no board, no address');
    writeBoardConfig({ port, token: TOKEN, pid: process.pid, version: 'follow' }, env);
    const link = pageLink(page, env);
    assert.doesNotMatch(link, /[() ]|aaaa/, 'a Markdown link keeps it whole and it does not carry the token');
    const ok = await fetch(link);
    assert.equal(ok.status, 200);
    assert.match(await ok.text(), /^<!doctype html>[\s\S]*verzia z tmp/);
    // Its own opaque origin: a script of the page reads neither the board nor its cookie.
    const csp = ok.headers.get('content-security-policy');
    assert.match(csp, /^sandbox /); assert.doesNotMatch(csp, /allow-same-origin/); assert.match(csp, /default-src 'none'/);
    assert.equal(ok.headers.get('set-cookie'), null);
    // The signature is of one file: not of another page, not of a file that is no page, also when the board made it.
    const sig = /\/page\/([\w-]+)\//.exec(link)[1];
    for (const p of [`/page/${sig}${path.join(topic, 'report.html')}`, `/page/${'A'.repeat(22)}${page.replace(/[ ()]/g, encodeURIComponent)}`, `/page/${sig}/etc/passwd`, pagePath('/etc/passwd', TOKEN), pagePath(boardFile(env), TOKEN)]) {
      const res = await get(p);
      assert.equal(res.status, 403, p);
      assert.doesNotMatch(await res.text(), /root:|uložený/);
    }
    // Alice 2026-12-23: an address of another page with its path changed. The browser with the cookie of the board (the
    // token, which signs any page) goes to the signed address; a file that is no page stays refused.
    const cookie = { headers: { cookie: `board_k=${TOKEN}` }, redirect: 'manual' };
    const moved = await fetch(`http://127.0.0.1:${port}/page/${'A'.repeat(22)}${page.replace(/[ ()]/g, encodeURIComponent)}`, cookie);
    assert.equal(moved.status, 302);
    assert.equal(`http://127.0.0.1:${port}${moved.headers.get('location')}`, link);
    assert.equal((await fetch(`http://127.0.0.1:${port}/page/${sig}/etc/passwd`, cookie)).status, 403);
    assert.equal((await fetch(`http://127.0.0.1:${port}/page/${'A'.repeat(22)}${page.replace(/[ ()]/g, encodeURIComponent)}`, { headers: { cookie: `board_k=${'b'.repeat(48)}` }, redirect: 'manual' })).status, 403, 'a wrong cookie');
    server.board.refresh();
    const shown = server.board.state().topics.find((t) => t.id === 't').artifacts;
    assert.deepEqual(shown.map((a) => `http://127.0.0.1:${port}${a.page}`), [link], 'the topic on the board lists the page');
    // The topic closes: its work file and its record go, the old link keeps the last saved result.
    fs.rmSync(topic, { recursive: true });
    g('add', '-A'); g('commit', '-qm', 'done');
    assert.match(await (await fetch(link)).text(), /uložený výsledok/);
    assert.equal((await get(pagePath(path.join(topic, 'tmp', 'x.html'), TOKEN))).status, 404);
  } finally { await server.close(); }
  fs.rmSync(root, { recursive: true, force: true });
});

test('a holder thread moved to the project of its domain is not archived (2026-12-29: a click would take its topic over by force)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'board-'));
  const cacheFile = path.join(dir, 'board-threads.json');
  fs.writeFileSync(cacheFile, JSON.stringify({ moved: 'repo', put: 'repo' }));
  const row = (threadId, projectId, archived = false) => ({ threadId, projectId, archived, title: threadId, link: `https://t3/threads/e/${threadId}` });
  const run = async (cmd, args) => (args.includes('list') ? [] : { thread: args.includes('moved') ? row('moved', 'domain') : row('put', 'repo', true) });
  const threads = createThreads({ cacheFile, run, readColors: async () => null, policy: { thread_title: { command: 't3 thread show --json' } } });
  await threads.refresh(['moved', 'put']);
  const all = threads.all();
  assert.deepEqual([all.moved.archived, all.moved.project, all.put.archived], [false, 'domain', true]);
  assert.equal(JSON.parse(fs.readFileSync(cacheFile, 'utf8')).moved, 'domain');
  fs.rmSync(dir, { recursive: true, force: true });
});
