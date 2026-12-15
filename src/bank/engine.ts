import { rustEvidence, type TraceEvidence } from './rust-ontology.ts';
import type { Action, Credit, Evidence, Issue, Packet, Report, Transfer } from './types.ts';

function covers(period: { from: string; to: string }, date: string) {
  return period.from <= date && date <= period.to;
}

const ids = (rows: { rowId: string }[]) => rows.map(row => row.rowId).sort();
const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

// A verified person and a documented relationship are independent, dated links.
// Display names and customer explanations cannot create either link.
function trace(packet: Packet, credits: Credit[], resolveEvidence?: TraceEvidence): Transfer {
  const { transactionId, senderId, date, paise } = credits[0];
  const assertions = packet.evidence.filter(e => e.type === 'assertion' && covers(e, date) &&
    (e.transactionId === transactionId || e.senderId === senderId));
  const transfer = {
    transactionId, senderId, date, paise, flagged: packet.flaggedIds.includes(transactionId),
    // Reserve these positions before resolving links. Approval hashes include
    // JSON key order and must be identical across the two evidence backends.
    creditIds: ids(credits), ownerIds: [], relationshipIds: [], assertionIds: ids(assertions),
  };
  if (resolveEvidence) return { ...transfer, ...resolveEvidence(senderId, date) };
  const active = packet.evidence.filter(e => covers(e, date));
  const owners = active.filter((e): e is Extract<Evidence, { type: 'ownership' }> =>
    e.type === 'ownership' && e.senderId === senderId);
  const base = { ...transfer, ownerIds: ids(owners) };
  if (!owners.length) return { ...base, verdict: 'missing_owner' };
  const personId = owners[0].personId;
  if (owners.some(e => e.personId !== personId)) return { ...base, verdict: 'owner_conflict' };

  const links = active.filter((e): e is Extract<Evidence, { type: 'relationship' }> =>
    e.type === 'relationship' && e.personId === personId && e.recipientPersonId === packet.recipientPersonId);
  const owned = { ...base, personId, relationshipIds: ids(links) };
  if (!links.length) return { ...owned, verdict: 'missing_relationship' };
  const role = links[0].role;
  if (links.some(e => e.role !== role)) return { ...owned, verdict: 'relationship_conflict' };
  return { ...owned, role, verdict: role === 'other' ? 'other' : 'family' };
}

// The first public ontology release serialized assertions before dated links.
// Reconstruct that single historical layout from freshly computed values only.
export function assertionFirstReport(report: Report): Report {
  const transfers = report.transfers.map(t => {
    const { transactionId, senderId, date, paise, flagged, creditIds, assertionIds, ...links } = t;
    return { transactionId, senderId, date, paise, flagged, creditIds, assertionIds, ...links };
  });
  return { ...report, transfers };
}

function recommendations(packet: Packet, moves: Transfer[], exclusions: Issue[], missing: string[]): Action[] {
  const actions: Action[] = [];
  function add(id: string, text: string, sources: string[]) {
    if (sources.length) actions.push({ id, text, sources: [...new Set(sources)].sort() });
  }
  const held = (verdict: Transfer['verdict']) => moves.filter(t => t.verdict === verdict);
  add('conflicting_duplicate', 'Request corrected ledger entries for the conflicting transaction IDs.',
    exclusions.filter(x => x.reason === 'conflicting_duplicate').flatMap(x => x.creditIds));
  add('missing_flag', 'Request the statement entries for the absent flagged IDs.',
    missing.map(id => '/flaggedIds/' + packet.flaggedIds.indexOf(id)));
  add('owner_conflict', 'Reconcile the conflicting dated account ownership records.',
    held('owner_conflict').flatMap(t => t.ownerIds));
  add('relationship_conflict', 'Resolve the inconsistent relationship records for the booking dates.',
    held('relationship_conflict').flatMap(t => t.relationshipIds));
  add('missing_owner', 'Request proof of sender account ownership covering the affected booking dates.',
    held('missing_owner').flatMap(t => t.creditIds));
  add('missing_relationship', 'Request dated evidence linking the documented sender to the recipient.',
    held('missing_relationship').flatMap(t => [...t.creditIds, ...t.ownerIds]));
  add('other', 'Review the documented other relationship separately from family transfers.',
    held('other').flatMap(t => t.relationshipIds));
  add('scope', 'Check the excluded recipient accounts and dates against the alert scope.',
    exclusions.filter(x => x.reason !== 'conflicting_duplicate').flatMap(x => x.creditIds));
  if (!actions.length) add('review', 'Review the documented links and request separate evidence of funds origin if needed.',
    ['/caseId']);
  return actions;
}

/** Review a packet validated at intake. Every credit row is counted, grouped or explicitly excluded. */
export function review(packet: Packet): Report {
  const resolveEvidence = process.env.NORI_BANK_ONTOLOGY === 'rust' ? rustEvidence(packet) : undefined;
  const groups = new Map<string, Credit[]>();
  const exclusions: Issue[] = [];
  const present = new Set(packet.credits.map(row => row.transactionId));
  for (const row of packet.credits) {
    const { transactionId } = row;
    const reason = row.recipientId !== packet.recipientId ? 'wrong_recipient'
      : !covers(packet, row.date) ? 'outside_period' : null;
    if (reason) {
      exclusions.push({ transactionId, reason, creditIds: [row.rowId] });
      continue;
    }
    const group = groups.get(transactionId) ?? [];
    group.push(row);
    groups.set(transactionId, group);
  }

  const transfers: Transfer[] = [];
  for (const [transactionId, group] of groups) {
    // Recipient already matches the header. Source ID and display name are metadata.
    const [first] = group;
    if (group.some(c => c.senderId !== first.senderId || c.date !== first.date || c.paise !== first.paise)) {
      exclusions.push({ transactionId, reason: 'conflicting_duplicate', creditIds: ids(group) });
    } else {
      transfers.push(trace(packet, group, resolveEvidence));
    }
  }
  transfers.sort((a, b) => compare(a.date, b.date) || compare(a.transactionId, b.transactionId));
  exclusions.sort((a, b) => compare(a.transactionId, b.transactionId) || compare(a.creditIds[0], b.creditIds[0]));
  const used = new Set(transfers.flatMap(t => [...t.ownerIds, ...t.relationshipIds, ...t.assertionIds]));
  const ledgerPaise = transfers.reduce((n, t) => n + t.paise, 0);
  const familyPaise = transfers.reduce((n, t) => n + (t.verdict === 'family' ? t.paise : 0), 0);
  const missingFlags = packet.flaggedIds.filter(id => !present.has(id)).sort();
  return {
    ledgerPaise, familyPaise, unattributedPaise: ledgerPaise - familyPaise,
    partial: exclusions.some(x => x.reason === 'conflicting_duplicate'),
    transfers, exclusions, missingFlags, unusedEvidenceIds: ids(packet.evidence.filter(e => !used.has(e.rowId))),
    actions: recommendations(packet, transfers, exclusions, missingFlags),
  };
}
