import { sha } from './store.ts';
import type { Snapshot } from './store.ts';
import { ToolError } from '../tools.js';

// The register binds the exact serialized field order. Omit session handles,
// raw free text, approval messages and unreviewed model output.
export function filing(s: Snapshot, live: boolean) {
  const { receipt, preview, digest, packet, report } = s;
  if (!receipt.applied || !preview) throw new ToolError('No confirmed report available.');
  const content = {
    digest, caseId: packet.caseId, status: preview.status, report, action: preview.action,
    fundsOrigin: 'unverified', alertDisposition: 'open',
  };
  if (sha(JSON.stringify(content)) !== receipt.reportDigest || receipt.proposalId !== preview.proposalId ||
      receipt.status !== content.status || receipt.digest !== digest || preview.reportDigest !== receipt.reportDigest) {
    throw new ToolError('Filing does not match the approved report.');
  }
  return {
    format: 'nori.bank.filing.v1', mode: live ? 'trueforge' : 'rehearsal',
    currency: 'INR', unit: 'paise', receipt, content,
  };
}
