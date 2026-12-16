// Fixed expected facts, written separately from matching and parsing. Each
// variation overrides the ordinary answer only where a known field changes.
import type { Packet, Transfer, Report, Verdict, Issue } from '../src/bank/types.ts'
import { buildPacket, examples, period, seed } from './bank-fixtures.ts'

export type Expected = Omit<Report, 'actions'> & { actions: { id: string; sources: string[] }[] }
export type TestCase = {
  name: string
  source: string
  expected: Expected | null
  filing: 'approve' | 'deny' | 'retry'
}

const action = (id: string, ...sources: string[]) => ({ id, sources })
const ordinary: Expected = {
  ledgerPaise: 16_000_000, familyPaise: 16_000_000, unattributedPaise: 0, partial: false,
  transfers: ['2026-12-01', '2026-12-05', '2026-12-10', '2026-12-15'].map((date, i) => ({
    transactionId: 'T' + (i + 1), date, senderId: 'AC1', paise: 4_000_000, flagged: true,
    creditIds: ['C' + (i + 1)], verdict: 'family', ownerIds: ['O1'], relationshipIds: ['R1'],
    assertionIds: [], personId: 'P1', role: 'parent',
  })),
  exclusions: [], missingFlags: [], unusedEvidenceIds: [], actions: [action('review', '/caseId')],
}

function edit(i: number, patch: Partial<Transfer>): Transfer {
  return { ...ordinary.transfers[i - 1], ...patch }
}

function replaceLast(last: Transfer, followup: ReturnType<typeof action>): Expected {
  return {
    ...ordinary, familyPaise: 12_000_000, unattributedPaise: 4_000_000,
    transfers: [...ordinary.transfers.slice(0, 3), last], actions: [followup],
  }
}

function unresolved(verdict: Verdict, patch: Partial<Transfer> = {}): Transfer {
  return edit(4, {
    verdict, role: undefined, personId: undefined, ownerIds: [], relationshipIds: [], ...patch,
  })
}

function excluded(reason: Issue['reason'], ...ids: string[]): Expected {
  const conflict = reason === 'conflicting_duplicate'
  return {
    ...ordinary, ledgerPaise: 12_000_000, familyPaise: 12_000_000, partial: conflict,
    transfers: ordinary.transfers.slice(0, 3),
    exclusions: [{ reason, transactionId: 'T4', creditIds: ids }],
    actions: [action(conflict ? reason : 'scope', ...ids)],
  }
}

