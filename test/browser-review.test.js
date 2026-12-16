import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { review, samples } from '../public/review/engine.js';
import { createDecisions } from '../public/review/decision.js';
import { review as bankReview } from '../src/bank/engine.ts';
import { parsePacket } from '../src/bank/parse.ts';
import { reconcile } from '../src/bank/reconcile.ts';

// The offline browser module ships its own copy of the fixed public examples
// and rules. Check complete reports, including source IDs and proposed actions.
const edits = {
  decoy(packet) {
    packet.evidence.push({ ...packet.evidence[0], rowId: 'O2', senderId: 'AC2' });
  },
  conflict(packet) {
    packet.credits.find(row => row.rowId === 'C5').paise = 4000000;
  },
  ordinary(packet) {
    packet.evidence.find(row => row.rowId === 'O1').to = '2026-12-09';
  },
};

for (const [name, edit] of Object.entries(edits)) {
  test(`browser review matches the bank engine for ${name} and its what-if`, () => {
    const file = new URL(`../examples/bank/${name}.json`, import.meta.url);
    const original = parsePacket(readFileSync(file, 'utf8'));
    assert.deepEqual(samples[name], original);
    const changed = structuredClone(original);
    edit(changed);
    for (const packet of [original, changed]) {
      const expected = bankReview(parsePacket(JSON.stringify(packet)));
      const actual = review(packet);
      assert.deepEqual(actual, expected);
      reconcile(packet, actual);
    }
  });
}

test('a simulated decision is bound to the latest preview, packet and recomputed report', () => {
  const decisions = createDecisions();
  const packet = structuredClone(samples.decoy);
  const report = review(packet);
  const key = 'decoy-base';
  const stale = decisions.preview(key, packet, report);
  const incorrect = { ...report, ledgerPaise: report.ledgerPaise + 1 };
  const invalid = decisions.preview(key, packet, incorrect);
  assert.equal(decisions.decide(invalid, true, key, packet, incorrect), false);
  const proposal = decisions.preview(key, packet, report);
  assert.equal(decisions.decide(stale, true, key, packet, report), false);
  assert.equal(decisions.decide(proposal, true, 'decoy-edit', packet, report), false);
  assert.equal(decisions.decide(proposal, false, key, packet, report), true);
  assert.equal(decisions.get(key).receipt, null);
  assert.equal(decisions.decide(proposal, true, key, packet, report), false);

  edits.decoy(packet);
  const amended = review(packet);
  const editedKey = 'decoy-edit';
  const next = decisions.preview(editedKey, packet, amended);
  assert.equal(decisions.decide(next, true, editedKey, packet, amended), true);
  const { receipt } = decisions.get(editedKey);
  assert.equal(decisions.verify(editedKey, packet, amended, receipt), true);
  assert.equal(decisions.verify(editedKey, packet, amended, { ...receipt, proposalId: proposal.id }), false);
  assert.equal(decisions.verify(editedKey, samples.decoy, report, receipt), false);
  // Both examples have the same case ID and total. The records differ.
  assert.equal(decisions.verify(editedKey, samples.ordinary, review(samples.ordinary), receipt), false);
  assert.equal(decisions.verify(key, samples.decoy, report, receipt), false);
  decisions.reset('decoy');
  assert.equal(decisions.get(key), undefined);
  assert.equal(decisions.verify(editedKey, packet, amended, receipt), false);
});
