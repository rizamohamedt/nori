import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { cases } from '../eval/bank-cases.ts';
import { senderTriage, senderTriageCsv, senderTriageForSnapshot } from '../src/bank/sender-triage.ts';
import { createBankStore } from '../src/bank/store.ts';
import type { Packet } from '../src/bank/types.ts';

const from = '2026-12-01';
const to = '2026-12-15';
const credit = (id: string, senderId: string, paise: number, date = from) => ({
  rowId: 'C' + id, transactionId: id, senderId, recipientId: 'R', date, paise, displayName: 'Same label',
});
const owner = (rowId: string, senderId: string, personId: string, start = from, end = to) =>
  ({ type: 'ownership' as const, rowId, senderId, personId, from: start, to: end });
const link = (rowId: string, personId: string, role: 'parent' | 'other') =>
  ({ type: 'relationship' as const, rowId, personId, recipientPersonId: 'P', role, from, to });
const sample: Packet = {
  caseId: 'CASE', recipientId: 'R', recipientPersonId: 'P', from, to, alertReason: 'Private text',
  flaggedIds: ['T1', 'T3', 'T4', 'T5'],
  credits: [
    credit('T1', 'A', 70), credit('T2', 'A', 45, to), credit('T3', 'B', 100),
    credit('T4', 'B', 9000, to), credit('T5', 'F', 15000), { ...credit('T1', 'A', 70), rowId: 'Copy' },
  ],
  evidence: [
    owner('O1', 'A', 'X', to), owner('O2', 'B', 'Y'), owner('O3', 'B', 'Z', from, from),
    link('R1', 'Y', 'other'), owner('O4', 'F', 'Q'), link('R2', 'Q', 'parent'),
    { rowId: 'Claim', type: 'assertion', senderId: 'A', claim: 'Unsupported assertion', from, to },
  ],
};
const triage = (changes: Partial<Packet> = {}) => senderTriage(JSON.stringify({ ...sample, ...changes }));

test('the labelled bank cases reconcile to independent transaction answers', () => {
  for (const { name, source, expected } of cases()) {
    if (!expected) {
      assert.throws(() => senderTriage(source), TypeError, name);
      continue;
    }
    const result = senderTriage(source);
    const work = [...result.senders.flatMap(s => s.bookings), ...result.other];
    const actual = work.map(t => [t.transactionId, t.senderId, t.reason, t.paise, t.flagPointer !== null,
      t.sources.map(s => s.rowId).sort()]);
    const wanted = expected.transfers.filter(t => t.verdict !== 'family').map(t =>
      [t.transactionId, t.senderId, t.verdict, t.paise, t.flagged, [...t.creditIds, ...t.ownerIds, ...t.relationshipIds].sort()]);
    assert.deepEqual(actual.sort(), wanted.sort(), name);
    assert.equal(result.gapPaise + result.otherPaise, expected.unattributedPaise, name);
    assert.equal(result.unpriced.length, expected.exclusions.length + expected.missingFlags.length, name);
    assert.equal(result.partial, expected.partial, name);
  }
});

test('the largest evidence gap can differ from both gross sender volume and filing priority', () => {
  const result = triage();
  assert.equal(result.priority, 'owner_conflict');
  assert.deepEqual(result.senders.map(s => [s.senderId, s.gapPaise, s.flaggedGapPaise]),
    [['A', 115, 70], ['B', 100, 100]]);
  assert.deepEqual([result.ledgerPaise, result.familyPaise, result.otherPaise, result.gapPaise, result.flaggedGapPaise],
    [24215, 15000, 9000, 215, 170]);
  assert.deepEqual(result.other.map(t => [t.transactionId, t.reason, t.personId]), [['T4', 'other', 'Y']]);
  const [first, last] = result.senders[0].bookings;
  assert.deepEqual(first.sources, [{ rowId: 'CT1', pointer: '/credits/0' }, { rowId: 'Copy', pointer: '/credits/5' }]);
  assert.equal(first.flagPointer, '/flaggedIds/0');
  assert.equal(first.reason, 'missing_owner');
  assert.match(first.nextStep, /proof of sender account ownership/);
  assert.deepEqual([last.reason, last.personId, last.date, last.flagPointer], ['missing_relationship', 'X', to, null]);
  assert.deepEqual(last.sources, [{ rowId: 'CT2', pointer: '/credits/1' }, { rowId: 'O1', pointer: '/evidence/0' }]);
  assert.deepEqual(result.senders[1].bookings[0].sources.map(r => r.rowId), ['CT3', 'O2', 'O3']);
  assert.doesNotMatch(JSON.stringify(result), /Same label|Claim|Unsupported assertion|Private text/);
});

