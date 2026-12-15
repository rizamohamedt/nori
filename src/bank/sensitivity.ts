import { isDeepStrictEqual } from 'node:util';
import { review } from './engine.ts';
import type { Packet, Report, Transfer, Verdict } from './types.ts';

type Effect = 'verdict_change' | 'redundant_support' | 'assertion_only' | 'unused';

function conflict(verdict: Verdict) {
  return verdict === 'owner_conflict' || verdict === 'relationship_conflict';
}

function compareBooking(before: Transfer, after: Transfer, newlyConsidered: Set<string>) {
  if (!after || before.transactionId !== after.transactionId || before.senderId !== after.senderId ||
      before.paise !== after.paise || before.date !== after.date || before.flagged !== after.flagged ||
      !isDeepStrictEqual(before.creditIds, after.creditIds)) {
    throw new Error('Evidence replay changed the booked ledger.');
  }
  if (before.verdict === after.verdict) return [];
  // An ownership conflict stops the original relationship check. The
  // alternate path may consult records that the original never reached.
  for (const id of after.relationshipIds) {
    if (!before.relationshipIds.includes(id)) newlyConsidered.add(id);
  }
  return [{
    transactionId: before.transactionId, from: before.verdict, to: after.verdict,
    paise: before.paise, creditIds: [...before.creditIds],
  }];
}

// Inspect the active facts separately on each booking date. Removal matters
// when a fact loses its last citation and at most one distinct fact remains.
// Three or more different owners (or roles) still conflict after any single omission.
function dependencies(packet: Packet, report: Report) {
  const facts = new Map<string, string>();
  for (const row of packet.evidence) {
    if (row.type === 'ownership') facts.set(row.rowId, row.personId);
    if (row.type === 'relationship') facts.set(row.rowId, row.role);
  }
  const references = new Map<string, number>();
  const candidates = new Set<string>();
  for (const t of report.transfers) {
    for (const id of [...t.ownerIds, ...t.relationshipIds, ...t.assertionIds]) {
      references.set(id, (references.get(id) ?? 0) + 1);
    }
    for (const active of [t.ownerIds, t.relationshipIds]) {
      const byFact = Map.groupBy(active, id => facts.get(id));
      if (byFact.size > 2) continue;
      for (const ids of byFact.values()) if (ids.length === 1) candidates.add(ids[0]);
    }
  }
  return { references, candidates };
}

// Omit exactly one evidence item at a time, starting each replay from the
// original packet. The filed report and any outstanding preview stay intact.
export function sensitivity(packet: Packet, report: Report) {
  if (!isDeepStrictEqual(review(packet), report)) throw new Error('Original review does not match this case.');
  const { ledgerPaise, familyPaise, partial } = report;
  const counts: Record<Effect, number> = { verdict_change: 0, redundant_support: 0, assertion_only: 0, unused: 0 };
  const { references, candidates } = dependencies(packet, report);
  const rows = packet.evidence.map(row => {
    const { rowId, type } = row;
    const supportCount = references.get(rowId) ?? 0;
    // Skip the full ledger replay only for provably neutral omissions.
    if (!candidates.has(rowId)) {
      const effect: Effect = !supportCount ? 'unused' : type === 'assertion' ? 'assertion_only' : 'redundant_support';
      counts[effect]++;
      return { rowId, type, effect, supportCount, affected: [], conflictsRemoved: [], revealedEvidenceIds: [],
        gainedFamilyPaise: 0, lostFamilyPaise: 0, deltaFamilyPaise: 0 };
    }
    const alternate = review({ ...packet, evidence: packet.evidence.filter(e => e.rowId !== rowId) });
    if (alternate.ledgerPaise !== ledgerPaise || alternate.partial !== partial ||
        alternate.transfers.length !== report.transfers.length) throw new Error('Evidence replay changed ledger coverage.');
    const newlyConsidered = new Set<string>();
    const affected = report.transfers.flatMap((t, i) => compareBooking(t, alternate.transfers[i], newlyConsidered));
    const revealedEvidenceIds = [...newlyConsidered].sort();
    const effect: Effect = affected.length ? 'verdict_change' : 'redundant_support';
    counts[effect]++;
    const conflictsRemoved = affected.filter(t => conflict(t.from) && !conflict(t.to)).map(t => t.transactionId);
    // A single document may support one day and conflict on another. An
    // unchanged net amount can conceal two offsetting classification changes.
    const lostFamilyPaise = affected.reduce((n, t) => n + (t.from === 'family' ? t.paise : 0), 0);
    const gainedFamilyPaise = affected.reduce((n, t) => n + (t.to === 'family' ? t.paise : 0), 0);
    const deltaFamilyPaise = alternate.familyPaise - familyPaise;
    if (gainedFamilyPaise - lostFamilyPaise !== deltaFamilyPaise ||
        report.unattributedPaise - alternate.unattributedPaise !== deltaFamilyPaise) {
      throw new Error('Evidence replay does not reconcile to the changed bookings.');
    }
    return { rowId, type, effect, supportCount, affected, conflictsRemoved, revealedEvidenceIds,
      gainedFamilyPaise, lostFamilyPaise, deltaFamilyPaise };
  });
  rows.sort((a, b) => a.rowId < b.rowId ? -1 : a.rowId > b.rowId ? 1 : 0);
  return { ledgerPaise, familyPaise, partial, rows, counts };
}
