// keep: core
// D-0011 (R3): Claude Code settings carry no native deny; the PreToolUse hook guards brain (P-013), the generated project
// skills (P-017) and the global paths of the harness (P-014) for every tool, also in place edits and redirects in a shell.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setup } from './helpers.mjs';

const decision = (r) => r.json.hookSpecificOutput?.permissionDecision;
const reason = (r) => r.json.hookSpecificOutput?.permissionDecisionReason || '';
const bash = (fx, command) => fx.hook('pre-tool-use.mjs', { tool_name: 'Bash', tool_input: { command } });

test('P-013: shell writes into brain are refused: sed -i, tee and redirects; a new file in local/ and a read of brain pass', () => {
  const fx = setup();
  try {
    const tracked = path.join(fx.brain, fx.git(fx.brain, 'ls-files').split('\n').find((f) => f.endsWith('.md')));
    // A read first: after a refusal the same target stays closed for the turn (P-054).
    fs.mkdirSync(path.join(fx.project, 'scratch'), { recursive: true });
    const read = bash(fx, `cat ${tracked} > ${path.join(fx.project, 'scratch', 'copy.md')}`);
    assert.notEqual(decision(read), 'deny', reason(read));
    for (const cmd of [`sed -i 's/a/b/' ${tracked}`, `echo x | tee ${tracked}`, `echo x > ${path.join(fx.brain, 'memory', 'new.md')}`]) {
      const r = bash(fx, cmd);
      assert.equal(decision(r), 'deny', cmd);
      assert.match(reason(r), /shell write into brain/, cmd);
    }
    assert.doesNotMatch(reason(bash(fx, `echo x > ${path.join(fx.brain, 'local', 'new-state.json')}`)), /shell write into brain/, 'local/ is ignored, no brain data');
  } finally { fx.cleanup(); }
});

test('P-014: no tool writes into ~/.claude, the global path of the harness', () => {
  const settings = path.join(os.homedir(), '.claude', 'settings.json');
  // One fixture per call: after a refusal the same target stays closed for the turn with a P-054 reason.
  for (const input of [{ tool_name: 'Write', tool_input: { file_path: settings, content: '{}' } }, { tool_name: 'Bash', tool_input: { command: `sed -i 's/a/b/' ${settings}` } }]) {
    const fx = setup();
    try {
      const r = fx.hook('pre-tool-use.mjs', input);
      assert.equal(decision(r), 'deny', input.tool_name);
      assert.match(reason(r), /P-014/, input.tool_name);
    } finally { fx.cleanup(); }
  }
});

// alice 2026-12-25: `cd $_` was read as "no cd", so curl -o after it was a write into brain, and the lock of that
// refusal closed every file the call only read in the project.
test('P-013/P-054: cd $_ goes to the folder of the command before; a refused brain write locks the write target, not the reads', () => {
  const fx = setup();
  try {
    const src = path.join(fx.project, 'app', 'view.php');
    fs.mkdirSync(path.dirname(src), { recursive: true });
    fs.writeFileSync(src, 'x\n');
    const dl = path.join(fx.project, 'scratch', 'dl');
    const ok = bash(fx, `cd ${fx.brain}; mkdir -p ${dl}; cd $_; curl -sL -o a.png https://example.com/a.png`);
    assert.notEqual(decision(ok), 'deny', reason(ok));
    // report-885f1f6f, 2026-12-31: every reader knows `$_`, and an assignment in a heredoc or a quoted text is not the shell's.
    for (const cmd of [
      `cd ${fx.brain}; mkdir -p ${dl} && cd $_ && cat > a.md <<'EOF'\nx\nEOF`,
      `T=${dl}; cd ${fx.brain}; python3 -I - "$T" <<'EOF'\nT=sys.argv[1]\nEOF\necho x > $T/b.txt`,
      `D=${dl}; cd ${fx.brain}; cp ${src} $D/c-$(date -u +%Y%m%d).php`,
    ]) { const r = bash(fx, cmd); assert.notEqual(decision(r), 'deny', `${cmd}\n${reason(r)}`); }
    // Nested quotes and a counter hide no write.
    for (const cmd of [`echo "$(echo "a b")" && B=${fx.brain}/memory && echo x > $B/q.md`, `i=0; for u in a; do i=$((i+1)); echo x > ${fx.brain}/memory/n$i.md; done`]) assert.match(reason(bash(fx, cmd)), /shell write into brain/, cmd);
    const bad = bash(fx, `cat ${src}; echo x > ${path.join(fx.brain, 'memory', 'new.md')}`);
    assert.match(reason(bad), /shell write into brain/);
    const read = bash(fx, `sed -n 1,5p ${src}`);
    assert.notEqual(decision(read), 'deny', reason(read));
    const again = bash(fx, `cp ${src} ${path.join(fx.brain, 'memory', 'new.md')}`);
    assert.equal(decision(again), 'deny');
    // Another program that no write rule reads still meets the lock of the refused target.
    const other = bash(fx, `python3 -c "import sys; open(sys.argv[1], 'w').write('x')" ${path.join(fx.brain, 'memory', 'new.md')}`);
    assert.match(reason(other), /P-054/);
  } finally { fx.cleanup(); }
});

