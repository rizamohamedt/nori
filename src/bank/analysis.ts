import type { Packet, Report, Transfer } from './types.ts';

const unique = (values: string[]) => [...new Set(values)].sort();

function references(rows: Transfer[]) {
  // A customer assertion can be inspected in the original report, but cannot
  // substantiate a documented relationship or an attributed amount.
  return unique(rows.flatMap(t => [...t.creditIds, ...t.ownerIds, ...t.relationshipIds]));
}

function totals(rows: Transfer[]) {
  let ledgerPaise = 0;
  let familyPaise = 0;
  for (const row of rows) {
    ledgerPaise += row.paise;
    if (row.verdict === 'family') familyPaise += row.paise;
  }
  return {
    count: rows.length, ledgerPaise, familyPaise, unattributedPaise: ledgerPaise - familyPaise,
    sources: references(rows),
  };
}

function flagCoverage(packet: Packet, report: Report) {
  const counted = new Map(report.transfers.map(t => [t.transactionId, t]));
  const excluded = Map.groupBy(report.exclusions, row => row.transactionId);
  const missing = new Set(report.missingFlags);
  return packet.flaggedIds.map((transactionId, index) => {
    // Scope exclusions can share an ID with a counted or a withheld group.
    const transfer = counted.get(transactionId);
    const issues = excluded.get(transactionId) ?? [];
    const held = issues.find(row => row.reason === 'conflicting_duplicate');
    const status = transfer ? 'counted' : held ? 'withheld' : issues.length ? 'excluded' : 'missing';
    if (missing.has(transactionId) !== (status === 'missing')) throw new Error('Missing flag mismatch.');
    const rows = transfer?.creditIds ?? held?.creditIds ?? issues.flatMap(i => i.creditIds);
    return { transactionId, status, sources: ['/flaggedIds/' + index, ...rows] };
  });
}

function rowControls(packet: Packet, report: Report) {
  const unseen = new Map(packet.credits.map(c => [c.rowId, c]));
  const flags = new Set(packet.flaggedIds);
  const transactionIds = new Set<string>();
  function reconcile(transactionId: string, creditIds: string[], counted?: Transfer) {
    if (!creditIds.length) throw new Error('Missing source rows.');
    for (const rowId of creditIds) {
      const row = unseen.get(rowId);
      if (row?.transactionId !== transactionId) throw new Error('Credit row reused or assigned to a different transfer.');
      if (counted && (row.recipientId !== packet.recipientId || row.date < packet.from || row.date > packet.to ||
          row.senderId !== counted.senderId || row.date !== counted.date || row.paise !== counted.paise)) {
        throw new Error('Counted booking differs from the source or alert scope.');
      }
      unseen.delete(rowId);
    }
  }
  let duplicateRows = 0;
  let withheldRows = 0;
  let excludedRows = 0;
  for (const t of report.transfers) {
    if (transactionIds.has(t.transactionId) || t.flagged !== flags.has(t.transactionId)) {
      throw new Error('Inconsistent transfer grouping or alert membership.');
    }
    transactionIds.add(t.transactionId);
    reconcile(t.transactionId, t.creditIds, t);
    duplicateRows += t.creditIds.length - 1;
  }
  for (const issue of report.exclusions) {
    reconcile(issue.transactionId, issue.creditIds);
    if (issue.reason === 'conflicting_duplicate') withheldRows += issue.creditIds.length;
    else excludedRows += issue.creditIds.length;
  }
  if (unseen.size || report.partial !== (withheldRows > 0)) throw new Error('Incomplete credit accounting.');
  return { rawRows: packet.credits.length, counted: report.transfers.length, duplicateRows, withheldRows, excludedRows };
}

const compare = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

function bookedOwners(transfers: Transfer[]) {
  // A person ID is present only when the booking has one documented owner.
  // Never infer continuity on days with no evidence or disputed ownership.
  const groups = Map.groupBy(transfers, t => t.personId);
  return [...groups].flatMap(([personId, rows]) => personId ? [{
    personId, dates: unique(rows.map(t => t.date)),
    sources: unique(rows.flatMap(t => [...t.creditIds, ...t.ownerIds])),
    paise: rows.reduce((sum, t) => sum + t.paise, 0),
  }] : []).sort((a, b) => compare(a.dates[0], b.dates[0]) || compare(a.personId, b.personId));
}

