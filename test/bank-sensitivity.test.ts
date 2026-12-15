import test from 'node:test';
import assert from 'node:assert/strict';
import { review } from '../src/bank/engine.ts';
import { sensitivity } from '../src/bank/sensitivity.ts';
import { examples } from '../eval/bank-fixtures.ts';

test('each essential link accounts for the same three bookings independently', () => {
  const { decoy } = examples();
  const report = review(decoy);
  const original = structuredClone({ decoy, report });
  const result = sensitivity(decoy, report);
  assert.equal(result.ledgerPaise, 16_000_000);
  assert.equal(result.familyPaise, 12_000_000);
  assert.deepEqual(result.counts, { verdict_change: 2, redundant_support: 0, assertion_only: 0, unused: 0 });
  for (const row of result.rows) {
    assert.equal(row.deltaFamilyPaise, -12_000_000);
    assert.equal(row.supportCount, 3);
    assert.deepEqual(row.affected.map(t => [t.transactionId, t.from, t.to]), ['T1', 'T2', 'T3'].map(id =>
      [id, 'family', row.rowId === 'O1' ? 'missing_owner' : 'missing_relationship']));
  }
  result.rows[0].affected[0].creditIds.push('unrelated');
  assert.deepEqual({ decoy, report }, original);
});

test('an evidence replay never counts withheld conflicting duplicates or fabricates a missing flag', () => {
  const { conflict } = examples();
  conflict.flaggedIds.push('T5');
  const result = sensitivity(conflict, review(conflict));
  assert.equal(result.ledgerPaise, 12_000_000);
  assert.ok(result.partial);
  for (const row of result.rows) assert.deepEqual(row.affected.map(t => t.transactionId), ['T1', 'T2', 'T3']);
});

test('a different packet cannot be compared to a stale report', () => {
  const { ordinary, decoy } = examples();
  assert.throws(() => sensitivity(ordinary, review(decoy)), /does not match/);
  ordinary.evidence = [];
  assert.deepEqual(sensitivity(ordinary, review(ordinary)).rows, []);
});

test('no net change can conceal a newly exposed conflict and a lost family link', () => {
  const { ordinary: packet } = examples();
  packet.credits = [packet.credits[0], packet.credits[3]];
  packet.flaggedIds = ['T1', 'T4'];
  packet.evidence.push(
    { type: 'ownership', rowId: 'O2', senderId: 'AC1', personId: 'P2', from: packet.to, to: packet.to },
    { type: 'relationship', rowId: 'R2', personId: 'P2', recipientPersonId: 'P9', role: 'child',
      from: packet.to, to: packet.to },
  );
  const result = sensitivity(packet, review(packet));
  const item = result.rows.find(r => r.rowId === 'O1')!;
  assert.equal(item.deltaFamilyPaise, 0);
  assert.equal(item.gainedFamilyPaise, 4_000_000);
  assert.equal(item.lostFamilyPaise, 4_000_000);
  assert.deepEqual(item.conflictsRemoved, ['T4']);
  assert.deepEqual(item.affected.map(t => [t.transactionId, t.from, t.to]), [
    ['T1', 'family', 'missing_owner'], ['T4', 'owner_conflict', 'family'],
  ]);
  assert.equal(result.rows.find(r => r.rowId === 'O2')?.deltaFamilyPaise, 4_000_000);
  assert.equal(result.rows.find(r => r.rowId === 'R2')?.effect, 'unused');
});

