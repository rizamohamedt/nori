import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { summarizeRevisions } from '../src/bank/delta-summary.ts';
import { compareSources } from '../src/bank/delta-packets.ts';
import { parsePacket } from '../src/bank/parse.ts';

const text = readFileSync(new URL('../examples/bank/ordinary.json', import.meta.url), 'utf8');

test('input bytes, field order, list order and assertion changes have separate semantics', () => {
  assert.equal(compareSources(text, text).revision, 'identical');
  const packet = parsePacket(text);
  const format = compareSources(text, JSON.stringify(Object.fromEntries(Object.entries(packet).reverse())));
  assert.equal(format.revision, 'format_only');
  assert.notEqual(format.inputDigest.before, format.inputDigest.after);
  packet.credits.reverse();
  packet.evidence.reverse();
  packet.flaggedIds.reverse();
  const reordered = compareSources(text, JSON.stringify(packet));
  assert.equal(reordered.revision, 'ordering_only');
  assert.ok(reordered.movements.every(m => !m.changed));
  packet.evidence.push({ rowId: 'CLAIM', type: 'assertion', transactionId: 'T4', claim: 'hidden-prose',
    from: packet.from, to: packet.to });
  const context = compareSources(text, JSON.stringify(packet));
  assert.equal(context.revision, 'context_only');
  assert.equal(context.change.familyPaise, 0);
  assert.ok(!JSON.stringify(context).includes('hidden-prose'));
  packet.evidence[0].to = '2026-12-14';
  assert.equal(compareSources(text, JSON.stringify(packet)).revision, 'evidence');
  packet.credits[0].paise++;
  assert.equal(compareSources(text, JSON.stringify(packet)).revision, 'mixed');
});

test('duplicate amount keys and fractions fail before a revision is credited', () => {
  for (const value of ['4000000.0', '4000000,"paise":4000001']) {
    assert.throws(() => compareSources(text, text.replace('4000000', value)), TypeError);
  }
});

test('aggregate transition report counts once, exposes offsetting values and drops all entity IDs', () => {
  const packet = parsePacket(text);
  packet.credits[0].senderId = 'REDACTED_SENDER';
  packet.credits[1].senderId = 'REDACTED_SENDER';
  packet.credits[1].rowId = 'REDACTED_ROW';
  packet.credits[1].paise++;
  packet.credits.pop();
  const full = compareSources(text, JSON.stringify(packet));
  const summary = summarizeRevisions(full);
  const [owner, absent] = summary.transitions;
  assert.equal(owner.count, 2);
  assert.equal(owner.ledgerPaise, 1);
  assert.equal(owner.after, 'missing_owner');
  assert.equal(absent.after, 'missing');
  assert.equal(absent.ledgerPaise, -4000000);
  assert.equal(summary.priority.after, 'missing_flag');
  assert.doesNotMatch(JSON.stringify(summary), /REDACTED|CASE4714|AC1|T4/);
  full.movements[0].change.familyPaise++;
  assert.throws(() => summarizeRevisions(full), /reconcile/);
});
