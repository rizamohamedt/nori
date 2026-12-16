import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {analyze} from '../src/bank/analysis.ts'
import {review} from '../src/bank/engine.ts'
import {parsePacket} from '../src/bank/parse.ts'
import {requestsPanel, senderPanel, totals, transferSelection} from '../public/bank/app.js'

const original = readFileSync(new URL('../examples/bank/ordinary.json',import.meta.url),'utf8')

function snapshot(edit) {
  const input = JSON.parse(original)
  edit(input)
  const packet = parsePacket(JSON.stringify(input))
  const report = review(packet)
  return {packet,report,analysis:analyze(packet,report)}
}

test('the gap filter excludes documented other, preserves original indexes and intersects flags and search', () => {
  const {report,analysis} = snapshot(p=>{
    p.evidence[1].role = 'other'
    p.evidence[1].to = '2026-12-09'
    p.credits[3].senderId = 'AC2'
    p.credits[3].paise = 1
    p.flaggedIds = ['T4']
  })
  const markup = totals(report,analysis.triage).value
  assert.match(markup,/Documented other · ₹80,000\.00/)
  assert.match(markup,/Evidence gaps · ₹40,000\.01/)
  assert.match(markup,/Flagged within gaps · ₹0\.01/)
  assert.deepEqual(transferSelection(report,{filter:'gap'}),{indexes:new Set([2,3]),paise:4000001})
  assert.deepEqual(transferSelection(report,{filter:'gap',flagOnly:true}),{indexes:new Set([3]),paise:1})
  assert.equal(transferSelection(report,{filter:'gap',query:'O1'}).paise,4000000)
  assert.equal(transferSelection(report,{filter:'other'}).paise,8000000)
  assert.equal(transferSelection(report,{filter:'remainder'}).paise,12000001)
})

test('sender drilldowns rank gaps separately from total volume and cite only the affected credits', () => {
  const data = snapshot(p=>{
    p.credits[2].senderId = 'AC2'
    p.credits[3].senderId = 'AC3'
    p.credits[3].paise++
    p.credits.push({...p.credits[3],rowId:'C5'})
    p.flaggedIds = ['T3']
  })
  const markup = senderPanel(data).value
  const gaps = markup.split('<h3>All counted senders</h3>')[0]
  assert.match(gaps,/AC3 · ₹40,000\.01[\s\S]*T4[\s\S]*data-source="C4"[\s\S]*data-source="C5"/)
  assert.match(gaps,/AC3[\s\S]*AC2 · ₹40,000\.00[\s\S]*T3[\s\S]*data-source="C3"/)
  assert.doesNotMatch(gaps,/data-source="C[12]"/)
  assert.match(markup,/AC1 · ₹80,000\.00/)
})

test('ranked gap details show only the relevant owners, dates, next steps and source rows', () => {
  const data = snapshot(p=>{
    p.evidence[1].role = 'other'
    p.evidence[1].to = '2026-12-05'
    p.evidence[0].to = '2026-12-10'
  })
  const panel = senderPanel(data).value.split('<h3>All counted senders</h3>')[0]
  assert.match(panel,/Owner missing · ₹40,000\.00[\s\S]*2026-12-15[\s\S]*Request proof[\s\S]*data-source="C4"/)
  assert.match(panel,/Relationship missing · ₹40,000\.00[\s\S]*P1 · 2026-12-10[\s\S]*Request dated evidence[\s\S]*data-source="O1"/)
  assert.doesNotMatch(panel,/data-source="(C1|C2|R1)"|Documented other/)
})

test('documented other still has a review action without creating an evidence gap', () => {
  const data = snapshot(p=>{p.evidence[1].role = 'other'})
  assert.equal(transferSelection(data.report,{filter:'gap'}).indexes.size,0)
  assert.doesNotMatch(senderPanel(data).value,/Evidence gaps by sender/)
  assert.match(requestsPanel(data).value,/Documented other relationship/)
  assert.match(requestsPanel(data).value,/data-source="R1"/)
})

test('the checklist prioritizes withheld and absent IDs ahead of priced work and isolates scope rows', () => {
  const data = snapshot(p=>{
    p.credits[2].senderId = 'AC2'
    p.credits.push({...p.credits[3],rowId:'C5',paise:4000001},
      {...p.credits[0],rowId:'C6',recipientId:'AC8'},
      {...p.credits[1],rowId:'C7',date:'2026-12-16'})
    p.flaggedIds = ['T9','T4','T3','T1']
  })
  const markup = requestsPanel(data).value
  assert.match(markup,/First priority[\s\S]*T4 · Conflicting duplicates · withheld[\s\S]*data-source="C5"/)
  assert.match(markup,/T9 · Missing flagged ID[\s\S]*data-source="\/flaggedIds\/0"[\s\S]*AC2 · ₹40,000\.00/)
  assert.match(markup,/T1 · Different recipient[\s\S]*data-source="C6"/)
  assert.match(markup,/T2 · Outside period[\s\S]*data-source="C7"/)
  assert.doesNotMatch(markup,/data-source="C[12]"/)
  assert.equal(markup.match(/₹/g).length,1)
  assert.match(totals(data.report,data.analysis.triage).value,/Counted credits · Partial/)
})

test('unpriced work remains visible with no counted transfers or sender ranking', () => {
  const data = snapshot(p=>{
    p.credits = []
    p.flaggedIds = ['T9','T1']
  })
  const tasks = requestsPanel(data).value
  assert.match(tasks,/T1 · Missing flagged ID[\s\S]*data-source="\/flaggedIds\/1"/)
  assert.match(tasks,/T9 · Missing flagged ID[\s\S]*data-source="\/flaggedIds\/0"/)
  assert.doesNotMatch(tasks,/₹/)
  assert.doesNotMatch(totals(data.report,data.analysis.triage).value,/Partial|Evidence gaps/)
  assert.match(senderPanel(data).value,/No sender accounts/)
})

test('older snapshots retain totals, sender analysis and the original action references', () => {
  const data = snapshot(p=>p.flaggedIds.push('MISSING'))
  delete data.analysis.triage
  assert.doesNotMatch(totals(data.report).value,/Evidence gaps|NaN|Partial/)
  assert.match(senderPanel(data).value,/AC1 · ₹1,60,000\.00/)
  assert.match(requestsPanel(data).value,/data-source="\/flaggedIds\/4"/)
})
