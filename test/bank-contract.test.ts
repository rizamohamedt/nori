import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preflight, preflightBytes } from '../src/bank/contract.ts';
import { cases } from '../eval/bank-cases.ts';

const source = cases()[0].source;
const ordinary = () => JSON.parse(source);
function errorFor(input: string) {
  const result = preflight(input);
  assert.equal(result.valid, false);
  return result.error;
}

test('preflight preserves the exact intake decisions for all public cases', () => {
  for (const c of cases()) {
    const result = preflight(c.source);
    assert.equal(result.valid, Boolean(c.expected), c.name);
    if (!result.valid) assert.notEqual(result.error.code, 'invalid_packet', c.name);
  }
});

test('field diagnostics point to a failing input without reproducing a label, prose or an unknown field', () => {
  const packet = ordinary();
  const marker = 'synthetic-do-not-echo';
  packet.credits[3].paise = marker;
  assert.deepEqual(errorFor(JSON.stringify(packet)), {
    code: 'invalid_paise', pointers: ['/credits/3/paise'], line: 1, column: JSON.stringify(packet).indexOf('"' + marker) + 1,
  });
  for (const bad of [marker, JSON.stringify({ ...ordinary(), [marker]: marker }), '{"' + marker + '"']) {
    assert.doesNotMatch(JSON.stringify(errorFor(bad)), /synthetic-do-not-echo/);
  }
  assert.equal(errorFor(source.padEnd(131073)).code, 'file_limit');
  assert.deepEqual(errorFor('{\n"x": 1,\n"\\u0078": 2}'), {
    code: 'duplicate_field', pointers: [''], line: 3,
  });
});

test('locations resolve a bad value under CRLF and anchor missing keys to the containing record', () => {
  const packet = ordinary();
  packet.evidence[0].from = '2026-02-29';
  const text = JSON.stringify(packet, null, 2).replaceAll('\n', '\r\n');
  const problem = errorFor(text);
  assert.equal(problem.code, 'invalid_day');
  assert.deepEqual(problem.pointers, ['/evidence/0/from']);
  assert.equal(text.split('\r\n')[problem.line! - 1].slice(problem.column! - 1, problem.column! + 11), '"2026-02-29"');
  delete packet.evidence[0].from;
  const missing = errorFor(JSON.stringify(packet));
  assert.equal(missing.code, 'missing_field');
  assert.equal(missing.column, JSON.stringify(packet).indexOf('"evidence":[{') + '"evidence":['.length + 1);
});

test('duplicate diagnostics cite the second occurrence and the original in the correct namespace', () => {
  const packet = ordinary();
  packet.evidence[1].rowId = packet.credits[1].rowId;
  const repeated = errorFor(JSON.stringify(packet));
  assert.equal(repeated.code, 'duplicate_id');
  assert.deepEqual(repeated.pointers, ['/evidence/1/rowId', '/credits/1/rowId']);
  packet.flaggedIds.push(packet.flaggedIds[2]);
  assert.deepEqual(errorFor(JSON.stringify(packet)).pointers, ['/flaggedIds/4', '/flaggedIds/2']);
  const bad = ordinary();
  bad.credits[2].rowId = bad.credits[0].rowId;
  bad.evidence = null;
  assert.deepEqual(errorFor(JSON.stringify(bad)).pointers, ['/credits/2/rowId', '/credits/0/rowId']);
});

function findings(packet: unknown) {
  const result = preflight(JSON.stringify(packet));
  assert.equal(result.valid, true);
  return Object.fromEntries(result.warnings.map(w => [w.code, w.pointers]));
}

test('scope, missing IDs, exact repeats and true ledger conflicts remain distinct review warnings', () => {
  const packet = ordinary();
  assert.deepEqual(findings(packet), {});
  const [first, second, third, fourth] = packet.credits;
  packet.credits.push(
    { ...first, rowId: 'R01', displayName: 'synthetic-do-not-echo' },
    { ...second, rowId: 'R02', paise: 9 },
  );
  third.date = '2025-01-01';
  fourth.recipientId = 'other';
  packet.flaggedIds.push('absent');
  assert.deepEqual(findings(packet), {
    repeated_credit: ['/credits/0', '/credits/4'],
    conflicting_duplicate: ['/credits/1', '/credits/5'],
    outside_period: ['/credits/2'],
    wrong_recipient: ['/credits/3'],
    missing_flag: ['/flaggedIds/4'],
  });
});

test('ownership and relationship gaps retain the affected credit and their dated evidence', () => {
  const packet = ordinary();
  const [owner, link] = packet.evidence;
  owner.to = '2026-12-10';
  link.to = '2026-12-05';
  packet.evidence.push({
    rowId: 'A1', type: 'assertion', transactionId: 'T4', from: packet.from, to: packet.to,
    claim: 'synthetic-do-not-echo',
  });
  assert.deepEqual(findings(packet), {
    missing_owner: ['/credits/3'],
    missing_relationship: ['/credits/2', '/evidence/0'],
    unsupported_assertion: ['/credits/3', '/evidence/2'],
  });
});

test('conflict diagnostics retain the conflicting records and deduplicate shared evidence', () => {
  const packet = ordinary();
  const [owner, link] = packet.evidence;
  packet.evidence.push({ ...owner, rowId: 'O2', personId: 'P2', from: packet.to });
  packet.evidence.push({ ...link, rowId: 'R2', role: 'other', from: '2026-12-05' });
  const warnings = findings(packet);
  assert.deepEqual(warnings.owner_conflict, ['/credits/3', '/evidence/0', '/evidence/2']);
  assert.deepEqual(warnings.relationship_conflict, [
    '/credits/1', '/evidence/0', '/evidence/1', '/evidence/3', '/credits/2',
  ]);
});

