import { baselines, benchmark, withoutEvidence } from '../eval/bank-benchmark.ts';
import { review } from '../src/bank/engine.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { pairedInput, scenarios } from '../eval/bank-benchmark-data.ts';

test('development inputs have independent, deterministic answer keys across dates and flag mixes', () => {
  const samples = scenarios().filter(s => s.split === 'development');
  assert.equal(samples.length, 30);
  assert.equal(new Set(samples.map(s => JSON.stringify(s.packet))).size, 30);
  assert.equal(new Set(samples.map(s => s.packet.from)).size, 6);
  assert.equal(new Set(samples.map(s => s.packet.flaggedIds.join())).size, 2);
  assert.deepEqual(samples, scenarios().filter(s => s.split === 'development'));
  for (const { packet, expected } of samples) {
    assert.equal(expected.ledgerPaise, packet.credits.slice(0, 3).reduce((n, t) => n + t.paise, 0));
    const frozen = structuredClone(expected);
    packet.credits[0].paise = 1;
    packet.flaggedIds.pop();
    packet.evidence[0].to = packet.from;
    assert.deepEqual(expected, frozen);
    assert.equal('expected' in packet, false);
  }
});

test('challenge families and calendar seeds remain disjoint from development even for combined issues', () => {
  const all = scenarios();
  const dev = all.filter(s => s.split === 'development');
  const challenge = all.filter(s => s.split === 'challenge');
  assert.ok(challenge.length);
  for (const { family, seed, packet, expected } of challenge) {
    assert.ok(!dev.some(s => s.family === family || s.seed === seed));
    assert.equal(expected.ledgerPaise, expected.familyPaise + expected.unattributedPaise);
    if (expected.partial) {
      assert.equal(expected.ledgerPaise, packet.credits[0].paise + packet.credits[1].paise);
      assert.deepEqual(expected.missingFlags, ['MISSING']);
      assert.deepEqual(expected.actions.map(a => a.id), ['conflicting_duplicate', 'missing_flag', 'scope']);
    }
  }
  assert.equal(challenge.filter(s => s.expected.actions.length >= 2).length, 18);
});

test('full-size packets exercise both 100-row limits and simultaneous maximum flag counts', () => {
  const all = scenarios();
  assert.equal(all.length, 60);
  assert.equal(new Set(all.map(s => s.family)).size, 10);
  const large = all.filter(s => s.packet.credits.length === 100);
  assert.equal(large.length, 6);
  assert.deepEqual(new Set(large.map(s => s.packet.flaggedIds.length)), new Set([50, 100]));
  for (const { packet, expected } of large) {
    assert.equal(packet.evidence.length, 100);
    assert.equal(expected.ledgerPaise, packet.credits.reduce((s, c) => s + c.paise, 0));
    assert.ok(Buffer.byteLength(JSON.stringify(packet)) < 131072);
    assert.equal(new Set(packet.credits.map(c => c.senderId)).size, 50);
  }
});

test('paired input changes row order and inert labels without mutating the answer or losing source pointers', () => {
  for (const s of scenarios()) {
    const before = structuredClone(s);
    const pair = pairedInput(s);
    assert.deepEqual(s, before);
    assert.notDeepEqual(pair.packet, s.packet);
    assert.deepEqual(pair.expected.transfers, s.expected.transfers);
    assert.deepEqual(pair.packet.flaggedIds, s.packet.flaggedIds.toReversed());
    if (s.expected.missingFlags.length) {
      assert.deepEqual(pair.expected.actions.find(a => a.id === 'missing_flag')?.sources, ['/flaggedIds/0']);
    }
    for (const c of pair.packet.credits) assert.equal(c.displayName, s.seed % 2 ? undefined : 'Shared display');
  }
});

test('all generated cases and their paired inputs match independently specified outcomes', () => {
  for (const score of benchmark()) {
    assert.deepEqual(score.failures, []);
    assert.equal(score.pairs, 30);
    assert.equal(score.exactPairs, 30);
    assert.equal(score.attempts, 60);
    assert.equal(score.exact, 60);
    assert.equal(score.grossExact, 60);
    assert.equal(score.familyExact, 60);
    assert.equal(score.topActionExact, 60);
    assert.equal(score.citationHits, score.citationCount);
    assert.equal(score.extraCitations + score.paiseError + score.unsupported, 0);
  }
});

test('a wrong priority in one variant loses its pair even when action sets and money still match', () => {
  const [dev, challenge] = benchmark(packet => {
    const report = review(packet);
    if (packet.flaggedIds[0] === 'MISSING') report.actions.reverse();
    return report;
  });
  assert.equal(dev.exactPairs, 30);
  assert.equal(challenge.exactPairs, 24);
  assert.equal(challenge.exact, 54);
  assert.equal(challenge.topActionExact, 54);
  assert.equal(challenge.paiseError, 0);
  assert.ok(challenge.failures.every(f => f.includes('paired / first action')));
});

test('alert-only inputs omit unflagged credits, names and all evidence without changing the source', () => {
  const { packet } = scenarios()[0];
  const original = structuredClone(packet);
  const minimal = withoutEvidence(packet, true);
  assert.deepEqual(minimal.evidence, []);
  assert.deepEqual(minimal.credits.map(c => c.transactionId), packet.flaggedIds);
  assert.ok(minimal.credits.every(c => !('displayName' in c)));
  assert.equal(review(minimal).familyPaise, 0);
  assert.equal(withoutEvidence(packet, false).credits.length, 3);
  assert.deepEqual(original, packet);
});

test('ledger-only isolates the missing attribution problem from the missing ledger problem', () => {
  const [alert, ledger] = baselines();
  for (const [i, full] of ledger.results.entries()) {
    const partial = alert.results[i];
    assert.equal(full.grossExact, full.attempts);
    assert.ok(partial.grossExact < full.grossExact);
    assert.equal(full.familyExact, partial.familyExact);
    assert.ok(full.familyExact < full.attempts);
    assert.equal(full.unsupported + partial.unsupported, 0);
  }
});