function senderExposure({ transfers, ledgerPaise }: Report) {
  const groups = Map.groupBy(transfers, t => t.senderId);
  const denominator = BigInt(ledgerPaise);
  // Allocate the 10,000 display basis points by largest remainder. Exact integer
  // division matters when the maximum ledger scaled by 10,000 exceeds 2^53.
  const entries = [...groups].map(([senderId, rows]) => {
    const total = totals(rows);
    const scaled = BigInt(total.ledgerPaise) * 10_000n;
    const owners = bookedOwners(rows);
    const personIds = owners.map(o => o.personId).sort();
    const sender = { senderId, personIds, owners, ...total, shareBps: Number(scaled / denominator) };
    return { sender, remainder: scaled % denominator };
  });
  entries.sort((a, b) => Number(b.remainder - a.remainder) || compare(a.sender.senderId, b.sender.senderId));
  const allocated = entries.reduce((sum, entry) => sum + entry.sender.shareBps, 0);
  if (entries.length) {
    for (let i = 0; i < 10_000 - allocated; i++) entries[i].sender.shareBps++;
  }
  return entries.map(entry => entry.sender)
    .sort((a, b) => b.ledgerPaise - a.ledgerPaise || compare(a.senderId, b.senderId));
}

function dailyActivity(transfers: Transfer[]) {
  // Never fill absent days with zero. A file with only flagged entries need
  // not represent all activity in the account during the review period.
  const dates = Map.groupBy(transfers, t => t.date);
  let cumulativePaise = 0;
  return [...dates.keys()].sort().map(date => {
    const rows = dates.get(date)!;
    const day = totals(rows);
    const flaggedPaise = rows.reduce((n, t) => n + (t.flagged ? t.paise : 0), 0);
    cumulativePaise += day.ledgerPaise;
    return { date, ...day, flaggedPaise, cumulativePaise };
  });
}

function nameCollisions(packet: Packet, transfers: Transfer[]) {
  const counted = new Set(transfers.flatMap(t => t.creditIds));
  const rows = packet.credits.filter(c => counted.has(c.rowId) && c.displayName !== undefined);
  const names = Map.groupBy(rows, c => c.displayName!);
  // Exact display equality is merely a prompt to check account IDs. Do not
  // collapse different accounts or treat alternate spellings as identities.
  return [...names].flatMap(([displayName, group]) => {
    const senderIds = unique(group.map(c => c.senderId));
    return senderIds.length > 1
      ? [{ displayName, senderIds, sources: unique(group.map(c => c.rowId)) }] : [];
  }).sort((a, b) => compare(a.displayName, b.displayName));
}

function evidenceRequests(report: Report) {
  // Keep distinct documented owners of an account separate. A handover can
  // change which relationship record needs review between booking dates.
  const unresolved = report.transfers.filter(t => t.verdict !== 'family');
  const groups = Map.groupBy(unresolved, t => JSON.stringify([t.verdict, t.senderId, t.personId]));
  const priority = report.actions.map(a => a.id);
  return [...groups.values()].map(rows => {
    const { verdict, senderId, personId } = rows[0];
    return {
      reason: verdict, senderId, ...(personId ? { personId } : {}),
      dates: unique(rows.map(t => t.date)), sources: references(rows),
      paise: rows.reduce((sum, t) => sum + t.paise, 0),
    };
  }).sort((a, b) => priority.indexOf(a.reason) - priority.indexOf(b.reason)
    || b.paise - a.paise || compare(a.senderId, b.senderId) || compare(a.personId ?? '', b.personId ?? ''));
}

function unusedCoverage(packet: Packet, report: Report) {
  const evidence = new Map(packet.evidence.map(e => [e.rowId, e]));
  return report.unusedEvidenceIds.map(rowId => {
    const row = evidence.get(rowId);
    if (!row) throw new Error('Unknown evidence reference.');
    const { from, to } = row;
    if (row.type === 'relationship' && row.recipientPersonId !== packet.recipientPersonId) {
      return { rowId, from, to, reason: 'other_recipient', dates: [], sources: [rowId, '/recipientPersonId'] };
    }
    const candidates = report.transfers.filter(t => {
      if (row.type === 'relationship') return row.personId === t.personId;
      if (row.type === 'assertion' && row.transactionId) return row.transactionId === t.transactionId;
      return row.senderId === t.senderId;
    });
    const dates = unique(candidates.map(t => t.date));
    if (dates.some(date => from <= date && date <= to)) throw new Error('Active evidence marked unused.');
    const noMatch = row.type === 'relationship' ? 'no_owner'
      : row.type === 'assertion' && row.transactionId ? 'no_transaction' : 'no_sender';
    const reason = !dates.length ? noMatch
      : to < dates[0] ? 'expired' : from > dates.at(-1)! ? 'future' : 'between_dates';
    const sources = unique(candidates.flatMap(t => t.creditIds));
    return { rowId, from, to, reason, dates, sources: [rowId, ...sources] };
  });
}

