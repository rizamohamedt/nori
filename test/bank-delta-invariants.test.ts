import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePacket } from '../src/bank/parse.ts';
import { compareRevisions } from '../src/bank/delta.ts';
import { cases } from '../eval/bank-cases.ts';

const variants = cases().filter(c => c.expected).map(c => ({ packet: parsePacket(c.source), answer: c.expected! }));
const amounts = ['ledgerPaise', 'familyPaise', 'unattributedPaise'] as const;

test('every comparable pair of labelled packets agrees with the independent endpoint answers in both directions', () => {
  let compared = 0;
  for (const [i, a] of variants.entries()) {
    for (const b of variants.slice(i + 1)) {
      if (a.packet.from !== b.packet.from || a.packet.to !== b.packet.to ||
          a.packet.caseId !== b.packet.caseId || a.packet.recipientId !== b.packet.recipientId ||
          a.packet.recipientPersonId !== b.packet.recipientPersonId) {
        assert.throws(() => compareRevisions(a.packet, b.packet), RangeError);
        continue;
      }
      const forward = compareRevisions(a.packet, b.packet);
      const reverse = compareRevisions(b.packet, a.packet);
      assert.deepEqual(forward.turnover.added, reverse.turnover.removed);
      assert.deepEqual(forward.turnover.removed, reverse.turnover.added);
      assert.deepEqual(forward.movements.map(m => m.before), reverse.movements.map(m => m.after));
      for (const key of amounts) {
        const expected = b.answer[key] - a.answer[key];
        assert.equal(forward.change[key], expected);
        assert.equal(forward.change[key] + reverse.change[key], 0);
        for (const order of [forward.replay.ledgerFirst, forward.replay.evidenceFirst]) {
          assert.equal(order.bookings[key] + order.evidence[key], expected);
          assert.equal(order.evidence.ledgerPaise, 0);
        }
      }
      assert.equal(forward.replay.interactionPaise, reverse.replay.interactionPaise);
      compared++;
    }
  }
  assert.ok(compared >= 200);
});
