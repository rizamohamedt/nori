import { createHash } from 'node:crypto'

// Each profile has its own deterministic stream. No clock, filesystem or live data.
function makePacket(seed, id, profile) {
  let counter = 0
  const draw = () => createHash('sha256').update(`${seed}/${id}/${counter++}`).digest()
  const random = limit => Math.floor(draw().readUInt32BE(0) * limit / 2 ** 32)
  function shuffle(values) {
    for (let i = values.length - 1; i > 0; --i) {
      const j = random(i + 1)
      const tmp = values[i]
      values[i] = values[j]
      values[j] = tmp
    }
    return values
  }

  const used = new Set()
  function opaque(prefix) {
    let value
    do {
      value = prefix + draw().toString('hex').slice(0, 5)
    } while (used.has(value))
    used.add(value)
    return value
  }

  const month = [0, 2, 4, 6, 7, 9, 11][random(7)]
  const year = 2023 + random(4)
  const day = d => new Date(Date.UTC(year, month, d)).toISOString().slice(0, 10)
  const amount = digits => 10 ** (digits - 1) + random(9 * 10 ** (digits - 1))
  // Split a fixed aggregate into irregular transfers using integer paise throughout.
  function split(total, count) {
    const parts = []
    for (let left = count; left > 1; --left) {
      const mean = Math.floor(total / left)
      const part = Math.floor(mean / 2) + random(mean)
      parts.push(part)
      total -= part
    }
    return [...parts, total]
  }

  const recipientId = opaque('A')
  const recipientPersonId = opaque('P')
  const foreign = opaque('A')
  const accounts = Array.from({ length: 6 }, () => opaque('A'))
  const people = Array.from({ length: 6 }, () => opaque('P'))
  // Mixed case separates byte order from locale-sensitive collation.
  if (id === 'X04' || id === 'X05') {
    people[0] = opaque('PZ')
    people[1] = opaque('Pa')
    accounts[0] = opaque('Aa')
    accounts[1] = opaque('AZ')
  }
  const aliases = shuffle(['M. Rao', 'S. Jain', 'A. Nair', 'K. Lal', 'R. Dey', 'T. Seth'])
  const alias = account => aliases[accounts.indexOf(account)]
  const flaggedIds = []
  const credits = []
  const evidence = []

  function pay(senderId, d, paise, flagged = false, displayName = alias(senderId), destination = recipientId) {
    const transactionId = opaque('T')
    if (flagged) flaggedIds.push(transactionId)
    const row = { rowId: opaque('C'), transactionId, date: day(d), senderId, recipientId: destination, paise }
    if (displayName) row.displayName = displayName
    credits.push(row)
    return row
  }
  function copy(row, changes = {}) {
    credits.push({ ...row, ...changes, rowId: opaque('C') })
  }
  function missing() {
    const transactionId = opaque('T')
    flaggedIds.push(transactionId)
    return { transactionId }
  }
  function record(type, start, end, fields) {
    evidence.push({ rowId: opaque('E'), from: day(start), to: day(end), type, ...fields })
  }
  function own(senderId, personId, start = 1, end = 31) {
    record('ownership', start, end, { senderId, personId })
  }
  function role(personId, role, start = 1, end = 31, target = recipientPersonId) {
    record('relationship', start, end, { personId, recipientPersonId: target, role })
  }
  function claim(subject, claim, start = 1, end = 31) {
    const link = typeof subject === 'string' ? { senderId: subject } : { transactionId: subject.transactionId }
    record('assertion', start, end, { ...link, claim })
  }

  const alertReason = profile({
    accounts, people, recipientId, foreign, alias, day, amount, split,
    pay, copy, missing, own, role, claim,
  })
  return {
    caseId: opaque('K'), recipientId, recipientPersonId, from: day(1), to: day(31), alertReason,
    flaggedIds: shuffle(flaggedIds), credits: shuffle(credits), evidence: shuffle(evidence),
  }
}

