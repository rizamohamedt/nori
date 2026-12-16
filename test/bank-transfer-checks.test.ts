import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checks, fixture } from '../eval/transfer-checks/fixtures.ts'
import { scoreTransfers } from '../eval/transfer-checks/score.ts'
import { rehearsalCase, sampleNames } from '../eval/bank-rehearsal.ts'
import { compare, counters } from '../eval/bank-grade.ts'
import { review } from '../src/bank/engine.ts'
import { parsePacket } from '../src/bank/parse.ts'

test('each valid check has a distinct upload and answer, malformed cases stop at intake', () => {
  assert.equal(new Set(sampleNames).size, sampleNames.length)
  assert.equal(new Set(checks.map(c=>c.id)).size, 12)
  const verdicts = new Set(), actions = new Set()
  for (const item of checks) {
    if ('reject' in item.expected) {
      assert.throws(()=>rehearsalCase(item.id), /Unknown sample/)
      continue
    }
    const {source,expected} = fixture(item)
    assert.deepEqual(JSON.parse(source),item.packet)
    assert.deepEqual(rehearsalCase(item.id),{source,expected})
    expected.transfers.forEach(t=>verdicts.add(t.verdict))
    expected.actions.forEach(a=>actions.add(a.id))
  }
  assert.equal(verdicts.size,6)
  assert.equal(actions.size,9)
  const {cases,summary} = scoreTransfers()
  assert.deepEqual(cases.filter(c=>c.issues.length),[])
  assert.deepEqual(summary, {valid:10,exact:10,malformed:2,rejected:2,citationHits:57,
    citations:57,extras:0,paiseError:0,unsupported:0,approvals:10,denials:10})
})

test('preserving the ledger total cannot compensate for a shifted citation or verdict', () => {
  const {source,expected} = rehearsalCase('same-name')
  const altered = review(parsePacket(source))
  const documented = altered.transfers.find(t=>t.verdict==='family')!
  const other = altered.transfers.find(t=>t.verdict==='missing_owner')!
  other.ownerIds = documented.ownerIds.splice(0)
  other.verdict = 'family'
  const tally = counters()
  const errors = compare(expected, altered, tally)
  assert.ok(errors.some(e=>e.startsWith('citations')))
  assert.equal(tally.extraCitations,1)
  assert.equal(tally.unsupported,1)
  assert.equal(tally.paiseError,0)
})
