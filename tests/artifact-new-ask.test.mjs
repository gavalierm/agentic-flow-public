// ttl: 2026-12-18
// Operator 2026-11-18: two nearly identical reports, and an artifact cannot be deleted from a T3 thread. A new page in a
// topic that already has pages is refused with those pages; an update (url) or a first page passes. A repeat passes only
// after a dialog with the operator (report-fc253fe0, 2026-12-04: "repeat when sure" gave 7 pages in one topic).
import './tmp-scope.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { newArtifactDeny, artifactsDir, proposalDeny, loadsProposal, PROPOSAL_REASON } from '../scripts/artifacts.mjs';

const thread = 't-1';
function brain(records) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'art-new-'));
  if (records) {
    fs.mkdirSync(artifactsDir(dir), { recursive: true });
    fs.writeFileSync(path.join(artifactsDir(dir), `thread-${thread}.json`), JSON.stringify({ artifacts: records }));
  }
  return dir;
}
const publish = (file, url) => ({ tool_name: 'Artifact', cwd: '/', tool_input: { file_path: file, ...(url ? { url } : {}) } });
const old = { file: '/w/report-a.html', url: 'https://claude.ai/artifact/AAA', at: '2026-11-17T22:00:00Z' };

test('a new page in a topic with a page is refused and names the page; a repeat passes only after a dialog', () => {
  const ctx = { brainDir: brain([old]), thread };
  const res = newArtifactDeny(ctx, publish('/w/report-b.html'));
  assert.equal(res.file, '/w/report-b.html');
  assert.match(res.reason, /report-a\.html -> https:\/\/claude\.ai\/artifact\/AAA/);
  const at = '2026-12-04T09:00:00.000Z';
  assert.ok(newArtifactDeny(ctx, publish('/w/report-b.html'), [res.file], { askedAt: at }), 'a repeat without a dialog');
  assert.ok(newArtifactDeny(ctx, publish('/w/report-b.html'), [res.file], { askedAt: at, answeredAt: '2026-12-04T08:00:00.000Z' }), 'a dialog before the refusal is another question');
  assert.equal(newArtifactDeny(ctx, publish('/w/report-b.html'), [res.file], { askedAt: at, answeredAt: '2026-12-04T09:01:00.000Z' }), null);
});

test('an update with url, the first page of a topic and an asset upload pass', () => {
  assert.equal(newArtifactDeny({ brainDir: brain([old]), thread }, publish('/w/report-b.html', old.url)), null);
  assert.equal(newArtifactDeny({ brainDir: brain(null), thread }, publish('/w/report-b.html')), null);
  const asset = { tool_name: 'Artifact', cwd: '/', tool_input: { file_path: '/w/a.png', url: old.url, asset: true } };
  assert.equal(newArtifactDeny({ brainDir: brain([old]), thread }, asset), null);
});

test('the first page of a session without the skill proposal is refused once; a load or a repeat passes', () => {
  const page = { ...publish('/w/report-b.html'), session_id: 's1' };
  assert.equal(proposalDeny(page, {}), PROPOSAL_REASON);
  assert.equal(proposalDeny({ tool_name: 'mcp__t3-code__html_preview', tool_input: {}, session_id: 's1' }, { proposal_loaded: 's0' }), PROPOSAL_REASON, 'a load in an earlier session is not this context');
  assert.equal(proposalDeny(page, { proposal_asked: 's1' }), null);
  assert.equal(proposalDeny(page, { proposal_loaded: 's1' }), null);
  assert.equal(proposalDeny({ ...page, agent_id: 'a1' }, {}), null, 'a worker has its brief');
  assert.equal(proposalDeny({ tool_name: 'Artifact', tool_input: { action: 'read', url: old.url }, session_id: 's1' }, {}), null);
  assert.ok(loadsProposal({ tool_name: 'Skill', tool_input: { skill: 'workflow:proposal' } }) && !loadsProposal({ tool_name: 'Skill', tool_input: { skill: 'workflow:save' } }));
});