test('coverage diagnostics flag unused evidence and same-name accounts without disclosing names', () => {
  const packet = ordinary();
  packet.credits[3].senderId = 'UNLINKED';
  packet.evidence.push(
    { ...packet.evidence[1], rowId: 'R2', recipientPersonId: 'UNRELATED' },
    { ...packet.evidence[0], rowId: 'O2', senderId: 'UNLINKED', to: packet.from },
    { ...packet.evidence[0], rowId: 'O3', senderId: 'ABSENT' },
  );
  assert.deepEqual(findings(packet), {
    same_display_name: ['/credits/0', '/credits/1', '/credits/2', '/credits/3'],
    missing_owner: ['/credits/3'],
    unused_expired: ['/evidence/3'],
    unused_no_sender: ['/evidence/4'],
    unused_other_recipient: ['/evidence/2'],
  });
});

test('raw preflight counts a single UTF-8 BOM toward the byte limit and rejects invalid encodings', () => {
  const packet = ordinary();
  packet.alertReason = '₹'.repeat(300);
  const raw = Buffer.from(JSON.stringify(packet));
  const exact = Buffer.concat([raw, Buffer.alloc(131072 - raw.byteLength, 32)]);
  const bom = Buffer.from([0xef, 0xbb, 0xbf]);
  const marked = Buffer.concat([bom, exact.subarray(0, -bom.length)]);
  assert.equal(preflightBytes(exact).valid, true);
  assert.equal(preflightBytes(marked).valid, true);
  for (const bytes of [exact, marked]) {
    assert.deepEqual(preflightBytes(Buffer.concat([bytes, Buffer.from(' ')])), {
      valid: false, error: { code: 'file_limit', pointers: [''] },
    });
  }
  assert.deepEqual(preflightBytes(Buffer.from([0xc3, 0x28])), {
    valid: false, error: { code: 'invalid_utf8', pointers: [''] },
  });
  assert.deepEqual(preflightBytes(Buffer.concat([bom, bom, raw])), {
    valid: false, error: { code: 'invalid_json', pointers: [''] },
  });
});

test('a marked packet keeps precise JSON diagnostics for bad amounts and duplicate source IDs', () => {
  const amount = JSON.stringify(ordinary()).replace('4000000', '4e6');
  const duplicate = ordinary();
  duplicate.evidence[0].rowId = duplicate.credits[0].rowId;
  const repeated = JSON.stringify(duplicate, null, 2);
  assert.deepEqual(errorFor(amount), {
    code: 'invalid_paise', pointers: ['/credits/0/paise'], line: 1, column: amount.indexOf('4e6') + 1,
  });
  assert.deepEqual(errorFor(repeated).pointers, ['/evidence/0/rowId', '/credits/0/rowId']);
  for (const invalid of [amount, repeated]) {
    assert.deepEqual(preflightBytes(Buffer.from('\uFEFF' + invalid)), preflight(invalid));
  }
});

test('every accepted field class has a stable diagnostic for partner correction', () => {
  const examples: Record<string, unknown> = {
    object_required: false,
    invalid_id: { ...ordinary(), recipientPersonId: 'bad id' },
    unknown_field: { ...ordinary(), extra: 1 },
    invalid_text: { ...ordinary(), alertReason: '   ' },
    invalid_day: { ...ordinary(), to: '2026-04-31' },
    reversed_period: { ...ordinary(), to: '2026-11-20' },
    flag_count: { ...ordinary(), flaggedIds: [] },
    row_count: { ...ordinary(), credits: Array(101).fill(null) },
    duplicate_id: { ...ordinary(), flaggedIds: ['A', 'A'] },
    unknown_role: { ...ordinary(), evidence: [{ ...ordinary().evidence[1], role: 'employee' }] },
    assertion_target: {
      ...ordinary(),
      evidence: [{ rowId: 'S', type: 'assertion', from: ordinary().from, to: ordinary().to, claim: 'test' }],
    },
    unknown_evidence: { ...ordinary(), evidence: [{ type: 'observation' }] },
    invalid_paise: { ...ordinary(), credits: [{ ...ordinary().credits[0], paise: 0 }] },
    missing_field: {},
  };
  for (const [code, packet] of Object.entries(examples)) {
    const result = errorFor(JSON.stringify(packet));
    assert.equal(result.code, code);
    assert.ok(result.line && result.column);
  }
});

test('dense conflicts emit bounded, resolvable row pointers once per warning category', () => {
  const packet = ordinary();
  packet.credits = Array.from({ length: 100 }, (_, i) => ({
    ...packet.credits[0], rowId: 'row_' + i, transactionId: 'T' + (i + 1),
  }));
  packet.evidence = Array.from({ length: 100 }, (_, i) => ({
    ...packet.evidence[0], rowId: 'doc_' + i, personId: 'P' + i,
  }));
  const issues = findings(packet);
  const refs = issues.owner_conflict;
  assert.equal(refs.length, 200);
  assert.equal(new Set(refs).size, 200);
  for (const pointer of refs) {
    const [, collection, index] = pointer.split('/');
    assert.ok(packet[collection][index].rowId);
  }
  assert.doesNotMatch(JSON.stringify(issues), /row_|doc_/);
});
