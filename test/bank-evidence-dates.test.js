import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parsePacket} from '../src/bank/parse.ts'
import {review} from '../src/bank/engine.ts'
import {trace} from '../public/bank/app.js'

function sample(name='ordinary') {
  return JSON.parse(readFileSync(new URL('../examples/bank/'+name+'.json',import.meta.url),'utf8'))
}

function inspect(input,id='T4') {
  const packet = parsePacket(JSON.stringify(input))
  const report = review(packet)
  const transfer = report.transfers.find(t=>t.transactionId===id)
  const markup = trace({packet,report},transfer).value
  return {report,transfer,markup}
}

test('a row used by earlier transfers explains a later ownership gap without becoming proof', () => {
  const input = sample()
  input.evidence[0].to = '2026-12-10'
  const {report,transfer,markup} = inspect(input)
  assert.deepEqual(report.unusedEvidenceIds,[])
  assert.equal(report.familyPaise,12000000)
  assert.equal(report.unattributedPaise,4000000)
  assert.deepEqual(transfer.ownerIds,[])
  assert.equal(transfer.verdict,'missing_owner')
  assert.match(markup,/Ownership evidence · AC1/)
  assert.match(markup,/No record covers 2026-12-15/)
  assert.match(markup,/O1 · Coverage ended 2026-12-10/)
  assert.match(markup,/\/evidence\/0\/to/)
  assert.doesNotMatch(markup,/data-impact|R1|data-act=/)
  // Both endpoints still count. Neither should get a gap explanation.
  for (const id of ['T1','T3']) {
    const covered = inspect(input,id)
    assert.equal(covered.transfer.verdict,'family')
    assert.doesNotMatch(covered.markup,/Ownership evidence|Relationship evidence/)
  }
})

test('a relationship gap follows the resolved person and recipient, even across an account handover', () => {
  const input = sample()
  const [owner,link] = input.evidence
  owner.to = '2026-12-10'
  input.evidence.push(
    {...owner,rowId:'O2',personId:'P2',from:'2026-12-11',to:input.to},
    {...link,rowId:'R2',personId:'P2',from:'2026-12-16',to:'2026-12-20'},
    {...link,rowId:'R3',personId:'P2',recipientPersonId:'P8',to:'2026-12-14'}
  )
  const {transfer,markup} = inspect(input)
  assert.equal(transfer.verdict,'missing_relationship')
  assert.deepEqual(transfer.relationshipIds,[])
  assert.match(markup,/Relationship evidence · P2 and P9/)
  assert.match(markup,/R2 · Coverage starts 2026-12-16/)
  assert.match(markup,/\/evidence\/3\/from/)
  assert.doesNotMatch(markup,/R1|R3|O1|data-impact="R2"/)
  assert.match(markup,/data-impact="O2"/)
})

test('a same-name account and an assertion cannot fill in missing ownership history', () => {
  const input = sample('decoy')
  input.evidence.push({type:'assertion',rowId:'A1',senderId:'AC2',claim:'Family',
    from:input.from,to:'2026-12-14'})
  const {markup} = inspect(input)
  assert.match(markup,/Ownership evidence · AC2/)
  assert.match(markup,/This packet contains no matching record/)
  assert.doesNotMatch(markup,/O1|A1|Coverage ended/)
})

test('nearest dates appear first and every additional record keeps its original source pointer', () => {
  const input = sample()
  const [owner] = input.evidence
  owner.to = '2026-12-01'
  input.evidence.push(
    {...owner,rowId:'O2',from:'2026-12-25',to:'2026-12-31'},
    {...owner,rowId:'O3',to:'2026-12-14'},
    {...owner,rowId:'O4',from:'2026-12-16',to:'2026-12-17'},
    {...owner,rowId:'O5',to:'2026-12-14'}
  )
  const {markup} = inspect(input)
  const summaries = Array.from(markup.matchAll(/<summary>(O\d) · Coverage/g),m=>m[1])
  assert.deepEqual(summaries,['O3','O4','O5','O1','O2'])
  assert.match(markup,/More records outside this date · 3/)
  for (const index of [0,2,3,4,5]) assert.ok(markup.includes('/evidence/'+index+'/rowId'))
})

test('a dispute between active owners is not presented as missing dates', () => {
  const input = sample()
  input.evidence.push({...input.evidence[0],rowId:'O2',personId:'P2'},
    {...input.evidence[0],rowId:'Old',to:'2026-12-14'})
  const {transfer,markup} = inspect(input)
  assert.equal(transfer.verdict,'owner_conflict')
  assert.match(markup,/Ownership conflict/)
  assert.doesNotMatch(markup,/Ownership evidence|Relationship evidence|Old/)
})
