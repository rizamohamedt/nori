import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';

const ordinary = 'examples/bank/ordinary.json';
const decoy = 'examples/bank/decoy.json';
const source = readFileSync(ordinary, 'utf8');
const sha = (input: string) => createHash('sha256').update(input).digest('hex');

function run(...args: string[]) {
  const result = spawnSync(process.execPath, ['eval/bank-diff.ts', ...args], { encoding: 'utf8' });
  assert.ifError(result.error);
  return result;
}

function compare(...args: string[]) {
  const { status, stdout, stderr } = run(...args);
  assert.equal(status, 0, stderr);
  assert.equal(stderr, '');
  return JSON.parse(stdout);
}

function rejected(...args: string[]) {
  const { status, stdout, stderr } = run(...args);
  assert.equal(status, 1);
  assert.equal(stdout, '');
  assert.doesNotMatch(stderr, /SYNTHETIC_MARKER|CASE4714|River Linden/);
  return JSON.parse(stderr);
}

function scratch(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'SYNTHETIC_MARKER-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'packet.json');
}

test('a sender correction moves attribution without changing the ledger or exposing source IDs by default', () => {
  const summary = compare(ordinary, decoy);
  assert.equal(summary.revision, 'credits');
  assert.deepEqual(summary.inputDigest, { before: sha(source), after: sha(readFileSync(decoy, 'utf8')) });
  assert.deepEqual(summary.change, { ledgerPaise: 0, familyPaise: -4000000, unattributedPaise: 4000000 });
  assert.equal(summary.priority.after, 'missing_owner');
  assert.doesNotMatch(JSON.stringify(summary), /CASE4714|River Linden|"T4"|"C4"|\/credits\//);
  const detail = compare('--details', '--', ordinary, decoy);
  assert.deepEqual(detail.change, summary.change);
  assert.deepEqual(detail.sources, [{
    rowId: 'C4', fields: ['senderId'], before: '/credits/3', after: '/credits/3', status: 'edited',
  }]);
  assert.deepEqual(detail.movements.filter((row: { changed: boolean }) => row.changed)
    .map((row: { transactionId: string }) => row.transactionId), ['T4']);
  assert.doesNotMatch(JSON.stringify(detail), /River Linden|Review the context/);
});

test('conflicting credit rows leave a partial ledger and a withheld movement', () => {
  const result = compare(ordinary, 'examples/bank/conflict.json');
  assert.equal(result.after.partial, true);
  assert.equal(result.after.counted, 3);
  assert.equal(result.transitions[0].after, 'withheld');
  assert.equal(result.turnover.removed.ledgerPaise, 4000000);
});

test('different scopes and malformed amounts stop the comparison without leaking packet values', t => {
  const path = scratch(t);
  writeFileSync(path, source.replace('CASE4714', 'SYNTHETIC_MARKER'));
  assert.deepEqual(rejected('--details', ordinary, path), { error: { code: 'incompatible_scope' } });
  writeFileSync(path, source.replace('4000000', '4e6'));
  const bad = rejected(ordinary, path);
  assert.equal(bad.input, 2);
  assert.equal(bad.error.code, 'invalid_paise');
  assert.deepEqual(bad.error.pointers, ['/credits/0/paise']);
  writeFileSync(path, source.replace('4000000', '4000000,"paise":4000000'));
  assert.equal(rejected(path, ordinary).error.code, 'duplicate_field');
});

test('UTF-8 intake keeps all bytes through the size limit and rejects invalid encodings', t => {
  const path = scratch(t);
  const exact = source + ' '.repeat(131072 - Buffer.byteLength(source));
  writeFileSync(path, exact);
  const result = compare(ordinary, path);
  assert.equal(result.revision, 'format_only');
  assert.equal(result.inputDigest.after, sha(exact));
  writeFileSync(path, exact + ' ');
  assert.equal(rejected(ordinary, path).error.code, 'file_limit');
  writeFileSync(path, Buffer.from([0xc3]));
  assert.equal(rejected(ordinary, path).error.code, 'invalid_utf8');
});

test('one leading UTF-8 BOM changes only the raw digest, preserving validation of marked packets', t => {
  const path = scratch(t);
  const marked = '\uFEFF' + source;
  writeFileSync(path, marked);
  const result = compare(ordinary, path);
  assert.equal(result.revision, 'format_only');
  assert.deepEqual(result.inputDigest, { before: sha(source), after: sha(marked) });
  assert.deepEqual(result.change, { ledgerPaise: 0, familyPaise: 0, unattributedPaise: 0 });
  writeFileSync(path, marked.replace('4000000', '4e6'));
  const bad = rejected(path, ordinary);
  assert.equal(bad.input, 1);
  assert.equal(bad.error.code, 'invalid_paise');
  assert.deepEqual(bad.error.pointers, ['/credits/0/paise']);
  writeFileSync(path, '\uFEFF' + marked);
  assert.equal(rejected(ordinary, path).error.code, 'invalid_json');
});

test('file errors omit paths and command usage errors are distinct from packet failures', t => {
  const path = scratch(t);
  assert.equal(rejected(path, ordinary).error.code, 'unavailable');
  assert.equal(rejected(ordinary, 'examples/bank').error.code, 'regular_file_required');
  symlinkSync(join(process.cwd(), ordinary), path);
  assert.equal(rejected(ordinary, path).error.code, 'regular_file_required');
  for (const args of [[ordinary], ['--unknown', ordinary], [ordinary, decoy, path]]) {
    const result = run(...args);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.match(result.stderr, /^Usage:/);
  }
});
