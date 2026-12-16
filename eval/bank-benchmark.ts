import { review } from '../src/bank/engine.ts';
import { parsePacket } from '../src/bank/parse.ts';
import type { Packet, Report } from '../src/bank/types.ts';
import { compare, counters } from './bank-grade.ts';
import { pairedInput, scenarios, type Scenario } from './bank-benchmark-data.ts';

function scoreSplit(split: Scenario['split'], cases: Scenario[], evaluate: (packet: Packet) => Report) {
  const counts = counters();
  const failures: string[] = [];
  let exactPairs = 0;
  let exact = 0;
  let grossExact = 0;
  let familyExact = 0;
  let topActionExact = 0;
  for (const original of cases.filter(s => s.split === split)) {
    const before = exact;
    for (const scenario of [original, pairedInput(original)]) {
      const { packet, expected, family, seed } = scenario;
      const variant = original === scenario ? 'base' : 'paired';
      const parsed = parsePacket(JSON.stringify(packet));
      const got = evaluate(parsed);
      const errors = compare(expected, got, counts);
      if (got.ledgerPaise === expected.ledgerPaise) grossExact++;
      if (got.familyPaise === expected.familyPaise) familyExact++;
      if (got.actions[0]?.id === expected.actions[0].id) topActionExact++;
      else errors.unshift('first action');
      if (errors.length) {
        const fields = errors.map(e => e.split(' expected ')[0]);
        failures.push(family + ' / seed ' + seed + ' / ' + variant + ' / ' + fields.join(', '));
      } else exact++;
    }
    if (exact - before === 2) exactPairs++;
  }
  const attempts = exact + failures.length;
  return {
    split, attempts, exact, pairs: attempts / 2, exactPairs, grossExact, familyExact, topActionExact,
    citationHits: counts.citationHits, citationCount: counts.citationCount, extraCitations: counts.extraCitations,
    unsupported: counts.unsupported, paiseError: counts.paiseError, failures,
  };
}

export function benchmark(evaluate: (packet: Packet) => Report = review) {
  const cases = scenarios();
  const splits = ['development', 'challenge'] as const;
  return splits.map(split => scoreSplit(split, cases, evaluate));
}

// Give the same deterministic reviewer progressively less context. These
// projections never receive labels, and their expected misses are descriptive.
export function withoutEvidence(packet: Packet, flaggedOnly: boolean): Packet {
  const flags = new Set(packet.flaggedIds);
  const credits = packet.credits.filter(c => !flaggedOnly || flags.has(c.transactionId));
  return { ...packet, credits: credits.map(({ displayName, ...row }) => row), evidence: [] };
}

export function baselines() {
  return [
    { name: 'alert-only', results: benchmark(packet => review(withoutEvidence(packet, true))) },
    { name: 'ledger-only', results: benchmark(packet => review(withoutEvidence(packet, false))) },
  ];
}

if (import.meta.main) {
  console.log('Synthetic comparison · paired input checks · deterministic tools only');
  for (const baseline of baselines()) {
    for (const s of baseline.results) {
      console.log(baseline.name, s.split, 'exact gross', s.grossExact + '/' + s.attempts,
        'exact family subtotal', s.familyExact + '/' + s.attempts, 'unsupported attributions', s.unsupported);
    }
  }
  console.log('Evidence table with all supplied records');
  for (const s of benchmark()) {
    console.log(s.split, 'exact', s.exact + '/' + s.attempts, 'both variants', s.exactPairs + '/' + s.pairs,
      'first follow-up', s.topActionExact + '/' + s.attempts);
    console.log('Exact gross', s.grossExact + '/' + s.attempts, 'exact family subtotal', s.familyExact + '/' + s.attempts);
    console.log('Evidence links', s.citationHits + '/' + s.citationCount, 'extra', s.extraCitations,
      'absolute paise error', s.paiseError, 'unsupported attributions', s.unsupported);
    for (const failure of s.failures) console.error('FAIL', failure);
    if (s.failures.length) process.exitCode = 1;
  }
}
