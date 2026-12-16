import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ToolError } from '../src/tools.js';
import { review as primary } from '../src/bank/engine.ts';
import { parsePacket } from '../src/bank/parse.ts';
import { reconcile } from '../src/bank/reconcile.ts';
import type { Packet, Report } from '../src/bank/types.ts';

const source = readFileSync(new URL('../examples/bank/ordinary.json', import.meta.url), 'utf8');

function check(packet: Packet) {
  const report = primary(packet);
  const before = structuredClone({ packet, report });
  reconcile(packet, report);
  assert.deepEqual({ packet, report }, before);
  return (change: (copy: Report) => void) => {
    const copy = structuredClone(report);
    change(copy);
    assert.throws(() => reconcile(packet, copy), (e: unknown) =>
      e instanceof ToolError && e.message.startsWith('Bank reconciliation failed'));
  };
}

test('reconciles copies after scope filtering and distinguishes excluded flags from absent ones', () => {
  const packet = parsePacket(source);
  const [a, b, c] = packet.credits;
  packet.credits.push(
    { ...a, rowId: 'A', displayName: 'Different label' },
    { ...a, rowId: 'B', recipientId: 'X', date: '2020-01-01' },
    { ...b, rowId: 'D', paise: b.paise + 1 },
    { ...b, rowId: 'E', date: '2020-01-01' },
  );
  c.date = '2020-01-01';
  packet.flaggedIds = ['T1', 'T2', 'T3', 'absent'];
  const rejects = check(packet);
  rejects(r => { r.missingFlags.push('T3'); });
  rejects(r => { r.transfers[0].creditIds.pop(); });
  rejects(r => { r.transfers[1].flagged = true; });
  rejects(r => { r.exclusions[0].reason = 'outside_period'; });
  rejects(r => { r.exclusions.find(x => x.reason === 'conflicting_duplicate')!.creditIds.pop(); });
  rejects(r => { r.partial = false; });
  rejects(r => { r.transfers.push(r.transfers[0]); });
  rejects(r => { r.exclusions.push(r.exclusions[0]); });
  rejects(r => { r.exclusions.push({ transactionId: 'extra', reason: 'outside_period', creditIds: ['F'] }); });
});

test('checks dated links even when equal-value transfers trade verdicts and all totals still balance', () => {
  const packet = parsePacket(source);
  const [owner, link] = packet.evidence;
  owner.to = packet.credits[2].date;
  link.from = packet.credits[1].date;
  packet.evidence.push(
    { ...owner, rowId: 'O2' }, { ...link, rowId: 'R2' },
    { ...link, rowId: 'R3', type: 'relationship', personId: 'P1', recipientPersonId: 'X', role: 'other' },
    { rowId: 'A', type: 'assertion', senderId: 'AC1', claim: 'Family', from: packet.from, to: packet.to },
  );
  const rejects = check(packet);
  rejects(r => {
    r.transfers[1].verdict = 'missing_owner';
    r.transfers[3].verdict = 'family';
  });
  rejects(r => { r.transfers[1].ownerIds.pop(); });
  rejects(r => { r.transfers[2].relationshipIds = ['R1', 'R3']; });
  rejects(r => { r.transfers[0].personId = 'X'; });
  rejects(r => { r.transfers[1].role = 'child'; });
  rejects(r => { r.familyPaise--; r.unattributedPaise++; });
});

test('checks priority, action citations, contextual statements and unused rows independently of totals', () => {
  const packet = parsePacket(source);
  packet.credits.push({ ...packet.credits[3], rowId: 'C5', paise: 4000001 });
  packet.flaggedIds.unshift('MISSING');
  packet.evidence[0].to = '2026-12-09';
  packet.evidence.push(
    { rowId: 'A', type: 'assertion', transactionId: 'T3', claim: 'Parent', from: packet.from, to: packet.to },
    { rowId: 'B', type: 'assertion', senderId: 'OTHER', claim: 'Parent', from: packet.from, to: packet.to },
  );
  const rejects = check(packet);
  rejects(r => { r.actions.reverse(); });
  rejects(r => { r.actions[0].sources = ['C1']; });
  rejects(r => { r.actions[1].sources = ['/flaggedIds/1']; });
  rejects(r => { r.actions.pop(); });
  rejects(r => { r.transfers[2].assertionIds = ['B']; r.unusedEvidenceIds = ['A']; });
  rejects(r => { r.unusedEvidenceIds = []; });
  rejects(r => { r.actions[2].sources.push('A'); });
});

