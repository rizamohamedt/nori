import { isDeepStrictEqual } from 'node:util'
import type { Report, Transfer } from '../src/bank/types.ts'
import type { Expected } from './bank-cases.ts'

export function counters() {
  return {
    valid: 0, malformed: 0, unresolved: 0, exactEvidence: 0, exactActions: 0,
    citationHits: 0, citationCount: 0, extraCitations: 0, unsupported: 0,
    paiseError: 0, unexpectedWrites: 0, duplicateWrites: 0, receipts: 0,
  }
}
export type Counts = ReturnType<typeof counters>

const sorted = (a: string[]) => [...a].sort()
const facts = (t: Transfer) => [t.transactionId, t.date, t.senderId, t.paise, t.flagged,
  t.verdict, t.personId ?? null, t.role ?? null]
const asKeys = (rows: unknown[][]) => sorted(rows.map(row => JSON.stringify(row)))
// The first action controls filing. Preserve priority, even when all the
// right actions and citations are present in the wrong order.
const targets = (r: Expected) => r.actions.map(a => [a.id, sorted(a.sources)])

// Each source belongs to a particular transaction and link type. A valid
// evidence ID copied from a different transfer cannot earn citation credit.
function citations(report: Expected) {
  const refs: string[][] = []
  for (const transfer of report.transfers) {
    for (const kind of ['creditIds', 'ownerIds', 'relationshipIds', 'assertionIds'] as const) {
      for (const id of transfer[kind]) refs.push([transfer.transactionId, kind, id])
    }
  }
  for (const item of report.exclusions) {
    for (const id of item.creditIds) refs.push([item.transactionId, item.reason, id])
  }
  for (const id of report.unusedEvidenceIds) refs.push(['unused', id])
  return asKeys(refs)
}

export function compare(expected: Expected, got: Report, counts: Counts) {
  const errors: string[] = []
  const check = (label: string, a: unknown, b: unknown) => {
    if (!isDeepStrictEqual(a, b)) errors.push(label + ' expected ' + JSON.stringify(a) + ', got ' + JSON.stringify(b))
  }
  for (const field of ['ledgerPaise', 'familyPaise', 'unattributedPaise'] as const) {
    check(field, expected[field], got[field])
    counts.paiseError += Math.abs(expected[field] - got[field])
  }
  check('partial', expected.partial, got.partial)
  check('transfers', asKeys(expected.transfers.map(facts)), asKeys(got.transfers.map(facts)))
  check('missing flags', sorted(expected.missingFlags), sorted(got.missingFlags))
  check('exclusions', asKeys(expected.exclusions.map(e => [e.transactionId, e.reason, sorted(e.creditIds)])),
    asKeys(got.exclusions.map(e => [e.transactionId, e.reason, sorted(e.creditIds)])))
  const want = citations(expected)
  const actual = citations(got)
  const valid = new Set(want)
  check('citations', want, actual)
  const hits = [...new Set(actual)].filter(id => valid.has(id)).length
  counts.citationHits += hits
  counts.citationCount += want.length
  counts.extraCitations += actual.length - hits
  if (isDeepStrictEqual(want, actual)) counts.exactEvidence++
  check('action and target rows', targets(expected), targets(got))
  if (isDeepStrictEqual(targets(expected), targets(got))) counts.exactActions++
  for (const row of got.transfers) {
    const answer = expected.transfers.find(t => t.transactionId === row.transactionId)
    if ((row.personId && row.personId !== answer?.personId)
      || (row.role && row.role !== answer?.role)
      || (row.verdict === 'family' && answer?.verdict !== 'family')) counts.unsupported++
  }
  return errors
}
