import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { gradeOutput } from '../review-challenge/score.js'
import { cases, hash, groups, prompt, schema, suite } from './protocol.js'
import { evaluate, project } from './run.js'
import { reference } from './reference.js'

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8')
const key = JSON.parse(read('answers.json'))
const previous = JSON.parse(read('results/previous.json'))
const nori = read('results/nori.jsonl')

test('the frozen draw regenerates ten independent keys and sends only packet fields', () => {
  assert.equal(suite, 'e8996085470159d7b055132bf5f5804c9e7bccca0886932e56978c4a4bd8e8d2')
  assert.equal(hash(read('answers.json')), '89fc2ed43ee90dba576ea7eddaee1cd4eb0ff547d0b8915f22146d796dafbf52')
  assert.equal(key.suite, suite)
  assert.equal(cases.length, 10)
  assert.equal(new Set(cases.map(c => c.id)).size, 10)
  assert.equal(schema.required.length, 19)
  assert.deepEqual(JSON.parse(read('X01.json')), cases[0].packet)
  for (const [i, { id, packet }] of cases.entries()) {
    assert.deepEqual({ id, expected: reference(packet) }, key.answers[i])
    assert.ok(prompt(packet).includes(schema.required.join(', ')))
    assert.ok(prompt(packet).endsWith(JSON.stringify(packet)))
    assert.equal(prompt({ ...packet, expected: key.answers[i].expected }), prompt(packet))
  }
})

test('production replay reproduces saved decisions and the earlier engine’s shared fields', () => {
  assert.equal(hash(read('results/previous.json')), '5b65259e1d1792147105741855e82f443cf9fa0739fb2eccce9f478ccf3fb055')
  const [, ...rows] = nori.trim().split('\n').map(line => JSON.parse(line))
  assert.equal(evaluate(nori).exact, cases.length)
  assert.equal(previous.length, cases.length)
  for (const [i, { id, packet }] of cases.entries()) {
    const answer = project(packet)
    assert.deepEqual(JSON.parse(rows[i].output), answer)
    assert.deepEqual(answer, key.answers[i].expected)
    const old = structuredClone(previous[i])
    assert.equal(old.id, id)
    old.output.sources.sort()
    old.output.unpriced.sort()
    assert.deepEqual(old.output, Object.fromEntries(groups.original.map(field => [field, answer[field]])))
  }
})

test('a changed person, citation or paisa fails, while list order is immaterial', () => {
  const expected = key.answers[0].expected
  const grade = patch => gradeOutput(schema, expected, JSON.stringify({ ...expected, ...patch }))
  assert.ok(grade({ personSources: expected.personSources.toReversed() }).pass)
  assert.deepEqual(grade({ topPerson: null }).errors, ['topPerson'])
  assert.deepEqual(grade({ personGap: expected.personGap - 1 }).errors, ['personGap'])
  assert.deepEqual(grade({ personSources: expected.personSources.slice(1) }).errors, ['personSources'])
  assert.deepEqual(grade({ personAccounts: [...expected.personAccounts, expected.personAccounts[0]] }).errors, ['invalid'])
  assert.deepEqual(grade({ personTransfers: undefined }).errors, ['invalid'])
  const raw = JSON.stringify(expected)
  assert.deepEqual(gradeOutput(schema, expected, raw.replace(/"personGap":\d+/, '$&.0000000001')).errors, ['invalid'])
})

test('reordered records, missing attempts and altered prompts cannot silently change denominators', () => {
  const [head, first, ...rest] = nori.trim().split('\n')
  const withFirst = patch => [head, JSON.stringify({ ...JSON.parse(first), ...patch }), ...rest].join('\n')
  assert.throws(() => evaluate([head, ...rest].join('\n')))
  assert.throws(() => evaluate([head, ...rest, first].join('\n')))
  assert.throws(() => evaluate(withFirst({ promptHash: 'unknown' })))
  const bad = evaluate(withFirst({ error: 'unavailable' }))
  assert.deepEqual([bad.exact, bad.owner, bad.original, bad.total, bad.invalid], [9, 9, 9, 10, 1])
  const wrong = evaluate(withFirst({ output: JSON.stringify({ ...key.answers[0].expected, personGap: 0 }) }))
  assert.deepEqual([wrong.exact, wrong.owner, wrong.original, wrong.invalid], [9, 9, 10, 0])
})

test('the published comparison includes every attempt and separates an event failure from field errors', () => {
  const files = [
    ['nori', '5380acff052ea7069e9ca40c245ade99f2b5cb4140ed4edbad08b2d3ca70b1ae'],
    ['gpt-6.1-terra', '10ec6867effc52fbeecd875ffe6c8ba7c66d421d6061e7ae259c4caf396bdf84'],
    ['gpt-6.1-sol', 'd8f28f1a1c7f1d7d3b728f1b4445613940b1da412289ee5ff79eb886319e7d33'],
  ]
  for (const [name, digest] of files) {
    const raw = read('results/' + name + '.jsonl')
    assert.equal(hash(raw), digest)
    const [meta, ...rows] = raw.trim().split('\n').map(line => JSON.parse(line))
    const offline = name === 'nori'
    assert.equal(meta.runner, offline ? 'offline' : 'codex')
    assert.equal(meta.model, offline ? 'Nori' : name)
    if (!offline) {
      assert.equal(meta.effort, 'medium')
      assert.equal(meta.timeout, 120000)
      assert.equal(meta.version, 'codex-cli 0.164.0')
    }
    const result = evaluate(raw)
    const terra = name === 'gpt-6.1-terra'
    assert.deepEqual(rows.filter(r => r.error).map(r => [r.id, r.error]),
      terra ? [['X05', 'unexpected-events-or-tool']] : [])
    assert.deepEqual(result.missed, terra ? [
      { id: 'X04', errors: ['sources', 'unpriced'] },
      { id: 'X05', errors: ['invalid'] },
      { id: 'X06', errors: ['family', 'gap', 'topGap', 'relationshipGap'] },
      { id: 'X10', errors: ['other', 'gap', 'sources', 'relationshipGap'] },
    ] : [])
    assert.deepEqual([result.total, result.exact, result.original, result.owner, result.invalid],
      terra ? [10, 6, 6, 7, 1] : [10, 10, 10, 10, 0])
    const link = '[' + meta.model + '](results/' + name + '.jsonl)'
    const cells = [result.exact, result.original, result.owner].map(n => n + '/' + result.total)
    const line = '| ' + [link, ...cells, result.invalid].join(' | ') + ' |'
    assert.ok(read('README.md').includes(line), 'Stale results for ' + name)
  }
})
