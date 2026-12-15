import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parsePacket } from '../src/bank/parse.ts';
import { cases } from '../eval/bank-cases.ts';

const schema = JSON.parse(readFileSync(new URL('../docs/bank-packet.schema.json', import.meta.url), 'utf8'));
const definitions = schema.definitions;

test('the portable schema has only local references and every defined record is closed', () => {
  JSON.stringify(schema, (key, value) => {
    if (key === '$ref') {
      assert.match(value, /^#\/definitions\/[a-z]+$/);
      assert.ok(Object.hasOwn(definitions, value.split('/').at(-1)));
    }
    if (value?.type === 'object') {
      assert.equal(value.additionalProperties, false);
      for (const field of value.required) assert.ok(Object.hasOwn(value.properties, field));
    }
    return value;
  });
});

test('all public positive fixtures use described fields and the runtime enforces every required property', () => {
  const visited = new Set<string>();
  for (const c of cases().filter(c => c.expected)) {
    const packet = parsePacket(c.source);
    const records = [
      { key: 'packet', row: packet, contract: schema },
      ...packet.credits.map(row => ({ key: 'credit', row, contract: definitions.credit })),
      ...packet.evidence.map(row => ({ key: row.type, row, contract: definitions[row.type] })),
    ];
    for (const { key, row, contract } of records) {
      for (const field of Object.keys(row)) assert.ok(Object.hasOwn(contract.properties, field));
      if (visited.has(key)) continue;
      visited.add(key);
      for (const field of contract.required) {
        const original = Reflect.get(row, field);
        assert.ok(Object.hasOwn(row, field));
        Reflect.deleteProperty(row, field);
        assert.throws(() => parsePacket(JSON.stringify(packet)), TypeError);
        Reflect.set(row, field, original);
      }
      Reflect.set(row, 'unknown', true);
      assert.throws(() => parsePacket(JSON.stringify(packet)), /Unexpected field/);
      Reflect.deleteProperty(row, 'unknown');
    }
  }
  assert.deepEqual([...visited].sort(), ['assertion', 'credit', 'ownership', 'packet', 'relationship']);
});

test('provider enum, ID and paise boundaries track the parser including the inclusive maximum', () => {
  const sample = JSON.parse(cases()[0].source);
  const { minimum, maximum } = definitions.credit.properties.paise;
  for (const paise of [minimum - 1, minimum, maximum, maximum + 1, minimum + 0.5]) {
    sample.credits[0].paise = paise;
    const parse = () => parsePacket(JSON.stringify(sample));
    if (Number.isInteger(paise) && paise >= minimum && paise <= maximum) assert.doesNotThrow(parse);
    else assert.throws(parse, /paise/);
  }
  sample.credits[0].paise = 1;
  for (const id of ['A', '', 'A'.repeat(32), 'A'.repeat(33), '_X-9', 'A.B', 'A B', 'A\n', 'é']) {
    sample.recipientId = id;
    const parse = () => parsePacket(JSON.stringify(sample));
    if (new RegExp(definitions.id.pattern, 'u').test(id)) assert.doesNotThrow(parse);
    else assert.throws(parse, /recipientId/);
  }
  sample.recipientId = 'AC9';
  const roles = definitions.relationship.properties.role.enum;
  for (const role of ['parent', 'sibling', 'child', 'spouse', 'other', 'employee', ...roles]) {
    sample.evidence[1].role = role;
    const parse = () => parsePacket(JSON.stringify(sample));
    if (roles.includes(role)) assert.doesNotThrow(parse);
    else assert.throws(parse, /role/);
  }
});

test('all three list limits accept exactly their published maximum and reject one additional row', () => {
  for (const field of ['credits', 'flaggedIds', 'evidence']) {
    const sample = JSON.parse(cases()[0].source);
    const { maxItems, minItems = 0 } = schema.properties[field];
    const item = (i: number) => field === 'flaggedIds' ? 'F' + i : { ...sample[field][0], rowId: 'copy' + i };
    const withCount = (n: number) => JSON.stringify({ ...sample, [field]: Array.from({ length: n }, (_, i) => item(i)) });
    if (minItems) assert.throws(() => parsePacket(withCount(minItems - 1)), /entries/);
    assert.doesNotThrow(() => parsePacket(withCount(minItems)));
    assert.doesNotThrow(() => parsePacket(withCount(maxItems)));
    assert.throws(() => parsePacket(withCount(maxItems + 1)), /entries/);
  }
});
