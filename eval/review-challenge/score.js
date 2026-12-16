import { readFileSync } from 'node:fs'
import { parseSource } from '../../src/vendor/source-map.js'
import { schema } from './protocol.js'

const labels = new Map(JSON.parse(readFileSync(new URL('./heldout.json', import.meta.url), 'utf8'))
  .map(({ id, expected }) => [id, expected]))

export function score(id, output) {
  return gradeOutput(schema, labels.get(id), output)
}

export function gradeOutput(schema, expected, output) {
  const invalid = { pass: false, errors: ['invalid'] }
  if (!expected || typeof output !== 'string' || !output.isWellFormed()) return invalid
  let parsed
  try { parsed = parseSource(output) } catch { return invalid }
  const { data, pointers } = parsed
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
      Object.keys(data).length !== schema.required.length) return invalid
  const errors = []
  for (const field of schema.required) {
    if (!Object.hasOwn(data, field)) return invalid
    const actual = data[field]
    const rule = schema.properties[field]
    if (rule.type === 'array') {
      if (!Array.isArray(actual) || actual.some(v => typeof v !== 'string') ||
          new Set(actual).size !== actual.length) return invalid
      const key = expected[field]
      if (actual.length !== key.length || actual.some(v => !key.includes(v))) errors.push(field)
      continue
    }
    if (rule.type === 'integer') {
      // Validate the original token too. A tiny fractional error can round
      // to the exact integer when JSON.parse converts a number to a double.
      const { value, valueEnd } = pointers['/' + field]
      if (!Number.isSafeInteger(actual) || actual < 0 || actual > 1_000_000_000_000 ||
          !/^\d+$/.test(output.slice(value.pos, valueEnd.pos))) return invalid
    } else if (Array.isArray(rule.type) && rule.type.includes('null')) {
      if (actual !== null && typeof actual !== 'string') return invalid
    } else if (typeof actual !== rule.type || (rule.enum && !rule.enum.includes(actual))) return invalid
    if (actual !== expected[field]) errors.push(field)
  }
  return { pass: errors.length === 0, errors }
}