// A documented "other" relationship needs separate review, but has no
// missing link. Count agreed copies once and preserve all of their citations.
export function evidenceTriage(packet: Packet, report: Report) {
  const sum = (rows: Transfer[]) => rows.reduce((n, t) => n + t.paise, 0);
  const amounts = (rows: Transfer[]) => ({ gapPaise: sum(rows), flaggedGapPaise: sum(rows.filter(t => t.flagged)) });
  const rank = (a: ReturnType<typeof amounts>, b: ReturnType<typeof amounts>) =>
    b.gapPaise - a.gapPaise || b.flaggedGapPaise - a.flaggedGapPaise;
  const otherPaise = sum(report.transfers.filter(t => t.verdict === 'other'));
  const gaps = report.transfers.filter(t => t.verdict !== 'family' && t.verdict !== 'other');
  const senders = [...Map.groupBy(gaps, t => t.senderId)].map(([senderId, rows]) => ({
    senderId, ...amounts(rows),
    transactionIds: rows.map(t => t.transactionId), creditIds: rows.flatMap(t => t.creditIds),
  })).sort((a, b) => rank(a, b) || compare(a.senderId, b.senderId));
  const gapPaise = senders.reduce((n, s) => n + s.gapPaise, 0);
  const flaggedGapPaise = senders.reduce((n, s) => n + s.flaggedGapPaise, 0);
  if (gapPaise + otherPaise !== report.unattributedPaise ||
      report.familyPaise + report.unattributedPaise !== report.ledgerPaise) {
    throw new Error('Sender work does not reconcile to the review.');
  }

  // A person can hold several accounts and an account can change hands.
  // Group by the owner established on each booking date.
  const ownerGaps = gaps.filter(t => t.verdict === 'missing_owner' || t.verdict === 'owner_conflict');
  const relationshipGaps = gaps.filter(t => t.verdict === 'missing_relationship' || t.verdict === 'relationship_conflict');
  const people = [...Map.groupBy(relationshipGaps, t => t.personId)].map(([personId, rows]) => {
    if (!personId || rows.some(t => !t.ownerIds.length)) throw new Error('Relationship gap lacks a documented owner.');
    return {
      personId, ...amounts(rows), senderIds: unique(rows.map(t => t.senderId)),
      transactionIds: unique(rows.map(t => t.transactionId)), sources: references(rows),
    };
  }).sort((a, b) => rank(a, b) || compare(a.personId, b.personId));
  const ownerGapPaise = sum(ownerGaps);
  const relationshipGapPaise = people.reduce((n, p) => n + p.gapPaise, 0);
  const flaggedRelationshipPaise = people.reduce((n, p) => n + p.flaggedGapPaise, 0);
  if (ownerGapPaise + relationshipGapPaise !== gapPaise ||
      sum(ownerGaps.filter(t => t.flagged)) + flaggedRelationshipPaise !== flaggedGapPaise) {
    throw new Error('Owner and relationship gaps do not reconcile to sender work.');
  }
  const pointers = new Map(packet.flaggedIds.map((id, i) => [id, '/flaggedIds/' + i]));
  // A scope exception may share a transaction ID with a counted booking.
  // Preserve the particular excluded copies, with no guessed sender or value.
  const unpriced = [
    ...report.exclusions, ...report.missingFlags.map(transactionId => ({
      transactionId, reason: 'missing_flag', creditIds: [] as string[],
    })),
  ].map(issue => ({ ...issue, flagPointer: pointers.get(issue.transactionId) ?? null }));
  return { gapPaise, flaggedGapPaise, otherPaise, senders, unpriced, ownerGapPaise, relationshipGapPaise, people };
}

// Analytics project the validated case report. They never reclassify a transfer.
export function analyze(packet: Packet, report: Report) {
  const { transfers } = report;
  const checks = rowControls(packet, report);
  const flagged = totals(transfers.filter(t => t.flagged));
  const unflagged = totals(transfers.filter(t => !t.flagged));
  for (const key of ['ledgerPaise', 'familyPaise', 'unattributedPaise'] as const) {
    if (flagged[key] + unflagged[key] !== report[key] || !Number.isSafeInteger(report[key])) {
      throw new Error('Alert totals do not reconcile with the ledger.');
    }
  }
  return {
    checks, flagged, unflagged, triage: evidenceTriage(packet, report),
    flags: flagCoverage(packet, report),
    senders: senderExposure(report),
    days: dailyActivity(transfers),
    collisions: nameCollisions(packet, transfers),
    requests: evidenceRequests(report),
    coverage: unusedCoverage(packet, report),
  };
}
