import assert from 'node:assert/strict'
import { test } from 'node:test'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createBankStore } from '../src/bank/store.ts'

const ordinary = readFileSync(new URL('../examples/bank/ordinary.json', import.meta.url), 'utf8')
const decoy = readFileSync(new URL('../examples/bank/decoy.json', import.meta.url), 'utf8')

test('SQLite preserves a filed report and its receipt when reopened', t => {
  const directory = mkdtempSync(join(tmpdir(), 'nori-bank-test-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const path = join(directory, 'review.sqlite')
  const initial = createBankStore(path)
  const filed = (() => {
    try {
      const handle = initial.load(ordinary)
      const { proposalId } = initial.preview(handle, 'review')
      const receipt = initial.submit(handle, proposalId)
      assert.equal(receipt.applied, true)
      assert.ok(receipt.receiptId)
      assert.ok(receipt.reportId)
      const { report, digest } = initial.view(handle)
      return { handle, proposalId, receipt, report, digest }
    } finally {
      initial.close()
    }
  })()

  const restored = createBankStore(path)
  try {
    const saved = restored.view(filed.handle)
    assert.deepEqual(saved.report, filed.report)
    assert.equal(saved.digest, filed.digest)
    assert.deepEqual(saved.receipt, filed.receipt)
    assert.deepEqual(restored.submit(filed.handle, filed.proposalId), filed.receipt)
    assert.deepEqual(restored.view(filed.handle).receipt, filed.receipt)
  } finally {
    restored.close()
  }
})

test('identical uploads have isolated handles and cannot exchange proposals', t => {
  const store = createBankStore(':memory:')
  t.after(() => store.close())
  const first = store.load(ordinary)
  const second = store.load(ordinary)
  assert.notEqual(first, second)
  assert.equal(store.view(first).digest, store.view(second).digest)
  const a = store.preview(first, 'review')
  const b = store.preview(second, 'review')
  assert.notEqual(a.proposalId, b.proposalId)
  assert.throws(() => store.submit(second, a.proposalId))
  assert.throws(() => store.deny(first, b.proposalId))
  assert.equal(store.view(first).receipt.status, 'pending')
  assert.equal(store.view(second).receipt.status, 'pending')
  store.submit(first, a.proposalId)
  assert.equal(store.view(second).receipt.applied, false)
})

test('a view cannot change the stored evidence or its financial summary', t => {
  const store = createBankStore(':memory:')
  t.after(() => store.close())
  const handle = store.load(decoy)
  const view = store.view(handle)
  const original = structuredClone(view)
  Reflect.set(view.packet.credits[3], 'senderId', 'AC1')
  Reflect.set(view.report.transfers[3], 'verdict', 'family')
  Reflect.set(view.report, 'familyPaise', 16_000_000)
  Reflect.set(view.receipt, 'applied', true)
  const reread = store.view(handle)
  assert.deepEqual(reread.packet, original.packet)
  assert.deepEqual(reread.report, original.report)
  assert.deepEqual(reread.receipt, original.receipt)
})

test('the preview requires a supported follow-up and binds the selected action', t => {
  const store = createBankStore(':memory:')
  t.after(() => store.close())
  const packet = JSON.parse(decoy)
  packet.flaggedIds.push('T5')
  const handle = store.load(JSON.stringify(packet))
  const actions = store.view(handle).report.actions.map(a => a.id)
  assert.ok(actions.includes('missing_flag'))
  assert.ok(actions.includes('missing_owner'))
  assert.throws(() => store.preview(handle, ''))
  assert.throws(() => store.preview(handle, 'review'))
  const original = store.preview(handle, 'missing_owner')
  assert.throws(() => store.preview(handle, 'missing_flag'))
  assert.equal(store.view(handle).receipt.applied, false)
  assert.equal(store.submit(handle, original.proposalId).proposalId, original.proposalId)
})

test('denial prevents later approval of the same proposal', t => {
  const store = createBankStore(':memory:')
  t.after(() => store.close())
  const handle = store.load(decoy)
  const { proposalId } = store.preview(handle, 'missing_owner')
  const denied = store.deny(handle, proposalId)
  assert.equal(denied.status, 'denied')
  assert.equal(denied.applied, false)
  assert.throws(() => store.submit(handle, proposalId))
  assert.deepEqual(store.view(handle).receipt, denied)
})

test('approval is final and repeated submission returns the same receipt', t => {
  const store = createBankStore(':memory:')
  t.after(() => store.close())
  const handle = store.load(decoy)
  const { proposalId } = store.preview(handle, 'missing_owner')
  const receipt = store.submit(handle, proposalId)
  assert.equal(receipt.applied, true)
  assert.equal(receipt.status, 'unresolved')
  assert.throws(() => store.deny(handle, proposalId))
  assert.deepEqual(store.submit(handle, proposalId), receipt)
  assert.deepEqual(store.view(handle).receipt, receipt)
})

test('verified history follows a single case without duplicating retried commands', t => {
  let at = Date.parse('2026-12-01T00:00:00Z');
  const store = createBankStore(':memory:', () => at);
  t.after(() => store.close());
  const handle = store.load(ordinary);
  const second = store.load(ordinary);
  assert.notEqual(store.history(handle)[0].hash, store.history(second)[0].hash);
  at += 1000;
  const proposal = store.preview(handle, 'review');
  store.preview(handle, 'review');
  at += 1000;
  store.submit(handle, proposal.proposalId);
  store.submit(handle, proposal.proposalId);
  const entries = store.history(handle);
  assert.deepEqual(entries.map(e => e.event), ['loaded', 'previewed', 'filed']);
  entries.forEach((e, i) => {
    assert.equal(e.sequence, i + 1);
    assert.equal(e.previousHash, i === 0 ? null : entries[i - 1].hash);
    assert.match(e.hash, /^[a-f0-9]{64}$/);
    assert.equal(e.at, new Date(at + (i - 2) * 1000).toISOString());
    assert.deepEqual(Object.keys(e).sort(), ['at', 'event', 'hash', 'previousHash', 'sequence']);
  });
  const rejected = store.preview(second, 'review');
  store.deny(second, rejected.proposalId);
  store.deny(second, rejected.proposalId);
  assert.deepEqual(store.history(second).map(e => e.event), ['loaded', 'previewed', 'denied']);
  assert.throws(() => store.history('unknown'));
});

test('a packet saved with a UTF-8 byte order mark loads, previews and files', t => {
  const store = createBankStore()
  t.after(() => store.close())
  const handle = store.load('﻿' + ordinary)
  const { report } = store.view(handle)
  assert.equal(report.ledgerPaise, 16000000)
  assert.equal(report.familyPaise, 16000000)
  const preview = store.preview(handle, report.actions[0].id)
  assert.equal(store.submit(handle, preview.proposalId).applied, true)
})
