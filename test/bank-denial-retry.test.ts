import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { filing } from '../src/bank/filing.ts';
import { createBankStore, sha } from '../src/bank/store.ts';
import { bankConnector } from '../src/bank/tools.ts';

const source = readFileSync(new URL('../examples/bank/decoy.json', import.meta.url), 'utf8');

test('a keyed retry after denial keeps one decision and cannot file the original preview', t => {
  const store = createBankStore(':memory:');
  t.after(() => store.close());
  const key = sha('synthetic-denial-retry');
  const { handle } = store.reserve(source, key);
  const { call } = bankConnector(store, handle);
  call('inspect_case');
  call('inspect_evidence');
  const choice = { actionId: 'missing_owner' };
  const preview = call('preview_report', choice);
  assert.ok('action' in preview && preview.proposalId);
  assert.deepEqual(preview.action.sources, ['C4']);
  const pending = call('read_receipt');
  assert.ok('reviewText' in pending && pending.status === 'pending');

  // Offline substitute for the native veto. No model or TrueForge service runs.
  const denied = store.deny(handle, preview.proposalId);
  assert.deepEqual(denied, { status: 'denied', applied: false });
  const original = store.inspect(handle);
  assert.deepEqual(original.entries.map(e => e.event), ['loaded', 'previewed', 'denied']);

  const retry = store.reserve(source, key);
  assert.deepEqual(retry, { handle, created: false });
  const replay = bankConnector(store, retry.handle);
  replay.call('inspect_case');
  replay.call('inspect_evidence');
  assert.deepEqual(replay.call('preview_report', choice), preview);
  assert.deepEqual(store.deny(handle, preview.proposalId), denied);
  assert.throws(() => replay.call('submit_case_report', { proposalId: preview.proposalId }), /Decision is final/);
  assert.deepEqual(store.inspect(handle), original);
  assert.throws(() => filing(original.snapshot, false), /No confirmed report/);
  const read = replay.call('read_receipt');
  assert.ok('reviewText' in read);
  const { reviewText, ...receipt } = read;
  assert.deepEqual(receipt, denied);
  assert.match(pending.reviewText, /No filing confirmed\.$/);
  assert.match(reviewText, /Filing denied\. No report filed\.$/);
});
