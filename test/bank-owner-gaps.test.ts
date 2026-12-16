import assert from 'node:assert/strict';
import test from 'node:test';
import { analyze } from '../src/bank/analysis.ts';
import { review } from '../src/bank/engine.ts';
import { parsePacket } from '../src/bank/parse.ts';
import { senderTriage } from '../src/bank/sender-triage.ts';
import type { Packet } from '../src/bank/types.ts';

const from = '2026-05-01';
const second = '2026-05-02';
const to = '2026-05-04';
const base: Packet = {
  caseId: 'CASE', recipientId: 'R', recipientPersonId: 'D', from, to, alertReason: 'Synthetic review',
  flaggedIds: ['T'], credits: [], evidence: [],
};
const credit = (transactionId: string, senderId: string, paise: number, date = from) =>
  ({ rowId: 'C' + transactionId, transactionId, senderId, paise, date, recipientId: 'R', displayName: 'Same' });
const owner = (rowId: string, senderId: string, personId: string, start = from, end = to) =>
  ({ type: 'ownership' as const, rowId, senderId, personId, from: start, to: end });
const link = (rowId: string, personId: string, role: 'parent' | 'other', date: string) =>
  ({ type: 'relationship' as const, rowId, personId, role, from: date, to: date, recipientPersonId: 'D' });

function triage(input: Packet) {
  const packet = parsePacket(JSON.stringify(input));
  return analyze(packet, review(packet)).triage;
}

test('one owner across accounts gets only the unresolved bookings and their dated sources', () => {
  const first = credit('z', 'b', 73);
  const input: Packet = {
    ...base, flaggedIds: ['z', 'B', 'Family', 'Other', 'Held', 'Absent'],
    credits: [
      first, { ...first, rowId: 'Copy' }, { ...first, rowId: 'Excluded', recipientId: 'Wrong' },
      credit('B', 'A', 8, second), credit('A', 'A', 19, second),
      credit('Family', 'b', 100, to), credit('Other', 'X', 60, to),
      credit('Held', 'b', 10), { ...credit('Held', 'b', 11), rowId: 'Disputed' },
    ],
    evidence: [
      owner('O1', 'b', 'P'), owner('O2', 'A', 'P'), owner('O3', 'A', 'P'), owner('O4', 'X', 'Q'),
      link('R1', 'P', 'parent', second), link('R2', 'P', 'other', second), link('R3', 'P', 'parent', second),
      link('FamilyLink', 'P', 'parent', to), link('OtherLink', 'Q', 'other', to),
      { ...link('Unrelated', 'P', 'parent', from), recipientPersonId: 'Wrong' },
      { type: 'assertion', rowId: 'Claim', senderId: 'b', claim: 'Family', from, to },
    ],
  };
  const result = triage(input);
  assert.deepEqual(result.people, [{
    personId: 'P', gapPaise: 100, flaggedGapPaise: 81, senderIds: ['A', 'b'], transactionIds: ['A', 'B', 'z'],
    sources: ['CA', 'CB', 'Copy', 'Cz', 'O1', 'O2', 'O3', 'R1', 'R2', 'R3'],
  }]);
  assert.deepEqual([result.ownerGapPaise, result.relationshipGapPaise, result.otherPaise], [0, 100, 60]);
  const queue = senderTriage(JSON.stringify(input));
  assert.deepEqual(queue.people, result.people);
  assert.deepEqual([queue.ownerGapPaise, queue.relationshipGapPaise, queue.gapPaise, queue.flaggedGapPaise],
    [0, 100, 100, 81]);
  assert.equal(queue.partial, true);
  assert.equal(queue.priority, 'conflicting_duplicate');
});

test('a handover leaves disputed and undocumented days in the ownership total alone', () => {
  const result = triage({
    ...base, flaggedIds: ['Conflict', 'New'],
    credits: [
      credit('Old', 'S', 24), credit('Conflict', 'S', 30, second),
      credit('Missing', 'S', 10, '2026-05-03'), credit('New', 'S', 50, to),
    ],
    evidence: [owner('O1', 'S', 'P', from, second), owner('O2', 'S', 'Q', second, second), owner('O3', 'S', 'Q', to)],
  });
  assert.deepEqual([result.ownerGapPaise, result.relationshipGapPaise, result.gapPaise, result.flaggedGapPaise],
    [40, 74, 114, 80]);
  assert.deepEqual(result.people, [
    { personId: 'Q', gapPaise: 50, flaggedGapPaise: 50, senderIds: ['S'], transactionIds: ['New'], sources: ['CNew', 'O3'] },
    { personId: 'P', gapPaise: 24, flaggedGapPaise: 0, senderIds: ['S'], transactionIds: ['Old'], sources: ['COld', 'O1'] },
  ]);
});

test('person ranking uses exact paise, flagged paise and ASCII IDs regardless of row order', () => {
  const ids = ['a', '__proto__', 'A', 'z', 'big'];
  const credits = ids.map((id, i) => credit(id, 'S' + i, id === 'big' ? 10_000_000_000 : 9_999_999_999));
  const evidence = ids.map((id, i) => owner('O' + i, 'S' + i, id));
  const input = { ...base, credits, evidence, flaggedIds: ['z'] };
  const result = triage(input);
  assert.deepEqual(result.people.map(p => p.personId), ['big', 'z', 'A', '__proto__', 'a']);
  assert.equal(result.relationshipGapPaise, 49_999_999_996);
  assert.deepEqual(triage({ ...input, credits: credits.toReversed(), evidence: evidence.toReversed() }), result);
});

test('empty and owner-only queues have no relationship work', () => {
  for (const credits of [[], [credit('T', 'S', 1)]]) {
    const result = triage({ ...base, credits });
    assert.deepEqual([result.ownerGapPaise, result.relationshipGapPaise, result.people], [credits.length, 0, []]);
  }
});

test('a relationship gap requires both a person and an ownership citation', () => {
  const packet = { ...base, credits: [credit('T', 'S', 1)], evidence: [owner('O', 'S', 'P')] };
  for (const patch of [{ personId: undefined }, { ownerIds: [] }]) {
    const report = review(packet);
    Object.assign(report.transfers[0], patch);
    assert.throws(() => analyze(packet, report), /documented owner/);
  }
});
