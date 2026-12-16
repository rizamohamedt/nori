import { review } from './engine.js'

// Local consistency checks for six fixed examples. No persistence or signing.
const snapshot = (revision, packet, report) => JSON.stringify({
  revision, packet, report, followUp: report.actions[0], alert: 'open'
})

export function createDecisions() {
  const saved = new Map()
  let sequence = 0
  let pending
  const nextId = label => 'SIM-' + label + String(++sequence).padStart(3, '0')
  return {
    get: key => saved.get(key),
    reset(sample) {
      pending = undefined
      saved.delete(sample + '-base')
      saved.delete(sample + '-edit')
    },
    preview(key, packet, report) {
      if (saved.has(key)) return saved.get(key).proposal
      pending = Object.freeze({ id: nextId('P'), content: snapshot(key, packet, report) })
      return pending
    },
    decide(proposal, approved, key, packet, report) {
      if (typeof approved !== 'boolean' || !proposal || pending !== proposal || saved.has(key) ||
          proposal.content !== snapshot(key, packet, report) ||
          proposal.content !== snapshot(key, packet, review(packet))) return false
      pending = undefined
      const receipt = approved ? Object.freeze({ id: nextId('R'), proposalId: proposal.id }) : null
      saved.set(key, Object.freeze({ approved, proposal, receipt }))
      return true
    },
    verify(key, packet, report, receipt) {
      const entry = saved.get(key)
      return Boolean(entry?.approved && receipt && receipt.id === entry.receipt.id &&
        receipt.proposalId === entry.proposal.id &&
        entry.proposal.content === snapshot(key, packet, report) &&
        entry.proposal.content === snapshot(key, packet, review(packet)))
    }
  }
}
