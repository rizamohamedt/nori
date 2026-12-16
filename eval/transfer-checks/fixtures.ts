import { readFileSync } from 'node:fs'
import type { Expected } from '../bank-cases.ts'
import type { Issue, Packet, Verdict } from '../../src/bank/types.ts'

type Label = {
  counted: number; family: number; without: number; partial: boolean
  transfers: {transactionId: string; verdict: Verdict; cites: string[]}[]
  actions: Expected['actions']; missingFlags: string[]
  exclusions: {rowId: string; reason: Issue['reason']}[]
}
type Fixture = {id: string; purpose: string; packet: Packet; expected: Label | {reject: true}}
export const checks: Fixture[] = JSON.parse(readFileSync(new URL('cases.json', import.meta.url), 'utf8'))

// Expand only the rows that the answer key explicitly names. No date matching,
// scope decisions or classifications come from the implementation under test.
export function fixture(item: Fixture) {
  const { packet, expected: key } = item
  if ('reject' in key) throw new Error('Invalid input has no report key.')
  const credits = new Map(packet.credits.map(c => [c.rowId, c]))
  const records = new Map(packet.evidence.map(e => [e.rowId, e]))
  const used = new Set<string>()
  const transfers = key.transfers.map(({transactionId, verdict, cites}) => {
    const creditIds = cites.filter(id => credits.has(id)).sort()
    const source = credits.get(creditIds[0])
    if (!source || cites.some(id => !records.has(id) && credits.get(id)?.transactionId !== transactionId)) {
      throw new Error('Unmatched citation for ' + transactionId)
    }
    const links = cites.flatMap(id => {
      const row = records.get(id)
      if (!row) return []
      used.add(id)
      return [row]
    })
    const owners = links.filter(r => r.type === 'ownership')
    const roles = links.filter(r => r.type === 'relationship')
    return {
      transactionId, verdict, date: source.date, paise: source.paise, senderId: source.senderId,
      flagged: packet.flaggedIds.includes(transactionId), creditIds,
      ownerIds: owners.map(r => r.rowId).sort(), relationshipIds: roles.map(r => r.rowId).sort(),
      assertionIds: links.filter(r => r.type === 'assertion').map(r => r.rowId).sort(),
      ...(owners.length && verdict !== 'owner_conflict' ? {personId: owners[0].personId} : {}),
      ...(verdict === 'family' || verdict === 'other' ? {role: roles[0].role} : {}),
    }
  })
  const exclusions: Issue[] = []
  for (const {rowId, reason} of key.exclusions) {
    const { transactionId } = credits.get(rowId)!
    const group = reason === 'conflicting_duplicate' &&
      exclusions.find(x => x.reason === reason && x.transactionId === transactionId)
    if (group) group.creditIds.push(rowId)
    else exclusions.push({transactionId, reason, creditIds: [rowId]})
  }
  const expected: Expected = {
    ledgerPaise: key.counted, familyPaise: key.family, unattributedPaise: key.without,
    partial: key.partial, missingFlags: [...key.missingFlags], actions: structuredClone(key.actions),
    transfers, exclusions, unusedEvidenceIds: [...records.keys()].filter(id => !used.has(id)).sort(),
  }
  return {source: JSON.stringify(packet, null, 2) + '\n', expected}
}
