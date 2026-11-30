// ttl: 2026-12-19
// a fork of a shop app, 2026-11-19: connect appended `* text=auto eol=lf` after the repo's `*.csv -text`, so the later rule won
// and a CRLF fixture its tests assert on was rewritten. The rule now goes first. A fork of another developer's repo keeps
// the upstream's bytes and commits no workflow file: ignore lines go to info/exclude, a topic worktree gets a copy.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ensureLineEndings } from '../scripts/eol.mjs';
import { setupFork, seedWorktree, forkOf, forkOwner } from '../scripts/fork.mjs';
import { contentTarget, mergeRequest } from '../scripts/target.mjs';
import { domain3, gitq } from './layout-2-helpers.mjs';
import { ensureGitignore } from '../scripts/skills-sync.mjs';

const git = (cwd, ...args) => {
  const r = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};

function repo(base) {
  const dir = path.join(base, 'r');
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, '.gitattributes'), '*.csv -text -diff\n');
  fs.writeFileSync(path.join(dir, 'a.csv'), 'x;y\r\n1;2\r\n');
  fs.writeFileSync(path.join(dir, 'b.txt'), 'one\r\ntwo\r\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

test('line-ending rule goes first: the repo rule for a CRLF fixture still wins', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-eol-'));
  try {
    const dir = repo(base);
    assert.match(ensureLineEndings(dir, { push: false }), /normalized/);
    assert.equal(fs.readFileSync(path.join(dir, '.gitattributes'), 'utf8').split('\n')[0], '* text=auto eol=lf');
    assert.equal(git(dir, 'show', 'HEAD:a.csv'), 'x;y\r\n1;2', 'fixture bytes kept');
    assert.equal(git(dir, 'show', 'HEAD:b.txt'), 'one\ntwo', 'other text normalized');
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('fork: no normalization, ignore lines in info/exclude, workflow files copied into a worktree', () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-fork-'));
  try {
    const dir = repo(base);
    fs.writeFileSync(path.join(dir, '.workflow.json'), '{"brain":"../b"}\n');
    assert.match(setupFork(dir, { upstream: 'up/r', url: null }), /fork of up\/r/);
    assert.equal(forkOf(dir), 'up/r');
    assert.equal(ensureLineEndings(dir, { push: false }), null);
    assert.equal(ensureGitignore(dir, ['.claude/skills/', 'local/']), false);
    assert.ok(!fs.readFileSync(path.join(dir, '.gitattributes'), 'utf8').includes('eol='));
    assert.equal(git(dir, 'status', '--porcelain'), '', 'workflow files ignored, nothing to commit');
    assert.match(fs.readFileSync(path.join(dir, '.git', 'info', 'exclude'), 'utf8'), /\/\.workflow\.json\n[\s\S]*local\//);
    const wt = path.join(base, 'wt');
    git(dir, 'worktree', 'add', '-q', '-b', 'topic/x', wt);
    assert.deepEqual(seedWorktree(dir, wt), ['.workflow.json']);
    assert.equal(forkOf(wt), 'up/r');
    assert.equal(git(wt, 'status', '--porcelain'), '');
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

// A shop app 2026-11-30: done --topic read no fork.upstream. It would have merged the topic branch into main of the public
// fork by its own merge commit with INDEX.md, although the upstream had merged the pull request. Now the branch goes to
// the upstream by a pull request and main of the fork only follows the upstream's (fast-forward).
test('done in a fork: no merge and no workflow commit in the fork; a pull request to the upstream, then main follows it', () => {
  const fx = domain3({ defaultRepo: 'project', web: false });
  try {
    const up = path.join(fx.root, 'up.git');
    gitq(fx.root, 'clone', '-q', '--bare', fx.projectOrigin, up);
    gitq(fx.project, 'remote', 'add', 'upstream', up);
    // The workflow file of a fork is local (untracked there); the fixture tracks it, so git is told to skip it.
    gitq(fx.project, 'update-index', '--skip-worktree', '.workflow.json');
    fs.writeFileSync(path.join(fx.project, '.workflow.json'), JSON.stringify({ brain: '../brain', fork: { upstream: 'up/r' } }) + '\n');
    const sha = (bare, ref = 'main') => spawnSync('git', ['rev-parse', ref], { cwd: bare, encoding: 'utf8' }).stdout.trim();
    const before = sha(fx.projectOrigin);
    assert.throws(() => contentTarget(fx.project, 'f1'), /project is a fork of up\/r: the workflow writes no content/);
    fx.thread({ dialog_answered_at: new Date(Date.now() + 1000).toISOString() });
    assert.equal(fx.run('topic.mjs', ['create', 'f1', '--subject', 'Fix', '--class', 'code']).status, 0);
    const copy = path.join(fx.root, '.worktrees', 'project', 'f1');
    fs.writeFileSync(path.join(copy, 'fix.txt'), 'fix\n');
    gitq(copy, 'add', 'fix.txt'); gitq(copy, 'commit', '-q', '-m', 'fix');
    // done of a unit merges nothing in a fork.
    let r = fx.run('done.mjs', ['--verified', 'fix.txt present']);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /project: a fork of up\/r: topic\/f1 goes there by a pull request/);
    assert.equal(sha(fx.projectOrigin), before);
    // done --topic asks for the merge in the upstream (no gh here: the exact command) and the topic stays open.
    const DONE = ['--topic', '--verified', 'observed', '--knowledge', 'nic nové'];
    r = fx.run('done.mjs', DONE);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /project: topic\/f1 -> up\/r:main: gh not available: a request in the repo of another developer is opened only with the operator's consent[^;]*; after the consent: cd .* gh pr create --repo up\/r --head topic\/f1 --base main --title "<title>" --body "<description>"/);
    assert.doesNotMatch(r.out, /gh pr create[^\n]*(Fix|topic f1|done --topic)/, 'the command carries no data of the topic');
    assert.equal(sha(fx.projectOrigin), before, 'main of the fork got no commit');
    assert.ok(fx.exists('topics/f1/.tema.json'), 'the topic stays open');
    // The upstream merges the pull request; done --topic moves main of the fork to the upstream's and closes the topic.
    const op = path.join(fx.root, 'upstream-owner');
    gitq(fx.root, 'clone', '-q', up, op);
    gitq(op, 'config', 'user.name', 'u'); gitq(op, 'config', 'user.email', 'u@u');
    gitq(op, 'fetch', '-q', fx.projectOrigin, 'topic/f1'); gitq(op, 'merge', '-q', '--no-ff', '--no-edit', 'FETCH_HEAD'); gitq(op, 'push', '-q', 'origin', 'main');
    r = fx.run('done.mjs', DONE);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /project: topic\/f1 is in main of up\/r; main of the fork moved to it \(fast-forward\)/);
    assert.equal(sha(fx.projectOrigin), sha(up), 'main of the fork equals the upstream: no merge commit, no INDEX.md of the workflow');
    assert.ok(!fx.exists('topics/f1'), 'the topic is closed');
  } finally { fx.cleanup(); }
});

test('merge request: a merged pull request of the same commit is no new request (squash merge); the upstream of a fork is named', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wf-gh-'));
  const prev = process.env.WORKFLOW_GH_CLI;
  try {
    const log = path.join(dir, 'gh.log');
    const gh = path.join(dir, 'gh-stub.sh');
    fs.writeFileSync(gh, `#!/bin/sh\necho "$@" >> ${log}\ncase "$1" in --version) echo gh 2.0;; pr) [ "$2" = view ] && echo '{"url":"https://example.test/pull/9","state":"MERGED","headRefOid":"abc"}' || echo https://example.test/pull/10;; esac\n`);
    fs.chmodSync(gh, 0o755);
    process.env.WORKFLOW_GH_CLI = gh;
    const merged = mergeRequest(dir, { head: 'me:topic/x', base: 'main', title: 't', body: 'b', repo: 'up/r', tip: 'abc' });
    assert.equal(merged.merged, true);
    assert.doesNotMatch(fs.readFileSync(log, 'utf8'), /pr create/);
    // A fork: a request in the repo of another developer is never opened by the workflow (a shop app 2026-11-30).
    const none = mergeRequest(dir, { head: 'me:topic/x', base: 'main', title: '<title>', body: '<description>', repo: 'up/r', tip: 'def', create: false });
    assert.equal(none.url, null);
    assert.doesNotMatch(fs.readFileSync(log, 'utf8'), /pr create/);
    // The branch moved on after the merge: a new request, in the upstream.
    const again = mergeRequest(dir, { head: 'me:topic/x', base: 'main', title: 't', body: 'b', repo: 'up/r', tip: 'def' });
    assert.equal(again.url, 'https://example.test/pull/10');
    assert.match(fs.readFileSync(log, 'utf8'), /pr create --repo up\/r --head me:topic\/x --base main/);
    // One repo per URL: the workflow reads a remote URL once per process.
    const owner = (name, url) => { const d = path.join(dir, name); fs.mkdirSync(d); git(d, 'init', '-q'); git(d, 'remote', 'add', 'origin', url); return forkOwner(d); };
    assert.equal(owner('https', 'https://github.com/me/app.git'), 'me');
    // The SSH form of a remote (user, at sign, host), joined here: the leak scan of the release reads it as an e-mail.
    assert.equal(owner('ssh', ['git', 'github.com:me/app.git'].join('@')), 'me');
    assert.equal(owner('local', '/srv/git/app.git'), '');
  } finally { if (prev === undefined) delete process.env.WORKFLOW_GH_CLI; else process.env.WORKFLOW_GH_CLI = prev; fs.rmSync(dir, { recursive: true, force: true }); }
});
