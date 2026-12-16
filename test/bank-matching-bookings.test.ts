import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { preflight, preflightBytes } from '../src/bank/contract.ts';
import { review } from '../src/bank/engine.ts';
import { parsePacket } from '../src/bank/parse.ts';
import type { Packet } from '../src/bank/types.ts';

const ordinary = readFileSync(new URL('../examples/bank/ordinary.json', import.meta.url), 'utf8');
const code = 'same_sender_date_and_amount';

function warnings(packet: Packet) {
  const result = preflight(JSON.stringify(packet));
  assert.equal(result.valid, true);
  return result.warnings;
}

test('matching bookings across IDs cite both rows and keep both transfers counted', () => {
  const packet = parsePacket(ordinary);
  packet.credits[3].date = packet.credits[0].date;
  packet.credits[3].displayName = 'Different label';
  packet.flaggedIds = ['T1'];
  const expected = [{ code, pointers: ['/credits/0', '/credits/3'] }];
  assert.deepEqual(warnings(packet), expected);
  assert.deepEqual(preflightBytes(Buffer.from(JSON.stringify(packet))), { valid: true, warnings: expected });
  const report = review(packet);
  assert.equal(report.transfers.length, 4);
  assert.equal(report.ledgerPaise, 16_000_000);
  assert.equal(report.familyPaise, 16_000_000);
  assert.equal(report.partial, false);
});

test('same-ID copies, withheld groups and out-of-scope credits cannot create a match', () => {
  const packet = parsePacket(ordinary);
  const [first] = packet.credits;
  packet.credits.push(
    { ...first, rowId: 'C5' },
    { ...first, rowId: 'C6', transactionId: 'T6', recipientId: 'OTHER' },
    { ...first, rowId: 'C7', transactionId: 'T7' },
    { ...first, rowId: 'C8', transactionId: 'T7', paise: first.paise + 1 },
    { ...first, rowId: 'C9', transactionId: 'T8', date: '2026-11-30' },
    { ...first, rowId: 'C10', transactionId: 'T9', date: '2026-11-30' },
  );
  assert.deepEqual(warnings(packet).map(w => w.code).sort(),
    ['conflicting_duplicate', 'outside_period', 'repeated_credit', 'wrong_recipient']);
  packet.credits[3].date = first.date;
  assert.deepEqual(warnings(packet).find(w => w.code === code)?.pointers,
    ['/credits/0', '/credits/4', '/credits/3']);
});

test('a different day, a case-sensitive account difference or one paisa prevents a match', () => {
  const packet = parsePacket(ordinary);
  const [first, second, third] = packet.credits;
  second.date = first.date;
  third.date = first.date;
  second.senderId = first.senderId.toLowerCase();
  third.paise++;
  assert.equal(warnings(packet).some(w => w.code === code), false);
});

test('multiple matching groups emit one bounded warning with each source pointer once', () => {
  const packet = parsePacket(ordinary);
  packet.flaggedIds = ['T1']; // The first date has only unflagged bookings.
  packet.credits = Array.from({ length: 100 }, (_, i) => ({
    ...packet.credits[i % 2], rowId: 'C' + i, transactionId: 'T' + i,
  }));
  const findings = warnings(packet);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].code, code);
  assert.deepEqual(findings[0].pointers.sort(), packet.credits.map((_, i) => '/credits/' + i).sort());
});
