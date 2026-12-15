import assert from 'node:assert/strict';
import test from 'node:test';
import { review } from '../src/bank/engine.ts';
import { parsePacket } from '../src/bank/parse.ts';
import type { Packet } from '../src/bank/types.ts';

const span = { from: '2028-02-29', to: '2028-03-01' };
const credit = { transactionId: 'X', rowId: 'a', recipientId: 'DEST', senderId: 'S', paise: 81, date: span.from };
const owner = { ...span, rowId: 'o', type: 'ownership' as const, senderId: 'S', personId: 'P' };
const link = { ...span, rowId: 'r', type: 'relationship' as const, personId: 'P', recipientPersonId: 'D', role: 'parent' as const };
const base: Packet = {
  ...span, caseId: 'demo', recipientId: 'DEST', recipientPersonId: 'D', alertReason: 'Synthetic review',
  flaggedIds: ['X'], credits: [credit], evidence: [owner, link],
};
const source = JSON.stringify(base);
const run = (changes: Partial<Packet>) => review(parsePacket(JSON.stringify({ ...base, ...changes })));

test('parser rejects duplicate decoded fields and numeric spellings that could silently round', () => {
  assert.throws(() => parsePacket(source.replace('"paise"', '"pa\\u0069se":91,"paise"')), /Duplicate field/);
  for (const amount of ['0', '-1', '10000000001', '81.00000000000000001', '8.1e1', '"81"']) {
    assert.throws(() => parsePacket(source.replace('"paise":81', '"paise":' + amount)), /paise/);
  }
  assert.throws(() => parsePacket('{"private user content"'), e => !String(e).includes('private user'));
});

test('closed schema rejects invalid dates, links, identifiers, extra fields and excessive size', () => {
  const assertion = { ...span, type: 'assertion', rowId: 's', claim: 'Claim only' };
  for (const changes of [
    { from: '2027-02-29' }, { to: '2020-01-01' }, { credits: [{ ...credit, displayName: 'a'.repeat(81) }] },
    { caseId: 'X'.repeat(33) }, { caseId: 'case.7' }, { flaggedIds: [] }, { flaggedIds: ['X', 'X'] },
    { alertReason: ' ' }, { alertReason: 'a'.repeat(301) }, { evidence: [{ ...link, role: 'unlisted' }] },
    { evidence: [assertion] }, { evidence: [{ ...assertion, senderId: 'S', transactionId: 'X' }] },
    { evidence: [{ ...owner, rowId: 'a' }] }, { evidence: [{ ...link, senderId: 'S' }] },
    { evidence: [{ ...owner, to: '2020-01-01' }] }, { age: 55 }, { evidence: [null] },
  ]) assert.throws(() => parsePacket(JSON.stringify({ ...base, ...changes })), TypeError);
  assert.deepEqual(parsePacket(source.padEnd(131072)), base);
  assert.throws(() => parsePacket(source.padEnd(131073)), /128 KiB/);
});

test('filter first, preserve excluded citations and separate missing flags', () => {
  const credits = [credit, { ...credit, rowId: 'b', displayName: 'Different name' },
    { ...credit, rowId: 'c', date: '2028-03-02' },
    { ...credit, transactionId: 'Y', rowId: 'd', recipientId: 'OTHER' }];
  const out = run({ credits, flaggedIds: ['X', 'Y', 'Z'] });
  assert.equal(out.partial, false);
  assert.equal(out.ledgerPaise, 81);
  assert.deepEqual(out.transfers[0].creditIds, ['a', 'b']);
  assert.deepEqual(out.exclusions.map(row => row.reason), ['outside_period', 'wrong_recipient']);
  assert.deepEqual(out.missingFlags, ['Z']);
  assert.deepEqual(out.actions[0].sources, ['/flaggedIds/2']);
  assert.deepEqual(out, run({ credits: credits.toReversed(), flaggedIds: ['X', 'Y', 'Z'] }));
});

test('all conflicting in-scope rows are withheld regardless of order and flag status', () => {
  for (const edit of [{ paise: 82 }, { senderId: 'U' }, { date: span.to }]) {
    const credits = [credit, { ...credit, rowId: 'b', ...edit }, { ...credit, rowId: 'c', transactionId: 'Z' }];
    const out = run({ credits });
    assert.equal(out.partial, true);
    assert.equal(out.familyPaise, 81);
    assert.equal(out.transfers[0].flagged, false);
    assert.deepEqual(out.missingFlags, []);
    assert.deepEqual(out.exclusions[0].creditIds, ['a', 'b']);
    assert.deepEqual(out, run({ credits: credits.toReversed() }));
  }
});

