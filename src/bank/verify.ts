import { parsePacket } from './parse.ts';
import { assertionFirstReport, review } from './engine.ts';
import { sha } from './store.ts';

function validId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4})-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}

export function verifyFiling(source: string, artifact: string, expectedHash?: string) {
  return replayFiling(source, artifact, expectedHash).summary;
}

// Keep the original packet and reconstructed records local to the caller.
// Only an independently retained hash can bind the whole file.
export function replayFiling(source: string, artifact: string, expectedHash?: string) {
  const hash = sha(artifact);
  if (expectedHash !== undefined && expectedHash !== hash) throw new Error('Export hash mismatch.');
  let value;
  try { value = JSON.parse(artifact); }
  catch { throw new Error('Unreadable report export.'); }
  const ids = value?.receipt;
  if (!['trueforge', 'rehearsal'].includes(value?.mode) ||
      !validId(ids?.receiptId) || !validId(ids?.reportId) || !validId(ids?.proposalId) ||
      new Set([ids.receiptId, ids.reportId, ids.proposalId]).size !== 3) {
    throw new Error('Invalid filing metadata.');
  }
  const packet = parsePacket(source);
  const digest = sha(source);
  if (ids.digest !== digest) throw new Error('Original packet digest mismatch.');
  const report = review(packet);
  const action = report.actions.find(a => a.id === value?.content?.action?.id);
  if (!action) throw new Error('Unsupported follow-up.');
  const status = action.id === 'review' ? 'documented' : 'unresolved';
  const content = { digest, caseId: packet.caseId, status, report, action,
    fundsOrigin: 'unverified', alertDisposition: 'open' };
  let reportDigest = sha(JSON.stringify(content));
  if (reportDigest !== ids.reportDigest) {
    content.report = assertionFirstReport(report);
    reportDigest = sha(JSON.stringify(content));
  }
  const receipt = { applied: true, proposalId: ids.proposalId, digest, reportDigest,
    status, receiptId: ids.receiptId, reportId: ids.reportId };
  const expected = { format: 'nori.bank.filing.v1', mode: value.mode, currency: 'INR', unit: 'paise', receipt, content };
  // The endpoint emits compact canonical JSON. Exact comparison rejects duplicate
  // keys, numeric spelling changes and any unrecognized metadata or raw prose.
  if (JSON.stringify(expected) !== artifact) throw new Error('Export differs from the recomputed filing.');
  const summary = { status, mode: value.mode, inputDigest: digest, reportDigest: receipt.reportDigest,
    exportDigest: hash, anchored: expectedHash !== undefined };
  return { summary, packet, content, receipt };
}
