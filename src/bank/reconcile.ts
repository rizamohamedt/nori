import { ToolError } from '../tools.js';
import type { Credit, Issue, Packet, Report, Transfer, Verdict } from './types.ts';

function mismatch(section: string): never {
  throw new ToolError(`Bank reconciliation failed for ${section}. No new preview or filing.`);
}

function sameIds(ids: string[], expected: string[]) {
  return ids.length === expected.length && expected.every((id, i) => id === ids[i]);
}

const rowIds = (rows: { rowId: string }[]) => rows.map(row => row.rowId).sort();

// Establish both links from evidence current on this booking day. Several
// sources may agree on a single person or role, and all must be cited.
function checkLinks(packet: Packet, credit: Credit, transfer: Transfer): Verdict {
  const current = packet.evidence.filter(e => credit.date >= e.from && credit.date <= e.to);
  const assertions = current.filter(e => e.type === 'assertion' &&
    (e.senderId === credit.senderId || e.transactionId === credit.transactionId));
  if (!sameIds(transfer.assertionIds, rowIds(assertions))) mismatch('context citations');
  const owners = current.filter(e => e.type === 'ownership').filter(e => e.senderId === credit.senderId);
  const people = new Set(owners.map(e => e.personId));
  const person = people.size === 1 ? owners[0].personId : undefined;
  const links = current.filter(e => e.type === 'relationship')
    .filter(e => e.personId === person && e.recipientPersonId === packet.recipientPersonId);
  const roles = new Set(links.map(e => e.role));
  const role = roles.size === 1 ? links[0].role : undefined;
  const verdict = !people.size ? 'missing_owner' : people.size > 1 ? 'owner_conflict'
    : !roles.size ? 'missing_relationship' : roles.size > 1 ? 'relationship_conflict'
    : role === 'other' ? 'other' : 'family';

  if (transfer.personId !== person || transfer.role !== role || transfer.verdict !== verdict ||
      !sameIds(transfer.ownerIds, rowIds(owners)) ||
      !sameIds(transfer.relationshipIds, rowIds(links))) mismatch('dated evidence');
  return verdict;
}

// Rebuild the ordered worklist from the independently checked groups. A
// correct sum alone cannot establish which request the reviewer will see.
function checkActions(packet: Packet, report: Report) {
  const priorities = ['conflicting_duplicate', 'missing_flag', 'owner_conflict', 'relationship_conflict',
    'missing_owner', 'missing_relationship', 'other', 'scope', 'review'];
  const requests = new Map(priorities.map(id => [id, new Set<string>()]));
  const add = (id: string, sources: string[]) => {
    for (const source of sources) requests.get(id)!.add(source);
  };
  for (const issue of report.exclusions) {
    add(issue.reason === 'conflicting_duplicate' ? issue.reason : 'scope', issue.creditIds);
  }
  for (const [i, id] of packet.flaggedIds.entries()) {
    if (report.missingFlags.includes(id)) add('missing_flag', ['/flaggedIds/' + i]);
  }
  const used = new Set<string>();
  for (const t of report.transfers) {
    for (const id of [...t.ownerIds, ...t.relationshipIds, ...t.assertionIds]) used.add(id);
    switch (t.verdict) {
      case 'family': break;
      case 'missing_owner': add(t.verdict, t.creditIds); break;
      case 'owner_conflict': add(t.verdict, t.ownerIds); break;
      case 'missing_relationship': add(t.verdict, [...t.creditIds, ...t.ownerIds]); break;
      case 'relationship_conflict':
      case 'other': add(t.verdict, t.relationshipIds); break;
    }
  }
  const unused = rowIds(packet.evidence.filter(e => !used.has(e.rowId)));
  if (!sameIds(report.unusedEvidenceIds, unused)) mismatch('unused evidence');
  const expected = [...requests].filter(([, refs]) => refs.size);
  if (!expected.length) expected.push(['review', new Set(['/caseId'])]);
  if (expected.length !== report.actions.length || expected.some(([id, refs], i) =>
    report.actions[i].id !== id || !sameIds(report.actions[i].sources, [...refs].sort()))) {
    mismatch('ordered follow-ups and citations');
  }
}

// Independent of the reviewer and its optional ontology backend. Consume each
// report entry exactly once against the validated packet, including exclusions
// that share a transaction ID with a counted or withheld group.
export function reconcile(packet: Packet, report: Report) {
  const groups = Map.groupBy(packet.credits, c => c.transactionId);
  const missing = packet.flaggedIds.filter(id => !groups.has(id)).sort();
  if (!sameIds(report.missingFlags, missing)) mismatch('missing flags');

  const transfers = new Map(report.transfers.map(t => [t.transactionId, t]));
  const exclusions = new Map(report.exclusions.map(x => [x.creditIds[0], x]));
  if (transfers.size !== report.transfers.length || exclusions.size !== report.exclusions.length) {
    mismatch('duplicate report entries');
  }
  function exclude(rows: Credit[], reason: Issue['reason']) {
    const ids = rowIds(rows);
    const issue = exclusions.get(ids[0]);
    if (issue?.reason !== reason || issue.transactionId !== rows[0].transactionId ||
        !sameIds(issue.creditIds, ids)) mismatch('excluded credits');
    exclusions.delete(ids[0]);
  }

  let partial = false;
  let family = 0;
  let unattributed = 0;
  for (const [id, rows] of groups) {
    const booked: Credit[] = [];
    for (const c of rows) {
      if (c.recipientId !== packet.recipientId) exclude([c], 'wrong_recipient');
      else if (c.date < packet.from || c.date > packet.to) exclude([c], 'outside_period');
      else booked.push(c);
    }
    if (!booked.length) continue;
    const versions = new Set(booked.map(c => JSON.stringify([c.date, c.senderId, c.paise])));
    if (versions.size > 1) {
      partial = true;
      exclude(booked, 'conflicting_duplicate');
      continue;
    }

    const credit = booked[0];
    const t = transfers.get(id);
    if (!t || t.senderId !== credit.senderId || t.date !== credit.date || t.paise !== credit.paise ||
        t.flagged !== packet.flaggedIds.includes(id) || !sameIds(t.creditIds, rowIds(booked))) {
      mismatch('counted credits');
    }
    transfers.delete(id);
    if (checkLinks(packet, credit, t) === 'family') family += credit.paise;
    else unattributed += credit.paise;
  }
  if (transfers.size || exclusions.size || report.partial !== partial) mismatch('ledger coverage');
  if (report.familyPaise !== family || report.unattributedPaise !== unattributed ||
      report.ledgerPaise !== family + unattributed) mismatch('paise totals');
  checkActions(packet, report);
}
