import { ToolError } from '../tools.js';
import { evidenceTriage } from './analysis.ts';
import type { BankStore, Snapshot } from './store.ts';

export const instruction = 'Review the loaded case. Account for all supplied records, verify the flagged transfers against their evidence, and prepare a cited case report. Preview the report, request approval once to file it in the mock register, and verify the receipt if approved.';

const specs = [
  ['inspect_case', 'Read the scoped ledger, alert coverage, excluded records and totals in paise. Conflicting copies are withheld together. Never select one.'],
  ['inspect_evidence', 'Check dated links, gaps by sender and relationship gaps by documented owner. Use the ordered actions for the filing priority.'],
  ['preview_report', 'Prepare the cited report using the first supported action ID.', 'actionId'],
  ['submit_case_report', 'Request native approval once to file exactly the previewed mock report.', 'proposalId'],
  ['read_receipt', 'Check filing state and read the canonical cited reviewText.'],
];

export function bankTools() {
  return specs.map(([name, description, field]) => {
    const write = name === 'submit_case_report';
    return {
      name, description,
      inputSchema: {
        type: 'object', additionalProperties: false,
        properties: field ? { [field]: { type: 'string', minLength: 1, maxLength: 64 } } : {},
        required: field ? [field] : [],
      },
      annotations: { readOnlyHint: !write, destructiveHint: write, idempotentHint: true, openWorldHint: false },
    };
  });
}

// Never put assertion prose, display names or alert text in the model context.
// The desk shows them next to the original rows. Every row is in the filed report.
function figures({ report: r }: Snapshot) {
  const { ledgerPaise, familyPaise, unattributedPaise, partial } = r;
  return { ledgerPaise, familyPaise, unattributedPaise, partial, fundsOrigin: 'unverified', alert: 'open' };
}

// Use the reviewer's in-scope group, not every occurrence of the transaction
// ID. A different recipient or an out-of-period copy is a separate exclusion.
export function conflictDetails({ packet, report }: Pick<Snapshot, 'packet' | 'report'>) {
  const held = report.exclusions.filter(e => e.reason === 'conflicting_duplicate');
  if (!held.length) return [];
  const byId = new Map(packet.credits.map((row, i) => [row.rowId, { row, source: '/credits/' + i }]));
  return held.map(({ transactionId, creditIds }) => {
    const rows = creditIds.map(id => byId.get(id)!);
    const fields = (['senderId', 'date', 'paise'] as const)
      .filter(field => rows.some(({ row }) => row[field] !== rows[0].row[field]));
    const copies = rows.map(({ row, source }) => ({
      rowId: row.rowId, source, ...Object.fromEntries(fields.map(field => [field, row[field]])),
    }));
    return { transactionId, fields, copies };
  });
}

