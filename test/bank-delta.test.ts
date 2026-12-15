import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePacket } from '../src/bank/parse.ts';
import { compareRevisions } from '../src/bank/delta.ts';

const sample = (name = 'ordinary') => parsePacket(
  readFileSync(new URL('../examples/bank/' + name + '.json', import.meta.url), 'utf8'));

test('case revisions reject scope mismatches without disclosing field values', () => {
  const original = sample();
  for (const edit of [
    { caseId: 'NONE' }, { recipientId: 'AC2' }, { recipientPersonId: 'P4' },
    { from: '2026-11-30' }, { to: '2026-12-16' },
  ]) {
    assert.throws(() => compareRevisions(original, { ...original, ...edit }), {
      name: 'RangeError', message: 'Incompatible revision scope at /' + Object.keys(edit)[0],
    });
  }
});

test('same-name correction transfers exact paise out of family without reducing the ledger', () => {
  const baseline = sample();
  const correction = sample('decoy');
  const check = structuredClone([baseline, correction]);
  const result = compareRevisions(baseline, correction);
  assert.deepEqual(result.change, { ledgerPaise: 0, familyPaise: -4000000, unattributedPaise: 4000000 });
  assert.equal(result.after.ledgerPaise, 16000000);
  assert.deepEqual([baseline, correction], check);
});

test('a held, excluded, missing or unlisted transfer never receives a guessed amount', () => {
  const original = sample();
  const held = sample('conflict');
  const delta = compareRevisions(original, held);
  assert.equal(delta.after.partial, true);
  const move = delta.movements.at(-1)!;
  assert.equal(move.transactionId, 'T4');
  assert.equal(move.after.state, 'withheld');
  assert.equal(move.after.paise, null);
  assert.deepEqual(move.after.excluded, [{ reason: 'conflicting_duplicate', creditIds: ['C4', 'C5'] }]);
  assert.deepEqual(move.change, { ledgerPaise: -4000000, familyPaise: -4000000, unattributedPaise: 0 });

  const revised = sample();
  revised.credits[0].date = '2026-12-20';
  revised.credits[1].recipientId = 'OTHER';
  revised.credits.splice(2);
  revised.flaggedIds.splice(3);
  const rows = compareRevisions(original, revised).movements;
  assert.deepEqual(rows.map(r => r.after.state), ['excluded', 'excluded', 'missing', 'unlisted']);
  assert.ok(rows.every(r => r.after.paise === null));
});

test('equal and opposite adjustments retain gross movement even when net paise is zero', () => {
  const original = sample();
  const revised = sample();
  revised.credits[0].paise--;
  revised.credits[1].paise++;
  const { change, turnover } = compareRevisions(original, revised);
  assert.equal(change.ledgerPaise, 0);
  assert.equal(change.familyPaise, 0);
  assert.deepEqual(turnover.added, { ledgerPaise: 1, familyPaise: 1, unattributedPaise: 0 });
  assert.deepEqual(turnover.removed, turnover.added);
  const restored = compareRevisions(sample('conflict'), sample('decoy'));
  assert.deepEqual(restored.turnover.added, { ledgerPaise: 4000000, familyPaise: 0, unattributedPaise: 4000000 });
});

test('flag-only changes shift alert exposure but cannot add funds or reclassify credits', () => {
  const a = sample('decoy');
  const b = sample('decoy');
  b.flaggedIds = ['T5', 'T2', 'T1'];
  const { exposureChange, change, movements } = compareRevisions(a, b);
  assert.deepEqual(exposureChange.newlyFlagged, ['T5']);
  assert.deepEqual(exposureChange.noLongerFlagged, ['T3', 'T4']);
  assert.deepEqual(exposureChange.flagged, { ledgerPaise: -8000000, familyPaise: -4000000, unattributedPaise: -4000000 });
  assert.equal(exposureChange.unflagged.ledgerPaise, 8000000);
  assert.equal(change.ledgerPaise, 0);
  assert.equal(movements.at(-1)?.after.state, 'missing');
});

test('evidence expiry can move the family subtotal with unchanged bookings', () => {
  const a = sample();
  const b = sample();
  b.evidence[1].to = '2026-12-14';
  const { ledgerFirst, evidenceFirst, interactionPaise } = compareRevisions(a, b).replay;
  assert.deepEqual(ledgerFirst, evidenceFirst);
  assert.equal(ledgerFirst.bookings.familyPaise, 0);
  assert.equal(ledgerFirst.evidence.familyPaise, -4000000);
  assert.equal(interactionPaise, 0);
});

test('simultaneous account and owner edits can mask each other and must show both orders', () => {
  const a = sample();
  const b = sample('decoy');
  b.evidence.push({ type: 'ownership', rowId: 'O2', senderId: 'AC2', personId: 'P1', from: b.from, to: b.to });
  const { replay, change } = compareRevisions(a, b);
  assert.equal(change.familyPaise, 0);
  assert.equal(replay.ledgerFirst.bookings.familyPaise, -4000000);
  assert.equal(replay.ledgerFirst.evidence.familyPaise, 4000000);
  assert.equal(replay.evidenceFirst.evidence.familyPaise, 0);
  assert.equal(replay.evidenceFirst.bookings.familyPaise, 0);
  assert.equal(replay.interactionPaise, 4000000);
});

