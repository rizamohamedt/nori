// Additional fixed, uploadable scenarios. Keep the original scored cohort intact.
// Example: node eval/bank-rehearsal.ts compound > compound.json
import { cases, type Expected } from './bank-cases.ts'
import { examples, period } from './bank-fixtures.ts'
import { checks, fixture as transferFixture } from './transfer-checks/fixtures.ts'

type Fixture = { source: string; expected: Expected }
const aliases = new Map([
  ['ordinary', 'ordinary'], ['decoy', 'decoy'], ['conflict', 'conflict'],
  ['owners', 'competing owner on last day'], ['missing', 'missing flagged ID'],
  ['expired', 'expired relationship'],
])
const challenges = checks.filter(item => !('reject' in item.expected))
export const sampleNames = [...aliases.keys(), 'compound', 'limit', ...challenges.map(item => item.id)]

function compound(): Fixture {
  const packet = examples().conflict
  packet.evidence[0].to = '2026-12-09'
  packet.flaggedIds.push('T9')
  // Other fixtures share the ordinary transfer objects. Keep the change to T3 local.
  const base = structuredClone(cases().find(c => c.name === 'conflict')!.expected!)
  // T4 is withheld entirely. T3 is still counted but has no dated owner.
  const third = base.transfers[2]
  delete third.personId
  delete third.role
  third.ownerIds = []
  third.relationshipIds = []
  third.verdict = 'missing_owner'
  return { source: JSON.stringify(packet, null, 2) + '\n', expected: {
    ...base, ledgerPaise: 12_000_000, familyPaise: 8_000_000, unattributedPaise: 4_000_000,
    partial: true, missingFlags: ['T9'], actions: [
      { id: 'conflicting_duplicate', sources: ['C4', 'C5'] },
      { id: 'missing_flag', sources: ['/flaggedIds/4'] },
      { id: 'missing_owner', sources: ['C3'] },
    ],
  } }
}

function atLimit(): Fixture {
  const packet = examples().ordinary
  const template = packet.credits[0]
  const expected: Expected = {
    ledgerPaise: 1_000_000_000_000, familyPaise: 1_000_000_000_000, unattributedPaise: 0,
    partial: false, transfers: [], exclusions: [], missingFlags: [], unusedEvidenceIds: [],
    actions: [{ id: 'review', sources: ['/caseId'] }],
  }
  packet.credits = []
  packet.flaggedIds = []
  for (let i = 1; i <= 100; i++) {
    const transactionId = 'T' + i
    const rowId = 'C' + i
    packet.credits.push({ ...template, rowId, transactionId, paise: 10_000_000_000 })
    packet.flaggedIds.push(transactionId)
    if (i <= 98) packet.evidence.push({
      type: 'assertion', rowId: 'A' + i, transactionId, ...period, claim: '₹'.repeat(300),
    })
    expected.transfers.push({
      transactionId, creditIds: [rowId], senderId: 'AC1', date: period.from,
      paise: 10_000_000_000, flagged: true, verdict: 'family', personId: 'P1', role: 'parent',
      ownerIds: ['O1'], relationshipIds: ['R1'], assertionIds: i <= 98 ? ['A' + i] : [],
    })
  }
  // Exact UTF-8 boundary, including a final newline, without extra records.
  const json = JSON.stringify(packet)
  return { source: json + ' '.repeat(128 * 1024 - Buffer.byteLength(json) - 1) + '\n', expected }
}

export function rehearsalCase(name: string): Fixture {
  if (name === 'compound') return compound()
  if (name === 'limit') return atLimit()
  const challenge = challenges.find(item => item.id === name)
  if (challenge) return transferFixture(challenge)
  const fixture = cases().find(c => c.name === aliases.get(name))
  if (!fixture?.expected) throw new Error('Unknown sample. Choose ' + sampleNames.join(', '))
  return { source: fixture.source, expected: fixture.expected }
}

if (import.meta.main) process.stdout.write(rehearsalCase(process.argv[2]).source)
