import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { compare, counters } from '../eval/bank-grade.ts'
import { parseRuns } from '../eval/bank-live.ts'
import { rehearsalCase, sampleNames } from '../eval/bank-rehearsal.ts'
import { review } from '../src/bank/engine.ts'
import { filing } from '../src/bank/filing.ts'
import { parsePacket } from '../src/bank/parse.ts'
import { createBankStore, sha } from '../src/bank/store.ts'
import { bankConnector } from '../src/bank/tools.ts'
import { verifyFiling } from '../src/bank/verify.ts'

test('running a compound challenge cannot change any later rehearsal answer key', () => {
  const before = structuredClone(rehearsalCase('decoy'))
  rehearsalCase('compound')
  assert.deepEqual(rehearsalCase('decoy'), before)
  assert.equal(rehearsalCase('ordinary').expected.transfers[2].verdict,'family')
})

// Offline connector calls, with an isolated synthetic approval. No native session.
for (const name of sampleNames) {
  test('offline bank rehearsal through verified export · ' + name, t => {
    const { source, expected } = rehearsalCase(name)
    const store = createBankStore(':memory:')
    t.after(() => store.close())
    const handle = store.load(source)
    const { call } = bankConnector(store, handle)
    const counts = counters()
    assert.deepEqual(compare(expected, store.view(handle).report, counts), [])
    assert.equal(counts.citationHits, counts.citationCount)
    assert.equal(counts.extraCitations, 0)
    const ledger = call('inspect_case')
    assert.ok('ledgerPaise' in ledger)
    assert.deepEqual([ledger.ledgerPaise, ledger.familyPaise, ledger.unattributedPaise, ledger.partial],
      [expected.ledgerPaise, expected.familyPaise, expected.unattributedPaise, expected.partial])
    const evidence = call('inspect_evidence')
    assert.ok('actions' in evidence)
    assert.deepEqual(evidence.actions.map(a => a.id), expected.actions.map(a => a.id))
    for (const lower of expected.actions.slice(1)) {
      assert.throws(() => call('preview_report', { actionId: lower.id }), /first priority/)
      assert.equal(store.view(handle).preview, null)
    }
    const preview = call('preview_report', { actionId: expected.actions[0].id })
    assert.ok('action' in preview)
    assert.deepEqual(preview.action.sources, expected.actions[0].sources)
    assert.equal(preview.digest, sha(source))
    assert.equal(store.view(handle).receipt.status, 'pending')
    const submitted = call('submit_case_report', { proposalId: preview.proposalId })
    const read = call('read_receipt')
    assert.ok('reviewText' in read && read.applied)
    const { reviewText, ...receipt } = read
    assert.deepEqual(receipt, submitted)
    assert.equal(receipt.reportDigest, preview.reportDigest)
    assert.ok(reviewText.includes(receipt.receiptId))
    const exported = JSON.stringify(filing(store.view(handle), false))
    const verified = verifyFiling(source, exported)
    assert.equal(verified.mode, 'rehearsal')
    assert.equal(verified.reportDigest, preview.reportDigest)
    assert.deepEqual(store.history(handle).map(e => e.event), ['loaded', 'previewed', 'filed'])
    assert.equal(parseRuns(name + ' allow ' + randomUUID())[0].name, name)
    if (process.env.NORI_REHEARSAL_DETAILS === '1') {
      t.diagnostic(JSON.stringify({ mode: 'offline', name, bytes: Buffer.byteLength(source),
        citations: counts.citationHits, actions: expected.actions, receipt, reviewText }))
    }
  })
}

test('the grader rejects reordered follow-ups even when the first action still matches', () => {
  const { source, expected } = rehearsalCase('compound')
  const actual = review(parsePacket(source))
  const [conflict, missing, owner] = actual.actions
  for (const actions of [[owner, missing, conflict], [conflict, owner, missing]]) {
    const counts = counters()
    assert.match(compare(expected, { ...actual, actions }, counts).join(' '), /action and target rows/)
    assert.equal(counts.exactActions, 0)
  }
  assert.throws(() => rehearsalCase('private'), /Unknown sample/)
})

test('maximum multibyte packet fills all three arrays and rejects a single extra byte or record', () => {
  const { source } = rehearsalCase('limit')
  assert.equal(Buffer.byteLength(source), 131072)
  assert.throws(() => parsePacket(source + ' '), /128 KiB/)
  for (const key of ['credits', 'evidence', 'flaggedIds'] as const) {
    const packet = parsePacket(source)
    assert.equal(packet[key].length, 100)
    assert.throws(() => parsePacket(JSON.stringify({ ...packet, [key]: [...packet[key], packet[key][0]] })), /100 entries/)
  }
})