test('a handover keeps the disputed links on the right booking and owner', () => {
  const result = triage({
    credits: sample.credits.slice(0, 2), flaggedIds: ['T1', 'T2'],
    evidence: [owner('O1', 'A', 'X', from, from), owner('O2', 'A', 'Y', to),
      link('R1', 'Y', 'parent'), link('R2', 'Y', 'other')],
  });
  assert.deepEqual(result.senders[0].bookings.map(t => [t.personId, t.reason, t.sources.map(r => r.rowId)]), [
    ['X', 'missing_relationship', ['CT1', 'O1']], ['Y', 'relationship_conflict', ['CT2', 'O2', 'R1', 'R2']],
  ]);
});

test('ties use flagged paise then exact account ID, even if input order changes', () => {
  const credits = ['a', 'A', '__proto__', 'b'].map(id => credit(id, id, 100));
  for (const rows of [credits, credits.toReversed()]) {
    const result = triage({ credits: rows, evidence: [], flaggedIds: ['b'] });
    assert.deepEqual(result.senders.map(s => s.senderId), ['b', 'A', '__proto__', 'a']);
  }
  const large = Array.from({ length: 100 }, (_, i) =>
    credit(String(i), i < 50 ? 'A' : 'B', i === 0 ? 9_999_999_999 : 10_000_000_000));
  const result = triage({ credits: large, evidence: [], flaggedIds: ['0'] });
  assert.equal(result.gapPaise, 999_999_999_999);
  assert.equal(result.senders[0].senderId, 'B');
});

test('a partial ledger, missing flag and scope exceptions stay visible without invented amounts', () => {
  const result = triage({
    credits: [credit('T1', 'A', 8), { ...credit('T1', 'B', 9), rowId: 'Disputed' },
      { ...credit('T1', 'C', 8, '2026-11-30'), rowId: 'Old' }, { ...credit('T2', 'D', 10), recipientId: 'Wrong' }],
    flaggedIds: ['T1', 'T2', 'T3'], evidence: [],
  });
  assert.equal(result.partial, true);
  assert.equal(result.priority, 'conflicting_duplicate');
  assert.equal(result.gapPaise, 0);
  assert.deepEqual(result.senders, []);
  assert.deepEqual(result.unpriced.map(t => [t.reason, t.flagPointer, t.sources.map(r => r.rowId)]), [
    ['conflicting_duplicate', '/flaggedIds/0', ['CT1', 'Disputed']], ['outside_period', '/flaggedIds/0', ['Old']],
    ['wrong_recipient', '/flaggedIds/1', ['CT2']], ['missing_flag', '/flaggedIds/2', []],
  ]);
  for (const item of result.unpriced) assert.ok(!('paise' in item) && !('senderId' in item) && item.nextStep);
  assert.equal(triage({ credits: [], flaggedIds: ['T1'] }).priority, 'missing_flag');
});

function run(...args: string[]) {
  const result = spawnSync(process.execPath, ['eval/bank-sender-triage.ts', ...args], { encoding: 'utf8' });
  assert.ifError(result.error);
  return result;
}

function scratch(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'private-path-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'packet.json');
}

