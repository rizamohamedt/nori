import assert from 'node:assert/strict'
import { test } from 'node:test'
import { followUpGroups, requestsPanel } from '../../public/bank/app.js'
import { analyze } from '../../src/bank/analysis.ts'
import { review } from '../../src/bank/engine.ts'
import { cases } from './protocol.js'
import { checkGroups, measure } from './workflow.js'

test('the same ten packets retain all 19 answers and both replayed register decisions', () => {
  const { results, ...totals } = measure()
  assert.deepEqual(totals, { packets: 10, accountEntries: 29, groupedRequests: 20,
    fewerRequests: 6, approvedFilings: 10, deniedFilings: 0 })
  assert.deepEqual(results.map(r => [r.accountEntries, r.groupedRequests]),
    [[3,2], [3,2], [3,2], [3,2], [4,4], [4,3], [2,2], [0,0], [0,0], [7,3]])
})

test('X01 combines two account requests but preserves every date, amount and clickable source', () => {
  const { packet } = cases[0]
  const report = review(packet)
  const analysis = analyze(packet, report)
  const markup = requestsPanel({ report, analysis }).value
  assert.match(markup, /3 account entries grouped into 2 requests/)
  const body = markup.split('<summary>Pa900c · ₹75,15,966.14 across 2 accounts<\/summary>')[1].split('</details>')[0]
  const rows = analysis.requests.filter(r => r.reason === 'missing_relationship' && r.personId === 'Pa900c')
  assert.equal(rows.length, 2)
  for (const row of rows) {
    assert.ok(body.includes(row.senderId))
    assert.ok(body.includes(row.dates.join(', ')))
    for (const id of row.sources) assert.ok(body.includes('data-source="' + id + '"'))
  }
  assert.doesNotMatch(body, /P19cf9|A17a35|C8ec66/)
})

test('one person can need two kinds of evidence and a missing owner never inherits either request', () => {
  const requests = ['missing_relationship', 'relationship_conflict', 'missing_owner', 'missing_owner']
    .map((reason, index) => ({ reason, personId: index < 2 ? 'P1' : undefined, paise: 100, senderId: 'S' + index }))
  const groups = followUpGroups(requests)
  assert.equal(groups.length, 4)
  assert.deepEqual(checkGroups(requests, groups, 200), { accountEntries: 2, groupedRequests: 2 })
  assert.throws(() => checkGroups(requests, groups.slice(0, 3), 200))
  assert.throws(() => checkGroups(requests, [...groups, groups[2]], 200))
  assert.throws(() => checkGroups(requests, groups, 201))
  assert.throws(() => checkGroups(requests, [{...groups[0], paise: 200, accounts: requests.slice(0,2)}, ...groups.slice(2)], 200))
})
