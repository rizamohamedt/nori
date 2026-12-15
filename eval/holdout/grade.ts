// Independent holdout grader. Expected values come only from the frozen JSON
// keys. The parser and reviewer are the subjects under test, never the oracle.
import { readFileSync, readdirSync } from 'node:fs'
import { isDeepStrictEqual, parseArgs } from 'node:util'
import { parsePacket } from '../../src/bank/parse.ts'
import { review } from '../../src/bank/engine.ts'

export type Key = {
  case: string; label: string; packet: string; valid: boolean
  ledgerPaise?: number; familyPaise?: number; unattributedPaise?: number; partial?: boolean
  transfers?: KeyTransfer[]
  exclusions?: { transactionId: string; reason: string; creditIds: string[] }[]
  missingFlags?: string[]; unusedEvidenceIds?: string[]
  actions?: { id: string; sources: string[] }[]
  previewStatus?: 'documented' | 'unresolved'
  pointers?: Record<string, string>
  rejectPointer?: string; amountToken?: string; variants?: string[]
}
type KeyTransfer = {
  transactionId: string; date: string; senderId: string; paise: number; flagged: boolean
  verdict: string; personId: string | null; role: string | null
  creditIds: string[]; ownerIds: string[]; relationshipIds: string[]; assertionIds: string[]
}
// Anything shaped like a review report: the reviewer's output or B's transcription.
export type Answer = {
  ledgerPaise: number; familyPaise: number; unattributedPaise: number; partial: boolean
  transfers: (Omit<KeyTransfer, 'personId' | 'role'> & { personId?: string | null; role?: string | null })[]
  exclusions: { transactionId: string; reason: string; creditIds: string[] }[]
  missingFlags: string[]; unusedEvidenceIds: string[]
  actions: { id: string; sources: string[] }[]
  previewStatus?: string
}

const folder = new URL('./', import.meta.url)
export const read = (path: string | URL) => readFileSync(new URL(path, folder), 'utf8')

export function keys(dir = 'keys/'): Key[] {
  const base = new URL(dir.endsWith('/') ? dir : dir + '/', folder)
  return readdirSync(base).filter(f => f.endsWith('.json')).sort()
    .map(f => JSON.parse(read(new URL(f, base))) as Key)
}

function sort(ids: string[]) {
  if (!Array.isArray(ids)) throw new TypeError('Expected an array of IDs.')
  return [...ids].sort()
}
const str = (v: unknown) => JSON.stringify(v)

// Every citation is bound to its transaction and link kind, so a real ID cited
// on the wrong transfer counts as both missing and extra.
export function citations(a: Pick<Answer, 'transfers' | 'exclusions' | 'unusedEvidenceIds' | 'actions'>) {
  const out: string[] = []
  for (const t of a.transfers) {
    for (const kind of ['creditIds', 'ownerIds', 'relationshipIds', 'assertionIds'] as const) {
      if (!Array.isArray(t[kind])) throw new TypeError('Expected an array of ' + kind + '.')
      for (const id of t[kind]) out.push(str([t.transactionId, kind, id]))
    }
  }
  for (const x of a.exclusions) for (const id of x.creditIds) out.push(str([x.transactionId, x.reason, id]))
  for (const id of a.unusedEvidenceIds) out.push(str(['unused', id]))
  for (const act of a.actions) for (const s of act.sources) out.push(str(['action', act.id, s]))
  return out
}

export type Grade = {
  case: string; exact: boolean; paiseError: number; unsupported: number
  missingCitations: string[]; extraCitations: string[]; errors: string[]
}

export function grade(key: Key, got: Answer): Grade {
  const errors: string[] = []
  const check = (label: string, want: unknown, have: unknown) => {
    if (!isDeepStrictEqual(want, have)) errors.push(label + ': expected ' + str(want) + ', got ' + str(have))
  }
  let paiseError = 0
  for (const f of ['ledgerPaise', 'familyPaise', 'unattributedPaise'] as const) {
    check(f, key[f], got[f])
    paiseError += Math.abs(Number(key[f]) - Number(got[f]))
  }
  check('partial', key.partial, got.partial)
  if (Object.hasOwn(got, 'previewStatus')) check('previewStatus', key.previewStatus, got.previewStatus)
  const facts = (t: Answer['transfers'][number]) => [t.transactionId, t.date, t.senderId, t.paise, t.flagged,
    t.verdict, t.personId ?? null, t.role ?? null]
  check('transfers', key.transfers!.map(facts), got.transfers.map(facts))
  check('exclusions', key.exclusions!.map(x => [x.transactionId, x.reason, sort(x.creditIds)]),
    got.exclusions.map(x => [x.transactionId, x.reason, sort(x.creditIds)]))
  check('missing flags', key.missingFlags, got.missingFlags)
  check('unused evidence', key.unusedEvidenceIds, sort(got.unusedEvidenceIds))
  check('actions in priority order', key.actions!.map(a => [a.id, sort(a.sources)]),
    got.actions.map(a => [a.id, sort(a.sources)]))

  // Consume each expected citation once. A repeat on the same link is extra.
  const remaining = new Map<string, number>()
  for (const c of citations(key as Answer)) remaining.set(c, (remaining.get(c) ?? 0) + 1)
  const extraCitations: string[] = []
  for (const c of citations(got)) {
    const count = remaining.get(c) ?? 0
    if (count === 0) extraCitations.push(c)
    else remaining.set(c, count - 1)
  }
  const missingCitations = [...remaining].flatMap(([c, count]) => Array<string>(count).fill(c))
  if (missingCitations.length) errors.push('missing citations: ' + missingCitations.join(' '))
  if (extraCitations.length) errors.push('extra citations: ' + extraCitations.join(' '))

  // An attribution is unsupported if the answer names a person, role or family
  // verdict that the key does not.
  let unsupported = 0
  for (const t of got.transfers) {
    const k = key.transfers!.find(x => x.transactionId === t.transactionId)
    if ((t.personId && t.personId !== k?.personId) || (t.role && t.role !== k?.role)
      || (t.verdict === 'family' && k?.verdict !== 'family')) unsupported++
  }
  return { case: key.case, exact: errors.length === 0, paiseError, unsupported, missingCitations, extraCitations, errors }
}

