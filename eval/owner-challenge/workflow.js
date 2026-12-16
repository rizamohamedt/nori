import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { followUpGroups } from '../../public/bank/app.js'
import { analyze } from '../../src/bank/analysis.ts'
import { review } from '../../src/bank/engine.ts'
import { parsePacket } from '../../src/bank/parse.ts'
import { probe } from '../paired/approvals.js'
import { cases, suite } from './protocol.js'
import { project } from './run.js'

const key = JSON.parse(readFileSync(new URL('answers.json', import.meta.url), 'utf8'))
const relationship = r => ['missing_relationship', 'relationship_conflict'].includes(r.reason)

// Every original account row must survive with its own dates, amount and
// citations. A missing link and a disputed link remain two different jobs.
export function checkGroups(requests, groups, expectedPaise) {
  const remaining = new Set(requests)
  const seen = new Set()
  let paise = 0
  for (const group of groups) {
    assert.ok(group.accounts.length)
    assert.equal(group.paise, group.accounts.reduce((n, r) => n + r.paise, 0))
    if (relationship(group)) {
      assert.ok(group.personId)
      const key = JSON.stringify([group.personId, group.reason])
      assert.ok(!seen.has(key))
      seen.add(key)
      paise += group.paise
    } else assert.equal(group.accounts.length, 1)
    for (const row of group.accounts) {
      assert.ok(remaining.delete(row))
      assert.equal(row.reason, group.reason)
      assert.equal(row.personId, group.personId)
    }
  }
  assert.equal(remaining.size, 0)
  assert.equal(paise, expectedPaise)
  return {
    accountEntries: requests.filter(relationship).length,
    groupedRequests: seen.size,
  }
}

export function measure() {
  assert.equal(key.suite, suite)
  assert.equal(key.answers.length, cases.length)
  const results = cases.map(({ id, packet }, i) => {
    const raw = JSON.stringify(packet)
    const input = parsePacket(raw)
    const { requests } = analyze(input, review(input))
    const original = structuredClone(requests)
    const groups = followUpGroups(requests)
    assert.deepEqual(requests, original)
    const output = project(packet)
    assert.deepEqual({ id, expected: output }, key.answers[i])
    const counts = checkGroups(requests, groups, output.relationshipGap)
    const approved = probe(raw, 'approve')
    const denied = probe(raw, 'deny')
    assert.equal(approved.pass, true, id + ' failed approval or replay')
    assert.equal(denied.pass, true, id + ' failed denial or replay')
    return { id, ...counts, approvedFilings: approved.filings, deniedFilings: denied.filings }
  })
  const total = field => results.reduce((n, r) => n + r[field], 0)
  return {
    results, packets: results.length, accountEntries: total('accountEntries'),
    groupedRequests: total('groupedRequests'),
    fewerRequests: results.filter(r => r.groupedRequests < r.accountEntries).length,
    approvedFilings: total('approvedFilings'), deniedFilings: total('deniedFilings'),
  }
}

if (import.meta.main) {
  const { results, ...summary } = measure()
  console.table(results)
  console.log('Offline cross-account review, scripted approval and denial per packet', summary)
}
