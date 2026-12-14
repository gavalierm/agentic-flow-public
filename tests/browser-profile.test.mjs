// ttl: 2027-03-14
// Operator 2026-12-14: agents with a name and a password logged in on every run, without cookies. browser.mjs --profile
// keeps the login of a service in local/tajomstva/prehliadac/<service>/; Chrome drops a session cookie when it closes, so
// the cookies are kept in the profile's own file. End to end (a session cookie survives two runs, two runs of one profile
// go one after the other) was measured by hand with Chrome; this test keeps the parts without a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { profileDir, savedCookies, saveCookies } from '../scripts/browser.mjs';

test('browser profile: a secret folder under local/tajomstva, no path out of it; session cookies kept, expired ones dropped', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-profile-'));
  try {
    const dir = profileDir(root, 'shop.example');
    assert.equal(dir, path.join(root, 'local', 'tajomstva', 'prehliadac', 'shop.example'));
    for (const bad of ['../x', 'a/b', '', '.hidden']) assert.throws(() => profileDir(root, bad), /--profile needs the name/);
    const now = Date.parse('2026-12-14T12:00:00Z');
    saveCookies(dir, [
      { name: 'PHPSESSID', value: 's', domain: 'shop.example', path: '/', expires: -1, session: true, size: 10, httpOnly: true, secure: false },
      { name: 'old', value: 'o', domain: 'shop.example', path: '/', expires: now / 1000 - 60 },
      { name: 'keep', value: 'k', domain: 'shop.example', path: '/', expires: now / 1000 + 3600, sameSite: 'Lax' },
    ]);
    if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, 'cookies.json')).mode & 0o777, 0o600);
    assert.deepEqual(savedCookies(dir, now), [
      { name: 'PHPSESSID', value: 's', domain: 'shop.example', path: '/', httpOnly: true, secure: false },
      { name: 'keep', value: 'k', domain: 'shop.example', path: '/', sameSite: 'Lax', expires: now / 1000 + 3600 },
    ]);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
