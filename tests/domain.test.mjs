// keep: core
// v3 domain (D-0002, operator 2026-11-04: "agents must not write to top-level directories, their environment is
import os from 'node:os';
// limited to the project"): a `.agentic-domain` marker bounds where agents write; writes outside are denied, not asked.
// Exceptions only from the domain brain policy `domain.allow_outside` (paths and the word "sudo").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './helpers.mjs';
import { shellWrites, shellWriteTargets } from '../hooks/pre-tool-use.mjs';
import { resolveDomain, allowOutside, threadStateFile } from '../scripts/config.mjs';

const decision = (r) => r.json.hookSpecificOutput?.permissionDecision || null;
const reason = (r) => r.json.hookSpecificOutput?.permissionDecisionReason || '';

function domainFx(allow) {
  const fx = setup();
  fs.writeFileSync(path.join(fx.root, '.agentic-domain'), '{"brain":"brain"}');
  if (allow) {
    fs.writeFileSync(path.join(fx.brain, 'policy.json'), JSON.stringify({ domain: { allow_outside: allow } }));
    fx.git(fx.brain, 'add', '-A');
    fx.git(fx.brain, 'commit', '-q', '--no-verify', '-m', 'policy for test');
  }
  const outside = fs.mkdtempSync(path.join(path.dirname(fx.root), 'wf-outside-'));
  return { fx, outside, cleanup: () => { fx.cleanup(); fs.rmSync(outside, { recursive: true, force: true }); } };
}

// alice 2026-11-04: rm -rf .wrangler asked, though the directory was a side effect of the thread's own wrangler run.
// alice 2026-11-12: pilot-test-sender.json waited 3.6 h overnight for an approval of the thread's own file.
// alice 2026-11-07: temp dir variables and PowerShell cmdlets slipped past the write check.
test('code topic in a domain: git worktree <domain>/.worktrees/<repo>/<id> on topic/<id>; done merges it and removes the worktree and branch', async () => {
  const { spawnSync } = await import('node:child_process');
  const fx = setup();
  try {
    fs.writeFileSync(path.join(fx.root, '.agentic-domain'), '{"brain":"brain"}');
    // From the root of the domain (no repo) the topic is refused before any write, with the repos (2026-12-19: written and held, then the worktree failed).
    fs.writeFileSync(path.join(fx.root, '.workflow.json'), '{"brain":"brain","domain":"."}');
    const rr = fx.run('topic.mjs', ['create', 'feat', '--subject', 'Feature', '--class', 'code'], { cwd: fx.root, env: { CLAUDE_PROJECT_DIR: fx.root } });
    assert.match(rr.out, /is not a git repository; a code topic changes one repo: pass --project <repo dir> \(repos here: project\); nothing written/);
    assert.equal(fs.existsSync(path.join(fx.brain, 'topics', 'feat')), false);
    fs.rmSync(path.join(fx.root, '.workflow.json'));
    const r0 = fx.run('topic.mjs', ['create', 'feat', '--subject', 'Feature', '--class', 'code']);
    assert.equal(r0.status, 0, r0.out);
    const wt = path.join(fx.root, '.worktrees', 'project', 'feat');
    assert.ok(fs.statSync(path.join(wt, '.git')).isFile(), 'a worktree, not a clone');
    assert.equal(fx.git(wt, 'branch', '--show-current'), 'topic/feat');
    const topic = JSON.parse(fx.read('topics/feat/topic.json'));
    assert.equal(topic.repo, 'project');
    assert.equal(topic.copy, '../.worktrees/project/feat');
    let r = fx.hook('pre-tool-use.mjs', { tool_name: 'Write', tool_input: { file_path: path.join(wt, 'feature.txt'), content: 'x' } });
    assert.equal(decision(r), null, 'the worktree is inside the domain');
    fs.writeFileSync(path.join(wt, 'feature.txt'), 'feature\n');
    for (const args of [['add', '-A'], ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'feat']]) spawnSync('git', args, { cwd: wt });
    r = fx.run('done.mjs', ['--topic', '--knowledge', 'nic nové', '--verified', 'feature.txt present']);
    assert.equal(r.status, 0, r.out);
    assert.match(r.out, /note: agentic\/HANDOVER\.md did not change in topic\/feat; .*save\.mjs handover --repo project/, 'the repo HANDOVER is the project state (D-0002)');
    assert.ok(fs.existsSync(path.join(fx.project, 'feature.txt')));
    assert.ok(!fs.existsSync(wt));
    assert.doesNotMatch(fx.git(fx.project, 'worktree', 'list'), /feat/);
    assert.doesNotMatch(fx.git(fx.project, 'branch'), /topic\/feat/);
    r = fx.hook('pre-tool-use.mjs', { tool_name: 'EnterWorktree', tool_input: {} });
    assert.equal(decision(r), 'deny', 'harness worktrees outside the domain are not used');
  } finally { fx.cleanup(); }
});

