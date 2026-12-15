import assert from 'node:assert/strict';
import test from 'node:test';
import { analyze } from '../src/bank/analysis.ts';
import { review } from '../src/bank/engine.ts';
import { parsePacket } from '../src/bank/parse.ts';
import type { Packet } from '../src/bank/types.ts';

const span = { from: '2026-02-01', to: '2026-02-28' };
const c1 = { rowId: 'C1', transactionId: 'T1', date: span.from, senderId: 'S', recipientId: 'A', paise: 101 };
const c2 = { ...c1, rowId: 'C2', transactionId: 'T2', date: span.to, senderId: 'B', paise: 9 };
const owner = { ...span, type: 'ownership' as const, rowId: 'O', senderId: 'S', personId: 'P' };
const link = { ...span, type: 'relationship' as const, rowId: 'R', personId: 'P', recipientPersonId: 'D', role: 'parent' as const };
const assertion = { ...span, type: 'assertion' as const, rowId: 'Z', senderId: 'B', claim: 'A family transfer' };
const sample: Packet = {
  ...span, caseId: 'CASE', recipientId: 'A', recipientPersonId: 'D', alertReason: 'Test ledger',
  flaggedIds: ['T1'], credits: [c1, c2], evidence: [owner, link, assertion],
};
function run(changes: Partial<Packet> = {}) {
  const packet = parsePacket(JSON.stringify({ ...sample, ...changes }));
  return analyze(packet, review(packet));
}

test('flagged and contextual amounts use counted transfers and dated links only', () => {
  const a = run({ credits: [c1, { ...c1, rowId: 'C3' }, c2] });
  assert.deepEqual(a.flagged, { count: 1, ledgerPaise: 101, familyPaise: 101,
    unattributedPaise: 0, sources: ['C1', 'C3', 'O', 'R'] });
  assert.deepEqual(a.unflagged, { count: 1, ledgerPaise: 9, familyPaise: 0,
    unattributedPaise: 9, sources: ['C2'] });
  assert.equal(run({ flaggedIds: ['T3'] }).unflagged.ledgerPaise, 110);
});

test('a mismatch in any control total blocks the derived view', () => {
  const report = review(sample);
  for (const key of ['ledgerPaise', 'familyPaise', 'unattributedPaise'] as const) {
    assert.throws(() => analyze(sample, { ...report, [key]: report[key] + 1 }), /reconcile/);
  }
});

test('each supplied flag has one status and a pointer even when excluded rows share the ID', () => {
  const outside = { ...c1, rowId: 'X', date: '2026-03-01' };
  const wrongAccount = { ...c1, transactionId: 'T3', rowId: 'Y', recipientId: 'OTHER' };
  const a = run({
    credits: [c1, outside, c2, { ...c2, rowId: 'C3', paise: 10 },
      { ...outside, transactionId: 'T2', rowId: 'X2' }, wrongAccount],
    flaggedIds: ['T1', 'T2', 'T3', 'T4'],
  });
  assert.deepEqual(a.flags, [
    { transactionId: 'T1', status: 'counted', sources: ['/flaggedIds/0', 'C1'] },
    { transactionId: 'T2', status: 'withheld', sources: ['/flaggedIds/1', 'C2', 'C3'] },
    { transactionId: 'T3', status: 'excluded', sources: ['/flaggedIds/2', 'Y'] },
    { transactionId: 'T4', status: 'missing', sources: ['/flaggedIds/3'] },
  ]);
  assert.equal(a.flagged.ledgerPaise, 101);
  assert.equal(a.unflagged.ledgerPaise, 0);
});

test('row controls account for every imported row exactly once across all four destinations', () => {
  const a = run({ credits: [c1, c2, { ...c1, rowId: 'repeat' }, { ...c2, rowId: 'conflict', paise: 1 },
    { ...c1, rowId: 'other', recipientId: 'OTHER' }, { ...c2, rowId: 'old', date: '2026-01-31' }] });
  assert.deepEqual(a.checks, { rawRows: 6, counted: 1, duplicateRows: 1, withheldRows: 2, excludedRows: 2 });
  assert.deepEqual(run({ credits: [] }).checks,
    { rawRows: 0, counted: 0, duplicateRows: 0, withheldRows: 0, excludedRows: 0 });
});

