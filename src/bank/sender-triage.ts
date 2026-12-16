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
  const gaps = bookings.filter(t => t.reason !== 'other');
  const groups = Map.groupBy(gaps, t => t.senderId);
  const senders = [...groups].map(([senderId, rows]) => ({
    senderId, gapPaise: sum(rows), flaggedGapPaise: sum(rows.filter(t => t.flagPointer)), bookings: rows,
  })).sort((a, b) => b.gapPaise - a.gapPaise || b.flaggedGapPaise - a.flaggedGapPaise ||
    (a.senderId < b.senderId ? -1 : a.senderId > b.senderId ? 1 : 0));

  const gapPaise = senders.reduce((n, sender) => n + sender.gapPaise, 0);
  const flaggedGapPaise = senders.reduce((n, sender) => n + sender.flaggedGapPaise, 0);
  const otherPaise = sum(other);
  if (gapPaise + otherPaise !== report.unattributedPaise ||
      flaggedGapPaise + sum(other.filter(t => t.flagPointer)) !== analysis.flagged.unattributedPaise) {
    throw new Error('Sender work does not reconcile to the review.');
  }

  // A withheld group may even disagree on sender. Never attach an amount
  // or an account to these tasks, including when the ranked queue is empty.
  const unpriced = [
    ...report.exclusions.map(e => detail(e.transactionId, e.reason, e.creditIds)),
    ...report.missingFlags.map(id => detail(id, 'missing_flag', [])),
  ];
  return {
    inputDigest: createHash('sha256').update(source).digest('hex'),
    partial: report.partial, priority: report.actions[0].id,
    ledgerPaise: report.ledgerPaise, familyPaise: report.familyPaise,
    gapPaise, flaggedGapPaise, otherPaise, senders, other, unpriced,
  };
}
