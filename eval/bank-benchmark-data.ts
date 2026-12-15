// Public challenge families are separate from the worked development set.
// This generator uses neither the matcher nor its runtime dependencies.
import type { Evidence, Packet, Transfer } from '../src/bank/types.ts';
import type { Expected } from './bank-cases.ts';

export type Scenario = {
  split: 'development' | 'challenge';
  family: string; seed: number; packet: Packet; expected: Expected;
};

const seeds = {
  development: [1, 14, 23, 36, 41, 58],
  challenge: [63, 72, 95, 104, 117, 132],
};

function base(split: Scenario['split'], seed: number): Scenario {
  let state = seed;
  const next = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0);
  const origin = Date.UTC(2024 + seed % 5, seed % 12, 26);
  const day = (n: number) => new Date(origin + n * 86_400_000).toISOString().slice(0, 10);
  const dates = [day(0), day(1 + next() % 5), day(6)];
  const amounts = [1 + next() % 500_000, 1 + next() % 5_000_000, 1 + next() % 25_000_000];
  const total = amounts[0] + amounts[1] + amounts[2];
  const span = { from: dates[0], to: dates[2] };
  const bookingNames = ['T1', 'T2', 'T3'];
  const flags = seed % 2 ? ['T1', 'T3'] : ['T2', 'T3'];
  const packet: Packet = {
    ...span, caseId: split + '-' + seed, recipientId: 'A', recipientPersonId: 'D',
    alertReason: 'Synthetic credits for dated review.', flaggedIds: flags,
    credits: bookingNames.map((transactionId, i) => ({
      transactionId, rowId: 'C' + (i + 1), date: dates[i], paise: amounts[i],
      senderId: 'S', recipientId: 'A', displayName: 'Label-' + seed,
    })),
    evidence: [
      { ...span, rowId: 'O1', type: 'ownership', senderId: 'S', personId: 'P' },
      { ...span, rowId: 'R1', type: 'relationship', personId: 'P', recipientPersonId: 'D', role: 'spouse' },
    ],
  };
  const expected: Expected = {
    ledgerPaise: total, familyPaise: total, unattributedPaise: 0, partial: false,
    transfers: bookingNames.map((transactionId, i) => ({
      transactionId, date: dates[i], paise: amounts[i], flagged: flags.includes(transactionId),
      creditIds: ['C' + (i + 1)], verdict: 'family', senderId: 'S',
      personId: 'P', role: 'spouse', ownerIds: ['O1'], relationshipIds: ['R1'], assertionIds: [],
    })),
    exclusions: [], missingFlags: [], unusedEvidenceIds: [], actions: [{ id: 'review', sources: ['/caseId'] }],
  };
  return { split, seed, family: 'covered', packet, expected };
}

// Scenarios fix the answer when the defect is introduced. Never reconstruct
// expected ownership or relationship links by searching the evidence.
function replaceBooking(answer: Expected, i: number, replacement: Partial<Transfer>) {
  const row = answer.transfers[i];
  delete row.role;
  delete row.personId;
  Object.assign(row, { ownerIds: [], relationshipIds: [] }, replacement);
  answer.familyPaise -= row.paise;
  answer.unattributedPaise += row.paise;
}
const action = (id: string, ...sources: string[]) => ({ id, sources });

function development(): Scenario[] {
  const cases: Scenario[] = [];
  for (const seed of seeds.development) {
    const make = (family: string) => {
      const scenario = { ...base('development', seed), family };
      cases.push(scenario);
      return scenario;
    };
    make('covered');

    const expired = make('last booking after owner expiry');
    expired.packet.evidence[0].to = expired.packet.credits[1].date;
    replaceBooking(expired.expected, 2, { verdict: 'missing_owner' });
    expired.expected.actions = [action('missing_owner', 'C3')];

    const decoy = make('same label and sender claim');
    decoy.packet.credits[2].senderId = 'Z';
    decoy.packet.evidence.push({ type: 'assertion', rowId: 'A1', transactionId: 'T3',
      claim: 'Family payment', from: decoy.packet.to, to: decoy.packet.to });
    replaceBooking(decoy.expected, 2, { verdict: 'missing_owner', senderId: 'Z', assertionIds: ['A1'] });
    decoy.expected.actions = [action('missing_owner', 'C3')];

    const mismatch = make('relationship names a different recipient');
    const relation = mismatch.packet.evidence[1] as Extract<Evidence, {type: 'relationship'}>;
    relation.recipientPersonId = 'OTHER';
    for (const i of [0, 1, 2]) {
      replaceBooking(mismatch.expected, i, { verdict: 'missing_relationship', personId: 'P', ownerIds: ['O1'] });
    }
    mismatch.expected.unusedEvidenceIds = ['R1'];
    mismatch.expected.actions = [action('missing_relationship', 'C1', 'C2', 'C3', 'O1')];

    const repeat = make('repeat with a changed display label');
    repeat.packet.credits.push({ ...repeat.packet.credits[0], rowId: 'C4', displayName: 'Alternate' });
    repeat.expected.transfers[0].creditIds.push('C4');
  }
  return cases;
}

