import assert from 'node:assert/strict';
import test from 'node:test';
import { performance } from 'node:perf_hooks';
import { review } from '../src/bank/engine.ts';
import { sensitivity } from '../src/bank/sensitivity.ts';
import { scenarios } from '../eval/bank-benchmark-data.ts';
import type { Packet } from '../src/bank/types.ts';

function maximum(): Packet {
  return scenarios().find(s => s.packet.credits.length === 100)!.packet;
}

for (const profile of ['independent', 'repeated', 'conflicting']) {
  test('sensitivity at 100 credits and 100 evidence rows · ' + profile, t => {
    const packet = maximum();
    if (profile !== 'independent') {
      for (const c of packet.credits) c.senderId = 'S1';
      packet.evidence = packet.evidence.map((row, i) => ({
        type: 'ownership', rowId: row.rowId, senderId: 'S1', from: packet.from, to: packet.to,
        personId: profile === 'conflicting' ? 'P' + i : 'P1',
      }));
    }
    const report = review(packet);
    const times: number[] = [];
    let bytes = 0;
    for (let run = 0; run < 3; run++) {
      const start = performance.now();
      const result = sensitivity(packet, report);
      times.push(performance.now() - start);
      bytes = Buffer.byteLength(JSON.stringify(result));
      assert.equal(result.rows.length, 100);
      assert.equal(result.ledgerPaise, report.ledgerPaise);
      assert.equal(result.counts.verdict_change, profile === 'independent' ? 100 : 0);
      assert.equal(result.counts.redundant_support, profile === 'independent' ? 0 : 100);
      assert.ok(result.rows.every(row => row.supportCount === (profile === 'independent' ? 2 : 100)));
      if (profile === 'independent') {
        assert.ok(result.rows.every(row => row.affected.length === 2));
        assert.equal(result.rows.reduce((s, r) => s + r.deltaFamilyPaise, 0), -2 * report.ledgerPaise);
      }
    }
    // Timing depends on machine load. Only deterministic results gate the test.
    const median = times.sort((a, b) => a - b)[1];
    t.diagnostic('Median of three local replays ' + median.toFixed(1) + ' ms · JSON bytes ' + bytes);
  });
}
