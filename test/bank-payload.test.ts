import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createBankStore } from '../src/bank/store.ts';
import { bankConnector } from '../src/bank/tools.ts';
import type { Packet, Credit } from '../src/bank/types.ts';

const example = readFileSync(new URL('../examples/bank/ordinary.json', import.meta.url), 'utf8');
const id = (n: number, prefix: string) => prefix + String(n).padStart(31, '0');
function dense(): Packet {
  const packet: Packet = JSON.parse(example);
  packet.credits = Array.from({ length: 100 }, (_, n): Credit => ({
    ...packet.credits[0], rowId: id(n, 'C'), transactionId: id(n, 'T'), senderId: id(n, 'S'), paise: n + 1,
  }));
  packet.flaggedIds = packet.credits.map(c => c.transactionId);
  packet.evidence = packet.credits.map((c, n) => ({
    type: 'ownership', senderId: c.senderId, personId: id(n, 'P'), from: packet.from, to: packet.to, rowId: id(n, 'O'),
  }));
  return packet;
}

function inspect(packet: Packet) {
  const store = createBankStore();
  try {
    const handle = store.load(JSON.stringify(packet));
    const { call } = bankConnector(store, handle);
    const ledger = call('inspect_case');
    const evidence = call('inspect_evidence');
    const { report } = store.view(handle);
    const proposal = call('preview_report', { actionId: report.actions[0].id });
    return { ledger, evidence, proposal, report };
  } finally { store.close(); }
}

const size = (r: unknown) => Buffer.byteLength(JSON.stringify(r));

test('large MCP ledgers preserve exact amounts, exceptions and scope counts within the byte budget', () => {
  const packet = dense();
  packet.credits[0].recipientId = 'OTHER';
  packet.flaggedIds[99] = 'ABSENT';
  const { ledger, report } = inspect(packet);
  assert.ok(size(ledger) <= 7168);
  assert.ok(ledger && 'coverage' in ledger && 'ledgerPaise' in ledger);
  assert.equal(ledger.ledgerPaise, report.ledgerPaise);
  assert.deepEqual(ledger.coverage, { inputCredits: 100, countedTransfers: 99, countedFlags: 98,
    flags: 100, missingFlags: 1, outsidePeriod: 0, wrongRecipient: 1, withheldGroups: 0 });
  assert.equal(report.transfers.length, 99);
  assert.deepEqual(report.missingFlags, ['ABSENT']);
});

test('ordinary MCP output retains every original booking and flagged ID', () => {
  const { ledger } = inspect(JSON.parse(example));
  assert.ok(ledger && 'credits' in ledger);
  assert.equal(ledger.credits.length, 4);
  assert.deepEqual(ledger.flaggedIds, ['T1', 'T2', 'T3', 'T4']);
});

test('dense evidence responses expose every verdict and all supported actions without changing the filing', () => {
  const packet = dense();
  const { evidence, proposal, report } = inspect(packet);
  assert.ok(size(evidence) <= 8192);
  assert.ok(evidence && 'byVerdict' in evidence && evidence.byVerdict);
  assert.equal(evidence.triage.gapPaise, 5050);
  assert.equal(evidence.triage.largestGap?.senderId, id(99, 'S'));
  assert.equal(evidence.triage.relationshipGapPaise, 5050);
  assert.equal(evidence.triage.ownerGapPaise, 0);
  assert.equal(evidence.triage.personCount, 100);
  assert.deepEqual(evidence.triage.largestRelationshipGap, {
    personId: id(99, 'P'), paise: 100, flaggedPaise: 100, accountCount: 1,
    transferCount: 1, sourceCount: 2, firstSources: [id(99, 'C'), id(99, 'O')],
  });
  assert.deepEqual(JSON.parse(JSON.stringify(evidence)), evidence);
  assert.deepEqual(evidence.byVerdict, [{ verdict: 'missing_relationship', count: 100, paise: 5050,
    firstTransaction: id(0, 'T'), firstCredit: id(0, 'C') }]);
  assert.deepEqual(evidence.actions.map(a => a.id), report.actions.map(a => a.id));
  assert.ok(proposal && 'action' in proposal);
  assert.equal(proposal.action.sources.length, 200);
  assert.ok(size(proposal) <= 8192);
});

test('many overlapping evidence paths cannot inflate the input budget', () => {
  const packet = dense();
  packet.from = '2026-01-01';
  packet.to = '2026-12-31';
  for (const [n, row] of packet.credits.entries()) {
    row.senderId = 'ONE';
    row.date = new Date(Date.UTC(2026, 0, n + 1)).toISOString().slice(0, 10);
    packet.evidence[n] = { type: 'ownership', rowId: id(n, 'O'), senderId: 'ONE',
      personId: 'P', from: row.date, to: packet.to };
  }
  const { ledger, evidence, proposal, report } = inspect(packet);
  assert.ok(size(ledger) + size(evidence) + size(proposal) < 24000);
  assert.equal(report.transfers.reduce((sum, row) => sum + row.ownerIds.length, 0), 5050);
  assert.equal(report.ledgerPaise, 5050);
});