// Night watch 2026-12-31: a refusal for a part of the command (sudo, grep -r over the domain) closed every file the command
// named, so the same command without that part was a bypass: 26 locks in 14 days, none on a real one.
test('P-054: a refusal for sudo locks nothing, a refused write stays closed; a corrected Edit of the refused file is judged again', () => {
  const fx = setup();
  const away = `${fx.root}-other`;
  try {
    const log = path.join(fx.project, 'app.log');
    fs.writeFileSync(log, 'x\n');
    fs.writeFileSync(path.join(fx.root, '.agentic-domain'), '{"brain":"brain"}');
    const refused = bash(fx, `cat ${log}; sudo -n journalctl -n 5`);
    assert.match(reason(refused), /sudo is not allowed/);
    const read = bash(fx, `pgrep -af node; cat ${log}`);
    assert.doesNotMatch(reason(read), /P-054/);
    // The refused write itself stays closed for a program no write rule reads: a redirect with $(pwd), and a git command
    // (no recognised write) in the brain of another domain.
    const other = path.join(away, 'brain');
    fs.mkdirSync(other, { recursive: true });
    fs.writeFileSync(path.join(away, '.agentic-domain'), '{"brain":"brain"}');
    fx.git(other, 'init', '-q');
    for (const [cmd, file] of [['echo x >> "$(pwd)/CLAUDE.md"', path.join(fx.project, 'CLAUDE.md')], [`cd ${other} && git checkout main policy.json > ${path.join(fx.project, 'co.log')}`, path.join(other, 'policy.json')]]) {
      fs.writeFileSync(file, '{}\n');
      assert.equal(decision(bash(fx, cmd)), 'deny', cmd);
      assert.match(reason(bash(fx, `python3 w.py ${file}`)), /P-054/, cmd);
    }
    const edit = (file, text) => fx.hook('pre-tool-use.mjs', { tool_name: 'Edit', tool_input: { file_path: file, old_string: 'x', new_string: text } });
    const code = path.join(fx.project, 'a.mjs');
    fs.writeFileSync(code, 'x\n');
    assert.match(reason(edit(code, `const password = "${['Xk29fjQ8', 'sLw0Zr7T'].join('')}";`)), /^a secret /);
    assert.doesNotMatch(reason(edit(code, 'const password = process.env.P;')), /P-054/);
    // report-2412d562: the refused secret closed the file to every other call too, also of the thread whose worker wrote it.
    assert.doesNotMatch(reason(bash(fx, `python3 w.py ${code}`)), /P-054/);
    assert.match(reason(bash(fx, `python3 w.py ${code} "password = \\"${['Xk29fjQ8', 'sLw0Zr7T'].join('')}\\""`)), /P-054/, 'the same secret by another way');
  } finally { fx.cleanup(); fs.rmSync(away, { recursive: true, force: true }); }
});
