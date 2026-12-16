// ttl: 2027-01-16
// P-079 (operator 2026-11-17: several threads ran full suites at once, the machine did not keep up): a full test run of
// the main thread in any project goes through scripts/test-slot.mjs (rewritten in place); a named test file, a run that
// already goes through the queue and a worker's full run (refused, P-071) are not rewritten.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slotShellRewrite, fullSuiteCommand } from '../hooks/pre-tool-use.mjs';
import { setup } from './helpers.mjs';
import { loadPolicy } from '../scripts/config.mjs';

const P = loadPolicy(null).harness.worker_full_test_commands;

test('full runs go through the test queue; named files and queued runs stay', () => {
  const r = slotShellRewrite('cd web && CI=1 npm test 2>&1 | tail -5', P);
  assert.match(r.command, /^cd web && CI=1 node ".*\/scripts\/test-slot\.mjs" -- npm test 2>&1 \| tail -5$/);
  assert.match(slotShellRewrite('pytest -q', P).command, /test-slot\.mjs" -- pytest -q$/);
  assert.equal(slotShellRewrite('node --test tests/x.test.mjs', P), null);
  assert.equal(slotShellRewrite('node scripts/test-slot.mjs -- npm test', P), null);
  assert.equal(slotShellRewrite('ls -la', P), null);
  // Operator 2026-12-16 (T3 „2 machines are overloaded“): the runs of a thread through a variable, corepack, a redirect
  // and `pnpm exec` passed by the queue; each of them goes through it now, a named file still does not.
  const cmd = 'cd app && P="corepack pnpm --config.node-version=24.15.0" && D=/x && { $P -r test > $D/unit.log 2>&1; echo "unit $?"; (cd apps/api && DATABASE_URL=$U $P exec vitest run tests > $D/integ.log 2>&1); }';
  const q = slotShellRewrite(cmd, P);
  assert.equal(q.command.match(/test-slot\.mjs" -- /g).length, 2);
  assert.match(q.command, /\{ node ".*test-slot\.mjs" -- \$P -r test > \$D\/unit\.log 2>&1;/);
  assert.match(q.command, /DATABASE_URL=\$U node ".*test-slot\.mjs" -- \$P exec vitest run tests > /);
  for (const full of ['timeout 900 node --test 2>&1', 'nice node --test *.test.mjs', 'pnpm --filter @x/api test', 'npx playwright test']) assert.ok(fullSuiteCommand(full, P), full);
  for (const named of ['corepack pnpm exec vitest run src/a.test.tsx 2>&1', 'pnpm --filter ./apps/web exec vitest run src/b.test.ts', 'pytest -x tests/test_a.py', 'node --test $T 2>&1']) assert.equal(fullSuiteCommand(named, P), null, named);
  const fx = setup();
  try {
    const out = fx.hook('pre-tool-use.mjs', { tool_name: 'Bash', tool_input: { command: 'npm test' } }).json.hookSpecificOutput || {};
    assert.match(out.updatedInput?.command || '', /test-slot\.mjs" -- npm test$/);
    assert.match(out.additionalContext || '', /machine's test queue/);
  } finally { fx.cleanup(); }
});