test('CSV amounts add once per booking, leave unpriced work blank and preserve literal IDs', t => {
  const path = scratch(t);
  const packet = { ...sample, credits: [...sample.credits, { ...credit('001', '-5', 7), rowId: '-1' },
    { ...credit('T1', 'A', 70, '2026-11-30'), rowId: 'Old' }], flaggedIds: [...sample.flaggedIds, 'Missing'] };
  writeFileSync(path, JSON.stringify(packet));
  const { status, stdout, stderr } = run('--csv', path);
  assert.equal(status, 0, stderr);
  assert.doesNotMatch(stdout, /Same label|Claim|Unsupported assertion|Private text/);
  const [header, ...lines] = stdout.trimEnd().split('\r\n');
  assert.match(header, /gap_paise,other_paise,sources,next_step/);
  assert.match(header, /action_pointers,person_rank$/);
  const rows = lines.map(line => line.slice(1, -1).split('","'));
  assert.deepEqual(rows.map(r => [r[3], r[4], r[5], r[10], r[11]]), [
    ['1', 'sender:A', 'tx:T1', '70', ''], ['1', 'sender:A', 'tx:T2', '45', ''],
    ['2', 'sender:B', 'tx:T3', '100', ''], ['3', 'sender:-5', 'tx:001', '7', ''],
    ['', 'sender:B', 'tx:T4', '', '9000'], ['', '', 'tx:T1', '', ''], ['', '', 'tx:Missing', '', ''],
  ]);
  assert.equal(rows[3][12], 'row:-1@/credits/6');
  assert.equal(rows[6][7], '/flaggedIds/4');
  assert.deepEqual(rows.map(r => r[18]), ['', '1', '', '', '', '', '']);
  assert.deepEqual(rows[5].slice(14), ['scope', 'unverified', 'suggested', '/credits/7', '']);
  assert.deepEqual(rows[6].slice(14), ['missing_flag', 'unverified', 'suggested', '/flaggedIds/4', '']);
  assert.equal(stdout, senderTriageCsv(senderTriage(JSON.stringify(packet))));
});

function csvRows(result: ReturnType<typeof senderTriage>) {
  return senderTriageCsv(result).trimEnd().split('\r\n').slice(1).map(line => line.slice(1, -1).split('","'));
}

test('X01 CSV keeps sender order and gives the same person one rank across both accounts', () => {
  const rows = csvRows(senderTriage(readFileSync('eval/owner-challenge/X01.json', 'utf8')));
  assert.deepEqual(rows.map(r => [r[3], r[5], r[18]]), [
    ['1', 'tx:T87366', '2'], ['1', 'tx:T79505', '2'],
    ['2', 'tx:Tf052b', '1'], ['2', 'tx:Tbbb21', '1'],
    ['3', 'tx:Tafadf', '1'], ['3', 'tx:Tf251d', '1'],
    ['4', 'tx:T37eba', ''], ['', 'tx:T77635', ''],
  ]);
  const leading = rows.filter(r => r[18] === '1');
  assert.ok(leading.every(r => r[8] === 'person:Pa900c'));
  assert.equal(leading.reduce((sum, row) => sum + Number(row[10]), 0), 751596614);
});

test('only the booking with a relationship conflict gets a rank when copies share its ID', () => {
  const result = triage({
    flaggedIds: ['T1', 'T2'],
    credits: [credit('T1', 'A', 70), credit('T2', 'A', 80, to),
      { ...credit('T1', 'A', 70, '2026-11-30'), rowId: 'Old' },
      { ...credit('T1', 'A', 70), rowId: 'Wrong', recipientId: 'Elsewhere' }],
    evidence: [owner('O1', 'A', 'X'), link('R1', 'X', 'other'), { ...link('R2', 'X', 'parent'), to: from }],
  });
  const rows = csvRows(result);
  assert.deepEqual(rows.map(r => [r[5], r[9], r[18]]), [
    ['tx:T1', 'relationship_conflict', '1'], ['tx:T2', 'other', ''],
    ['tx:T1', 'outside_period', ''], ['tx:T1', 'wrong_recipient', ''],
  ]);
});

test('the next step cites only its targets on this booking, including when another account shares the issue', () => {
  const result = triage({
    credits: [credit('T1', 'A', 20), credit('T2', 'B', 10)],
    evidence: [owner('O1', 'A', 'X'), owner('O2', 'A', 'Y'), owner('O3', 'B', 'Z'), owner('O4', 'B', 'W')],
  });
  assert.deepEqual(result.senders.map(s => s.bookings[0].actionPointers), [
    ['/evidence/0', '/evidence/1'], ['/evidence/2', '/evidence/3'],
  ]);
  assert.deepEqual(result.senders[0].bookings[0].sources.map(s => s.rowId), ['CT1', 'O1', 'O2']);
  assert.deepEqual(triage().other[0].actionPointers, ['/evidence/3']);
});