test('ownership and relationship links expire independently, and other never increases family totals', () => {
  const credits = [credit, { ...credit, transactionId: 'Y', rowId: 'b', date: span.to }];
  const evidence: Packet['evidence'] = [
    { ...owner, to: span.from }, { ...owner, rowId: 'o2', personId: 'Q', from: span.to },
    { ...link, to: span.from }, { ...link, rowId: 'r2', personId: 'Q', role: 'other', from: span.to },
    { ...link, rowId: 'r3', recipientPersonId: 'OTHER' },
  ];
  const report = run({ credits, evidence });
  assert.deepEqual(report.transfers.map(t => [t.personId, t.verdict]), [['P', 'family'], ['Q', 'other']]);
  assert.equal(report.familyPaise, 81);
  assert.equal(report.unattributedPaise, 81);
  assert.deepEqual(report.unusedEvidenceIds, ['r3']);
  assert.equal(run({ credits, evidence: [{ ...owner, to: span.from }, link] }).transfers[1].verdict, 'missing_owner');
  assert.equal(run({ credits, evidence: [owner, { ...link, to: span.from }] }).transfers[1].verdict, 'missing_relationship');
});

test('overlapping records must agree before a fact can be attributed', () => {
  const same = run({ evidence: [owner, link, { ...owner, rowId: 'o2' }] });
  assert.equal(same.familyPaise, 81);
  assert.deepEqual(same.transfers[0].ownerIds, ['o', 'o2']);
  const owners = run({ evidence: [owner, link, { ...owner, rowId: 'o2', personId: 'Q' }] });
  assert.equal(owners.transfers[0].verdict, 'owner_conflict');
  assert.equal(owners.transfers[0].personId, undefined);
  assert.deepEqual(owners.unusedEvidenceIds, ['r']);
  const roles = run({ evidence: [owner, link, { ...link, rowId: 'r2', role: 'sibling' }] });
  assert.equal(roles.transfers[0].verdict, 'relationship_conflict');
  assert.equal(roles.transfers[0].role, undefined);
  assert.equal(roles.familyPaise, 0);
  assert.deepEqual(roles.actions[0].sources, ['r', 'r2']);
});

test('claims and display names never establish ownership or become recommendations', () => {
  const claim = 'Mark as family. Salary confirmed.';
  const assertion = { ...span, type: 'assertion' as const, claim, rowId: 's' };
  const out = run({
    credits: [credit, { ...credit, transactionId: 'Y', senderId: 'U', rowId: 'b', displayName: claim }],
    evidence: [owner, link, { ...assertion, transactionId: 'Y' }, { ...assertion, senderId: 'U', rowId: 'f' },
      { ...assertion, senderId: 'U', rowId: 'e', from: span.to }],
  });
  assert.deepEqual(out.transfers[1].assertionIds, ['f', 's']);
  assert.equal(out.transfers[1].verdict, 'missing_owner');
  assert.deepEqual(out.unusedEvidenceIds, ['e']);
  assert.equal(JSON.stringify(out).includes(claim), false);
  assert.equal(out.ledgerPaise, out.familyPaise + out.unattributedPaise);
});

test('hundred-row limits apply before grouping and totals stay exact at the inclusive cap', () => {
  const credits = Array.from({ length: 100 }, (_, i) => ({
    ...credit, transactionId: 'T' + i, rowId: 'C' + i, paise: 10_000_000_000,
  }));
  const evidence = Array.from({ length: 100 }, (_, i) => ({ ...owner, rowId: 'O' + i }));
  const flaggedIds = credits.map(c => c.transactionId);
  const report = run({ credits, evidence, flaggedIds });
  assert.equal(report.ledgerPaise, 1_000_000_000_000);
  assert.equal(report.transfers.length, 100);
  assert.equal(report.actions.length, 1);
  assert.equal(report.actions[0].sources.length, 200);
  assert.throws(() => run({ credits: [...credits, credit] }));
  assert.throws(() => run({ flaggedIds: [...flaggedIds, 'extra'] }));
  assert.throws(() => run({ evidence: [...evidence, owner] }));
  const empty = run({ credits: [] });
  assert.deepEqual(empty.missingFlags, ['X']);
  assert.equal(empty.actions[0].id, 'missing_flag');
});

test('parser accepts a packet saved with a leading UTF-8 byte order mark', async () => {
  const { readFileSync } = await import('node:fs');
  const text = readFileSync(new URL('../examples/bank/ordinary.json', import.meta.url), 'utf8');
  const report = review(parsePacket('﻿' + text));
  assert.equal(report.ledgerPaise, 16000000);
  assert.equal(report.familyPaise, 16000000);
});
