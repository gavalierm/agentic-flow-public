// ttl: 2026-12-24
// report-9cbd8a78 (2026-12-10): a thread of several topics read with `receive --id` a message of its own brain addressed to
// its second held topic. The mail gave the body in the first mailbox (the sender's read, no pickup): the message stayed
// pending, ack refused it ("not picked") and the bell rang again. Only `--topic <second>` picked it up.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setup, startComms, commsClient, holdAlso } from './helpers.mjs';

const skip = commsClient() ? false : 'agentic-comms not found next to the plugin (AGENTIC_COMMS_DIR)';

test('receive --id picks up a message of this brain in the second held mailbox; ack then passes', { skip }, async () => {
  const fx = setup();
  const comms = await startComms(fx);
  try {
    assert.equal(fx.run('topic.mjs', ['create', 'alpha', '--subject', 'Alpha', '--class', 'discussion']).status, 0);
    assert.equal(fx.run('topic.mjs', ['create', 'gamma', '--subject', 'Gamma', '--class', 'discussion', '--no-claim']).status, 0);
    holdAlso(fx.brain, 'gamma', 'alpha'); // a thread that took two topics before topic.mjs refused it (P-037)
    assert.equal(comms.cli(['register-topic', '--project', 'project', '--topic', 'gamma', '--subject', 'Gamma', '--holder', 'a1']).code, 0);
    assert.match(fx.run('comms.mjs', ['status']).stdout, /^mailbox: project\/alpha, project\/gamma\b/m, 'gamma is the second mailbox');

    const sent = comms.cli(['send', '--project', 'project', '--topic', 'gamma', '--level', 'assist', '--text', 'BODY for gamma'], 'alice');
    assert.equal(sent.code, 0, sent.out);
    const id = /^(\S+) \| assist/m.exec(fx.run('comms.mjs', ['list']).stdout)?.[1];
    assert.ok(id, 'the message waits in the inbox');

    const got = fx.run('comms.mjs', ['receive', '--id', id]);
    assert.equal(got.status, 0, got.out);
    assert.match(got.stdout, /BODY for gamma/);
    assert.match(fx.run('comms.mjs', ['list']).stdout, /^no waiting messages$/m, 'the read is the pickup');
    const ack = fx.run('comms.mjs', ['ack', '--id', id]);
    assert.equal(ack.status, 0, ack.out);
    assert.match(ack.stdout, new RegExp(`acked: ${id} \\(done/acked\\)`));
  } finally {
    await comms.stop();
    fx.cleanup();
  }
});
