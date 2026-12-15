import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { grade, gradeResults, keys, read, type Answer } from '../eval/holdout/grade.ts'
import { filing } from '../src/bank/filing.ts'
import { createBankStore } from '../src/bank/store.ts'

const blind = keys('blind/keys/')
const first = read('blind/first-attempt/results.json')
const answers = JSON.parse(first) as Record<string, Answer>

test('both historical rehearsal answers match their original transcripts and receipt bindings', () => {
  const results = gradeResults(blind, first)
  assert.deepEqual(results.map(g => [g.case, g.exact]), [['H1', true], ['H7', true]])
  for (const [i, key] of blind.entries()) {
    const path = 'blind/first-attempt/blind-' + (i + 1)
    const answer = JSON.parse(read(path + '.answer.json'))
    assert.equal(answer.receiptVerified, true)
    assert.deepEqual(answer, answers[key.case])
    const { calls } = JSON.parse(read(path + '.tools.json'))
    assert.deepEqual(calls.map((c: { name: string }) => c.name),
      ['inspect_case', 'inspect_evidence', 'preview_report', 'submit_case_report', 'read_receipt'])
    const [, , preview, submit, receipt] = calls
    assert.equal(preview.arguments.actionId, key.actions![0].id)
    assert.equal(preview.output.status, key.previewStatus)
    assert.equal(preview.output.digest, createHash('sha256').update(read('blind/' + key.packet)).digest('hex'))
    assert.equal(submit.arguments.proposalId, preview.output.proposalId)
    assert.equal(submit.output.applied, true)
    for (const field of ['proposalId', 'digest', 'reportDigest', 'status']) {
      assert.equal(submit.output[field], preview.output[field])
    }
    const { reviewText, ...confirmed } = receipt.output
    assert.ok(reviewText)
    assert.deepEqual(confirmed, submit.output)
  }
})

test('no partial, empty, unknown or duplicated answer set can pass as a complete run', () => {
  for (const value of [null, [], {}, { H1: answers.H1 }, { ...answers, H9: answers.H1 }]) {
    assert.throws(() => gradeResults(blind, JSON.stringify(value)), TypeError)
  }
  assert.throws(() => gradeResults([], first), TypeError)
  assert.throws(() => gradeResults(blind, first.replace('{', '{"H1":{},')), /unique result fields/)
  assert.throws(() => gradeResults(blind, first.replace('6300074', '6300074.00000000001')), /integer paise/)
})

test('repeating or moving ownership citations changes the exact grade and citation counts', () => {
  const answer = structuredClone(answers.H1)
  const [a, b] = answer.transfers
  const id = a.ownerIds[0]
  a.ownerIds.push(id)
  const repeated = grade(blind[0], answer)
  assert.equal(repeated.exact, false)
  assert.deepEqual(repeated.extraCitations, [JSON.stringify([a.transactionId, 'ownerIds', id])])
  assert.deepEqual(repeated.missingCitations, [])
  a.ownerIds = []
  b.ownerIds.push(id)
  const moved = grade(blind[0], answer)
  assert.deepEqual(moved.missingCitations, [JSON.stringify([a.transactionId, 'ownerIds', id])])
  assert.deepEqual(moved.extraCitations, [JSON.stringify([b.transactionId, 'ownerIds', id])])
})

test('an unresolved transcript cannot claim a documented preview even with matching amounts', () => {
  const result = grade(blind[1], { ...answers.H7, previewStatus: 'documented' })
  assert.equal(result.paiseError, 0)
  assert.equal(result.exact, false)
  assert.match(result.errors[0], /previewStatus/)
})

test('the CLI defaults to all valid public answers, rejects omissions and replays both blind answers', t => {
  const dir = mkdtempSync(join(tmpdir(), 'nori-holdout-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'answers.json')
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['eval/holdout/grade.ts', '--results', path, ...args], { encoding: 'utf8' })
  const valid = keys().filter(k => k.valid)
  writeFileSync(path, JSON.stringify(Object.fromEntries(valid.map(k => [k.case, k]))))
  const ordinary = run()
  assert.equal(ordinary.status, 0, ordinary.stderr)
  assert.match(ordinary.stdout, /Exact passes 5\/5/)
  writeFileSync(path, first)
  assert.equal(run().status, 1)
  const replay = run('--keys', 'blind/keys')
  assert.equal(replay.status, 0, replay.stderr)
  assert.match(replay.stdout, /Exact passes 2\/2/)
  writeFileSync(path, '{}')
  assert.equal(run('--keys', 'blind/keys/').status, 1)
})

test('denying the combined H7 exception blocks a later submission and leaves no export', t => {
  const store = createBankStore(':memory:')
  t.after(() => store.close())
  const key = blind[1]
  const handle = store.load(read('blind/' + key.packet))
  const preview = store.preview(handle, key.actions![0].id)
  assert.deepEqual(store.deny(handle, preview.proposalId), { applied: false, status: 'denied' })
  assert.throws(() => store.submit(handle, preview.proposalId), /Decision is final/)
  assert.throws(() => filing(store.view(handle), false), /No confirmed report/)
})