export function rejects(source: string) {
  try {
    parsePacket(source)
    return null
  } catch (error) {
    return error instanceof TypeError ? error.message : 'Non-TypeError: ' + String(error)
  }
}

export function summarize(title: string, grades: Grade[], attempts: number) {
  const sum = (f: (g: Grade) => number) => grades.reduce((n, g) => n + f(g), 0)
  const lines = [
    title,
    ...grades.map(g => (g.exact ? 'PASS ' : 'FAIL ') + g.case + (g.errors.length ? '\n  ' + g.errors.join('\n  ') : '')),
    'Exact passes ' + grades.filter(g => g.exact).length + '/' + attempts,
    'Absolute paise error ' + sum(g => g.paiseError) + ' · unsupported links ' + sum(g => g.unsupported) +
      ' · missing citations ' + sum(g => g.missingCitations.length) + ' · extra citations ' + sum(g => g.extraCitations.length),
  ]
  return lines.join('\n')
}

// Invalid intake cases have no reviewer answer. Every valid key requires exactly one.
export function gradeResults(all: Key[], source: string): Grade[] {
  const valid = all.filter(k => k.valid)
  const answers = JSON.parse(source) as Record<string, Answer>
  // Ignore indentation and string escaping. Repeated fields disappear on
  // parsing, as do fractional paise that would round to a matching integer.
  const structure = (text: string) => text.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/\s+/g, '')
  if (structure(source) !== structure(str(answers))) {
    throw new TypeError('Use unique result fields and integer paise.')
  }
  if (!answers || typeof answers !== 'object' || Array.isArray(answers) || !valid.length) {
    throw new TypeError('Expected a results object and at least one valid case.')
  }
  const expected = sort(valid.map(k => k.case))
  if (!isDeepStrictEqual(expected, Object.keys(answers).sort())) {
    throw new TypeError('Expected exactly one answer per valid case: ' + expected.join(', '))
  }
  return valid.map(k => grade(k, answers[k.case]))
}

function run() {
  const { values } = parseArgs({ options: {
    results: { type: 'string' }, keys: { type: 'string' }, 'with-blind': { type: 'boolean' },
  } })
  if (values.keys !== undefined && (!values.keys || !values.results || values['with-blind'])) {
    throw new TypeError('Use --keys with --results and without --with-blind.')
  }
  const all = [...keys(values.keys), ...(values['with-blind'] ? keys('blind/keys/') : [])]
  if (values.results !== undefined) {
    const graded = gradeResults(all, readFileSync(values.results, 'utf8'))
    console.log(summarize('Graded results file', graded, graded.length))
    if (graded.some(g => !g.exact || g.paiseError || g.unsupported)) process.exitCode = 1
  } else {
    const grades: Grade[] = []
    let ok = true
    for (const key of all) {
      const source = read(key.packet.startsWith('packets/') && key.label !== 'holdout' ? 'blind/' + key.packet : key.packet)
      if (!key.valid) {
        const message = rejects(source)
        const pass = message !== null && message.startsWith(key.rejectPointer + ':')
        console.log((pass ? 'PASS ' : 'FAIL ') + key.case + ' rejected at intake: ' + message)
        ok &&= pass
        continue
      }
      grades.push(grade(key, review(parsePacket(source))))
    }
    console.log(summarize('Bank holdout · parser and reviewer against frozen hand keys', grades, grades.length))
    if (!ok || !grades.length || grades.some(g => !g.exact)) process.exitCode = 1
  }
}

if (import.meta.main) {
  try { run() }
  catch (error) {
    console.error(error instanceof TypeError ? error.message : 'Could not load holdout keys or results.')
    process.exitCode = 1
  }
}