export function inspectCase(s: Snapshot) {
  const { caseId, from, to, recipientId, recipientPersonId, flaggedIds } = s.packet;
  const { transfers, exclusions, missingFlags } = s.report;
  const ledger = {
    caseId, from, to, recipientId, recipientPersonId, flaggedIds, alertSource: '/alertReason',
    ...figures(s), exclusions, missingFlags,
    columns: ['transactionId', 'date', 'senderId', 'paise', 'flagged', 'creditIds'],
    credits: transfers.map(t => [t.transactionId, t.date, t.senderId, t.paise, t.flagged, t.creditIds]),
  };
  const conflicts = conflictDetails(s);
  const fits = (view: unknown) => Buffer.byteLength(JSON.stringify(view)) <= 7168;
  const complete = conflicts.length ? { ...ledger, conflictDetails: conflicts } : ledger;
  if (fits(complete)) return complete;
  // Keep the original ledger when only the additional comparisons are too
  // large. Never present a subset of copies as a complete disagreement.
  const summary = conflicts.map(({ transactionId, fields, copies }) =>
    ({ transactionId, fields, copyCount: copies.length }));
  if (summary.length) {
    const compact = { ...ledger, conflictSummary: summary,
      detail: 'Withheld values omitted. Compare all conflicting copies in the case desk before approval.' };
    if (fits(compact)) return compact;
  }
  // Long identifiers can consume the entire model context. Keep complete
  // records in the desk and explicitly label bounded MCP views.
  return {
    caseId, from, to, recipientId, recipientPersonId, ...figures(s),
    detail: 'Summary only. Check all rows and exclusions in the case desk before approval.',
    sources: ['/credits', '/flaggedIds', '/recipientId', '/from', '/to'],
    coverage: {
      inputCredits: s.packet.credits.length, countedTransfers: transfers.length,
      countedFlags: transfers.filter(t => t.flagged).length, flags: flaggedIds.length,
      missingFlags: missingFlags.length,
      outsidePeriod: exclusions.filter(e => e.reason === 'outside_period').length,
      wrongRecipient: exclusions.filter(e => e.reason === 'wrong_recipient').length,
      withheldGroups: conflicts.length,
    },
    firstExcluded: exclusions.slice(0, 3).map(e => ({ ...e, creditIds: e.creditIds.slice(0, 3) })),
    firstMissingFlags: missingFlags.slice(0, 3),
    ...(summary.length ? { firstConflicts: summary.slice(0, 3) } : {}),
  };
}

export function inspectEvidence({ packet, report }: Snapshot) {
  const { otherPaise, gapPaise, flaggedGapPaise, senders, unpriced,
    ownerGapPaise, relationshipGapPaise, people } = evidenceTriage(packet, report);
  const top = senders[0];
  const person = people[0];
  const triage = {
    otherPaise, gapPaise, flaggedGapPaise, senderCount: senders.length,
    ownerGapPaise, relationshipGapPaise, personCount: people.length,
    largestRelationshipGap: person ? {
      personId: person.personId, paise: person.gapPaise, flaggedPaise: person.flaggedGapPaise,
      accountCount: person.senderIds.length, transferCount: person.transactionIds.length,
      sourceCount: person.sources.length, firstSources: person.sources.slice(0, 3),
    } : null,
    largestGap: top ? { senderId: top.senderId, paise: top.gapPaise,
      creditCount: top.creditIds.length, firstCredits: top.creditIds.slice(0, 3) } : null,
    unpricedTasks: unpriced.length,
  };
  // Reuse common paths so one sender with many credits need not repeat every citation.
  const paths = new Map<string, number>();
  const links = report.transfers.map(t => {
    const path = JSON.stringify([t.verdict, t.personId, t.role, t.ownerIds, t.relationshipIds, t.assertionIds]);
    if (!paths.has(path)) paths.set(path, paths.size);
    return [t.transactionId, paths.get(path)];
  });
  const evidence = {
    links, columns: ['verdict', 'personId', 'role', 'ownership', 'relationship', 'assertionOnly'],
    paths: Array.from(paths.keys(), path => JSON.parse(path)),
    evidenceRows: packet.evidence.map((e, i) => [e.rowId, '/evidence/' + i, e.from, e.to]),
    unusedEvidenceIds: report.unusedEvidenceIds, actions: report.actions, triage,
  };
  if (Buffer.byteLength(JSON.stringify(evidence)) <= 8192) return evidence;
  const outcomes = Map.groupBy(report.transfers, t => t.verdict);
  return {
    detail: 'Summary only. Use the full dated evidence paths and action sources in the case desk.',
    sources: ['/credits', '/evidence'], evidenceCount: packet.evidence.length, triage,
    unusedEvidenceCount: report.unusedEvidenceIds.length,
    byVerdict: [...outcomes].map(([verdict, rows]) => ({
      verdict, count: rows.length, paise: rows.reduce((sum, row) => sum + row.paise, 0),
      firstTransaction: rows[0].transactionId, firstCredit: rows[0].creditIds[0],
    })),
    actions: report.actions.map(({ id, text, sources }) => ({
      id, text, sourceCount: sources.length, firstSources: sources.slice(0, 4),
    })),
  };
}

