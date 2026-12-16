import { readFileSync } from 'node:fs'
import { sha } from '../src/bank/store.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { attempts, audit } from '../eval/bank-audit-local.js'

test('the archived local run has one observation per input and one export per approval', () => {
  const result = audit()
  assert.equal(result.attempts, 18)
  assert.equal(result.distinctSamples, 18)
  assert.equal(result.measured, result.attempts)
  assert.equal(result.verifiedExports, result.allow.passed)
  assert.equal(result.verifiedExports + result.deny.passed, result.passed)
  assert.equal(result.cited, result.expected)
  assert.deepEqual([result.extra, result.moneyErrorPaise, result.unsupported], [0, 0, 0])
})

test('a missing attempt, reused approval or changed export digest fails replay', () => {
  const rows = attempts()
  assert.throws(() => audit(rows.slice(1)))
  const approvals = rows.filter(r => r.decision === 'allow')
  approvals[1].receipt.receiptId = approvals[0].receipt.receiptId
  assert.throws(() => audit(rows))
  const updated = attempts()
  updated.find(r => r.decision === 'allow').exportDigest = '0'.repeat(64)
  assert.throws(() => audit(updated), /Export hash mismatch/)
})

test('a receipt or altered proposal on a denial fails replay', () => {
  for (const alter of [
    denied => { denied.receipt.applied = true },
    denied => { denied.preview.reportDigest = 'f'.repeat(64) },
    denied => { denied.progress.decision = 'allow' },
    denied => { denied.events.push('filed') },
  ]) {
    const rows = attempts()
    alter(rows.find(r => r.decision === 'deny'))
    assert.throws(() => audit(rows))
  }
})

test('the archived observations match the reported totals and processing times', () => {
  const raw = readFileSync(new URL('../docs/benchmarks/local-18/attempts.jsonl', import.meta.url), 'utf8')
  assert.equal(sha(raw), '363aa1a57de98dc848ffa4801ffc3ff2c1b3b76bd0665268b942cbb8730e8968')
  const summary = audit()
  assert.deepEqual([summary.passed, summary.allow.passed, summary.deny.passed, summary.cited],
    [18, 11, 7, 532])
  assert.deepEqual([summary.processingP50Seconds, summary.processingP95Seconds], [17.991, 41.35])
})
