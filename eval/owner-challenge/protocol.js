import { readFileSync } from 'node:fs'
import { hash, prompt as basePrompt, rules, schema as base } from '../review-challenge/protocol.js'
import { generate } from './generate.js'

export { hash }
const amount = { type: 'integer' }
const ids = { type: 'array', items: { type: 'string' } }
const extra = {
  ownerGap: amount, relationshipGap: amount, topPerson: { type: ['string', 'null'] },
  personGap: amount, personFlaggedGap: amount, personAccounts: ids, personTransfers: ids, personSources: ids,
}
export const groups = { original: base.required, owner: Object.keys(extra) }
export const schema = { ...base, properties: { ...base.properties, ...extra },
  required: [...groups.original, ...groups.owner] }

const instructions = rules.replace(base.required.join(', ') + '.', schema.required.join(', ') + '.') + `
5. Split gap into ownerGap (missing or conflicting ownership) and relationshipGap (exactly one distinct owner but missing or conflicting role). These are parts of gap. Do not include documented family or other in either part.
6. Group ONLY the relationshipGap transfers by their documented personId on each booking date, combining all sender accounts held by that person. Never extend ownership across dates without evidence. topPerson is the personId with the largest such sum. Break ties by higher flagged amount within that sum, then ascending ASCII personId. personGap is that person's sum and personFlaggedGap is its flagged part.
7. For that winning person's relationshipGap transfers ONLY, return personAccounts (senderIds), personTransfers (transactionIds), and personSources (all in-scope credit rowIds including agreeing copies, all applicable ownership rowIds and all applicable matching relationship rowIds, never assertions). Use distinct strings in ascending ASCII order. If no relationshipGap, set topPerson to null, the two person amounts to 0 and the three person arrays to [].`

// Keep the original packet field allowlist. Never serialize case notes or labels.
export const prompt = packet => instructions + basePrompt(packet).slice(rules.length)
export const cases = generate(readFileSync(new URL('./seed.txt', import.meta.url), 'utf8').trim())
export const suite = hash(JSON.stringify([schema, cases.map(c => [c.id, prompt(c.packet)])]))

if (import.meta.main) for (const c of cases) console.log(JSON.stringify(c))
