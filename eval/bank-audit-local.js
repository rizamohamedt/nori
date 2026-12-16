import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { review } from '../src/bank/engine.ts'
import { parsePacket } from '../src/bank/parse.ts'
import { sha } from '../src/bank/store.ts'
import { instruction } from '../src/bank/tools.ts'
import { replayFiling } from '../src/bank/verify.ts'
import { gradeLive } from './bank-live-grade.ts'
import { summarize } from './bank-live.ts'
import { rehearsalCase, sampleNames } from './bank-rehearsal.ts'

const root = new URL('../docs/benchmarks/local-18/', import.meta.url)
const read = path => readFileSync(new URL(path, root), 'utf8')
const lines = path => read(path).trimEnd().split('\n')
export const attempts = () => lines('attempts.jsonl').map(line => JSON.parse(line))
const plan = lines('plan.txt')
const tools = ['inspect_case', 'inspect_evidence', 'preview_report', 'submit_case_report', 'read_receipt']

// Recheck the recorded measurements against the public inputs, saved approval
// exports and original keys. The session observations themselves are project
// records. A local replay cannot authenticate how a native decision was made.
export function audit(rows = attempts()) {
  assert.equal(rows.length, 18)
  assert.deepEqual(rows.map(row => row.name + '=' + row.decision), plan)
  assert.equal(new Set(rows.map(r => r.inputDigest)).size, rows.length)
  assert.equal(new Set(rows.map(r => r.preview.proposalId)).size, rows.length)
  const approved = rows.filter(r => r.decision === 'allow')
  assert.equal(new Set(approved.map(r => r.receipt.receiptId)).size, approved.length)
  assert.deepEqual(readdirSync(new URL('filings/', root)).filter(f => f.endsWith('.json')).sort(),
    approved.map(r => r.name + '.json').sort())
  const scores = rows.map(row => {
    const { name, decision, preview, receipt, progress, events } = row
    assert.ok(sampleNames.includes(name))
    assert.ok(['allow', 'deny'].includes(decision))
    const { source } = rehearsalCase(name)
    const packet = parsePacket(source)
    const digest = sha(source)
    assert.equal(digest, row.inputDigest)
    assert.equal(row.bytes, Buffer.byteLength(source))
    assert.equal(row.voted, true)
    assert.equal(row.stableReplay, true)
    assert.deepEqual(row.tools, tools)
    assert.equal(progress.toolCalls, row.tools.length)
    const report = review(packet)
    if (decision === 'allow') {
      const file = read('filings/' + name + '.json')
      const replay = replayFiling(source, file, row.exportDigest)
      assert.ok(replay.summary.anchored && replay.summary.mode === 'trueforge')
      assert.deepEqual(replay.receipt, receipt)
      assert.deepEqual(replay.content.report, report)
    } else {
      assert.equal(row.exportDigest, null)
      assert.deepEqual(receipt, { applied: false, status: 'denied' })
    }
    const grade = gradeLive(name, decision, {
      live: true, instruction, packet, report, digest, preview, receipt, progress,
      history: events.map(event => ({ event })),
    })
    assert.deepEqual(row.totalsPaise, [report.ledgerPaise, report.familyPaise, report.unattributedPaise])
    assert.equal(row.partial, report.partial)
    for (const [key, value] of Object.entries(grade)) assert.deepEqual(row[key], value, name + ' ' + key)
    assert.ok(grade.pass, name)
    for (const field of ['processingSeconds', 'timeToApprovalSeconds', 'reviewSeconds', 'inputTokens', 'outputTokens']) {
      assert.ok(Number.isFinite(progress[field]) && progress[field] >= 0, name + ' ' + field)
    }
    return { ...grade, timing: progress }
  })
  const { repeats, ...summary } = summarize(scores)
  const sum = key => rows.reduce((n, row) => n + row[key], 0)
  return { ...summary, verifiedExports: approved.length, cited: sum('cited'), expected: sum('expected'),
    extra: sum('extra'), moneyErrorPaise: sum('moneyErrorPaise'), unsupported: sum('unsupported') }
}

if (import.meta.main) console.log(JSON.stringify(audit(), null, 2))
