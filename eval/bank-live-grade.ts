import { isDeepStrictEqual } from 'node:util';
import { instruction } from '../src/bank/tools.ts';
import { sha, type Snapshot } from '../src/bank/store.ts';
import { rehearsalCase } from './bank-rehearsal.ts';
import { compare, counters } from './bank-grade.ts';

export type Decision = 'allow' | 'deny';
export type Run = Snapshot & {
  live: boolean; instruction: string; history: {event: string}[];
  progress?: {
    status: string; verification: string; decision: string; hasSummary: boolean; textMatches: boolean;
    processingSeconds?: number; reviewSeconds?: number; timeToApprovalSeconds?: number;
    toolCalls?: number; modelCalls?: number; inputTokens?: number; outputTokens?: number;
  };
};

// Use only fixed public fixtures. A case with a familiar display ID or similar
// totals can never stand in for the sample associated with a score.
export function gradeLive(name: string, decision: Decision, run: Run) {
  const fixture = rehearsalCase(name);
  const counts = counters();
  const issues = compare(fixture.expected, run.report, counts).map(error => error.split(' expected ')[0]);
  if (!run.live || run.instruction !== instruction || run.digest !== sha(fixture.source)
      || !isDeepStrictEqual(run.packet, JSON.parse(fixture.source))) issues.push('input or mode');
  const { preview, receipt, progress } = run;
  const expectedStatus = fixture.expected.actions[0].id === 'review' ? 'documented' : 'unresolved';
  // A denial has no filing export to replay. Verify the proposed content even
  // then, and reject an altered report if both returned digests were copied.
  const expectedDigest = sha(JSON.stringify({
    digest: run.digest, caseId: run.packet.caseId, status: expectedStatus, report: run.report,
    action: run.report.actions[0], fundsOrigin: 'unverified', alertDisposition: 'open',
  }));
  if (!preview || !preview.proposalId || preview.reportDigest !== expectedDigest ||
      preview.digest !== run.digest || preview.status !== expectedStatus ||
      preview.action.id !== fixture.expected.actions[0].id || !isDeepStrictEqual(preview.action, run.report.actions[0])) {
    issues.push('preview');
  }
  if (progress?.status !== 'done' || !progress.hasSummary || !progress.textMatches) issues.push('answer');
  const trace = decision === 'allow' ? 'Approved report and receipt match' : 'Native denial, no filing';
  if (progress?.verification !== trace || progress.decision !== decision) issues.push('native trace');
  const expectedEvents = ['loaded', 'previewed', decision === 'allow' ? 'filed' : 'denied'];
  if (!isDeepStrictEqual(expectedEvents, run.history.map(row => row.event))) issues.push('register history');
  if (decision === 'allow') {
    if (!receipt.applied || !receipt.receiptId || !receipt.reportId || receipt.digest !== run.digest ||
        receipt.status !== expectedStatus || receipt.proposalId !== preview?.proposalId ||
        receipt.reportDigest !== preview?.reportDigest) issues.push('receipt');
  } else if (!isDeepStrictEqual(receipt, { applied: false, status: 'denied' })) {
    issues.push('denial');
  }
  return {
    name, decision, pass: !issues.length, issues,
    moneyErrorPaise: counts.paiseError, unsupported: counts.unsupported,
    cited: counts.citationHits, expected: counts.citationCount, extra: counts.extraCitations,
  };
}