test('offsetting row reuse and lost flags cannot hide behind correct ledger totals', () => {
  for (const mutate of [
    (t: ReturnType<typeof review>['transfers'][number]) => { t.creditIds = ['C2']; },
    (t: ReturnType<typeof review>['transfers'][number]) => { t.creditIds = ['C1', 'C1']; },
    (t: ReturnType<typeof review>['transfers'][number]) => { t.flagged = false; },
  ]) {
    const report = review(sample);
    mutate(report.transfers[0]);
    assert.throws(() => analyze(sample, report), /Credit row|alert membership/);
  }
});

test('sender concentration uses the counted ledger and allocates rounding by stable ID', () => {
  const credits = [c1, { ...c1, rowId: 'C3', transactionId: 'T3', senderId: 'C' }, { ...c2, paise: 101 }];
  const a = run({ credits });
  assert.deepEqual(a.senders.map(s => [s.senderId, s.shareBps, s.personIds]), [
    ['B', 3334, []], ['C', 3333, []], ['S', 3333, ['P']],
  ]);
  assert.deepEqual(a.senders, run({ credits: credits.toReversed() }).senders);
  assert.deepEqual(run({ credits: [] }).senders, []);
  const held = run({ credits: [c1, c2, { ...c2, rowId: 'C3', paise: 10 }] });
  assert.deepEqual(held.senders.map(s => [s.senderId, s.shareBps]), [['S', 10000]]);
});

test('one-paisa differences survive large sender sums and the public result stays JSON-safe', () => {
  const credits = Array.from({ length: 100 }, (_, i) => ({ ...c1, transactionId: 'T' + i,
    rowId: 'C' + i, senderId: i === 99 ? 'U' : 'S', paise: i === 99 ? 1 : 10_000_000_000 }));
  const a = run({ credits });
  assert.deepEqual(a.senders.map(s => [s.ledgerPaise, s.shareBps]), [[990_000_000_000, 10000], [1, 0]]);
  assert.deepEqual(JSON.parse(JSON.stringify(a)), a);
});

test('daily activity uses booking dates, suppresses empty days and carries gross credits forward', () => {
  const extra = { ...c2, rowId: 'C3', transactionId: 'T3', date: span.from, paise: 12 };
  const a = run({ credits: [c2, c1, extra, { ...c1, rowId: 'C4' }] });
  assert.deepEqual(a.days, [
    { date: span.from, count: 2, ledgerPaise: 113, familyPaise: 101, unattributedPaise: 12,
      sources: ['C1', 'C3', 'C4', 'O', 'R'], flaggedPaise: 101, cumulativePaise: 113 },
    { date: span.to, count: 1, ledgerPaise: 9, familyPaise: 0, unattributedPaise: 9,
      sources: ['C2'], flaggedPaise: 0, cumulativePaise: 122 },
  ]);
  const conflict = run({ credits: [c1, c2, { ...c2, rowId: 'C5', paise: 8 }] });
  assert.deepEqual(conflict.days.map(d => d.date), [span.from]);
});

test('same-label hints preserve account separation and ignore out-of-scope or absent labels', () => {
  const first = { ...c1, displayName: 'A & B' };
  const second = { ...c2, displayName: 'A & B' };
  const outside = { ...second, senderId: 'U', recipientId: 'OTHER', rowId: 'X' };
  const a = run({ credits: [first, second, outside, { ...first, rowId: 'C3', displayName: 'a & b' }] });
  assert.deepEqual(a.collisions, [{ displayName: 'A & B', senderIds: ['B', 'S'], sources: ['C1', 'C2'] }]);
  assert.deepEqual(a.senders.map(t => [t.senderId, t.familyPaise]), [['S', 101], ['B', 0]]);
  assert.deepEqual(run({ credits: [first, outside, c2] }).collisions, []);
  assert.deepEqual(run({ credits: [first, { ...second, displayName: 'a & b' }] }).collisions, []);
  assert.deepEqual(run().collisions, []);
});

test('one request covers the exact affected booking dates, without quoting assertions as proof', () => {
  const credits = [c1, c2, { ...c2, rowId: 'C3', transactionId: 'T3', date: span.from },
    { ...c2, rowId: 'C4', transactionId: 'T4' }, { ...c2, rowId: 'C5' }];
  const a = run({ credits });
  assert.deepEqual(a.requests, [{ reason: 'missing_owner', senderId: 'B', dates: [span.from, span.to],
    sources: ['C2', 'C3', 'C4', 'C5'], paise: 27 }]);
  assert.deepEqual(run({ credits: [c1] }).requests, []);
});

