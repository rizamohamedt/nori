import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { preflight, preflightBytes } from '../src/bank/contract.ts';
import { review } from '../src/bank/engine.ts';
import { parsePacket } from '../src/bank/parse.ts';
import type { Packet } from '../src/bank/types.ts';

const ordinary = readFileSync(new URL('../examples/bank/ordinary.json', import.meta.url), 'utf8');
const code = 'same_sender_and_amount_on_consecutive_days';

function findings(packet: Packet) {
  const result = preflight(JSON.stringify(packet));
  assert.equal(result.valid, true);
  return result.warnings.filter(w => w.code === code);
}

test('consecutive bookings keep their amounts and cite the original credit rows only', () => {
  const packet = parsePacket(ordinary);
  packet.credits[1].date = '2026-12-02';
  packet.credits[1].displayName = 'Different label';
  packet.flaggedIds = ['T1'];
  const result = preflightBytes(Buffer.from(JSON.stringify(packet)));
  assert.deepEqual(result, { valid: true, warnings: [{ code, pointers: ['/credits/0', '/credits/1'] }] });
  const report = review(packet);
  assert.equal(report.transfers.length, 4);
  assert.equal(report.ledgerPaise, 16_000_000);
  assert.equal(report.familyPaise, 16_000_000);
  assert.equal(report.partial, false);
});

test('calendar boundaries work in reverse input order and skip gaps', () => {
  const packet = parsePacket(ordinary);
  packet.credits.length = 2;
  for (const [earlier, later, adjacent] of [
    ['2024-02-28', '2024-02-29', true],
    ['2024-02-29', '2024-03-01', true],
    ['2024-02-28', '2024-03-01', false],
    ['2025-12-31', '2026-01-01', true],
    ['2026-03-08', '2026-03-09', true],
  ] as const) {
    packet.from = earlier;
    packet.to = later;
    packet.credits[1].date = earlier;
    packet.credits[0].date = later;
    assert.deepEqual(findings(packet), adjacent ? [{ code, pointers: ['/credits/1', '/credits/0'] }] : [], earlier);
  }
});

test('a three-day chain cites all copies once, independently of the same-day warning', () => {
  const packet = parsePacket(ordinary);
  packet.credits[1].date = '2026-12-02';
  packet.credits[2].date = '2026-12-03';
  packet.credits.push(
    { ...packet.credits[1], rowId: 'C5' },
    { ...packet.credits[1], rowId: 'C6', transactionId: 'T6' },
  );
  assert.deepEqual(preflight(JSON.stringify(packet)), { valid: true, warnings: [
    { code: 'repeated_credit', pointers: ['/credits/1', '/credits/4'] },
    { code: 'same_sender_date_and_amount', pointers: ['/credits/1', '/credits/4', '/credits/5'] },
    { code, pointers: ['/credits/0', '/credits/1', '/credits/4', '/credits/5', '/credits/2'] },
  ] });
});

test('only counted bookings with the same account and exact paise participate', () => {
  const packet = parsePacket(ordinary);
  const next = { ...packet.credits[0], date: '2026-12-02' };
  packet.credits.push(
    { ...next, rowId: 'C5', transactionId: 'T5', senderId: 'ac1' },
    { ...next, rowId: 'C6', transactionId: 'T6', paise: next.paise + 1 },
    { ...next, rowId: 'C7', transactionId: 'T7', recipientId: 'OTHER' },
    { ...next, rowId: 'C8', transactionId: 'T8', date: '2026-11-30' },
    { ...next, rowId: 'C9', transactionId: 'T9' },
    { ...next, rowId: 'C10', transactionId: 'T9', paise: next.paise + 1 },
  );
  assert.deepEqual(findings(packet), []);
});

test('a date conflict within one ID stays withheld, even across consecutive days', () => {
  const packet = parsePacket(ordinary);
  packet.credits.push({ ...packet.credits[0], rowId: 'C5', date: '2026-12-02' });
  assert.deepEqual(preflight(JSON.stringify(packet)), { valid: true, warnings: [
    { code: 'conflicting_duplicate', pointers: ['/credits/0', '/credits/4'] },
  ] });
});