test('neutral omissions match full replay for duplicate documents, unreferenced rows and active assertions', () => {
  const { ordinary: packet } = examples();
  packet.evidence.push(
    { ...packet.evidence[0], rowId: 'O2' }, { ...packet.evidence[1], rowId: 'R2' },
    { type: 'assertion', from: packet.from, to: packet.to, rowId: 'X', transactionId: 'T4', claim: 'Synthetic claim' },
    { type: 'assertion', from: packet.from, to: packet.to, rowId: 'Y', transactionId: 'T5', claim: 'Expired claim' },
  );
  const report = review(packet);
  const result = sensitivity(packet, report);
  assert.deepEqual(result.counts, { verdict_change: 0, redundant_support: 4, assertion_only: 1, unused: 1 });
  for (const row of result.rows) {
    const alternate = review({ ...packet, evidence: packet.evidence.filter(e => e.rowId !== row.rowId) });
    assert.deepEqual(alternate.transfers.map(t => t.verdict), report.transfers.map(t => t.verdict));
    assert.equal(row.deltaFamilyPaise, alternate.familyPaise - report.familyPaise);
  }
  assert.equal(JSON.stringify(result).includes('Synthetic claim'), false);
});

test('similar ownership rows with different coverage are never treated as interchangeable', () => {
  const { ordinary: packet } = examples();
  packet.evidence.push({ ...packet.evidence[0], from: packet.to, rowId: 'O2' });
  const result = sensitivity(packet, review(packet));
  assert.equal(result.rows.find(r => r.rowId === 'O1')?.deltaFamilyPaise, -12_000_000);
  assert.equal(result.rows.find(r => r.rowId === 'O2')?.effect, 'redundant_support');
});

test('an owner dispute can conceal a second relationship conflict on the same bookings', () => {
  const { ordinary: packet } = examples();
  packet.evidence.push(
    { rowId: 'O2', type: 'ownership', senderId: 'AC1', personId: 'P2', from: packet.from, to: packet.to },
    { rowId: 'R2', type: 'relationship', personId: 'P1', recipientPersonId: 'P9',
      role: 'child', from: packet.from, to: packet.to },
  );
  const result = sensitivity(packet, review(packet));
  const originalOwner = result.rows.find(row => row.rowId === 'O2')!;
  assert.deepEqual(originalOwner.revealedEvidenceIds, ['R1', 'R2']);
  assert.ok(originalOwner.affected.every(t => t.from === 'owner_conflict' && t.to === 'relationship_conflict'));
  assert.deepEqual(originalOwner.conflictsRemoved, []);
  assert.equal(originalOwner.deltaFamilyPaise, 0);
  const alternateOwner = result.rows.find(row => row.rowId === 'O1')!;
  assert.deepEqual(alternateOwner.revealedEvidenceIds, []);
  assert.ok(alternateOwner.affected.every(t => t.to === 'missing_relationship'));
  assert.deepEqual(alternateOwner.conflictsRemoved, ['T1', 'T2', 'T3', 'T4']);
});

test('the active-link shortcut agrees with brute-force replay across changing coverage and conflicting facts', () => {
  for (const records of [1, 2, 3, 4, 5]) {
    for (const distinct of [1, 2, 3]) {
      for (const kind of ['ownership', 'relationship']) {
        const { ordinary: packet } = examples();
        packet.evidence = packet.evidence.filter(e => e.type !== kind);
        for (let i = 0; i < records; i++) {
          const span = { rowId: 'E' + i, from: packet.credits[i % 4].date, to: packet.to };
          const index = i % distinct;
          const roles = ['parent', 'sibling', 'other'] as const;
          packet.evidence.push(kind === 'ownership'
            ? { ...span, type: kind, senderId: 'AC1', personId: 'P' + (index + 1) }
            : { ...span, type: 'relationship', personId: 'P1', recipientPersonId: 'P9', role: roles[index] });
        }
        const report = review(packet);
        for (const item of sensitivity(packet, report).rows) {
          const full = review({ ...packet, evidence: packet.evidence.filter(e => e.rowId !== item.rowId) });
          const changed = full.transfers.filter((t, i) => t.verdict !== report.transfers[i].verdict);
          assert.deepEqual(item.affected.map(t => t.transactionId), changed.map(t => t.transactionId));
          assert.equal(item.deltaFamilyPaise, full.familyPaise - report.familyPaise);
        }
      }
    }
  }
});
