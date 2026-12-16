import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { analyze } from './analysis.ts';
import { sourceLocations } from './delta-sources.ts';
import { review } from './engine.ts';
import { parsePacket } from './parse.ts';
import type { Snapshot } from './store.ts';

type QueueInput = Pick<Snapshot, 'packet' | 'report' | 'digest'> & Partial<Pick<Snapshot, 'preview' | 'receipt'>>;

const sum = (rows: { paise: number }[]) => rows.reduce((n, row) => n + row.paise, 0);

// Work from the original packet. A queue is a view of one review, never a
// new verdict or a replacement for the case's first recommended action.
export function senderTriage(source: string) {
  const packet = parsePacket(source);
  return project({ packet, report: review(packet), digest: createHash('sha256').update(source).digest('hex') });
}

// The store verifies the original bytes and event history. Never reserialize
// the packet to infer a digest or infer a decision from the packet alone.
export function senderTriageForSnapshot(snapshot: QueueInput, now = Date.now()) {
  if (!/^[a-f0-9]{64}$/.test(snapshot.digest) || !isDeepStrictEqual(snapshot.report, review(snapshot.packet))) {
    throw new Error('Inconsistent bank review.');
  }
  return project(snapshot, now);
}

function caseStatus({ preview, receipt, digest, report }: QueueInput, now: number) {
  if (receipt === undefined && preview === undefined) return 'unverified';
  if (receipt?.applied === false && receipt.status === 'pending' && preview === null) return 'loaded';
  if (!receipt || !preview || preview.digest !== digest ||
      !report.actions.some(action => isDeepStrictEqual(action, preview.action))) {
    throw new Error('Inconsistent bank preview.');
  }
  if (receipt.applied) {
    if (receipt.digest !== digest || receipt.proposalId !== preview.proposalId ||
        receipt.reportDigest !== preview.reportDigest || receipt.status !== preview.status) {
      throw new Error('Filing does not match the preview.');
    }
    return 'mock_filed';
  }
  if (receipt.status === 'denied') return 'denied';
  const deadline = Date.parse(preview.expiresAt);
  if (receipt.status !== 'pending' || !Number.isFinite(deadline) || !Number.isFinite(now)) {
    throw new Error('Cannot determine preview status.');
  }
  return now >= deadline ? 'expired' : 'pending';
}

function project(input: QueueInput, now = Date.now()) {
  const { packet, report, digest, preview } = input;
  const status = caseStatus(input, now);
  const analysis = analyze(packet, report);
  const locations = new Map(sourceLocations(packet).map(row => [row.rowId, row]));
  const flags = new Map(packet.flaggedIds.map((id, i) => [id, '/flaggedIds/' + i]));
  const steps = new Map(report.actions.map(action => [action.id, action]));

  function detail(transactionId: string, reason: string, ids: string[]) {
    const actionId = reason === 'wrong_recipient' || reason === 'outside_period' ? 'scope' : reason;
    const step = steps.get(actionId);
    if (!step) throw new Error('Missing follow-up.');
    const sources = ids.map(id => {
      const row = locations.get(id);
      if (!row) throw new Error('Missing source.');
      return row;
    });
    const flagPointer = flags.get(transactionId) ?? null;
    const actionPointers = sources.filter(s => step.sources.includes(s.rowId)).map(s => s.pointer);
    if (flagPointer && step.sources.includes(flagPointer)) actionPointers.push(flagPointer);
    if (!actionPointers.length) throw new Error('Missing follow-up citation.');

    // Only the chosen action is in the preview. Filing that report never
    // sends a request, resolves an exception or changes another action.
    const followUpStatus = preview?.action.id !== actionId ? 'suggested'
      : status === 'mock_filed' ? 'in_mock_filing'
      : status === 'denied' ? 'in_denied_preview'
      : status === 'expired' ? 'in_expired_preview' : 'in_preview';
    return { transactionId, flagPointer, reason, nextStep: step.text, sources, actionId, actionPointers, followUpStatus };
  }

  // The action's sources can span accounts. Cite only this booking's credit
  // copies and dated links, keeping contextual assertions out of the proof.
  const bookings = report.transfers.filter(t => t.verdict !== 'family').map(t => ({
    senderId: t.senderId, personId: t.personId ?? null, date: t.date, paise: t.paise,
    ...detail(t.transactionId, t.verdict, [...t.creditIds, ...t.ownerIds, ...t.relationshipIds]),
  }));
  const other = bookings.filter(t => t.reason === 'other');
  const { gapPaise, flaggedGapPaise, otherPaise, ownerGapPaise, relationshipGapPaise, people } = analysis.triage;
  const byId = new Map(bookings.map(row => [row.transactionId, row]));
  const senders = analysis.triage.senders.map(({ senderId, gapPaise, flaggedGapPaise, transactionIds }) => ({
    senderId, gapPaise, flaggedGapPaise, bookings: transactionIds.map(id => byId.get(id)!),
  }));
  if (flaggedGapPaise + sum(other.filter(t => t.flagPointer)) !== analysis.flagged.unattributedPaise) {
    throw new Error('Sender work does not reconcile to the review.');
  }
  const unpriced = analysis.triage.unpriced.map(e => detail(e.transactionId, e.reason, e.creditIds));
  return {
    inputDigest: digest, caseStatus: status,
    partial: report.partial, priority: report.actions[0].id,
    ledgerPaise: report.ledgerPaise, familyPaise: report.familyPaise,
    gapPaise, flaggedGapPaise, otherPaise, senders, other, unpriced,
    ownerGapPaise, relationshipGapPaise, people,
  };
}

type Triage = ReturnType<typeof senderTriage>;
type Item = Triage['other'][number] | Triage['unpriced'][number];

export function senderTriageCsv(report: Triage) {
  const personRanks = new Map<string, number>();
  report.people.forEach(({ transactionIds }, i) => {
    for (const id of transactionIds) personRanks.set(id, i + 1);
  });
  const lines = [
    'input_sha256,partial,priority,rank,sender,transaction,date,flag_pointer,owner,reason,gap_paise,other_paise,sources,next_step,' +
      'action_id,case_status,follow_up_status,action_pointers,person_rank',
  ];
  function append(item: Item, rank?: number) {
    const booking = 'paise' in item ? item : null;
    // An excluded copy can share the transaction ID of a counted booking.
    const personRank = booking?.reason === 'missing_relationship' || booking?.reason === 'relationship_conflict'
      ? personRanks.get(booking.transactionId) : undefined;
    // Give IDs a text prefix so spreadsheets preserve leading zeros and
    // treat a leading hyphen as part of the ID. Never include uploaded prose.
    const fields = [
      'sha256:' + report.inputDigest, report.partial, report.priority, rank ?? '',
      booking ? 'sender:' + booking.senderId : '', 'tx:' + item.transactionId,
      booking?.date ?? '', item.flagPointer ?? '', booking?.personId ? 'person:' + booking.personId : '',
      item.reason, booking && booking.reason !== 'other' ? booking.paise : '',
      booking?.reason === 'other' ? booking.paise : '',
      item.sources.map(s => 'row:' + s.rowId + '@' + s.pointer).join(' '), item.nextStep,
      item.actionId, report.caseStatus, item.followUpStatus, item.actionPointers.join(' '), personRank ?? '',
    ];
    lines.push(fields.map(value => '"' + String(value).replaceAll('"', '""') + '"').join(','));
  }
  report.senders.forEach((sender, i) => sender.bookings.forEach(item => append(item, i + 1)));
  for (const item of report.other) append(item);
  for (const item of report.unpriced) append(item);
  return lines.join('\r\n') + '\r\n';
}
