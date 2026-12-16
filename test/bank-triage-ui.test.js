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

test('relationship drilldowns group accounts by the owner at booking and cite only that person’s gaps', () => {
  const data = snapshot(p=>{
    const [owner,link] = p.evidence
    owner.to = '2026-12-09'
    p.evidence.push({...owner,rowId:'O2',senderId:'AC2'},
      {...owner,rowId:'O3',personId:'P2',from:'2026-12-10',to:'2026-12-10'},
      {...link,rowId:'R2',role:'other'})
    p.credits[1].senderId = 'AC2'
    p.credits[1].paise++
    p.credits.push({...p.credits[1],rowId:'C5'})
    p.flaggedIds = ['T2','T4']
  })
  const markup = senderPanel(data).value
  assert.match(markup,/Evidence gaps by sender · ₹1,60,000\.01/)
  assert.match(markup,/Ownership gaps · ₹40,000\.00/)
  const people = markup.split('<h3>Relationship gaps by person · ')[1].split('</section>')[0]
  assert.match(people,/^₹1,20,000\.01[\s\S]*2 people/)
  assert.match(people,/already include these transfers/)
  const rows = people.split('<details>').slice(1)
  assert.equal(rows.length,2)
  assert.match(rows[0],/<summary>P1 · ₹80,000\.01 · Flagged ₹40,000\.01<\/summary>/)
  assert.match(rows[0],/Sender accounts · AC1, AC2[\s\S]*Transfers · T1, T2/)
  assert.match(rows[1],/<summary>P2 · ₹40,000\.00 · Flagged ₹0\.00<\/summary>/)
  assert.match(rows[1],/Sender accounts · AC1<\/small>[\s\S]*Transfers · T3<\/small>/)
  const citations = row=>[...row.matchAll(/data-source="([^"]+)"/g)].map(match=>match[1]).sort()
  assert.deepEqual(citations(rows[0]),['C1','C2','C5','O1','O2','R1','R2'])
  assert.deepEqual(citations(rows[1]),['C3','O3'])
})

test('ownership gaps alone stay unassigned and older sender rankings still render', () => {
  const data = snapshot(p=>{p.evidence = []})
  const markup = senderPanel(data).value
  assert.match(markup,/Ownership gaps · ₹1,60,000\.00/)
  assert.doesNotMatch(markup,/Relationship gaps by person/)
  delete data.analysis.triage.people
  delete data.analysis.triage.ownerGapPaise
  delete data.analysis.triage.relationshipGapPaise
  const older = senderPanel(data).value
  assert.match(older,/Evidence gaps by sender · ₹1,60,000\.00/)
  assert.doesNotMatch(older,/Ownership gaps|Relationship gaps by person|NaN|undefined/)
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