test('a store export preserves the original bytes and distinguishes preview selection from priority', t => {
  const now = Date.parse('2026-12-16T10:00:00Z');
  const store = createBankStore(':memory:', () => now);
  t.after(() => store.close());
  const source = '\uFEFF' + JSON.stringify(sample, null, 2) + '\n';
  const handle = store.load(source);
  const loaded = store.view(handle);
  const { packet, report, digest } = loaded;
  assert.deepEqual(senderTriageForSnapshot({ packet, report, digest }), senderTriage(source));
  assert.equal(senderTriageForSnapshot(loaded).caseStatus, 'loaded');
  const preview = store.preview(handle, 'missing_owner');
  const deadline = Date.parse(preview.expiresAt);
  const snapshot = store.view(handle);
  const pending = senderTriageForSnapshot(snapshot, deadline - 1);
  assert.equal(pending.inputDigest, createHash('sha256').update(source).digest('hex'));
  assert.equal(pending.priority, 'owner_conflict');
  assert.equal(pending.caseStatus, 'pending');
  assert.deepEqual(pending.senders[0].bookings.map(row => row.followUpStatus), ['in_preview', 'suggested']);
  assert.equal(pending.senders[1].bookings[0].followUpStatus, 'suggested');
  const expired = senderTriageForSnapshot(snapshot, deadline);
  assert.equal(expired.caseStatus, 'expired');
  assert.equal(expired.senders[0].bookings[0].followUpStatus, 'in_expired_preview');
  assert.deepEqual(store.view(handle), snapshot);
  assert.equal(store.history(handle).length, 2);
});

test('identical inputs can have separate terminal decisions and neither implies sender contact', t => {
  const store = createBankStore();
  t.after(() => store.close());
  const source = JSON.stringify({ ...sample, flaggedIds: [...sample.flaggedIds, 'Absent'] });
  const first = store.load(source);
  const second = store.load(source);
  const a = store.preview(first, 'missing_flag');
  const b = store.preview(second, 'missing_flag');
  store.submit(first, a.proposalId);
  store.deny(second, b.proposalId);
  const afterExpiry = Date.parse(b.expiresAt) + 1;
  for (const [handle, status, selection] of [
    [first, 'mock_filed', 'in_mock_filing'], [second, 'denied', 'in_denied_preview'],
  ]) {
    const snapshot = store.view(handle);
    const result = senderTriageForSnapshot(snapshot, afterExpiry);
    const csv = senderTriageCsv(result);
    assert.equal(result.caseStatus, status);
    assert.equal(result.unpriced[0].followUpStatus, selection);
    assert.equal(result.senders[0].bookings[0].followUpStatus, 'suggested');
    assert.ok(csv.includes(['missing_flag', status, selection, '/flaggedIds/4'].join('","')));
    assert.doesNotMatch(csv, /\b(sent|executed|resolved)\b|Same label|Private text|Unsupported assertion/);
    for (const id of [handle, snapshot.preview!.proposalId, snapshot.receipt.receiptId]) {
      if (id) assert.ok(!csv.includes(id));
    }
    assert.deepEqual(store.view(handle), snapshot);
  }
  const filed = store.view(first);
  assert.throws(() => senderTriageForSnapshot({ ...filed, preview: store.view(second).preview }));
  filed.report.actions[0].text = 'Unsupported request';
  assert.throws(() => senderTriageForSnapshot(filed));
});

test('CLI preserves the original digest through the byte limit and handles an empty queue', t => {
  const path = scratch(t);
  const source = ('\uFEFF' + readFileSync('examples/bank/ordinary.json', 'utf8')).padEnd(131070);
  assert.equal(Buffer.byteLength(source), 131072);
  writeFileSync(path, source);
  const result = run('--', path);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.inputDigest, createHash('sha256').update(source).digest('hex'));
  assert.equal(report.priority, 'review');
  assert.deepEqual([report.senders, report.other, report.unpriced], [[], [], []]);
  const csv = run('--csv', path);
  assert.equal(csv.status, 0, csv.stderr);
  assert.match(csv.stdout, /^input_sha256,[^\r\n]+\r\n$/);
});

test('invalid input never emits a partial CSV or reflects data or paths', t => {
  const path = scratch(t);
  for (const input of ['{"Private text":1}', Buffer.from([0xc3]), ' '.repeat(131073)]) {
    writeFileSync(path, input);
    const result = run('--csv', path);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, '');
    assert.doesNotMatch(result.stderr, /Private text|private-path/);
  }
  symlinkSync(path, path + '.link');
  assert.equal(run(path + '.link').status, 1);
  assert.equal(run('--unknown').status, 2);
});