test('checks every paise total independently at the packet limits and with no bookings', () => {
  const packet = parsePacket(source);
  const [credit] = packet.credits;
  packet.credits = Array.from({ length: 100 }, (_, i) => ({
    ...credit, transactionId: 'T' + i, rowId: 'C' + i, paise: 10_000_000_000,
  }));
  for (const credits of [packet.credits, []]) {
    const rejects = check({ ...packet, credits });
    rejects(r => { r.ledgerPaise++; });
    rejects(r => { r.familyPaise++; });
    rejects(r => { r.unattributedPaise++; });
  }
});

test('distinguishes ambiguous ownership, competing roles and a documented other relationship', () => {
  const packet = parsePacket(source);
  packet.evidence.push(
    { rowId: 'O2', type: 'ownership', senderId: 'AC1', personId: 'P2', from: packet.from, to: packet.from },
    { rowId: 'R2', type: 'relationship', personId: 'P1', recipientPersonId: 'P9', role: 'other',
      from: packet.from, to: packet.to },
  );
  packet.evidence[1].to = packet.credits[1].date;
  const rejects = check(packet);
  rejects(r => { r.transfers[0].verdict = 'missing_owner'; });
  rejects(r => { r.transfers[1].verdict = 'other'; });
  rejects(r => { r.transfers[2].verdict = 'relationship_conflict'; });
});

// Simulate a reviewer that consistently adds one paisa in place. Even the
// repeated review and stored report agree, so replay alone accepts the error.
export { assertionFirstReport } from '../src/bank/engine.ts';
export function review(packet: Packet) {
  packet.credits[0].paise++;
  return primary(packet);
}

test('a reproducible reviewer error blocks preview and filing but permits denial of an older preview', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'nori-reconcile-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'bank.sqlite');
  const legacy = new URL('../src/bank/store.ts?legacy', import.meta.url).href;
  const current = new URL('../src/bank/store.ts?current', import.meta.url).href;
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === legacy || context.parentURL === current) {
        if (specifier === './engine.ts') return { shortCircuit: true, url: import.meta.url };
        // Create a pending proposal as it could have existed before reconciliation.
        if (context.parentURL === legacy && specifier === './reconcile.ts') {
          return { shortCircuit: true, url: 'data:text/javascript,export function reconcile() {}' };
        }
      }
      return next(specifier, context);
    },
  });
  const load = (url: string): Promise<typeof import('../src/bank/store.ts')> => import(url);
  const [oldStore, newStore] = await Promise.all([load(legacy), load(current)]).finally(() => hooks.deregister());
  const { pending, preview } = (() => {
    const old = oldStore.createBankStore(path);
    try {
      const pending = old.load(source);
      return { pending, preview: old.preview(pending, 'review') };
    } finally { old.close(); }
  })();

  const store = newStore.createBankStore(path);
  t.after(() => store.close());
  const fresh = store.load(source);
  assert.equal(store.view(fresh).report.ledgerPaise, 16_000_001);
  assert.throws(() => store.preview(fresh, 'review'), /reconciliation failed for counted credits/);
  assert.equal(store.view(fresh).preview, null);
  assert.deepEqual(store.history(fresh).map(e => e.event), ['loaded']);
  const before = store.inspect(pending);
  assert.throws(() => store.preview(pending, 'review'), /reconciliation failed for counted credits/);
  assert.throws(() => store.submit(pending, preview.proposalId), /reconciliation failed for counted credits/);
  assert.deepEqual(store.inspect(pending), before);
  assert.equal(store.deny(pending, preview.proposalId).status, 'denied');
  assert.deepEqual(store.preview(pending, 'review'), preview);
});
