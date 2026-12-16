// ttl: 2027-01-15
// The first prompt of a topic (operator 2026-12-16) goes into the brain, a secret in it does not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setup } from './helpers.mjs';
import { threadStateFile } from '../scripts/config.mjs';

test('topic create keeps the first prompt and the prompt of the create; a token stays out of the brain', () => {
  const fx = setup();
  try {
    const file = threadStateFile(fx.brain, fx.thread);
    const at1 = '2026-12-16T10:00:00.000Z', at2 = '2026-12-16T10:05:00.000Z';
    const token = `ghp_${'b'.repeat(30)}`;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ turn_source: 'operator', turn_started_at: at2, operator_prompts: [`Všetko sprav, token ${token}`, 'Vydávanie flow zožerie CPU'], topic_prompt: { first: { text: 'Vydávanie flow zožerie CPU', at: at1 }, own_at: at2 } }));
    const r = fx.run('topic.mjs', ['create', 'cpu', '--subject', 'CPU pri vydaní', '--class', 'ops']);
    assert.equal(r.status, 0, r.out);
    const t = JSON.parse(fx.read('topics/cpu/topic.json'));
    assert.deepEqual(t.prompt, { text: 'Vydávanie flow zožerie CPU', at: at1, create: { text: null, at: at2, withheld: 'secret (token)' } });
    assert.ok(!fx.read('topics/cpu/topic.json').includes(token));
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).topic_prompt.first, null, 'the next topic starts from the prompts after this one');
  } finally { fx.cleanup(); }
});
