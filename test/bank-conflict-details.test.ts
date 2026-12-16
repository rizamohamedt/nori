import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, type TestContext } from 'node:test';
import { createBankStore } from '../src/bank/store.ts';
import { bankConnector, conflictDetails, inspectCase } from '../src/bank/tools.ts';
import { bankTrace } from '../src/bank/trace.js';
import type { Packet } from '../src/bank/types.ts';

function example(): Packet {
  return JSON.parse(readFileSync(new URL('../examples/bank/conflict.json', import.meta.url), 'utf8'));
}

function load(t: TestContext, packet: Packet) {
  const store = createBankStore(':memory:');
  t.after(() => store.close());
  const handle = store.load(JSON.stringify(packet));
  return { snapshot: () => store.view(handle), ...bankConnector(store, handle) };
}

test('the pre-approval ledger shows the one-paisa disagreement without choosing or counting either copy', t => {
  const { snapshot, call } = load(t, example());
  const before = snapshot();
  const ledger = call('inspect_case');
  assert.ok('conflictDetails' in ledger && 'credits' in ledger);
  assert.deepEqual(ledger.conflictDetails, [{
    transactionId: 'T4', fields: ['paise'], copies: [
      { rowId: 'C4', source: '/credits/3', paise: 4000000 },
      { rowId: 'C5', source: '/credits/4', paise: 4000001 },
    ],
  }]);
  assert.equal(ledger.ledgerPaise, 12000000);
  assert.equal(ledger.partial, true);
  assert.equal(ledger.credits.length, 3);
  assert.deepEqual(snapshot(), before);
  call('inspect_evidence');
  const preview = call('preview_report', { actionId: 'conflicting_duplicate' });
  assert.ok('action' in preview);
  assert.deepEqual(preview.action.sources, ['C4', 'C5']);
  assert.deepEqual(snapshot().report, before.report);
  assert.equal(snapshot().receipt.applied, false);
});

test('only conflicting in-scope copies contribute, with source pointers preserved across sorting', t => {
  const packet = example();
  const [a, b] = packet.credits.slice(3);
  packet.credits = [
    { ...a, rowId: 'C0', senderId: 'DIFFERENT', recipientId: 'AC8' },
    { ...b, displayName: 'untrusted prose' },
    { ...a, rowId: 'C6', senderId: 'AC2', date: '2026-12-13' },
    { ...a, rowId: 'C7', date: '2026-12-16' },
    a,
  ];
  const { snapshot } = load(t, packet);
  const ledger = inspectCase(snapshot());
  assert.ok('conflictDetails' in ledger);
  assert.deepEqual(ledger.conflictDetails, [{
    transactionId: 'T4', fields: ['senderId', 'date', 'paise'], copies: [
      { rowId: 'C4', source: '/credits/4', senderId: 'AC1', date: '2026-12-15', paise: 4000000 },
      { rowId: 'C5', source: '/credits/1', senderId: 'AC1', date: '2026-12-15', paise: 4000001 },
      { rowId: 'C6', source: '/credits/2', senderId: 'AC2', date: '2026-12-13', paise: 4000000 },
    ],
  }]);
  assert.doesNotMatch(JSON.stringify(ledger), /untrusted prose|DIFFERENT|River Linden/);
  assert.equal(ledger.ledgerPaise, 0);
});

test('matching financial fields and different names count once with no conflict metadata', t => {
  const packet = example();
  packet.credits[4].paise = packet.credits[3].paise;
  packet.credits[4].displayName = 'another name';
  const { snapshot } = load(t, packet);
  assert.deepEqual(conflictDetails(snapshot()), []);
  const ledger = inspectCase(snapshot());
  assert.ok('credits' in ledger && !('conflictDetails' in ledger));
  assert.equal(ledger.credits.length, 4);
  assert.equal(ledger.ledgerPaise, 16000000);
  assert.equal(ledger.partial, false);
});

test('a large disagreement preserves all row IDs and points to the full comparison in the desk', t => {
  const packet = example();
  packet.credits = Array.from({ length: 100 }, (_, i) => ({
    ...packet.credits[3], rowId: 'C' + String(i).padStart(31, '0'), paise: i + 1,
  }));
  const { snapshot } = load(t, packet);
  const ledger = inspectCase(snapshot());
  assert.ok(Buffer.byteLength(JSON.stringify(ledger)) <= 7168);
  assert.ok('conflictSummary' in ledger && !('conflictDetails' in ledger));
  assert.deepEqual(ledger.conflictSummary, [{ transactionId: 'T4', fields: ['paise'], copyCount: 100 }]);
  assert.equal(ledger.exclusions[0].creditIds.length, 100);
  assert.equal(conflictDetails(snapshot())[0].copies.length, 100);
  assert.match(ledger.detail, /case desk/);
});

test('the bounded summary counts all withheld groups and clearly limits examples', t => {
  const packet = example();
  packet.credits = Array.from({ length: 100 }, (_, i) => ({
    ...packet.credits[3], rowId: 'C' + String(i).padStart(31, '0'), paise: i + 1,
    transactionId: 'T' + String(Math.floor(i / 2)).padStart(31, '0'),
  }));
  packet.flaggedIds = [...new Set(packet.credits.map(c => c.transactionId))];
  const { snapshot } = load(t, packet);
  const ledger = inspectCase(snapshot());
  assert.ok(Buffer.byteLength(JSON.stringify(ledger)) <= 7168);
  assert.ok('coverage' in ledger && ledger.firstConflicts);
  assert.equal(ledger.coverage.withheldGroups, 50);
  assert.equal(ledger.firstConflicts.length, 3);
  assert.equal(conflictDetails(snapshot()).length, 50);
  assert.match(ledger.detail, /Summary only/);
});

test('the native decision is bound to the exact values the connector showed before the vote', t => {
  const { snapshot, call } = load(t, example());
  const serverName = 'bank-synthetic';
  const model = (name: string, args = {}) => ({
    type: 'model.message', tool_calls: [{ id: name, tool_info: { server_name: serverName },
      function: { name, arguments: JSON.stringify(args) } }],
  });
  const response = (name: string, args = {}) => ({
    type: 'tool.response', tool_call_id: name, content: JSON.stringify(call(name, args)),
  });
  const inspection = response('inspect_case');
  const plan = { actionId: 'conflicting_duplicate' };
  const events = [
    model('inspect_case'), inspection,
    model('inspect_evidence'), response('inspect_evidence'),
    model('preview_report', plan), response('preview_report', plan),
    model('submit_case_report', { proposalId: snapshot().preview!.proposalId }),
    { type: 'tool.approval_required', tool_calls: [{ id: 'submit_case_report' }] },
    { type: 'user.tool_approval', tool_call_id: 'submit_case_report', approval: { status: 'allow' } },
  ];
  const decision = () => bankTrace(events, { ...snapshot(), serverName }).decision;
  assert.equal(decision(), 'allow');
  const altered = JSON.parse(inspection.content);
  altered.conflictDetails[0].copies[1].paise--;
  inspection.content = JSON.stringify(altered);
  assert.equal(decision(), null);
  assert.equal(snapshot().receipt.applied, false);
});
