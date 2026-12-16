// Hand-labelled projections of the CreditMatch rubric in docs/rubric.md.
// Each fixture is a separate extract. Reference numbers below include leading zeros on the wire.
const day = n => '2026-11-' + String(n).padStart(2, '0');
const ref = n => n === null ? null : String(n).padStart(12, '0');
const claim = (id, registration, d, n, paise) => ({ id, registration, date: day(d), ref: ref(n), paise });
const bank = (id, d, n, paise, kind = 'CREDIT') => ({ id, kind, date: day(d), ref: ref(n), paise });
const input = (claims, bank) => ({ from: day(4), to: day(8), currency: 'INR', claims, bank });
const row = (id, status, ...cites) => ({ id, status, cites });

export const credit = [
  {
    id: 'C01', task: 'credit', note: 'Both coverage boundaries count. Statement order differs from claim order.',
    input: input([
      claim('K1', 'R1', 4, 813, 12500), claim('K2', 'R2', 8, 831, 4299),
    ], [
      bank('B1', 8, 831, 4299), bank('B2', 4, 813, 12500),
    ]),
    expected: { verified: 16799, unassigned: 0, rows: [
      row('K1', 'verified', 'B2'), row('K2', 'verified', 'B1'),
    ] },
  },
  {
    id: 'C02', task: 'credit', note: 'ASCII order retains K12 before K3. An unrelated credit has the same value.',
    input: input([
      claim('K3', 'R1', 6, 209, 7500), claim('K12', 'R1', 6, 209, 7500),
    ], [
      bank('B1', 6, 290, 7500), bank('B2', 6, 209, 7500),
    ]),
    expected: { verified: 7500, unassigned: 7500, rows: [
      row('K12', 'verified', 'B2'), row('K3', 'duplicate', 'B2'),
    ] },
  },
  {
    id: 'C03', task: 'credit', note: 'An outside claim cannot contest a covered one. Coverage precedes a null reference.',
    input: input([
      claim('K1', 'R1', 3, 152, 9321), claim('K2', 'R2', 4, 152, 9321),
      claim('K3', 'R3', 9, null, 1180), claim('K4', 'R4', 8, null, 1180),
    ], [
      bank('B1', 4, 152, 9321), bank('B2', 8, 153, 1180),
    ]),
    expected: { verified: 9321, unassigned: 1180, rows: [
      row('K1', 'outside_coverage'), row('K2', 'verified', 'B1'),
      row('K3', 'outside_coverage'), row('K4', 'missing_reference'),
    ] },
  },
  {
    id: 'C04', task: 'credit', note: 'Two registrations contest a reversed payment. An orphan reversal changes neither sum.',
    input: input([
      claim('K1', 'R7', 5, 670, 22000), claim('K2', 'R8', 5, 670, 21000),
    ], [
      bank('B1', 6, 670, 22000, 'REVERSAL'), bank('B2', 5, 670, 22000),
      bank('B3', 7, 671, 1000, 'REVERSAL'),
    ]),
    expected: { verified: 0, unassigned: 22000, rows: [
      row('K1', 'contested', 'B1', 'B2'), row('K2', 'contested', 'B1', 'B2'),
    ] },
  },
  {
    id: 'C05', task: 'credit', note: 'A partial reversal outranks ambiguity. The second reference has only a reversal.',
    input: input([
      claim('K1', 'RA', 4, 901, 11001), claim('K2', 'RB', 5, 902, 6000),
    ], [
      bank('B1', 4, 901, 11001), bank('B2', 6, 902, 6000, 'REVERSAL'),
      bank('B3', 5, 901, 2999), bank('B4', 8, 901, 1, 'REVERSAL'),
    ]),
    expected: { verified: 0, unassigned: 14000, rows: [
      row('K1', 'reversed', 'B1', 'B3', 'B4'), row('K2', 'reversed', 'B2'),
    ] },
  },
  {
    id: 'C06', task: 'credit', note: 'One of two credits fits exactly. A similar reference leaves the second claim unmatched.',
    input: input([
      claim('K1', 'R1', 7, 311, 8000), claim('K2', 'R2', 7, 312, 8200),
    ], [
      bank('B1', 7, 311, 8000), bank('B2', 8, 311, 1200), bank('B3', 7, 321, 8200),
    ]),
    expected: { verified: 0, unassigned: 17400, rows: [
      row('K1', 'ambiguous', 'B1', 'B2'), row('K2', 'not_found'),
    ] },
  },
  {
    id: 'C07', task: 'credit', note: 'A one-paisa difference and a date-only mismatch sit beside an exact payment.',
    input: input([
      claim('K1', 'RA', 6, 417, 10999), claim('K2', 'RB', 5, 418, 20500),
      claim('K3', 'RC', 8, 419, 1999),
    ], [
      bank('B1', 6, 418, 20500), bank('B2', 8, 419, 1999), bank('B3', 6, 417, 11000),
    ]),
    expected: { verified: 1999, unassigned: 31500, rows: [
      row('K1', 'conflict', 'B3'), row('K2', 'conflict', 'B1'), row('K3', 'verified', 'B2'),
    ] },
  },
  {
    id: 'C08', task: 'credit', note: 'A repeat and a case-sensitive competing registration share a reference. Another payment clears.',
    input: input([
      claim('K4', 'RA', 5, 765, 13000), claim('K2', 'Ra', 5, 765, 13000),
      claim('K1', 'RA', 5, 765, 13000), claim('K3', 'RD', 5, 756, 13000),
    ], [
      bank('B1', 5, 756, 13000), bank('B2', 5, 765, 13000),
    ]),
    expected: { verified: 13000, unassigned: 13000, rows: [
      row('K1', 'contested', 'B2'), row('K2', 'contested', 'B2'),
      row('K3', 'verified', 'B1'), row('K4', 'duplicate', 'B2'),
    ] },
  },
];
