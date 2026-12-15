import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { reviewWalletExports } from '../src/wallet/review.ts';

const fixture = readFileSync(new URL('../examples/wallet/three-wallets.json', import.meta.url), 'utf8');

test('shared transfer observations deduplicate without losing provenance or integer precision', () => {
  const report = reviewWalletExports(fixture);
  assert.equal(report.transfers.length, 2);
  assert.equal(report.transfers[0].to, report.transfers[1].from);
  assert.deepEqual(report.transfers[0].sources, ['/exports/0/events/0', '/exports/1/events/0']);
  assert.equal(report.transfers[0].amountBaseUnits, '9007199254740993');
  assert.equal(report.wallets.length, 3);
  assert.ok(report.wallets.every(w => w.ownership === 'unverified'));
});

test('conflicting observations with the same event identity stay out of the transfer path', () => {
  const packet = JSON.parse(fixture);
  packet.exports[1].events[0].amountBaseUnits = '1';
  const report = reviewWalletExports(JSON.stringify(packet));
  assert.equal(report.transfers.length, 1);
  assert.equal(report.conflicts.length, 1);
  assert.deepEqual(report.conflicts[0].observations.map(row => row.source), ['/exports/0/events/0', '/exports/1/events/0']);
});

test('reject an observation unrelated to its export wallet', () => {
  const packet = JSON.parse(fixture);
  packet.exports[2].events.push(packet.exports[0].events[0]);
  assert.throws(() => reviewWalletExports(JSON.stringify(packet)), /does not involve/);
});
