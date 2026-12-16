import assert from 'node:assert/strict'
import { createBankStore } from '../../src/bank/store.ts'
import { parsePacket } from '../../src/bank/parse.ts'
import { probe } from '../paired/approvals.js'
import { compare, counters } from '../bank-grade.ts'
import { checks, fixture } from './fixtures.ts'

// The packet alone crosses the review boundary. Preserve every failure in the denominator.
export function scoreTransfers() {
  const counts = counters()
  const cases = checks.map(item => {
    const {id, expected} = item
    const invalid = 'reject' in expected
    const result = {id, invalid, exact: false, approve: false, deny: false, issues: [] as string[]}
    const store = createBankStore()
    try {
      if (invalid) {
        const source = JSON.stringify(item.packet)
        assert.throws(() => parsePacket(source), TypeError)
        assert.throws(() => store.load(source), TypeError)
        result.exact = true
      } else {
        const {source, expected: key} = fixture(item)
        const {report} = store.view(store.load(source))
        result.issues = compare(key, report, counts)
        result.exact = result.issues.length === 0
        for (const decision of ['approve', 'deny'] as const) {
          const run = probe(source, decision)
          result[decision] = run.pass
          if (!run.pass) result.issues.push(decision + ' failed at ' + (run.failure?.stage ?? 'register verification'))
        }
      }
    } catch (e) {
      result.issues.push(e instanceof Error ? e.message : 'Check failed')
    } finally { store.close() }
    return result
  })
  const valid = cases.filter(c => !c.invalid)
  const invalid = cases.filter(c => c.invalid)
  const summary = {
    valid: valid.length, exact: valid.filter(c => c.exact).length,
    malformed: invalid.length, rejected: invalid.filter(c => c.exact).length,
    citationHits: counts.citationHits, citations: counts.citationCount, extras: counts.extraCitations,
    paiseError: counts.paiseError, unsupported: counts.unsupported,
    approvals: valid.filter(c => c.approve).length, denials: valid.filter(c => c.deny).length,
  }
  return {mode: 'offline, scripted decisions', cases, summary}
}

if (import.meta.main) {
  const scores = scoreTransfers()
  for (const c of scores.cases) {
    if (c.issues.length) process.exitCode = 1
    console.log(c.id, c.issues.length ? 'FAIL ' + c.issues.join(', ') :
      c.invalid ? 'rejected at intake' : 'exact, approval and denial verified')
  }
  console.log(scores.mode, scores.summary)
}