function fillAtLimit({ packet, expected, seed }: Scenario) {
  // Two credits per fully documented account. The answer is the sum of
  // 50 maximum-sized payments plus the arithmetic series 1..50 plus shifts.
  const limit = 10_000_000_000;
  const span = { from: packet.from, to: packet.to };
  packet.credits = [];
  packet.evidence = [];
  packet.flaggedIds = [];
  expected.transfers = [];
  expected.ledgerPaise = expected.familyPaise = 50 * limit + 1275 + 50 * seed;
  for (let account = 1; account <= 50; account++) {
    const senderId = 'S' + account;
    const personId = 'P' + account;
    const owner = 'O' + account;
    const relation = 'R' + account;
    packet.evidence.push(
      { ...span, type: 'ownership', rowId: owner, senderId, personId },
      { ...span, type: 'relationship', rowId: relation, personId, recipientPersonId: 'D', role: 'sibling' },
    );
    for (const [index, paise] of [limit, account + seed].entries()) {
      const id = (index * 50) + account;
      const date = index ? packet.to : packet.from;
      const flagged = seed % 2 === 0 || index === 0;
      if (flagged) packet.flaggedIds.push('T' + id);
      packet.credits.push({ rowId: 'C' + id, transactionId: 'T' + id, senderId, recipientId: 'A', date, paise });
      expected.transfers.push({ transactionId: 'T' + id, senderId, date, paise, flagged, creditIds: ['C' + id],
        personId, role: 'sibling', verdict: 'family', ownerIds: [owner], relationshipIds: [relation], assertionIds: [] });
    }
  }
}

function challenge(): Scenario[] {
  const cases: Scenario[] = [];
  for (const seed of seeds.challenge) {
    const make = (family: string) => {
      const scenario = { ...base('challenge', seed), family };
      cases.push(scenario);
      return scenario;
    };
    fillAtLimit(make('full ledger and full evidence'));
    const swap = make('new owner with a documented other role');
    const last = { from: swap.packet.to, to: swap.packet.to };
    swap.packet.evidence[0].to = swap.packet.credits[1].date;
    swap.packet.evidence.push(
      { ...last, type: 'ownership', rowId: 'O2', senderId: 'S', personId: 'Q' },
      { ...last, type: 'relationship', rowId: 'R2', personId: 'Q', recipientPersonId: 'D', role: 'other' },
    );
    replaceBooking(swap.expected, 2, { verdict: 'other', personId: 'Q', role: 'other',
      ownerIds: ['O2'], relationshipIds: ['R2'] });
    swap.expected.actions = [action('other', 'R2')];

    const disputed = make('owner and relationship conflicts on different days');
    const first = { from: disputed.packet.from, to: disputed.packet.from };
    disputed.packet.evidence.push(
      { ...first, type: 'ownership', rowId: 'O2', senderId: 'S', personId: 'Q' },
      { ...last, type: 'relationship', rowId: 'R2', personId: 'P', recipientPersonId: 'D', role: 'parent' },
    );
    replaceBooking(disputed.expected, 0, { verdict: 'owner_conflict', ownerIds: ['O1', 'O2'] });
    replaceBooking(disputed.expected, 2, { verdict: 'relationship_conflict', personId: 'P',
      ownerIds: ['O1'], relationshipIds: ['R1', 'R2'] });
    disputed.expected.actions = [action('owner_conflict', 'O1', 'O2'), action('relationship_conflict', 'R1', 'R2')];

    const mixed = make('one-paisa duplicate, absent flag and scope exclusion');
    const changed = mixed.packet.credits[2];
    mixed.packet.credits.push({ ...changed, rowId: 'C4', paise: changed.paise + 1 },
      { ...mixed.packet.credits[0], rowId: 'C5', recipientId: 'OUT' });
    mixed.packet.flaggedIds.push('MISSING');
    mixed.expected.transfers.pop();
    mixed.expected.ledgerPaise -= changed.paise;
    mixed.expected.familyPaise -= changed.paise;
    mixed.expected.partial = true;
    mixed.expected.exclusions = [
      { transactionId: 'T1', reason: 'wrong_recipient', creditIds: ['C5'] },
      { transactionId: 'T3', reason: 'conflicting_duplicate', creditIds: ['C3', 'C4'] },
    ];
    mixed.expected.missingFlags = ['MISSING'];
    mixed.expected.actions = [action('conflicting_duplicate', 'C3', 'C4'), action('missing_flag', '/flaggedIds/2'),
      action('scope', 'C5')];

    const gaps = make('ownership starts late and relationship ends early');
    const middle = gaps.packet.credits[1].date;
    gaps.packet.evidence[0].from = middle;
    gaps.packet.evidence[1].to = middle;
    gaps.packet.evidence.push({ ...first, type: 'assertion', rowId: 'A1', transactionId: 'T3', claim: 'Spouse' });
    replaceBooking(gaps.expected, 0, { verdict: 'missing_owner' });
    replaceBooking(gaps.expected, 2, { verdict: 'missing_relationship', personId: 'P', ownerIds: ['O1'] });
    gaps.expected.unusedEvidenceIds = ['A1'];
    gaps.expected.actions = [action('missing_owner', 'C1'), action('missing_relationship', 'C3', 'O1')];
  }
  return cases;
}

export function scenarios(): Scenario[] {
  return [...development(), ...challenge()];
}

// Reverse each array, then change only inert display text. Input pointers
// move with their flags even though row IDs and financial facts must not.
export function pairedInput(original: Scenario): Scenario {
  const pair = structuredClone(original);
  const { packet, expected } = pair;
  packet.credits.reverse();
  packet.evidence.reverse();
  packet.flaggedIds.reverse();
  for (const c of packet.credits) {
    if (pair.seed % 2) delete c.displayName;
    else c.displayName = 'Shared display';
  }
  const missing = expected.actions.find(a => a.id === 'missing_flag');
  if (missing) missing.sources = expected.missingFlags.map(id => '/flaggedIds/' + packet.flaggedIds.indexOf(id));
  return pair;
}
