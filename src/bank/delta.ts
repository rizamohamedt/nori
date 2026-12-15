import { isDeepStrictEqual } from 'node:util';
import { sourceChanges, sourceLocations } from './delta-sources.ts';
import { review } from './engine.ts';
import type { Packet, Report } from './types.ts';

type Money = Pick<Report, 'ledgerPaise' | 'familyPaise' | 'unattributedPaise'>;

function difference(left: Money, right: Money): Money {
  const ledgerPaise = right.ledgerPaise - left.ledgerPaise;
  const familyPaise = right.familyPaise - left.familyPaise;
  const unattributedPaise = right.unattributedPaise - left.unattributedPaise;
  if (![ledgerPaise, familyPaise, unattributedPaise].every(Number.isSafeInteger) ||
      ledgerPaise !== familyPaise + unattributedPaise) {
    throw new Error('Unreconciled revision amounts.');
  }
  return { ledgerPaise, familyPaise, unattributedPaise };
}

function balances(report: Report) {
  const { ledgerPaise, familyPaise, unattributedPaise, partial } = report;
  return { ledgerPaise, familyPaise, unattributedPaise, partial, counted: report.transfers.length };
}

function index(packet: Packet, report: Report) {
  const flags = new Set(packet.flaggedIds);
  const counted = new Map(report.transfers.map(t => [t.transactionId, t]));
  const excluded = Map.groupBy(report.exclusions, x => x.transactionId);
  const missing = new Set(report.missingFlags);
  return {
    ids: [...counted.keys(), ...excluded.keys(), ...missing],
    get(id: string) {
      const credit = counted.get(id);
      const issues = excluded.get(id) ?? [];
      const withheld = issues.some(i => i.reason === 'conflicting_duplicate');
      const state = credit ? 'counted' : withheld ? 'withheld' : issues.length ? 'excluded'
        : missing.has(id) ? 'missing' : 'unlisted';
      return {
        state, flagged: flags.has(id), paise: credit?.paise ?? null, verdict: credit?.verdict ?? null,
        creditIds: credit?.creditIds ?? [],
        ownerIds: credit?.ownerIds ?? [], relationshipIds: credit?.relationshipIds ?? [],
        assertionIds: credit?.assertionIds ?? [],
        excluded: issues.map(({ reason, creditIds }) => ({ reason, creditIds })),
      };
    },
  };
}

function contribution(row: { paise: number | null; verdict: string | null }): Money {
  // Only a counted booking contributes money. Withheld amounts remain unknown.
  const ledgerPaise = row.paise ?? 0;
  const familyPaise = row.verdict === 'family' ? ledgerPaise : 0;
  return { ledgerPaise, familyPaise, unattributedPaise: ledgerPaise - familyPaise };
}

type Position = ReturnType<ReturnType<typeof index>['get']>;

function touched(row: Position, edits: Set<string>) {
  const excluded = row.excluded.flatMap(i => i.creditIds);
  return [...row.creditIds, ...row.ownerIds, ...row.relationshipIds, ...row.assertionIds, ...excluded]
    .filter(id => edits.has(id));
}

function movement(a: ReturnType<typeof index>, b: ReturnType<typeof index>, edits: Set<string>) {
  const ids = [...new Set([...a.ids, ...b.ids])].sort();
  return ids.map(transactionId => {
    const before = a.get(transactionId);
    const after = b.get(transactionId);
    const sources = [...new Set([...touched(before, edits), ...touched(after, edits)])].sort();
    const changed = sources.length > 0 || !isDeepStrictEqual(before, after);
    return { transactionId, changed, sources, before, after, change: difference(contribution(before), contribution(after)) };
  });
}

// Separate increases and decreases so opposing corrections cannot disappear
// in a net-zero total. A removed contribution is not proof of a debit.
function turnover(moves: { change: Money }[], net: Money) {
  const added = { ledgerPaise: 0, familyPaise: 0, unattributedPaise: 0 };
  const removed = { ...added };
  for (const field of ['ledgerPaise', 'familyPaise', 'unattributedPaise'] as const) {
    for (const { change } of moves) {
      if (change[field] > 0) added[field] += change[field];
      else removed[field] -= change[field];
    }
    if (added[field] - removed[field] !== net[field]) throw new Error('Transaction movements do not reconcile.');
  }
  return { added, removed };
}