export function reviewText(s: Snapshot) {
  const { report: r, receipt, preview } = s;
  const action = preview?.action ?? r.actions[0];
  const cite = (ids: string[]) => ids.length <= 6 ? ids.join(', ') : ids.slice(0, 6).join(', ') + ', see full report';
  const rows = r.transfers.flatMap(t => t.creditIds);
  const evidence = new Set(r.transfers.filter(t => t.verdict === 'family').flatMap(t => [...t.ownerIds, ...t.relationshipIds]));
  const { otherPaise, gapPaise, flaggedGapPaise, senders } = evidenceTriage(s.packet, r);
  const top = senders[0];
  const otherLinks = new Set(r.transfers.filter(t => t.verdict === 'other').flatMap(t => t.relationshipIds));
  return [
    'Counted' + (r.partial ? ' (partial)' : '') + ' ' + r.ledgerPaise + ' paise [' + (cite(rows) || '/credits') + '].',
    'Documented family ' + r.familyPaise + ' paise. Without that link ' + r.unattributedPaise +
      ' paise [' + (cite([...evidence]) || '/evidence') + ', /credits].',
    ...(otherPaise ? ['Documented other ' + otherPaise + ' paise [' + cite([...otherLinks]) + '].'] : []),
    ...(top ? ['Evidence gaps ' + gapPaise + ' paise including ' + flaggedGapPaise +
      ' flagged. Largest gap ' + top.senderId + ' ' + top.gapPaise + ' paise [' + cite(top.creditIds) + '].'] : []),
    ...(r.missingFlags.length ? ['Missing flags [' +
      cite(r.missingFlags.map(id => id + ' /flaggedIds/' + s.packet.flaggedIds.indexOf(id))) + '].'] : []),
    ...(r.exclusions.length ? ['Excluded [' + cite(r.exclusions.flatMap(x => x.creditIds)) + '].'] : []),
    action.text + ' [' + cite(action.sources) + ']',
    'Origin of funds unverified. Alert remains open.',
    receipt.applied ? 'Filed as ' + receipt.status + '. Receipt ' + receipt.receiptId + '.'
      : receipt.status === 'denied' ? 'Filing denied. No report filed.' : 'No filing confirmed.',
  ].join('\n');
}

export function bankConnector(store: BankStore, handle: string) {
  let inspected = false;
  let traced = false;
  return {
    call(name: string, input: unknown = {}) {
      const spec = bankTools().find(t => t.name === name);
      const arg = spec?.inputSchema.required[0];
      const value = arg && (input as Record<string, unknown>)?.[arg];
      if (!spec || !input || typeof input !== 'object' || Array.isArray(input) ||
          Object.keys(input).length !== spec.inputSchema.required.length ||
          (arg && (!Object.hasOwn(input, arg) || typeof value !== 'string' || !value || value.length > 64))) {
        throw new ToolError('Use only the declared tool arguments.');
      }
      const s = store.view(handle);
      if (name === 'inspect_case') {
        inspected = true;
        return inspectCase(s);
      }
      if (name === 'read_receipt') return { ...s.receipt, reviewText: reviewText(s) };
      if (!inspected) throw new ToolError('Inspect the case first.');
      if (name === 'inspect_evidence') {
        traced = true;
        return inspectEvidence(s);
      }
      if (!traced) throw new ToolError('Inspect the evidence first.');
      if (name === 'preview_report') {
        if (s.report.actions[0]?.id !== value) {
          throw new ToolError('Use the first priority returned by inspect_evidence. No proposal prepared.');
        }
        return { ...store.preview(handle, String(value)), ...figures(s) };
      }
      if (name === 'submit_case_report') return store.submit(handle, String(value));
      throw new ToolError('Unknown bank tool.');
    },
  };
}
