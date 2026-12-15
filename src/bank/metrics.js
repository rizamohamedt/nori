// Durations are measured from host events. Never substitute local poll time
// for a missing timestamp, or count human review time as model inference.
function duration(start, end) {
  const milliseconds = Date.parse(end?.created_at) - Date.parse(start?.created_at);
  return Number.isFinite(milliseconds) && milliseconds >= 0 ? milliseconds : null;
}

export function bankMetrics(events, decision) {
  const start = events.find(e => e.type === 'turn.created');
  const end = events.findLast(e => e.type === 'turn.done');
  const pause = events.find(e => e.type === 'tool.approval_required');
  const vote = events.find(e => e.type === 'user.tool_approval');
  const model = events.filter(e => e.type === 'model.message');
  const total = duration(start, end);
  const waiting = decision ? duration(pause, vote) : null;
  const ready = duration(start, pause);
  const known = total !== null && waiting !== null && ready !== null &&
    duration(vote, end) !== null && total >= waiting;
  return {
    modelCalls: model.length,
    toolCalls: model.reduce((n, e) => n + (e.tool_calls?.length ?? 0), 0),
    timeToApprovalSeconds: ready === null ? null : ready / 1000,
    reviewSeconds: known ? waiting / 1000 : null,
    processingSeconds: known ? (total - waiting) / 1000 : null,
  };
}
