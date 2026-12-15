// Independent holdout checks. Expected values are frozen hand keys under
// eval/holdout/keys. The parser and reviewer are only ever the subjects.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import { parsePacket } from '../src/bank/parse.ts'
import { review } from '../src/bank/engine.ts'
import { createBankStore } from '../src/bank/store.ts'
import { bankConnector, inspectEvidence } from '../src/bank/tools.ts'
import { filing } from '../src/bank/filing.ts'
import { verifyFiling } from '../src/bank/verify.ts'
import { createApp } from '../src/server.js'
import { grade, keys, read, rejects, type Key } from '../eval/holdout/grade.ts'

// Blind keys keep their frozen bytes (see reserved.sha256). Once revealed they run as regression cases.
const regression = keys('blind/keys/').map(k => ({ ...k, label: 'regression' }))
const all: Key[] = [...keys(), ...regression]
const source = (k: Key) => read(k.label === 'holdout' ? k.packet : 'blind/' + k.packet)
const sha = (text: string) => createHash('sha256').update(text).digest('hex')

test('the holdout covers the eight planned cases', () => {
  assert.deepEqual(regression.map(k => k.case), ['H1', 'H7'])
  assert.deepEqual(all.filter(k => k.valid).map(k => k.case).sort(), ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7'])
  assert.deepEqual(all.filter(k => !k.valid).map(k => k.case), ['H8'])
  assert.ok(all.filter(k => k.valid).every(k => k.ledgerPaise === k.familyPaise! + k.unattributedPaise!),
    'Each key must satisfy ledger = family + unattributed')
})

for (const key of all.filter(k => k.valid)) {
  test(key.case + ' (' + key.label + ') matches the hand key exactly', () => {
    const packet = parsePacket(source(key))
    const result = grade(key, review(packet))
    assert.equal(result.paiseError, 0, 'absolute paise error')
    assert.equal(result.unsupported, 0, 'unsupported links')
    assert.deepEqual(result.missingCitations, [], 'missing citations')
    assert.deepEqual(result.extraCitations, [], 'extra citations')
    assert.deepEqual(result.errors, [])
  })

  test(key.case + ' (' + key.label + ') row pointers resolve to the cited rows', t => {
    const store = createBankStore(':memory:')
    t.after(() => store.close())
    const snapshot = store.view(store.load(source(key)))
    const pointers = Object.entries(key.pointers!)
    for (const list of ['credits', 'evidence'] as const) {
      const rows = snapshot.packet[list].map((r, i) => [r.rowId, '/' + list + '/' + i])
      assert.deepEqual(rows, pointers.filter(([, p]) => p.startsWith('/' + list + '/')))
    }
    // The evidence tool must report the same pointer for every evidence row.
    const evidence = inspectEvidence(snapshot)
    assert.ok('evidenceRows' in evidence)
    const want = pointers.filter(([, p]) => p.startsWith('/evidence/'))
    assert.deepEqual(evidence.evidenceRows.map(r => [r[0], r[1]]), want)
  })

  test(key.case + ' (' + key.label + ') rehearses the priority action and verifies the mock filing', t => {
    const store = createBankStore(':memory:')
    t.after(() => store.close())
    const text = source(key)
    const handle = store.load(text)
    const tools = bankConnector(store, handle)
    const ledger = tools.call('inspect_case')
    assert.ok('ledgerPaise' in ledger)
    assert.equal(ledger.ledgerPaise, key.ledgerPaise)
    const evidence = tools.call('inspect_evidence')
    assert.ok('actions' in evidence)
    const actionId = evidence.actions[0].id
    assert.equal(actionId, key.actions![0].id)
    const proposal = tools.call('preview_report', { actionId })
    assert.ok('reportDigest' in proposal && 'action' in proposal)
    assert.equal(proposal.status, key.previewStatus)
    assert.equal(store.view(handle).receipt.applied, false)
    tools.call('submit_case_report', { proposalId: proposal.proposalId })
    const receipt = tools.call('read_receipt')
    assert.ok('applied' in receipt && receipt.applied)
    assert.equal(receipt.reportDigest, proposal.reportDigest)
    const exported = filing(store.view(handle), false)
    assert.deepEqual(grade(key, exported.content.report).errors, [])
    const checked = verifyFiling(text, JSON.stringify(exported))
    assert.equal(checked.status, key.previewStatus)
    assert.equal(checked.mode, 'rehearsal')
    assert.equal(checked.inputDigest, sha(text))
    assert.equal(checked.reportDigest, receipt.reportDigest)
  })
}

for (const key of all.filter(k => !k.valid)) {
  const text = source(key)
  const control = text.replace(key.amountToken!, String(Math.trunc(Number(key.amountToken))))

  test(key.case + ' rejects the invalid amount at its pointer, and accepts the corrected control', () => {
    assert.ok(text.includes(key.amountToken!), 'the raw token must be preserved in the file')
    assert.match(String(rejects(text)), new RegExp('^' + key.rejectPointer + ':'))
    assert.doesNotThrow(() => parsePacket(control))
    for (const variant of key.variants!) {
      const message = rejects(text.replace(key.amountToken!, variant))
      assert.match(String(message), new RegExp('^' + key.rejectPointer + ':'), 'variant ' + variant)
    }
  })

  test(key.case + ' leaves no case handle, preview or filing behind', async t => {
    const store = createBankStore(':memory:')
    t.after(() => store.close())
    assert.throws(() => store.load(text), TypeError)

    // Live mode would launch a session; rehearsal mode would stage a preview.
    for (const token of [randomUUID(), undefined]) {
      const launchBank = t.mock.fn(async () => ({ agentUrl: 'http://127.0.0.1/sessions/none' }))
      const settings = { bankPath: ':memory:', token, launchBank, ready: () => true as const }
      const server = createApp(settings)
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      try {
        const address = server.address()
        assert.ok(address && typeof address !== 'string')
        for (const amount of [key.amountToken!, ...key.variants!]) {
          const response: Response = await fetch('http://127.0.0.1:' + address.port + '/api/bank', {
            method: 'POST', headers: { 'content-type': 'application/json' }, body: text.replace(key.amountToken!, amount),
          })
          const body = await response.json()
          assert.equal(response.status, 400)
          assert.deepEqual(Object.keys(body), ['error'])
          assert.match(body.error, new RegExp('^' + key.rejectPointer + ':'))
        }
        assert.equal(launchBank.mock.callCount(), 0)
      } finally {
        await new Promise(resolve => server.close(resolve))
      }
    }
  })
}

test('revealed blind packets and keys match the hashes committed before the blind run', () => {
  const expected = regression.flatMap(k => [k.packet, k.packet.replace('packets/', 'keys/')])
  const paths = read('reserved.sha256').trim().split('\n').map(line => {
    const [hash, path] = line.split(/\s+/)
    assert.ok(expected.includes(path))
    assert.equal(sha(read('blind/' + path)), hash, path)
    return path
  })
  assert.deepEqual(paths.sort(), expected.sort())
})