test('evidence follow-ups separate different owner periods and prioritize conflicts', () => {
  const a = run({
    credits: [c1, c2, { ...c1, transactionId: 'T3', rowId: 'C3', date: span.to, paise: 45 }],
    evidence: [
      { ...owner, to: span.from }, { ...owner, rowId: 'O2', personId: 'Q', from: span.to },
      { ...owner, senderId: 'B', rowId: 'B1' }, { ...owner, senderId: 'B', rowId: 'B2', personId: 'Q' },
    ],
  });
  assert.deepEqual(a.requests, [
    { reason: 'owner_conflict', senderId: 'B', dates: [span.to], sources: ['B1', 'B2', 'C2'], paise: 9 },
    { reason: 'missing_relationship', senderId: 'S', personId: 'P', dates: [span.from], sources: ['C1', 'O'], paise: 101 },
    { reason: 'missing_relationship', senderId: 'S', personId: 'Q', dates: [span.to], sources: ['C3', 'O2'], paise: 45 },
  ]);
  assert.deepEqual(a.senders.map(s => s.personIds), [['P', 'Q'], []]);
});

test('account handovers list only the booking dates backed by a unique owner', () => {
  const credits = [c1, { ...c2, senderId: 'S' },
    { ...c1, transactionId: 'T3', rowId: 'C3', date: '2026-02-12' },
    { ...c1, transactionId: 'T4', rowId: 'C4', date: '2026-02-24' },
    { ...c1, transactionId: 'T5', rowId: 'C5', date: '2026-02-13' }];
  const a = run({ credits, evidence: [
    { ...owner, personId: 'Z', to: '2026-02-12' },
    { ...owner, personId: 'Q', rowId: 'O2', from: '2026-02-12', to: '2026-02-12' },
    { ...owner, rowId: 'O3', from: '2026-02-20' }, link,
  ] });
  assert.deepEqual(a.senders[0].owners, [
    { personId: 'Z', dates: [span.from], sources: ['C1', 'O'], paise: 101 },
    { personId: 'P', dates: ['2026-02-24', span.to], sources: ['C2', 'C4', 'O3'], paise: 110 },
  ]);
  assert.equal(a.senders[0].ledgerPaise, 413);
  assert.equal(a.senders[0].familyPaise, 110);
  assert.deepEqual(a.requests.map(r => r.reason), ['owner_conflict', 'missing_owner', 'missing_relationship']);
});

test('unused evidence distinguishes wrong targets from past, future and intervening coverage', () => {
  const evidence: Packet['evidence'] = [
    owner, link, { ...link, rowId: 'A', recipientPersonId: 'OTHER' },
    { ...link, rowId: 'B', personId: 'MISSING' }, { ...owner, rowId: 'C', senderId: 'OTHER' },
    { ...assertion, rowId: 'D', to: '2026-02-15' },
    { ...link, rowId: 'E', from: '2026-03-01', to: '2026-03-01' },
    { ...owner, rowId: 'F', from: '2026-02-10', to: '2026-02-12' },
    { ...span, type: 'assertion', rowId: 'G', transactionId: 'T9', claim: 'Unverified' },
  ];
  const credits = [c1, c2, { ...c1, date: span.to, rowId: 'C3', transactionId: 'T3' },
    { ...c1, transactionId: 'T9', rowId: 'C4', recipientId: 'OTHER' }];
  const a = run({ evidence, credits });
  assert.deepEqual(a.coverage.map(c => [c.rowId, c.reason, c.dates, c.sources]), [
    ['A', 'other_recipient', [], ['A', '/recipientPersonId']],
    ['B', 'no_owner', [], ['B']],
    ['C', 'no_sender', [], ['C']],
    ['D', 'expired', [span.to], ['D', 'C2']],
    ['E', 'future', [span.from, span.to], ['E', 'C1', 'C3']],
    ['F', 'between_dates', [span.from, span.to], ['F', 'C1', 'C3']],
    ['G', 'no_transaction', [], ['G']],
  ]);
  assert.equal(JSON.stringify(a.coverage).includes('Unverified'), false);
  assert.deepEqual(a.coverage, run({ credits, evidence: evidence.toReversed() }).coverage);
});

test('counted values tie back to the original bookings even when offsetting errors leave totals unchanged', () => {
  const packet = { ...sample, credits: [c1, { ...c2, senderId: 'S' }] };
  const report = review(packet);
  report.transfers[0].paise--;
  report.transfers[1].paise++;
  assert.throws(() => analyze(packet, report), /source or alert scope/);
  for (const patch of [{ date: span.to }, { senderId: 'B' }, { recipientId: 'OTHER' }]) {
    const stale = { ...sample, credits: [{ ...c1, ...patch }, c2] };
    assert.throws(() => analyze(stale, review(sample)), /source or alert scope/);
  }
});
