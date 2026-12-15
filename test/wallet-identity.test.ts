import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewWalletExports } from '../src/wallet/review.ts';

const wallet = '0x' + 'b'.repeat(40);
const event = (logIndex: number, amountBaseUnits = '7') => ({
  txHash: '0x' + '1'.repeat(64), logIndex, token: '0x' + 'f'.repeat(40),
  from: '0x' + 'a'.repeat(40), to: wallet, amountBaseUnits, timestamp: '2026-12-01T08:01:00.000Z',
});
const packet = (...events: ReturnType<typeof event>[]) => JSON.stringify({ chainId: 1, exports: [{ wallet, events }] });

test('chain and log IDs require plain decimal integers within the safe range', () => {
  const raw = packet(event(0));
  for (const token of ['1.0000000000000001', '1.0', '1e0', '-0', '-1', '9007199254740992', '"1"']) {
    assert.throws(() => reviewWalletExports(raw.replace('"chainId":1', '"chainId":' + token)), /chain ID/);
    assert.throws(() => reviewWalletExports(raw.replace('"logIndex":0', '"logIndex":' + token)), /log index/);
  }
  assert.throws(() => reviewWalletExports(raw.replace('"chainId":1', '"chainId":0')), /chain ID/);
  const max = Number.MAX_SAFE_INTEGER;
  const valid = packet(event(0), event(max)).replace('"chainId":1', '"chainId":' + max);
  assert.deepEqual(reviewWalletExports(valid).transfers.map(t => t.logIndex), [0, max]);
});

test('a rounded observation cannot corroborate or hold a valid transfer', () => {
  for (const amount of ['7', '8']) {
    const raw = packet(event(0, amount), event(0)).replace('"logIndex":0', '"logIndex":1e-400');
    assert.throws(() => reviewWalletExports(raw), /log index/);
  }
});

test('numeric token checks follow escaped keys and double-digit array positions', () => {
  const events = Array.from({ length: 11 }, (_, i) => event(i));
  const raw = packet(...events).replace('"logIndex":10', '"log\\u0049ndex": 10');
  assert.deepEqual(reviewWalletExports(raw).transfers.find(t => t.logIndex === 10)?.sources, ['/exports/0/events/10']);
  assert.throws(() => reviewWalletExports(raw.replace(': 10', ': 10.0000000000000001')), /log index/);
});

test('same-transaction logs and held conflicts sort numerically in either input order', () => {
  for (const indexes of [[10, 2], [2, 10]]) {
    const logs = indexes.map(i => event(i));
    const { transfers } = reviewWalletExports(packet(...logs));
    assert.deepEqual(transfers.map(t => t.logIndex), [2, 10]);
    const held = reviewWalletExports(packet(...logs, ...indexes.map(i => event(i, '8'))));
    assert.equal(held.transfers.length, 0);
    assert.deepEqual(held.conflicts.map(c => c.observations[0].event.logIndex), [2, 10]);
  }
});
