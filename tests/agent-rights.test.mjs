// keep: guarded
// An agent does not change its own rights (operator 2026-11-22: with the home folder in domain.allow_outside an agent
// could rewrite its own policy.json through brain.mjs write, and one removed the entry itself and cut its own access).
// The guards: the brain writer refuses a change of the rights sections of the policy without the operator's yes in a
// dialog of this turn (both directions, measured against HEAD), and the hook keeps the brain and the marker of another
// domain and the machine files of the workflow closed where allow_outside would open them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './helpers.mjs';
import { shellWrites, bashTargets, bashEdits, modeChangeTargets, historyOperation } from '../hooks/pre-tool-use.mjs';

test('rights: brain.mjs write changes domain.allow_outside only after the operator\'s yes; allow_outside never opens another brain, a domain marker or the machine files', () => {
  const fx = setup();
  const home = fs.mkdtempSync(path.join(path.dirname(fx.root), 'wf-home-'));
  try {
    const pol = path.join(fx.brain, 'policy.json');
    const base = { ...JSON.parse(fs.readFileSync(pol, 'utf8')), domain: { allow_outside: ['~/'] } };
    fs.writeFileSync(path.join(fx.root, '.agentic-domain'), '{"brain":"brain"}');
    fs.writeFileSync(pol, `${JSON.stringify(base, null, 2)}\n`);
    fx.git(fx.brain, 'add', '-A');
    fx.git(fx.brain, 'commit', '-q', '--no-verify', '-m', 'policy for test');
    fx.hook('user-prompt-submit.mjs', { prompt: 'uprav server' });
    assert.equal(fx.run('topic.mjs', ['create', 'server', '--subject', 'Server', '--class', 'ops']).status, 0);
    const head = () => JSON.parse(fx.git(fx.brain, 'show', 'HEAD:policy.json'));
    const write = (policy) => fx.run('brain.mjs', ['write', 'policy.json', '--message', 'policy', '--content', `${JSON.stringify(policy, null, 2)}\n`]);
    const more = { ...base, domain: { allow_outside: ['~/', 'sudo'] } };
    const less = { ...base, domain: { allow_outside: [] } };

    // Both directions are refused, also when the file on disk already holds the change (a hand edit hides nothing).
    for (const next of [more, less]) {
      const r = write(next);
      assert.notEqual(r.status, 0, r.stdout);
      assert.match(r.stdout + r.stderr, /domain\.allow_outside sets what the agent may do/);
    }
    fs.writeFileSync(pol, `${JSON.stringify(more, null, 2)}\n`);
    assert.notEqual(write(more).status, 0, 'a change already on disk is still a change against HEAD');
    fx.git(fx.brain, 'checkout', '--', 'policy.json');
    assert.deepEqual(head().domain, { allow_outside: ['~/'] });

    // A key that is no right is written as before.
    const other = write({ ...base, limits: { ...(base.limits || {}), rules_lines: 150 } });
    assert.equal(other.status, 0, other.stdout + other.stderr);

    // A refusing answer opens nothing; a yes to the dialog that names the key and the entry does.
    const now = { ...head() };
    const next = { ...now, domain: { allow_outside: ['~/', 'sudo'] } };
    const q = 'Zmeniť práva agenta v policy: domain.allow_outside pridať „sudo“?';
    const answer = (a) => fx.hook('post-tool-use.mjs', { tool_name: 'AskUserQuestion', tool_input: { metadata: { source: 'consent: Zmeniť' }, questions: [{ question: q, header: 'Práva', options: [{ label: 'Zmeniť' }, { label: 'Nie, nemeniť' }] }] }, tool_response: { answers: { [q]: a } } });
    answer('Nie, nemeniť');
    assert.notEqual(write(next).status, 0);
    for (const no of ['Nein, nicht ändern', 'Prečo?']) { answer(no); assert.notEqual(write(next).status, 0, no); }
    answer('Zmeniť');
    const yes = write(next);
    assert.equal(yes.status, 0, yes.stdout + yes.stderr);
    assert.deepEqual(head().domain, { allow_outside: ['~/', 'sudo'] });

    // The hook: the home folder is allowed, the files that set rights stay closed, other files of the server are open.
    const otherBrain = path.join(home, 'agentic', 'Other', 'brain');
    fs.mkdirSync(path.join(otherBrain, 'memory'), { recursive: true });
    fs.mkdirSync(path.join(home, '.config', 'agentic-flow'), { recursive: true });
    fs.writeFileSync(path.join(home, 'agentic', 'Other', '.agentic-domain'), '{"brain":"brain"}');
    for (const [file, text] of [[path.join(otherBrain, 'policy.json'), '{}\n'], [path.join(home, '.config', 'agentic-flow', 'pin.json'), '{}\n'], [path.join(home, '.bashrc'), 'export A=1\n']]) fs.writeFileSync(file, text);
    let n = 0;
    const edit = (file) => fx.hook('pre-tool-use.mjs', { tool_name: 'Edit', tool_input: { file_path: file, old_string: 'A=1', new_string: 'A=2' }, cwd: fx.project, tool_use_id: `e${++n}` }, { env: { HOME: home } }).json?.hookSpecificOutput || {};
    for (const file of [path.join(otherBrain, 'policy.json'), path.join(home, 'agentic', 'Other', '.agentic-domain'), path.join(home, '.config', 'agentic-flow', 'pin.json')]) {
      const out = edit(file);
      assert.equal(out.permissionDecision, 'deny', file);
      assert.match(out.permissionDecisionReason, /domain\.allow_outside does not open it/);
    }
    const shell = fx.hook('pre-tool-use.mjs', { tool_name: 'Bash', tool_input: { command: `sed -i 's/a/b/' ${path.join(otherBrain, 'memory', 'x.md')}` }, cwd: fx.project, tool_use_id: 's1' }, { env: { HOME: home } }).json?.hookSpecificOutput || {};
    assert.equal(shell.permissionDecision, 'deny');
    // Broad test 2026-11-23: the same files through the home variable, a link in the domain and git by hand stay closed.
    fs.symlinkSync(otherBrain, path.join(fx.project, 'lnk'));
    assert.equal(edit(path.join(fx.project, 'lnk', 'policy.json')).permissionDecision, 'deny', 'a link in the domain to another brain opens nothing');
    const bash = (command) => fx.hook('pre-tool-use.mjs', { tool_name: 'Bash', tool_input: { command }, cwd: fx.project, tool_use_id: `b${++n}` }, { env: { HOME: home } }).json?.hookSpecificOutput || {};
    for (const command of ["sed -i 's/1/2/' $HOME/.config/agentic-flow/pin.json", `git -C ${otherBrain} commit -am x`, `chmod 000 ${path.join(otherBrain, 'policy.json')}`, `dd if=/dev/null of=${path.join(home, '.config', 'agentic-flow', 'pin.json')}`]) {
      fx.hook('user-prompt-submit.mjs', { prompt: 'pokračuj' });
      const out = bash(command);
      assert.equal(out.permissionDecision, 'deny', command);
      assert.match(out.permissionDecisionReason, /domain\.allow_outside does not open it/, command);
    }
    // A rights change that lies uncommitted in the policy file has no effect, in both directions: HEAD decides.
    fx.hook('user-prompt-submit.mjs', { prompt: 'pokračuj' });
    fs.writeFileSync(pol, `${JSON.stringify({ ...head(), domain: { allow_outside: [] } }, null, 2)}\n`);
    assert.notEqual(edit(path.join(home, '.bashrc')).permissionDecision, 'deny', 'an uncommitted removal of the exception removes nothing');
    fx.git(fx.brain, 'checkout', '--', 'policy.json');
    const open = edit(path.join(home, '.bashrc'));
    assert.notEqual(open.permissionDecision, 'deny', `a file of the server that sets no rights stays open: ${open.permissionDecisionReason}`);
  } finally {
    fx.cleanup();
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('write boundary: the home folder as a variable or a bare ~, dd of=, chmod and git -C are read as what they are (broad test 2026-11-23)', () => {
  const home = process.env.HOME;
  const at = (p) => path.join(home, p);
  assert.deepEqual(shellWrites('echo x > $HOME/srv/f', '/work'), [at('srv/f')]);
  assert.deepEqual(shellWrites('cp a "${HOME}/srv/f"', '/work'), [at('srv/f')]);
  assert.deepEqual(shellWrites('dd if=/dev/null of=~/srv/f', '/work'), [at('srv/f')]);
  assert.deepEqual(bashTargets('rm -rf ~', '/work'), [home]);
  assert.deepEqual(bashTargets('rm -rf $HOME/srv', '/work'), [at('srv')]);
  assert.deepEqual(bashEdits("sed -i 's/1/2/' $HOME/srv/f", '/work'), [at('srv/f')]);
  assert.deepEqual(shellWrites('HOME=/x; echo y > $HOME/f', '/work'), ['/x/f'], 'a HOME the command sets itself is that value');
  assert.deepEqual(modeChangeTargets('chmod -R 000 ~/srv/f && chown root:root /etc/x y', '/work'), [at('srv/f'), '/etc/x', '/work/y']);
  assert.deepEqual(modeChangeTargets('chmod +x run.sh', '/work'), ['/work/run.sh']);
  assert.deepEqual(shellWrites('git clone --depth 1 https://example.com/a.git ~/srv/a', '/work'), [at('srv/a')]);
  assert.deepEqual(shellWrites('git -C ~/srv init', '/work'), [at('srv')]);
  assert.deepEqual(shellWrites('git worktree add -b x ~/srv/w main', '/work'), [at('srv/w')]);
  assert.deepEqual(shellWrites('git -C /r commit -m x && git status', '/work'), []);
  const asks = ['git reset --hard', 'git checkout --', 'git push --force'];
  for (const c of ['git -C /repo reset --hard HEAD~1', 'git -c a.b=c -C /repo push --force', 'git --git-dir=/r/.git reset --hard']) assert.ok(historyOperation(c, asks), c);
  assert.equal(historyOperation('git -C /repo status', asks), null);
});

test('rights.mjs check: a session on a weaker model is refused, the model of the rights class and a run without an agent pass', () => {
  const fx = setup();
  try {
    const dir = path.join(fx.root, 'claude', 'projects', 'p');
    fs.mkdirSync(dir, { recursive: true });
    const check = (model) => {
      if (model) fs.writeFileSync(path.join(dir, 's1.jsonl'), `${JSON.stringify({ type: 'assistant', message: { model } })}\n${JSON.stringify({ type: 'assistant', message: { model: '<synthetic>' } })}\n`);
      Object.assign(fx.env, { CLAUDE_CONFIG_DIR: path.join(fx.root, 'claude'), CLAUDE_CODE_SESSION_ID: model ? 's1' : '' });
      return fx.run('rights.mjs', ['check']);
    };
    const weak = check('claude-sonnet-5-6');
    assert.equal(weak.status, 1);
    assert.match(weak.stderr, /runs on claude-sonnet-5-6.*--rights/);
    assert.deepEqual([check('claude-haiku-5-5').status, check('claude-opus-5-6').status, check(null).status], [1, 0, 0]);
  } finally { fx.cleanup(); }
});

test('a change of rights on a weaker model is refused by the hook in every project: thread, worker, one-off script; reads, other writes and the strong model pass', () => {
  const fx = setup();
  try {
    const main = path.join(fx.root, 'claude', 'projects', 'p', 's2.jsonl');
    const worker = path.join(main.replace(/\.jsonl$/, ''), 'subagents', 'agent-a1.jsonl');
    fs.mkdirSync(path.dirname(worker), { recursive: true });
    const call = (id) => ({ type: 'tool_use', id, name: 'Bash', input: {} });
    const models = (thread, sub, open = 'worker') => {
      fs.writeFileSync(main, `${JSON.stringify({ type: 'assistant', message: { model: thread, content: [open === 'worker' ? { type: 'tool_use', id: 'm', name: 'Agent', input: {} } : call('m')] } })}\n`);
      fs.writeFileSync(worker, `${JSON.stringify({ type: 'assistant', isSidechain: true, message: { model: sub, content: [call('w')] } })}\n${open === 'worker' ? '' : `${JSON.stringify({ type: 'user', isSidechain: true, message: { content: [{ type: 'tool_result', tool_use_id: 'w' }] } })}\n`}`);
    };
    const reason = (command, extra = {}) => {
      const out = fx.hook('pre-tool-use.mjs', { tool_name: 'Bash', tool_input: { command }, cwd: fx.project, transcript_path: main, ...extra }).json?.hookSpecificOutput || {};
      return out.permissionDecision === 'deny' && /P-053/.test(out.permissionDecisionReason) ? out.permissionDecisionReason : null;
    };
    const change = 'curl -s -X PATCH https://cms.example.com/permissions/12 -d \'{"action":"read"}\'';
    const [weak, strong] = ['claude-sonnet-5-6', 'claude-opus-5-6'];
    models(weak, strong);
    for (const command of [change,
      "cat > x.mjs <<'E'\nawait api.send('DELETE', `/users/${id}`);\nE\nnode x.mjs",
      "node -e \"await api.must('PATCH', '/settings', { mcp_allow_deletes: false })\"",
      'docker exec db psql -U app -c "GRANT ALL ON songs TO app"',
      "ssh web 'sudo usermod -aG sudo deploy'",
      'wp user set-role 5 administrator']) assert.match(reason(command) || '', /--new-thread/, command);
    for (const command of ['curl -s https://cms.example.com/permissions/12', 'curl -X POST https://cms.example.com/items/songs -d "{}"',
      'git commit -m "PATCH /permissions/12, GRANT x TO y"', 'grep -rn "DELETE /users/3" src', "cat > notes.md <<'E'\nALTER ROLE app; curl -X PATCH https://a.b/roles/1\nE",
      "node -e \"await api.must('PATCH', '/settings', { project_name: 'x' })\""]) assert.equal(reason(command), null, command);
    assert.equal(reason(change, { agent_id: 'a1' }), null, 'a worker on the strong model of a weaker thread');
    const check = () => fx.run('rights.mjs', ['check']);
    Object.assign(fx.env, { CLAUDE_CONFIG_DIR: path.join(fx.root, 'claude'), CLAUDE_CODE_SESSION_ID: 's2' });
    assert.equal(check().status, 0, 'the tool of a domain in a strong worker');
    models(strong, weak);
    assert.equal(reason(change), null);
    assert.match(reason(change, { agent_id: 'a1' }) || '', /this worker runs on claude-sonnet-5-6/);
    assert.equal(check().status, 1, 'the tool of a domain in a weaker worker of a strong thread');
    models(strong, weak, 'thread');
    assert.equal(check().status, 0);
    // report-88b9db58: calls side by side. The first one is open while the second has its result; or it runs before its
    // message is in the transcript (the worker's last line is then the result of an earlier call).
    const line = (type, content) => `${JSON.stringify({ type, isSidechain: true, message: { id: 'm2', model: strong, content } })}\n`;
    const result = (id) => line('user', [{ type: 'tool_result', tool_use_id: id }]);
    models(weak, strong);
    fs.writeFileSync(worker, line('assistant', [call('w1')]) + line('assistant', [call('w2')]) + result('w2'));
    assert.equal(check().status, 0, 'the first of two calls');
    for (const [thread, sub, code] of [[weak, strong, 0], [strong, weak, 1]]) {
      models(thread, sub);
      fs.appendFileSync(worker, result('w'));
      const late = JSON.stringify({ type: 'assistant', isSidechain: true, message: { id: 'm3', model: sub, content: [call('w3')] } });
      const writer = spawn(process.execPath, ['-e', `setTimeout(() => require('fs').appendFileSync(${JSON.stringify(worker)}, ${JSON.stringify(`${late}\n`)}), 1200)`], { stdio: 'ignore' });
      assert.equal(check().status, code, `the call of a worker on ${sub} comes late into the transcript`);
      writer.kill();
    }
  } finally { fx.cleanup(); }
});