// report-1e145d5c (2026-12-14): a T3 scheduled task works in a worktree under ~/.t3/worktrees, outside the domain folder;
// every script failed with "no .agentic-domain lies above the project". The domain of its main checkout holds; the write
// boundary keeps the worktree inside and the rest outside.
test('a worktree of a domain repo outside the domain folder: the domain of its main checkout; a write in it passes, outside is denied', () => {
  const { fx, outside, cleanup } = domainFx();
  try {
    const wt = path.join(outside, 'wt');
    fx.git(fx.project, 'worktree', 'add', '-q', '--detach', wt);
    const cfg = JSON.parse(fs.readFileSync(path.join(fx.project, '.workflow.json'), 'utf8'));
    fs.writeFileSync(path.join(wt, '.workflow.json'), JSON.stringify({ ...cfg, domain: '..' }));
    assert.equal(fs.realpathSync(resolveDomain(wt).root), fs.realpathSync(fx.root));
    const write = (file) => fx.hook('pre-tool-use.mjs', { tool_name: 'Write', tool_input: { file_path: file, content: 'x' } }, { cwd: wt });
    let r = write(path.join(wt, 'a.txt'));
    assert.equal(decision(r), null, reason(r));
    r = write(path.join(outside, 'b.txt'));
    assert.equal(decision(r), 'deny');
    assert.match(reason(r), /outside the domain/);
  } finally { cleanup(); }
});

// carol 2026-11-09
// hooks review C3: one tokenizer for all write checks.
// Operator 2026-12-21 ("domain mode"): one T3 project per domain, at its root. A session there had no brain
// ("brain: none") and read the folder as data 1; project.mjs made a T3 project for each repo. The root now works with
// the domain brain and keeps no data of its own (a write there would land outside git).
test('domain root: the session works with the domain brain, the root keeps no data, repos of the domain share its T3 project', async () => {
  const { t3ProjectDir } = await import('../scripts/project.mjs');
  const { dataPath, hasData, layoutRole, ROLE_DOMAIN } = await import('../scripts/layout.mjs');
  const { loadContext } = await import('../scripts/config.mjs');
  const fx = setup();
  try {
    fs.writeFileSync(path.join(fx.root, '.agentic-domain'), '{"brain":"brain"}');
    const ctx = loadContext({ project: fx.root });
    assert.equal(fs.realpathSync(ctx.brainDir), fs.realpathSync(fx.brain));
    assert.equal(layoutRole(fx.root), ROLE_DOMAIN);
    assert.equal(hasData(fx.root, 'materialy'), false);
    assert.throws(() => dataPath(fx.root, 'topics'), /does not exist/);
    const r = fx.hook('session-start.mjs', {}, { cwd: fx.root });
    assert.match(r.context, /Dáta domény .*projekt = koreň domény .*repá domény: project/);
    assert.match(r.context, /`<projekt>\/\.claude\/skills\/` v skille je \S+\/\.claude\/skills\//);
    assert.doesNotMatch(r.context, /brain: none|work refused/);
    assert.equal(fs.existsSync(path.join(fx.root, '.gitignore')), false, 'no stray .gitignore in the root');
    // The size limit asked the root for its sources folder and threw: the hook let every Write there through unchecked, and
    // save gave the crash instead of its advice (N-08, 2026-12-30).
    const write = (file, content = 'x\n') => fx.hook('pre-tool-use.mjs', { tool_name: 'Write', tool_input: { file_path: file, content } }, { cwd: fx.root });
    assert.equal(decision(write(path.join(fx.brain, 'memory', 'x.md'))), 'deny');
    assert.equal(decision(write(path.join(os.tmpdir(), 'outside-the-domain.txt'))), 'deny');
    assert.equal(decision(write(path.join(fx.project, 'src', 'new.js'))), null);
    const { checkSources } = await import('../scripts/links.mjs');
    assert.match(checkSources(ctx, { kind: 'brain', dir: fx.brain }, ['tmp/none.txt']), /no such file.*save it to \S+\/<topic>\/ first with save\.mjs source/);
    assert.equal(t3ProjectDir(fx.project), path.resolve(fx.root));
    assert.equal(t3ProjectDir(fx.brain), path.resolve(fx.brain), 'the brain is no repo of the T3 project of its root');
    // create and connect left the adapter's files untracked (domains created 2026-11-23 and 2026-12-19).
    const { commitSettings } = await import('../scripts/project.mjs');
    fs.writeFileSync(path.join(fx.project, '.workflow.json'), '{"brain":"../brain","domain":".."}\n');
    assert.match(commitSettings(fx.project), /\.workflow\.json.* committed/);
    assert.match(fx.git(fx.project, 'ls-files', '.workflow.json'), /\.workflow\.json/);
    assert.equal(commitSettings(fx.project), null, 'nothing changed: no commit');
    // A persona domain is one T3 project too (Bob 2026-12-21: its repos got projects of their own and its thread never got
    // the repos of the domain): the brain moves to the root, and a session in the brain names the repos.
    fs.writeFileSync(path.join(fx.brain, '.workflow.json'), '{"brain":"."}\n');
    assert.equal(t3ProjectDir(fx.brain), path.resolve(fx.root));
    assert.equal(t3ProjectDir(fx.project), path.resolve(fx.root));
    const { dataMapLines } = await import('../scripts/boot.mjs');
    assert.match(dataMapLines(loadContext({ project: fx.brain }))[0], /brain = projekt = repo .*; repá domény: project; repo práce vyber podľa úlohy/);
  } finally { fx.cleanup(); }
});