const profiles = [
  function sharedName({ accounts: [a, b, c, d, e, f], people: [p, q, r, s, t],
    alias, amount, pay, copy, own, role, claim }) {
    own(a, p)
    own(b, p, 8, 28)
    own(c, q)
    own(d, r)
    own(e, s)
    own(f, t, 1, 9)
    role(p, 'parent', 1, 6)
    role(p, 'parent', 22, 31)
    role(q, 'child', 1, 16)
    role(r, 'other')
    role(s, 'spouse')
    role(t, 'parent')

    pay(a, 6, amount(8), true)
    const first = pay(a, 7, 140000000 + amount(8), true)
    pay(a, 15, 140000000 + amount(8))
    pay(b, 9, 140000000 + amount(8), true, alias(a))
    pay(b, 20, 140000000 + amount(8), false, alias(a))
    pay(b, 22, amount(7), true, alias(a))
    pay(c, 16, amount(6))
    pay(c, 17, 230000000 + amount(7), true)
    pay(c, 26, 260000000 + amount(7), true)
    pay(d, 8, 800000000 + amount(8), true)
    pay(e, 1, amount(7))
    pay(f, 10, amount(7), true, alias(a))
    copy(first, { displayName: 'Household account' })
    claim(b, 'The second account belongs to the same parent.')
    claim(first, 'The recipient described this credit as a gift.')
    claim(f, 'This was a regular family payment.', 1, 9)
    return 'The same display name appears on credits from three sender accounts.'
  },

  function handover({ accounts: [a, b, c, d, e], people: [p, q, r, s, t],
    amount, pay, own, role, claim }) {
    own(a, p, 1, 11)
    own(a, q, 12, 23)
    own(a, p, 24, 31)
    own(b, q, 1, 24)
    own(b, r, 25, 31)
    own(c, s, 1, 17)
    own(c, t, 17, 31)
    own(d, t)
    own(e, p, 26, 31)
    role(p, 'other', 1, 8)
    role(p, 'child', 26, 31)
    role(q, 'sibling', 14, 21)
    role(r, 'other')
    role(s, 'parent')
    role(t, 'spouse')

    pay(a, 8, amount(8))
    pay(a, 11, amount(9), true)
    const changed = pay(a, 12, amount(8), true)
    pay(a, 14, amount(7))
    pay(a, 21, amount(8), true)
    pay(a, 23, amount(9))
    pay(a, 24, amount(9), true)
    pay(a, 26, amount(8))
    pay(b, 24, amount(9), true)
    pay(b, 25, amount(6), true)
    pay(c, 16, amount(8))
    pay(c, 17, amount(9), true)
    pay(c, 18, amount(7))
    pay(d, 20, amount(8))
    pay(e, 25, amount(8), true)
    pay(e, 31, amount(6))
    claim(changed, 'The former account holder made this payment.')
    claim(a, 'The branch described the account as unchanged.', 11, 12)
    return 'Incoming transfers continued during changes to the account registrations.'
  },

  function singlePaise({ accounts: [a, b, c, d, e], people: [p, q, r, s],
    amount, split, pay, copy, foreign, own, role, claim }) {
    own(a, p)
    own(b, p)
    own(c, q)
    own(d, r)
    own(e, s)
    role(p, 'parent', 1, 6)
    role(p, 'parent', 28, 31)
    role(q, 'spouse', 1, 20)
    role(q, 'other', 7, 23)
    role(r, 'sibling')
    role(s, 'other')

    const base = 470000000 + amount(8)
    const [x, y, z] = split(base + 1, 3)
    const [u, v, w] = split(base, 3)
    pay(a, 6, amount(8), true)
    pay(a, 7, x)
    pay(b, 11, y, true)
    pay(b, 27, z)
    pay(a, 28, amount(9))
    pay(c, 5, amount(6))
    const receipt = pay(c, 7, u, true)
    pay(c, 13, v, true)
    pay(c, 20, w, true)
    pay(c, 21, amount(8), true)
    pay(d, 14, amount(8))
    pay(e, 24, amount(9), true)
    copy(receipt, { recipientId: foreign, paise: u + 5 })
    claim(receipt, 'The recipient called this a payment from a spouse.')
    claim(a, 'The sender described the payments as education costs.', 7, 27)
    return 'Two groups of high-value deposits have similar monthly totals.'
  },

  function flaggedBalance({ accounts: [a, b, c, d, e], people: [p, q, r, s],
    amount, split, pay, copy, missing, own, role, claim, day }) {
    own(a, p)
    own(b, q)
    own(c, q, 12, 31)
    own(d, r)
    own(e, s)
    role(p, 'sibling', 1, 4)
    role(q, 'parent', 1, 14)
    role(q, 'child', 15, 27)
    role(q, 'other', 15, 27)
    role(r, 'spouse')
    role(s, 'other')

    const flagged = 215000000 + amount(8)
    const rest = 120000000 + amount(7)
    const [x, y] = split(flagged + 1, 2)
    const [u, v] = split(rest - 1, 2)
    pay(a, 4, amount(6), true)
    const bank = pay(a, 5, flagged, true)
    pay(a, 29, rest)
    copy(bank, { date: day(0), paise: flagged + 30 })
    pay(b, 14, amount(8), true)
    pay(b, 15, x, true)
    pay(c, 16, y, true)
    pay(c, 23, u)
    const extra = pay(b, 27, v)
    copy(extra, { displayName: 'Monthly instalment' })
    pay(d, 22, amount(9))
    pay(e, 27, amount(8), true)
    pay(d, 32, amount(8), true)
    const absent = missing()
    missing()
    claim(absent, 'The sender reported a transfer at month end.')
    claim(c, 'The branch described these entries as loan repayments.')
    return 'The monthly alert references payments from two statement exports and an incomplete advice file.'
  },

  function asciiOrder({ accounts: [a, b, c, d, e], people: [p, q, r, s, t],
    amount, split, pay, copy, own, role, claim }) {
    own(a, p)
    own(b, q)
    own(c, r)
    own(d, s)
    own(e, t)
    role(p, 'parent', 20, 31)
    role(q, 'spouse', 1, 11)
    role(q, 'sibling', 7, 11)
    role(r, 'child', 10, 31)
    role(s, 'other')
    role(t, 'sibling')

    const flagged = 380000000 + amount(8)
    const rest = 160000000 + amount(8)
    const [u, v] = split(flagged, 2)
    const [x, y, z] = split(rest, 3)
    pay(a, 2, u, true)
    pay(a, 10, v, true)
    pay(a, 19, rest)
    pay(a, 20, amount(6))
    pay(b, 6, amount(7), true)
    const wire = pay(b, 7, flagged, true)
    copy(wire, { displayName: 'Joint savings' })
    pay(b, 11, x)
    pay(b, 12, y)
    pay(b, 28, z)
    pay(c, 9, amount(8), true)
    pay(c, 10, amount(8))
    pay(d, 4, amount(9), true)
    pay(e, 28, amount(7))
    const disputed = pay(a, 8, amount(9), true)
    copy(disputed, { senderId: b })
    claim(wire, 'The customer attributed this transfer to a joint account.')
    claim(disputed, 'The payment advice names a parent.')
    return 'The statement and payment advice show different senders for a large credit.'
  },

  function contestedRecords({ accounts: [a, b, c, d, e], people: [p, q, r, s, t],
    amount, pay, recipientId, own, role, claim }) {
    own(a, p, 1, 14)
    own(a, p, 10, 14)
    own(a, q, 12, 31)
    own(b, r)
    own(c, s)
    own(d, t, 8, 19)
    own(e, r, 1, 20)
    role(p, 'parent')
    role(q, 'sibling', 16, 31)
    role(q, 'child', 1, 15, recipientId)
    role(r, 'sibling')
    role(r, 'parent', 8, 17)
    role(r, 'sibling', 12, 17)
    role(s, 'other')
    role(s, 'spouse', 18, 18)
    role(t, 'child')

    pay(a, 11, amount(7), true)
    pay(a, 12, 800000000 + amount(8), true)
    pay(a, 14, 800000000 + amount(8), true)
    pay(a, 15, amount(8))
    pay(a, 16, amount(9), true)
    pay(b, 7, amount(6))
    pay(b, 8, amount(8), true)
    pay(b, 12, amount(8))
    pay(b, 18, amount(7), true)
    pay(c, 17, amount(8))
    const disputed = pay(c, 18, amount(9), true)
    pay(c, 19, amount(7))
    pay(d, 7, amount(9), true)
    pay(d, 8, amount(8))
    pay(d, 20, amount(6), true)
    pay(e, 17, amount(9), true)
    pay(e, 20, amount(8))
    claim(a, 'The recipient named a single owner for these deposits.', 11, 15)
    claim(disputed, 'The sender identified the recipient as a spouse.', 18, 18)
    claim(d, 'The customer said the account was opened this month.', 8, 19)
    return 'Branch records overlap during several large incoming transfers.'
  },

  function combinedStatements({ accounts: [a, b, c, d, e, f], people: [p, q, r, s, t],
    amount, pay, copy, day, foreign, own, role, claim }) {
    own(a, p)
    own(b, q)
    own(c, r)
    own(d, s)
    own(e, t)
    own(f, q, 12, 31)
    role(p, 'spouse')
    role(q, 'parent', 20, 31)
    role(r, 'other')
    role(s, 'child')
    role(t, 'sibling', 1, 10)

    const clean = pay(a, 1, amount(8), true)
    copy(clean, { displayName: 'Savings transfer' })
    copy(clean, { recipientId: foreign, senderId: b })
    copy(clean, { date: day(0), paise: clean.paise + 1 })
    const mismatched = pay(b, 6, amount(9), true)
    copy(mismatched)
    copy(mismatched, { paise: mismatched.paise - 1 })
    copy(mismatched, { date: day(34), recipientId: foreign })
    const shifted = pay(d, 16, amount(7))
    copy(shifted, { date: day(17) })
    const settled = pay(e, 11, amount(9), true, null)
    copy(settled, { displayName: 'Standing order' })
    copy(settled, { displayName: 'Monthly transfer' })
    pay(c, 13, amount(8))
    pay(b, 14, amount(9), true)
    pay(f, 20, amount(8), true)
    pay(f, 2, amount(6))
    pay(d, 31, amount(8), true)
    pay(a, 33, amount(8), true)
    pay(c, 0, amount(7), true, null, foreign)
    pay(e, 10, amount(9), true, null, foreign)
    claim(mismatched, 'The payment advice records one instalment.')
    claim(settled, 'The recipient called the payment a contribution to rent.')
    claim(clean, 'The bank reported a new reference number.', 2, 31)
    claim(b, 'The sender reported multiple deposits.', 1, 19)
    return 'Several payment references recur across the merged statements for two recipients.'
  },

  function monthEnd({ accounts: [a, b, c, d, e], people: [p, q, r, s],
    amount, pay, copy, own, role, claim }) {
    own(a, p, 1, 15)
    own(a, q, 16, 31)
    own(b, p, 1, 20)
    own(b, p, 20, 31)
    own(c, q, 1, 1)
    own(c, r, 2, 31)
    own(d, s)
    own(e, r, 29, 31)
    role(p, 'parent', 1, 20)
    role(p, 'parent', 12, 31)
    role(q, 'sibling')
    role(r, 'child', 2, 31)
    role(s, 'spouse', 1, 31)
    role(s, 'spouse', 31, 31)

    pay(a, 1, amount(9), true)
    pay(a, 15, amount(8))
    pay(a, 16, amount(8), true)
    pay(a, 31, amount(9), true)
    pay(b, 12, amount(7))
    const renewal = pay(b, 20, amount(8), true)
    copy(renewal, { displayName: 'Household funds' })
    pay(b, 21, amount(6))
    pay(c, 1, amount(8), true)
    pay(c, 2, amount(7))
    pay(c, 30, amount(8), true)
    pay(d, 31, amount(9), true)
    pay(e, 29, amount(6))
    pay(e, 31, amount(8), true)
    claim(renewal, 'The recipient believes these funds came from a business.')
    claim(e, 'The sender reported a reimbursement.', 1, 28)
    return 'The account received a cluster of credits at the start and end of the month.'
  },

  function incompleteRegister({ accounts: [a, b, c, d, e, f], people: [p, q, r, s, t],
    amount, pay, copy, foreign, missing, own, role, claim }) {
    own(a, p, 1, 12)
    own(a, q, 18, 31)
    own(b, r)
    own(b, s, 6, 23)
    own(c, t)
    own(e, s, 1, 20)
    own(f, q, 15, 31)
    role(p, 'parent')
    role(q, 'other')
    role(r, 'child')
    role(s, 'spouse')
    role(t, 'other')

    pay(a, 12, amount(8))
    pay(a, 13, amount(8), true)
    pay(a, 17, amount(9), true)
    pay(a, 18, amount(8))
    pay(b, 5, amount(6))
    pay(b, 6, amount(8), true)
    pay(b, 23, amount(9))
    pay(b, 24, amount(8), true)
    pay(c, 14, amount(9), true)
    const unknown = pay(d, 22, amount(9), true)
    copy(unknown, { displayName: 'Family support' })
    pay(d, 29, amount(7))
    pay(e, 20, amount(9), true)
    pay(f, 14, amount(8), true)
    pay(f, 15, amount(8))
    pay(e, 33, amount(9), true, null, foreign)
    const absent = missing()
    claim(absent, 'The customer recalls another payment.')
    claim(d, 'The sender described these deposits as gifts from a parent.')
    claim(unknown, 'The branch recorded a payment from a sibling.')
    return 'Several flagged credits fall between updates to the sender register.'
  },

  function repeatedInstalments({ accounts: [a, b, c, d, e, f], people: [p, q, r, s],
    amount, pay, copy, foreign, alias, own, role, claim }) {
    own(a, p)
    own(b, p, 1, 15)
    own(b, q, 16, 31)
    own(c, q, 1, 15)
    own(c, p, 16, 31)
    own(d, r)
    own(e, r, 7, 31)
    own(f, s)
    role(p, 'other', 1, 9)
    role(p, 'sibling', 22, 31)
    role(q, 'child', 10, 21)
    role(q, 'parent', 1, 31, s)
    role(r, 'parent', 1, 12)
    role(r, 'other', 20, 31)
    role(s, 'spouse')

    const instalment = 90000000 + amount(7)
    pay(a, 9, instalment, true)
    pay(a, 10, instalment)
    pay(a, 22, instalment, true)
    pay(b, 5, instalment, true, alias(a))
    pay(b, 15, instalment, true, alias(a))
    pay(b, 16, instalment, true, alias(a))
    pay(b, 22, instalment, false, alias(a))
    pay(c, 9, instalment, true)
    pay(c, 10, instalment)
    const early = pay(c, 16, instalment, true)
    pay(c, 16, instalment)
    copy(early, { displayName: 'Monthly payment' })
    pay(c, 21, instalment, true)
    pay(d, 12, amount(6), true)
    pay(d, 13, 3 * instalment, true)
    pay(e, 19, 2 * instalment)
    pay(e, 20, amount(9), true)
    pay(f, 11, amount(8))
    pay(f, 24, amount(8), true)
    copy(early, { senderId: b, recipientId: foreign })
    claim(c, 'The branch described both credits as one instalment.', 16, 16)
    claim(early, 'The payment memo refers to shared household expenses.')
    claim(e, 'The sender said the payment covered a business expense.', 20, 31)
    return 'Transfers of the same amount recur under different references and account names.'
  },
]

export function generate(seed) {
  if (typeof seed !== 'string' || !/^[a-fA-F0-9]+$/.test(seed)) throw new TypeError('Expected a hex seed')
  return profiles.map((profile, index) => {
    const id = 'X' + String(index + 1).padStart(2, '0')
    return { id, packet: makePacket(seed, id, profile) }
  })
}
