import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { cases, hash, prompt, schema, suite } from './protocol.js'
import { evaluate, project } from './run.js'
import { score } from './score.js'
import { bankConnector } from '../../src/bank/tools.ts'
import { createBankStore } from '../../src/bank/store.ts'

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
test('review inputs, labels and prompt contract match the frozen challenge', () => {
  assert.equal(hash(read('heldout.json')), '487d9fc415a2f83f548491ed9f08aec455c9899b665b40534268e4ef2b298d35')
  assert.equal(suite, '3d41b44b1ebfdc6f67116ee7adeb911fb995ba7770eb504c92c1e065b73cf45c')
  assert.equal(new Set(cases.map(c => c.id)).size, 8)
  for (const c of cases) {
    assert.deepEqual(Object.keys(c), ['id','packet'])
    assert.equal(prompt(c.packet), prompt({...c.packet, expected: 'never sent'}))
    assert.ok(prompt(c.packet).endsWith(JSON.stringify(c.packet)))
  }
})

test('challenge scoring rejects malformed, incomplete and mismatched results', () => {
  const {id, expected} = JSON.parse(read('heldout.json'))[0]
  const good = JSON.stringify(expected)
  assert.equal(score(id, good).pass, true)
  for (const field of schema.required) {
    const partial = {...expected}
    delete partial[field]
    assert.equal(score(id, JSON.stringify(partial)).pass, false)
  }
  for (const bad of ['{"partial":true,' + good.slice(1), JSON.stringify({...expected, extra:1}),
    JSON.stringify({...expected, counted:expected.counted+1}), JSON.stringify({...expected, sources:expected.sources.concat(expected.sources)}),
    good.replace(/"counted":\d+/, token => token + '.00000000000000001')]) {
    assert.equal(score(id, bad).pass, false)
  }
  const records = read('results/nori.jsonl').trim().split('\n')
  const first = JSON.parse(records[1])
  const withFirst = record => [records[0],JSON.stringify(record),...records.slice(2)].join('\n')
  assert.equal(evaluate(withFirst({...first,stop:'length'})).exact, 7)
  assert.throws(() => evaluate(withFirst({...first,promptHash:'other'})))
  assert.throws(() => evaluate(records.slice(1).join('\n')))
  assert.throws(() => evaluate(records.toReversed().join('\n')))
})

test('saved model attempts retain all cases and exact inputs', () => {
  for (const model of ['gpt-6.1-terra','gpt-6.1-sol','qwen3.5','nori','previous']) {
    const result = evaluate(read('results/' + model + '.jsonl'))
    assert.equal(result.total, 8)
    assert.equal(result.exact, model === 'qwen3.5' ? 0 : 8)
  }
})

for (const {id, packet} of cases) {
  test(id + ' desk, bounded model evidence and preview agree on work and priority', t => {
    const store = createBankStore()
    t.after(() => store.close())
    const source = JSON.stringify(packet)
    const output = project(source)
    assert.deepEqual(score(id,JSON.stringify(output)), {pass:true,errors:[]})
    const handle = store.load(source)
    const {call} = bankConnector(store, handle)
    const ledger = call('inspect_case')
    const evidence = call('inspect_evidence')
    assert.ok(Buffer.byteLength(JSON.stringify(evidence)) <= 8192)
    assert.deepEqual(JSON.parse(JSON.stringify(evidence)), evidence)
    const q = evidence.triage
    assert.equal(ledger.ledgerPaise, output.counted)
    assert.equal(ledger.familyPaise, output.family)
    assert.equal(ledger.unattributedPaise, q.otherPaise + q.gapPaise)
    assert.equal(ledger.partial, output.partial)
    assert.equal(q.otherPaise, output.other)
    assert.equal(q.gapPaise, output.gap)
    assert.equal(q.flaggedGapPaise, output.flaggedGap)
    assert.equal(q.largestGap?.senderId ?? null, output.topSender)
    assert.equal(q.largestGap?.paise ?? 0, output.topGap)
    assert.equal(q.unpricedTasks, ledger.exclusions.length + ledger.missingFlags.length)
    assert.equal(evidence.actions[0].id, output.first)
    const preview = call('preview_report',{actionId:output.first})
    assert.deepEqual(preview.action.sources, output.sources)
    assert.equal(store.view(handle).receipt.status,'pending')
    const {reviewText} = call('read_receipt')
    if (output.other) assert.ok(reviewText.includes('Documented other ' + output.other + ' paise'))
    if (output.gap) assert.ok(reviewText.includes('Largest gap ' + output.topSender + ' ' + output.topGap + ' paise'))
  })
}

test('live records match the frozen inputs, tool projections, decisions and four verified exports', async () => {
  const { verifyFiling } = await import('../../src/bank/verify.ts')
  const runs = read('verification/runs.jsonl').trim().split('\n').map(line => JSON.parse(line))
  assert.equal(runs.length, cases.length)
  for (const [i,{id,packet}] of cases.entries()) {
    const r = runs[i]
    const source = JSON.stringify(packet)
    const approved = i % 2 === 0
    assert.equal(r.name,id)
    assert.equal(r.inputDigest,hash(source))
    assert.equal(r.promptHash,hash(prompt(packet)))
    assert.deepEqual(score(id,JSON.stringify(r.answer)),{pass:true,errors:[]})
    assert.equal(r.decision,approved?'allow':'deny')
    assert.equal(r.progress.decision,r.decision)
    assert.equal(r.progress.status,'done')
    assert.equal(r.progress.textMatches,true)
    assert.equal(r.stableReplay,true)
    assert.deepEqual(r.tools,['inspect_case','inspect_evidence','preview_report','submit_case_report','read_receipt'])
    assert.deepEqual(r.events,['loaded','previewed',approved?'filed':'denied'])
    if (approved) {
      const bytes = read('verification/'+id+'-filing.json')
      const verified = verifyFiling(source,bytes,r.exportDigest)
      assert.equal(verified.anchored,true)
      assert.equal(verified.mode,'trueforge')
      assert.equal(r.receipt.proposalId,r.proposalId)
      assert.deepEqual(JSON.parse(bytes).receipt,r.receipt)
      assert.equal(r.progress.verification,'Approved report and receipt match')
    } else {
      assert.deepEqual(r.receipt,{applied:false,status:'denied'})
      assert.equal(r.exportDigest,null)
      assert.equal(r.progress.verification,'Native denial, no filing')
    }
  }
})