test('row edits cite each version and list changed field names without replaying supplied text', () => {
  const a = sample();
  const b = sample();
  b.credits.reverse();
  b.evidence.reverse();
  assert.deepEqual(compareRevisions(a, b).sources, []);
  b.credits[0].displayName = 'hidden-content';
  b.alertReason = 'hidden-content';
  b.evidence[0].to = '2026-12-10';
  b.evidence.push({ rowId: 'A1', type: 'assertion', senderId: 'AC1',
    from: b.from, to: b.to, claim: 'hidden-content' });
  const changes = compareRevisions(a, b);
  assert.ok(changes.alertReasonChanged);
  assert.equal(changes.sources.length, 3);
  assert.deepEqual(changes.sources[1], { rowId: 'C4', fields: ['displayName'],
    before: '/credits/3', after: '/credits/0', status: 'edited' });
  assert.equal(changes.sources[0].before, null);
  assert.equal(changes.sources[2].after, '/evidence/0');
  assert.ok(!JSON.stringify(changes).includes('hidden-content'));
});

test('retargeted source IDs do not bind old and new transfers together', () => {
  const a = sample();
  const b = sample();
  b.credits[3].transactionId = 'T5';
  b.evidence[0] = { rowId: 'O1', type: 'assertion', senderId: 'AC1',
    claim: 'customer claim', from: b.from, to: b.to };
  const { sources, movements } = compareRevisions(a, b);
  assert.deepEqual(sources.map(s => [s.rowId, s.status]), [['C4', 'retargeted'], ['O1', 'retargeted']]);
  assert.equal(movements[3].after.state, 'missing');
  assert.equal(movements[4].before.state, 'unlisted');
  assert.equal(movements[4].after.verdict, 'missing_owner');
  assert.equal(movements[4].change.ledgerPaise, 4000000);
});

test('moving an assertion from an account to an identically labelled transaction changes its target', () => {
  const a = sample();
  const b = sample();
  const claim = { type: 'assertion' as const, rowId: 'A1', claim: 'ignored', from: b.from, to: b.to };
  a.evidence.push({ ...claim, senderId: 'AC1' });
  b.evidence.push({ ...claim, transactionId: 'AC1' });
  const { sources, change } = compareRevisions(a, b);
  assert.equal(sources[0].status, 'retargeted');
  assert.equal(change.familyPaise, 0);
});

test('same-value ownership proof replacement changes citations without changing attributed paise', () => {
  const a = sample();
  const b = sample();
  b.evidence.reverse();
  const baseline = compareRevisions(a, b);
  assert.ok(!baseline.movements.some(row => row.changed));
  b.evidence[1].rowId = 'O2';
  const result = compareRevisions(a, b);
  assert.equal(result.change.familyPaise, 0);
  assert.ok(result.movements.every(r => r.changed));
  assert.deepEqual(result.movements[0].before.ownerIds, ['O1']);
  assert.deepEqual(result.movements[0].after.ownerIds, ['O2']);
  assert.deepEqual(result.locations.after.at(-1), { rowId: 'O2', pointer: '/evidence/1' });
  assert.deepEqual(result.sources.map(r => r.status), ['removed', 'added']);
});

test('same-ID edits identify affected bookings even if evidence IDs, verdicts and totals match', () => {
  const a = sample();
  const b = sample();
  b.credits[3].date = '2026-12-14';
  for (const row of b.evidence) if ('personId' in row) row.personId = 'REPLACED';
  b.evidence.push({ type: 'ownership', senderId: 'AC2', personId: 'P2', rowId: 'UNUSED',
    from: b.from, to: b.to });
  const result = compareRevisions(a, b);
  assert.equal(result.change.familyPaise, 0);
  assert.ok(result.movements.every(row => row.changed));
  assert.deepEqual(result.movements[0].sources, ['O1', 'R1']);
  assert.deepEqual(result.movements[3].sources, ['C4', 'O1', 'R1']);
  assert.ok(result.sources.some(row => row.rowId === 'UNUSED'));
  assert.ok(!JSON.stringify(result).includes('REPLACED'));
});

test('a moved missing flag pointer is distinct from a changed follow-up target', () => {
  const a = sample();
  a.flaggedIds.push('UNKNOWN');
  const b = structuredClone(a);
  b.flaggedIds.reverse();
  const ordered = compareRevisions(a, b).followUps;
  assert.equal(ordered.targetsChanged, false);
  assert.deepEqual(ordered.before[0].sources, ['/flaggedIds/4']);
  assert.deepEqual(ordered.after[0].sources, ['/flaggedIds/0']);
  b.flaggedIds[0] = 'REPLACEMENT';
  const replaced = compareRevisions(a, b).followUps;
  assert.equal(replaced.targetsChanged, true);
  assert.equal(replaced.firstChanged, false);
  const shifted = compareRevisions(b, sample('conflict')).followUps;
  assert.equal(shifted.firstChanged, true);
  assert.equal(shifted.after[0].id, 'conflicting_duplicate');
});

test('opposing order-dependent evidence effects identify both affected transactions', () => {
  const a = sample();
  a.credits[1].senderId = 'AC2';
  const b = structuredClone(a);
  b.credits[0].senderId = 'AC2';
  b.credits[1].senderId = 'AC1';
  b.evidence.push({ type: 'ownership', senderId: 'AC2', personId: 'P1', rowId: 'O2', from: b.from, to: b.to });
  const { replay } = compareRevisions(a, b);
  assert.equal(replay.interactionPaise, 0);
  assert.deepEqual(replay.interactions.map(r => [r.transactionId, r.paise]), [['T1', 4000000], ['T2', -4000000]]);
});
