import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { probe } from './approvals.js'

const read = name => readFileSync(new URL('../../examples/bank/' + name + '.json', import.meta.url), 'utf8')

test('a scripted approval files the exact preview once, including unresolved cases', () => {
  for (const [name, status] of [['ordinary', 'documented'], ['conflict', 'unresolved']]) {
    assert.deepEqual(probe(read(name), 'approve'), {
      decision: 'approve', pass: true, pending: true, replayMatched: true, filings: 1,
      status, events: ['loaded', 'previewed', 'filed'], receiptMatched: true, previewMatched: true,
    })
  }
})

test('the same input can be denied in a separate register without a filing', () => {
  const raw = read('decoy')
  assert.equal(probe(raw, 'approve').pass, true)
  assert.deepEqual(probe(raw, 'deny'), {
    decision: 'deny', pass: true, pending: true, replayMatched: true, filings: 0,
    status: 'denied', events: ['loaded', 'previewed', 'denied'], receiptMatched: true,
  })
})

test('invalid decisions and unreadable inputs cannot earn approval credit', () => {
  assert.throws(() => probe(read('ordinary'), 'yes'), TypeError)
  const invalid = probe('{}', 'deny')
  assert.equal(invalid.pass, false)
  assert.equal(invalid.failure.stage, 'load')
})