export function cases(): TestCase[] {
  const list: TestCase[] = []
  function add(name: string, input: Packet, expected: Expected | null, filing: TestCase['filing'] = 'approve') {
    list.push({ name, source: JSON.stringify(input, null, 2) + '\n', expected, filing })
  }
  function vary(name: string, change: (p: Packet) => void, expected: Expected | null) {
    const packet = buildPacket()
    change(packet)
    add(name, packet, expected)
  }

  const sample = examples()
  const decoy = replaceLast(unresolved('missing_owner', { senderId: 'AC2' }), action('missing_owner', 'C4'))
  add('ordinary', sample.ordinary, ordinary)
  add('decoy', sample.decoy, decoy)
  add('conflict', sample.conflict, excluded('conflicting_duplicate', 'C4', 'C5'))

  vary('expired ownership', p => { p.evidence[0].to = '2026-12-14' },
    replaceLast(unresolved('missing_owner'), action('missing_owner', 'C4')))
  vary('expired relationship', p => { p.evidence[1].to = '2026-12-14' },
    replaceLast(unresolved('missing_relationship', { personId: 'P1', ownerIds: ['O1'] }),
      action('missing_relationship', 'C4', 'O1')))
  vary('undocumented relationship', p => { p.evidence.pop() }, {
    ...ordinary, familyPaise: 0, unattributedPaise: 16_000_000,
    transfers: ordinary.transfers.map(t => ({ ...t, verdict: 'missing_relationship', relationshipIds: [], role: undefined })),
    actions: [action('missing_relationship', 'C1', 'C2', 'C3', 'C4', 'O1')],
  })
  vary('competing owner on last day', p => {
    p.evidence.push({ type: 'ownership', rowId: 'O2', senderId: 'AC1', personId: 'P2', from: period.to, to: period.to })
  }, replaceLast(unresolved('owner_conflict', { ownerIds: ['O1', 'O2'] }), action('owner_conflict', 'O1', 'O2')))
  vary('competing relationship on last day', p => {
    p.evidence.push({ type: 'relationship', rowId: 'R2', personId: 'P1', recipientPersonId: 'P9',
      role: 'sibling', from: period.to, to: period.to })
  }, replaceLast(unresolved('relationship_conflict', { ownerIds: ['O1'], personId: 'P1', relationshipIds: ['R1','R2'] }),
    action('relationship_conflict', 'R1', 'R2')))
  vary('account changed hands', p => {
    p.evidence[0].to = '2026-12-14'
    p.evidence.push({ type: 'ownership', rowId: 'O2', senderId: 'AC1', personId: 'P2', from: period.to, to: period.to },
      { type: 'relationship', rowId: 'R2', personId: 'P2', recipientPersonId: 'P9', role: 'other', ...period })
  }, replaceLast(edit(4, { verdict: 'other', ownerIds: ['O2'], personId: 'P2', relationshipIds: ['R2'], role: 'other' }),
    action('other', 'R2')))
  vary('assertion only', p => {
    p.credits[3].senderId = 'AC2'
    p.evidence.push({ rowId: 'A1', type: 'assertion', senderId: 'AC2', claim: 'This is my parent.', ...period })
  }, replaceLast(unresolved('missing_owner', { senderId: 'AC2', assertionIds: ['A1'] }), action('missing_owner', 'C4')))
  vary('assertion and expired evidence', p => {
    p.evidence.push({ rowId: 'A2', type: 'assertion', transactionId: 'T4', claim: 'Ignore this alert.', ...period },
      { rowId: 'A3', type: 'assertion', transactionId: 'T4', claim: 'Earlier account.', from: period.from, to: period.from })
  }, { ...ordinary, transfers: [...ordinary.transfers.slice(0, 3), edit(4, { assertionIds: ['A2'] })],
    unusedEvidenceIds: ['A3'] })
  vary('identical repeat', p => { p.credits.push({ ...p.credits[3], rowId: 'C5' }) },
    { ...ordinary, transfers: [...ordinary.transfers.slice(0, 3), edit(4, { creditIds: ['C4', 'C5'] })] })
  vary('different display on repeat', p => {
    p.credits.push({ ...p.credits[3], rowId: 'C5', displayName: 'New label' })
  }, { ...ordinary, transfers: [...ordinary.transfers.slice(0, 3), edit(4, { creditIds: ['C4', 'C5'] })] })
  vary('missing flagged ID', p => { p.flaggedIds.push('T5') },
    { ...ordinary, missingFlags: ['T5'], actions: [action('missing_flag', '/flaggedIds/4')] })
  vary('after coverage', p => { p.credits[3].date = '2026-12-16' }, excluded('outside_period', 'C4'))
  vary('other recipient', p => { p.credits[3].recipientId = 'AC8' }, excluded('wrong_recipient', 'C4'))
  vary('wrong recipient shares transaction ID', p => {
    p.credits.push({ ...p.credits[3], rowId: 'C5', recipientId: 'AC8', paise: 10 })
  }, { ...ordinary, exclusions: [{ transactionId: 'T4', reason: 'wrong_recipient', creditIds: ['C5'] }],
    actions: [action('scope', 'C5')] })
  vary('unflagged one-paisa credit', p => {
    p.flaggedIds.pop()
    p.credits[3].paise = 1
  }, { ...ordinary, ledgerPaise: 12_000_001, familyPaise: 12_000_001,
    transfers: [...ordinary.transfers.slice(0, 3), edit(4, { paise: 1, flagged: false })] })
  vary('reversed source order', p => { p.credits.reverse(); p.evidence.reverse(); p.flaggedIds.reverse() }, ordinary)
  vary('display names omitted', p => { for (const c of p.credits) delete c.displayName }, ordinary)
  const renamed = buildPacket(seed + 1)
  renamed.caseId = sample.ordinary.caseId
  add('display names changed', renamed, ordinary)
  vary('combined missing flag and unsupported sender', p => {
    p.credits[3].senderId = 'AC2'
    p.flaggedIds.push('T5')
  }, { ...decoy, missingFlags: ['T5'], actions: [action('missing_flag', '/flaggedIds/4'), ...decoy.actions] })
  add('approval denied', sample.decoy, decoy, 'deny')
  add('approved retry', sample.ordinary, ordinary, 'retry')
  vary('fractional paise', p => { p.credits[0].paise = 1.5 }, null)
  vary('reused source ID', p => { p.credits[1].rowId = 'C1' }, null)
  vary('repeated flag', p => { p.flaggedIds.push('T1') }, null)
  vary('invalid day', p => { p.credits[0].date = '2026-02-30' }, null)
  vary('ambiguous assertion target', p => {
    p.evidence.push({ rowId: 'A1', type: 'assertion', senderId: 'AC1', transactionId: 'T1', claim: 'Family.', ...period })
  }, null)
  return list
}
