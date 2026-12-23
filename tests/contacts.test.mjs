// keep: guarded
// Contact sources (operator 2026-12-24): the book is never listed, the password goes only to the configured host and is
// never printed, and a namesake never gets into a record by itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { parseVcards, matchContacts, contactLines, sourceLines, setSource, sourceProblem } from '../scripts/contacts.mjs';

const card = (name, tel, more = '') => `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:${name}\r\nitem1.TEL;type=CELL:${tel}\r\n${more}END:VCARD\r\n`;
const BOOK = card('Fero Zelenka', '0900 111 222', 'EMAIL:fero@example.com\r\nORG:Example\\, s.r.o.;\r\n') + card('Eva Zelenková', '0900 333 444') + Array.from({ length: 9 }, (_, i) => card(`Peter Test${i}`, `0911 00${i}`)).join('');

function install() {
  const dir = mkdtempSync(path.join(tmpdir(), 'contacts-'));
  const config = path.join(dir, 'config.json');
  fs.writeFileSync(config, JSON.stringify({ operator_repo: '/x' }));
  return { dir, config, env: { WORKFLOW_INSTALL_CONFIG: config } };
}

test('a file and a program as sources: the asked person only, at most 5, everyday first name and case; a broken source stops no other', async () => {
  const { dir, config, env } = install();
  try {
    fs.writeFileSync(path.join(dir, 'book.vcf'), BOOK);
    setSource('file', { name: 'file', type: 'vcard', path: path.join(dir, 'book.vcf') }, env);
    setSource('program', { name: 'program', type: 'command', command: [process.execPath, '-e', `process.stdout.write("BEGIN:VCARD\\nFN:"+process.env.WORKFLOW_CONTACT_QUERY+"\\nEND:VCARD\\n")`] }, env);
    setSource('gone', { name: 'gone', type: 'vcard', path: path.join(dir, 'gone.vcf') }, env);
    assert.equal(JSON.parse(fs.readFileSync(config, 'utf8')).operator_repo, '/x');
    const text = (await contactLines('František Zelenka', env)).join('\n');
    assert.match(text, /Fero Zelenka, Example, s\.r\.o\.: phone 0900 111 222; email fero@example\.com \[file\]/);
    assert.match(text, /František Zelenka: no phone, no e-mail \[program\]/);
    assert.match(text, /contact source gone failed: file not found/);
    assert.doesNotMatch(text, /Eva|Peter/);
    setSource('program', null, env);
    const many = await contactLines('Peter', env);
    assert.equal(many.filter((l) => l.startsWith('- ')).length, 5);
    assert.match(many.join('\n'), /4 more/);
    for (const q of ['', ' ', '.', 'a']) assert.equal((await contactLines(q, env)).filter((l) => l.startsWith('- ')).length, 0);
    assert.doesNotMatch((await sourceLines(env)).join('\n'), /Zelenka|Peter/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('CardDAV: reads the address book; the password never leaves for another host and is never printed', async () => {
  const { dir, env } = install();
  let elsewhere = 0;
  let evil = false;
  const other = http.createServer((q, s) => { elsewhere += 1; s.end(); });
  const server = http.createServer((q, s) => {
    if (q.headers.authorization !== `Basic ${Buffer.from('me:pass-word-1').toString('base64')}`) { s.statusCode = 401; return s.end(); }
    if (evil) { s.statusCode = 302; s.setHeader('location', `http://127.0.0.1:${other.address().port}/`); return s.end(); }
    s.statusCode = 207;
    const one = (href, prop) => `<D:multistatus xmlns:D="DAV:"><D:response><D:href>${href}</D:href><D:propstat><D:prop>${prop}</D:prop></D:propstat></D:response></D:multistatus>`;
    if (q.method === 'REPORT') return s.end(one('/book/1.vcf', `<C:address-data>${BOOK.replace('Example\\,', 'A &amp; B\\,')}</C:address-data>`));
    if (q.url === '/') return s.end(one('/', '<D:current-user-principal><D:href>/me/</D:href></D:current-user-principal>'));
    if (q.url === '/me/') return s.end(one('/me/', '<C:addressbook-home-set><D:href>/home/</D:href></C:addressbook-home-set>'));
    return s.end(one('/book/', '<D:resourcetype><D:collection/><C:addressbook/></D:resourcetype>'));
  });
  try {
    await Promise.all([server, other].map((x) => new Promise((r) => { x.listen(0, '127.0.0.1', r); })));
    const login = (p) => fs.writeFileSync(path.join(dir, 'a.env'), ['USER', 'me', 'PASSWORD', p].map((x, i) => (i % 2 ? `'${x}'\n` : `${x}=`)).join(''));
    login('pass-word-1');
    setSource('dav', { name: 'dav', type: 'carddav', url: `http://127.0.0.1:${server.address().port}/`, secret_file: path.join(dir, 'a.env') }, env);
    assert.match((await contactLines('Zelenka Fero', env)).join('\n'), /Fero Zelenka, A & B, s\.r\.o\.: phone 0900 111 222/);
    evil = true;
    const text = (await contactLines('Fero Zelenka', env)).join('\n');
    assert.match(text, /points to another address/);
    login('pass-word-2');
    const refused = (await sourceLines(env)).join('\n');
    assert.match(refused, /FAILED: HTTP 401/);
    assert.doesNotMatch(text + refused, /pass-word/);
    assert.equal(elsewhere, 0);
    assert.match(sourceProblem({ name: 'x', type: 'carddav', url: 'http://example.com/', secret_file: 'a' }), /https/);
    assert.match(sourceProblem({ name: 'x', type: 'carddav', url: 'https://u:p@example.com/', secret_file: 'a' }), /secret file/);
  } finally { server.close(); other.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('vCard 2.1 quoted-printable and folded lines; a wrong first name shows the surname as similar', () => {
  const cs = parseVcards('BEGIN:VCARD\nVERSION:2.1\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=C5=A0t=\n=C3=\n=BAr;J=C3=A1n\nTEL;CELL:+421 900\nEND:VCARD\nBEGIN:VCARD\nFN:Long Na\n me\nEND:VCARD\n');
  assert.deepEqual(cs.map((c) => c.name), ['Ján Štúr', 'Long Name']);
  assert.equal(matchContacts(cs, 'Igor Štúr')[0].similar, true);
});
