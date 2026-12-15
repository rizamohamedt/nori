import { isDeepStrictEqual as same } from 'node:util';
import { inspectCase, inspectEvidence, reviewText } from './tools.ts';

function parse(text) {
  try { return JSON.parse(text); } catch { return null; }
}

// Hosted models send an empty string for a tool without inputs.
const args = call => typeof call.function?.arguments === 'string' && !call.function.arguments.trim()
  ? {} : parse(call.function?.arguments);

// Only accept an explicit, correlated decision on the current proposal.
// A later unrelated tool event or a model message is never an approval.
export function bankTrace(events, s) {
  const calls = events.flatMap((e, i) => e.type === 'model.message'
    ? (e.tool_calls ?? []).map(call => ({ ...call, pos: i })) : []);
  const pending = { decision: null, verification: 'Native decision unconfirmed' };
  const ids = new Set(calls.map(call => call.id));
  if (ids.size !== calls.length || calls.some(c => typeof c.id !== 'string' || !c.id)) return pending;
  const responses = new Map();
  for (const event of events) {
    if (event.type !== 'tool.response') continue;
    if (!ids.has(event.tool_call_id) || responses.has(event.tool_call_id)) return pending;
    responses.set(event.tool_call_id, event);
  }
  const writeCalls = calls.filter(c => c.function?.name === 'submit_case_report');
  const [write] = writeCalls;
  if (!s.preview || writeCalls.length !== 1 || !s.serverName || write.tool_info?.server_name !== s.serverName ||
      !same(args(write), { proposalId: s.preview.proposalId })) return pending;
  const pauses = events.filter(e => e.type === 'tool.approval_required');
  const votes = events.filter(e => e.type === 'user.tool_approval');
  if (pauses.length !== 1 || votes.length !== 1) return pending;
  const [pause] = pauses;
  const [vote] = votes;
  const decision = vote.approval?.status;
  if (events.indexOf(pause) <= write.pos || events.indexOf(vote) <= events.indexOf(pause) ||
      pause.tool_calls?.length !== 1 || pause.tool_calls[0]?.id !== write.id ||
      vote.tool_call_id !== write.id || !['allow', 'deny'].includes(decision)) return pending;
  const request = events[write.pos];
  if (pause.tool_calls[0].source_event_id !== undefined &&
      pause.tool_calls[0].source_event_id !== request.id) return pending;
  if (pause.thread_id !== request.thread_id || vote.thread_id !== request.thread_id) return pending;
  // The live write arrives before its tool response. Anything following the
  // vote must be the optional single receipt read for this proposal.
  if (calls.length > 5 || calls.some(c => events[c.pos].thread_id !== request.thread_id)) return pending;
  if (calls[4] && (calls[4].pos <= events.indexOf(vote) ||
      calls[4].function?.name !== 'read_receipt' || !same(args(calls[4]), {}))) return pending;
  if (responses.has(write.id) && events.indexOf(responses.get(write.id)) <= events.indexOf(vote)) return pending;
  const reply = call => {
    const answer = responses.get(call.id);
    return events.indexOf(answer) > call.pos ? answer : undefined;
  };
  const matches = (call, expected) => same(parse(reply(call)?.content), expected);
  const [ledger, evidence, plan, submit, read] = calls;
  const { ledgerPaise, familyPaise, unattributedPaise, partial } = s.report;
  const preview = { ...s.preview, ledgerPaise, familyPaise, unattributedPaise, partial,
    fundsOrigin: 'unverified', alert: 'open' };
  if (submit !== write || calls.some(c => c.tool_info?.server_name !== s.serverName) ||
    ledger.function?.name !== 'inspect_case' || evidence.function?.name !== 'inspect_evidence' ||
    !same(args(ledger), {}) || !same(args(evidence), {}) ||
    plan.function?.name !== 'preview_report' || !matches(ledger, inspectCase(s)) ||
    !matches(evidence, inspectEvidence(s)) || !matches(plan, preview) ||
    !same(args(plan), { actionId: s.preview.action.id }) ||
    events.indexOf(reply(ledger)) >= evidence.pos || events.indexOf(reply(evidence)) >= plan.pos ||
    events.indexOf(reply(plan)) >= write.pos) {
    return { decision: null, verification: 'Evidence and preview sequence unconfirmed' };
  }
  if (calls.length !== 5 || read.function?.name !== 'read_receipt' || read.pos <= events.indexOf(vote) ||
    !matches(read, { ...s.receipt, reviewText: reviewText(s) })) {
    return { decision, verification: 'Receipt readback unconfirmed' };
  }
  if (decision === 'deny' && !s.receipt.applied) return { decision, verification: 'Native denial, no filing' };
  const applied = events.indexOf(reply(write));
  if (decision !== 'allow' || !s.receipt.applied || !matches(write, s.receipt) ||
      applied <= events.indexOf(vote) || applied >= read.pos ||
      s.receipt.proposalId !== s.preview.proposalId || s.receipt.reportDigest !== s.preview.reportDigest) {
    return { decision, verification: 'Filing unconfirmed' };
  }
  return { decision, verification: 'Approved report and receipt match' };
}
