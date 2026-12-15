import type { compareSources } from './delta-packets.ts';

type Delta = ReturnType<typeof compareSources>;
type Change = Delta['movements'][number];
const category = (row: Change['before']) => row.verdict ?? row.state;

// Include every affected transaction once, even if both its booking and its
// support changed. The detailed projection retains all source citations.
function transitions(moves: Change[]) {
  const changed = moves.filter(m => m.changed);
  const groups = Map.groupBy(changed, row => category(row.before) + '/' + category(row.after));
  return [...groups.values()].map(group => {
    const before = category(group[0].before);
    const after = category(group[0].after);
    const ledgerPaise = group.reduce((n, row) => n + row.change.ledgerPaise, 0);
    const familyPaise = group.reduce((n, row) => n + row.change.familyPaise, 0);
    return { before, after, count: group.length, ledgerPaise, familyPaise, unattributedPaise: ledgerPaise - familyPaise };
  });
}

export function summarizeRevisions(delta: Delta) {
  const { revision, currency, unit, inputDigest, before, after, change, turnover, followUps, exposureChange, replay } = delta;
  const shifts = transitions(delta.movements);
  for (const key of ['ledgerPaise', 'familyPaise', 'unattributedPaise'] as const) {
    if (shifts.reduce((total, row) => total + row[key], 0) !== change[key]) {
      throw new Error('Revision summary does not reconcile.');
    }
  }
  return {
    revision, currency, unit, inputDigest, before, after, change, turnover,
    alertReasonChanged: delta.alertReasonChanged,
    sourcesChanged: delta.sources.length,
    sourcesRetargeted: delta.sources.filter(row => row.status === 'retargeted').length,
    priority: { before: followUps.before[0].id, after: followUps.after[0].id, targetsChanged: followUps.targetsChanged },
    flaggedChange: exposureChange.flagged,
    flagsAdded: exposureChange.newlyFlagged.length, flagsRemoved: exposureChange.noLongerFlagged.length,
    ledgerFirst: replay.ledgerFirst, evidenceFirst: replay.evidenceFirst,
    interactionPaise: replay.interactionPaise, interactingTransfers: replay.interactions.length,
    transitions: shifts,
  };
}
