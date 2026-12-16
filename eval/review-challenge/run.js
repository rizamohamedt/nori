import { readFileSync } from 'node:fs'
import { cases, hash, prompt, suite } from './protocol.js'
import { parsePacket } from '../../src/bank/parse.ts'
import { review } from '../../src/bank/engine.ts'
import { analyze } from '../../src/bank/analysis.ts'
import { reconcile } from '../../src/bank/reconcile.ts'
import { score } from './score.js'

// The desk's actual analysis, projected into the same contract as the models.
// Do not reconstruct lost classifications from expected answers.
export function project(source) {
  const packet = parsePacket(source)
  const report = review(packet)
  reconcile(packet, report)
  const { triage } = analyze(packet, report)
  const top = triage.senders[0]
  return {
    counted: report.ledgerPaise, family: report.familyPaise, other: triage.otherPaise,
    gap: triage.gapPaise, flaggedGap: triage.flaggedGapPaise, partial: report.partial,
    first: report.actions[0].id, sources: report.actions[0].sources,
    topSender: top?.senderId ?? null, topGap: top?.gapPaise ?? 0,
    unpriced: [...new Set(triage.unpriced.map(t => t.transactionId))],
  }
}

export function evaluate(text) {
  const [meta, ...rows] = text.trim().split('\n').map(line => JSON.parse(line))
  if (meta.suite !== suite || rows.length !== cases.length) throw Error('Wrong task or incomplete run')
  const results = cases.map(({id,packet}, i) => {
    const row = rows[i]
    if (row.id !== id || row.promptHash !== hash(prompt(packet))) throw Error('Mismatched input for ' + id)
    const incomplete = row.error || (row.stop !== undefined && row.stop !== 'stop')
    return { id, ...score(id, incomplete ? null : row.output) }
  })
  return { model: meta.model, exact: results.filter(r => r.pass).length, total: results.length,
    missed: results.filter(r => !r.pass).map(({id,errors}) => ({id,errors})) }
}

if (import.meta.main) {
  const files = process.argv.slice(2)
  if (files.length) {
    for (const path of files) console.log(JSON.stringify(evaluate(readFileSync(path,'utf8'))))
  } else {
    const meta = { runner: 'offline', model: 'Nori desk', suite, node: process.version }
    console.log(JSON.stringify(meta))
    for (const {id,packet} of cases) {
      const source = JSON.stringify(packet)
      const promptHash = hash(prompt(packet))
      const start = performance.now()
      const output = JSON.stringify(project(source))
      console.log(JSON.stringify({id, promptHash, ms: performance.now() - start, output}))
    }
  }
}