function alertExposure(rows: ReturnType<typeof movement>, totalChange: Money) {
  function counted(side: 'before' | 'after', flagged: boolean) {
    const total = { ledgerPaise: 0, familyPaise: 0, unattributedPaise: 0 };
    for (const row of rows) {
      if (row[side].flagged !== flagged) continue;
      const value = contribution(row[side]);
      total.ledgerPaise += value.ledgerPaise;
      total.familyPaise += value.familyPaise;
      total.unattributedPaise += value.unattributedPaise;
    }
    return total;
  }
  const flagged = difference(counted('before', true), counted('after', true));
  const unflagged = difference(counted('before', false), counted('after', false));
  for (const key of ['ledgerPaise', 'familyPaise', 'unattributedPaise'] as const) {
    if (flagged[key] + unflagged[key] !== totalChange[key]) throw new Error('Flag partition mismatch.');
  }
  const newlyFlagged = rows.filter(r => !r.before.flagged && r.after.flagged).map(r => r.transactionId);
  const noLongerFlagged = rows.filter(r => r.before.flagged && !r.after.flagged).map(r => r.transactionId);
  return { flagged, unflagged, newlyFlagged, noLongerFlagged };
}

// Swap only the dated links. The two intermediate reviews are diagnostic
// calculations. Their sources never become citations in either actual report.
function replay(original: Packet, revised: Packet, before: Report, after: Report) {
  const newBookings = review({ ...revised, evidence: original.evidence });
  const newEvidence = review({ ...original, evidence: revised.evidence });
  if (newBookings.ledgerPaise !== after.ledgerPaise || newEvidence.ledgerPaise !== before.ledgerPaise ||
      newBookings.partial !== after.partial || newEvidence.partial !== before.partial) {
    throw new Error('Evidence alone changed ledger scope.');
  }
  const ledgerFirst = { bookings: difference(before, newBookings), evidence: difference(newBookings, after) };
  const evidenceFirst = { evidence: difference(before, newEvidence), bookings: difference(newEvidence, after) };
  const interactionPaise = ledgerFirst.evidence.familyPaise - evidenceFirst.evidence.familyPaise;
  const attributed = (report: Report) => new Map(report.transfers.map(t =>
    [t.transactionId, t.verdict === 'family' ? t.paise : 0]));
  const base = attributed(before);
  const final = attributed(after);
  const swappedCredits = attributed(newBookings);
  const swappedEvidence = attributed(newEvidence);
  const ids = [...new Set([...base.keys(), ...final.keys()])].sort();
  const interactions = ids.flatMap(transactionId => {
    const evidenceOnRevisedPaise = (final.get(transactionId) ?? 0) - (swappedCredits.get(transactionId) ?? 0);
    const evidenceOnOriginalPaise = (swappedEvidence.get(transactionId) ?? 0) - (base.get(transactionId) ?? 0);
    const paise = evidenceOnRevisedPaise - evidenceOnOriginalPaise;
    return paise ? [{ transactionId, evidenceOnOriginalPaise, evidenceOnRevisedPaise, paise }] : [];
  });
  if (interactions.reduce((n, row) => n + row.paise, 0) !== interactionPaise) {
    throw new Error('Order-dependent changes do not reconcile.');
  }
  return { ledgerFirst, evidenceFirst, interactionPaise, interactions };
}

function followUps(packet: Packet, report: Report) {
  const actions = report.actions.map(({ id, sources }) => {
    // Missing flag pointers are version-specific. Compare the alert IDs they
    // address, so list reordering alone does not trigger another follow-up.
    const targets = sources.map(value => value.startsWith('/flaggedIds/')
      ? 'flag/' + packet.flaggedIds[Number(value.split('/')[2])] : value).sort();
    return { id, sources: [...sources], targets };
  });
  return actions;
}

function priorities(original: Packet, revised: Packet, before: Report, after: Report) {
  const left = followUps(original, before);
  const right = followUps(revised, after);
  const keys = (actions: typeof left) => actions.map(({ id, targets }) => [id, targets]);
  return {
    before: left, after: right, firstChanged: left[0].id !== right[0].id,
    targetsChanged: !isDeepStrictEqual(keys(left), keys(right)),
  };
}

const scope = ['caseId', 'recipientId', 'recipientPersonId', 'from', 'to'] as const;

/** Inputs must be validated by parsePacket. The first packet is the baseline. */
export function compareRevisions(original: Packet, revised: Packet) {
  const mismatch = scope.filter(key => original[key] !== revised[key]);
  if (mismatch.length) throw new RangeError('Incompatible revision scope at ' + mismatch.map(k => '/' + k).join(', '));
  const before = review(original);
  const after = review(revised);
  const change = difference(before, after);
  const sources = sourceChanges(original, revised);
  const movements = movement(index(original, before), index(revised, after), new Set(sources.map(c => c.rowId)));
  return {
    before: balances(before), after: balances(after),
    locations: { before: sourceLocations(original), after: sourceLocations(revised) },
    sources,
    alertReasonChanged: original.alertReason !== revised.alertReason,
    followUps: priorities(original, revised, before, after),
    replay: replay(original, revised, before, after),
    exposureChange: alertExposure(movements, change),
    change, turnover: turnover(movements, change), movements,
  };
}
