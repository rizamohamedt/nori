import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { parsePacket } from './parse.ts';
import { compareRevisions } from './delta.ts';
import type { Packet } from './types.ts';

const digest = (source: string) => createHash('sha256').update(source).digest('hex');

function semanticScope(packet: Packet) {
  const { credits, evidence } = packet;
  // Strip contextual fields only. Keep source IDs, even for repeated facts,
  // because a change to a citation is material to a review.
  const order = (a: { rowId: string }, b: { rowId: string }) => a.rowId < b.rowId ? -1 : a.rowId > b.rowId ? 1 : 0;
  return {
    credits: credits.map(({ displayName, ...row }) => row).sort(order),
    evidence: evidence.filter(e => e.type !== 'assertion').sort(order),
    flags: [...packet.flaggedIds].sort(),
  };
}

function classify(a: Packet, b: Packet, bytesEqual: boolean) {
  if (bytesEqual) return 'identical';
  if (isDeepStrictEqual(a, b)) return 'format_only';
  const left = semanticScope(a);
  const right = semanticScope(b);
  const affected = (['credits', 'evidence', 'flags'] as const).filter(k => !isDeepStrictEqual(left[k], right[k]));
  if (affected.length) return affected.length > 1 ? 'mixed' : affected[0];
  const rows = (p: Packet) => new Map([...p.credits, ...p.evidence].map(r => [r.rowId, r]));
  if (a.alertReason === b.alertReason && isDeepStrictEqual(rows(a), rows(b))) return 'ordering_only';
  return 'context_only';
}

export function compareSources(original: string, revised: string) {
  const left = parsePacket(original);
  const right = parsePacket(revised);
  const delta = compareRevisions(left, right);
  return {
    currency: 'INR', unit: 'paise', revision: classify(left, right, original === revised),
    inputDigest: { before: digest(original), after: digest(revised) }, ...delta,
  };
}
