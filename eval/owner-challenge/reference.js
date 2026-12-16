// Independent answer key for valid packets. Dates are zero-padded ISO days.
const covers = (period, date) => period.from <= date && date <= period.to
const rowIds = rows => rows.map(row => row.rowId)
const sorted = ids => [...new Set(ids)].sort()
const total = rows => rows.reduce((sum, row) => sum + row.paise, 0)

function largestGroup(rows, key) {
  const ids = sorted(rows.map(row => row[key]))
  let best = { id: null, gap: 0, flagged: 0, rows: [] }
  for (const id of ids) {
    const group = rows.filter(row => row[key] === id)
    const gap = total(group)
    const flagged = total(group.filter(row => row.flagged))
    // Iteration is in ASCII order, so an exact tie keeps the earlier ID.
    if (gap > best.gap || (gap === best.gap && flagged > best.flagged)) {
      best = { id, gap, flagged, rows: group }
    }
  }
  return best
}

export function reference(packet) {
  const { credits, evidence, flaggedIds, recipientId, recipientPersonId } = packet
  // Insertion order is the follow-up priority. Every applicable action has a citation.
  const citations = {
    conflicting_duplicate: [],
    missing_flag: [],
    owner_conflict: [],
    relationship_conflict: [],
    missing_owner: [],
    missing_relationship: [],
    other: [],
    scope: [],
    review: ['/caseId'],
  }

  const unpriced = []
  flaggedIds.forEach((id, index) => {
    if (!credits.some(row => row.transactionId === id)) {
      unpriced.push(id)
      citations.missing_flag.push(`/flaggedIds/${index}`)
    }
  })

  const retained = []
  for (const row of credits) {
    if (row.recipientId === recipientId && covers(packet, row.date)) {
      retained.push(row)
    } else {
      citations.scope.push(row.rowId)
      unpriced.push(row.transactionId)
    }
  }

  let counted = 0
  let family = 0
  let other = 0
  const ownerGaps = []
  const relationshipGaps = []
  for (const transactionId of new Set(retained.map(row => row.transactionId))) {
    const copies = retained.filter(row => row.transactionId === transactionId)
    const { senderId, date, paise } = copies[0]
    if (copies.some(row => row.senderId !== senderId || row.date !== date || row.paise !== paise)) {
      citations.conflicting_duplicate.push(...rowIds(copies))
      unpriced.push(transactionId)
      continue
    }

    counted += paise
    const booking = { transactionId, senderId, paise, flagged: flaggedIds.includes(transactionId) }
    const current = evidence.filter(row => covers(row, date))
    const owners = current.filter(row => row.type === 'ownership' && row.senderId === senderId)
    const people = sorted(owners.map(row => row.personId))
    if (people.length !== 1) {
      if (people.length) citations.owner_conflict.push(...rowIds(owners))
      else citations.missing_owner.push(...rowIds(copies))
      ownerGaps.push(booking)
      continue
    }

    const [personId] = people
    const links = current.filter(row => row.type === 'relationship' &&
      row.personId === personId && row.recipientPersonId === recipientPersonId)
    const roles = sorted(links.map(row => row.role))
    if (roles.length !== 1) {
      const sources = [...rowIds(copies), ...rowIds(owners), ...rowIds(links)]
      if (roles.length) citations.relationship_conflict.push(...rowIds(links))
      else citations.missing_relationship.push(...sources)
      relationshipGaps.push({ ...booking, personId, sources })
    } else if (roles[0] === 'other') {
      other += paise
      citations.other.push(...rowIds(links))
    } else {
      family += paise
    }
  }

  const gaps = [...ownerGaps, ...relationshipGaps]
  const sender = largestGroup(gaps, 'senderId')
  const person = largestGroup(relationshipGaps, 'personId')
  const first = Object.keys(citations).find(action => citations[action].length)
  return {
    counted, family, other,
    gap: total(gaps),
    flaggedGap: total(gaps.filter(row => row.flagged)),
    partial: citations.conflicting_duplicate.length > 0,
    first,
    sources: sorted(citations[first]),
    topSender: sender.id,
    topGap: sender.gap,
    unpriced: sorted(unpriced),
    ownerGap: total(ownerGaps),
    relationshipGap: total(relationshipGaps),
    topPerson: person.id,
    personGap: person.gap,
    personFlaggedGap: person.flagged,
    personAccounts: sorted(person.rows.map(row => row.senderId)),
    personTransfers: sorted(person.rows.map(row => row.transactionId)),
    personSources: sorted(person.rows.flatMap(row => row.sources)),
  }
}
