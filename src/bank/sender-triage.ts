import { createHash } from 'node:crypto';
import { analyze } from './analysis.ts';
import { sourceLocations } from './delta-sources.ts';
import { review } from './engine.ts';
import { parsePacket } from './parse.ts';

const sum = (rows: { paise: number }[]) => rows.reduce((n, row) => n + row.paise, 0);

// Work from the original packet. A queue is a view of one review, never a
// new verdict or a replacement for the case's first recommended action.
export function senderTriage(source: string) {
  const packet = parsePacket(source);
  const report = review(packet);
  const analysis = analyze(packet, report);
  const locations = new Map(sourceLocations(packet).map(row => [row.rowId, row]));
  const flags = new Map(packet.flaggedIds.map((id, i) => [id, '/flaggedIds/' + i]));
  const steps = new Map(report.actions.map(action => [action.id, action.text]));

  function detail(transactionId: string, reason: string, ids: string[]) {
    const action = reason === 'wrong_recipient' || reason === 'outside_period' ? 'scope' : reason;
    const nextStep = steps.get(action);
    if (!nextStep) throw new Error('Missing follow-up.');
    const sources = ids.map(id => {
      const row = locations.get(id);
      if (!row) throw new Error('Missing source.');
      return row;
    });
    return { transactionId, flagPointer: flags.get(transactionId) ?? null, reason, nextStep, sources };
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
    inputDigest: createHash('sha256').update(source).digest('hex'),
    partial: report.partial, priority: report.actions[0].id,
    ledgerPaise: report.ledgerPaise, familyPaise: report.familyPaise,
    gapPaise, flaggedGapPaise, otherPaise, senders, other, unpriced,
    ownerGapPaise, relationshipGapPaise, people,
  };
}
