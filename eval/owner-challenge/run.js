import { readFileSync } from 'node:fs'
import { parsePacket } from '../../src/bank/parse.ts'
import { review } from '../../src/bank/engine.ts'
import { reconcile } from '../../src/bank/reconcile.ts'
import { analyze } from '../../src/bank/analysis.ts'
import { gradeOutput } from '../review-challenge/score.js'
import { cases, groups, hash, prompt, schema, suite } from './protocol.js'

// Project only the fields produced by Nori's ordinary bank review and analysis.
export function project(packet) {
  const input = parsePacket(JSON.stringify(packet))
  const report = review(input)
  reconcile(input, report)
  const { triage: q } = analyze(input, report)
  const sender = q.senders[0], person = q.people[0]
  return {
    counted: report.ledgerPaise, family: report.familyPaise, other: q.otherPaise,
    gap: q.gapPaise, flaggedGap: q.flaggedGapPaise, partial: report.partial,
    first: report.actions[0].id, sources: [...report.actions[0].sources].sort(),
    topSender: sender?.senderId ?? null, topGap: sender?.gapPaise ?? 0,
    unpriced: [...new Set(q.unpriced.map(t => t.transactionId))].sort(),
    ownerGap: q.ownerGapPaise, relationshipGap: q.relationshipGapPaise, topPerson: person?.personId ?? null,
    personGap: person?.gapPaise ?? 0, personFlaggedGap: person?.flaggedGapPaise ?? 0,
    personAccounts: person?.senderIds ?? [], personTransfers: person?.transactionIds ?? [],
    personSources: person?.sources ?? [],
  }
}

export function evaluate(text) {
  const key = JSON.parse(readFileSync(new URL('./answers.json', import.meta.url), 'utf8'))
  const [meta, ...rows] = text.trim().split('\n').map(line => JSON.parse(line))
  if (meta.suite !== suite || key.suite !== suite || rows.length !== cases.length ||
      key.answers.length !== cases.length) throw Error('Wrong suite or case count')
  const results = cases.map(({ id, packet }, i) => {
    const r = rows[i], answer = key.answers[i]
    if (r.id !== id || r.promptHash !== hash(prompt(packet)) || answer.id !== id) throw Error('Mismatched case ' + id)
    const bad = r.error || (r.stop !== undefined && r.stop !== 'stop')
    const { errors } = gradeOutput(schema, answer.expected, bad ? null : r.output)
    return { id, errors }
  })
  const passed = fields => results.filter(r => !r.errors.some(e => e === 'invalid' || fields.includes(e))).length
  return { model: meta.model, total: results.length, exact: passed(schema.required),
    original: passed(groups.original), owner: passed(groups.owner),
    invalid: results.filter(r => r.errors.includes('invalid')).length,
    missed: results.filter(r => r.errors.length) }
}

if (import.meta.main) {
  const files = process.argv.slice(2)
  if (files.length) {
    for (const file of files) console.log(JSON.stringify(evaluate(readFileSync(file, 'utf8'))))
  } else {
    console.log(JSON.stringify({ runner: 'offline', model: 'Nori', suite, node: process.version }))
    for (const { id, packet } of cases) {
      const promptHash = hash(prompt(packet))
      const start = performance.now()
      const output = JSON.stringify(project(packet))
      console.log(JSON.stringify({ id, promptHash, ms: performance.now() - start, output }))
    }
  }
}
