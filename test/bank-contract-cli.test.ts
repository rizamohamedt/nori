import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

function run(...args: string[]) {
  const { status, stdout, stderr } = spawnSync(process.execPath, ['eval/bank-lint.ts', ...args], { encoding: 'utf8' });
  return { status, stdout, stderr, rows: stdout.trim().split('\n').filter(Boolean).map(line => JSON.parse(line)) };
}

const ordinary = 'examples/bank/ordinary.json';
const decoy = 'examples/bank/decoy.json';
const conflict = 'examples/bank/conflict.json';

test('lint preserves ordering and continues after invalid or unreadable inputs without exposing file paths', t => {
  const dir = mkdtempSync(join(tmpdir(), 'nori-synthetic-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bad = join(dir, 'synthetic-private-label.json');
  writeFileSync(bad, '{"synthetic-private-label":');
  const result = run(ordinary, bad, dir, bad + '.absent', decoy);
  assert.equal(result.status, 1);
  assert.equal(result.stderr, '');
  assert.ok(!result.stdout.includes(dir));
  assert.ok(!result.stdout.includes('synthetic-private-label'));
  assert.deepEqual(result.rows.map(r => [r.input, r.error?.code ?? r.valid]), [
    [1, true], [2, 'invalid_json'], [3, 'regular_file_required'], [4, 'unavailable'], [5, true],
  ]);
  assert.ok(result.rows[4].warnings.some((w: {code: string}) => w.code === 'missing_owner'));
});

test('a partial case is valid data and absent inputs are a usage error', () => {
  const result = run(ordinary, conflict);
  assert.equal(result.status, 0);
  assert.ok(result.rows[1].warnings.some((w: {code: string}) => w.code === 'conflicting_duplicate'));
  assert.equal(run().status, 2);
});

test('strict integration gates can reject warnings without reclassifying the underlying packet', () => {
  const report = run('--strict', '--', ordinary, decoy, conflict);
  assert.equal(report.status, 1);
  assert.deepEqual(report.rows, run(ordinary, decoy, conflict).rows);
  assert.equal(run('--strict', ordinary).status, 0);
  assert.equal(run('--strict').status, 2);
  assert.equal(run('--unknown', ordinary).status, 2);
});

test('stdin keeps raw field spelling and uses one packet per invocation', () => {
  const pipe = (input: string | Buffer) => spawnSync(process.execPath, ['eval/bank-lint.ts', '-'], {
    input, encoding: 'utf8',
  });
  const source = readFileSync(ordinary, 'utf8');
  assert.equal(pipe(source).stdout, run(ordinary).stdout);
  assert.equal(JSON.parse(pipe(source.replace('4000000', '4e6')).stdout).error.code, 'invalid_paise');
  assert.equal(JSON.parse(pipe(Buffer.alloc(131073, 32)).stdout).error.code, 'file_limit');
  assert.equal(JSON.parse(pipe(Buffer.from([0xc3])).stdout).error.code, 'invalid_utf8');
  assert.equal(run('-', ordinary).status, 2);
});

test('file intake rejects oversized and malformed byte sequences before the next readable case', t => {
  const dir = mkdtempSync(join(tmpdir(), 'nori-byte-limits-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const malformed = join(dir, 'bad-bytes');
  const oversized = join(dir, 'overflow');
  const exact = join(dir, 'limit');
  writeFileSync(malformed, Buffer.from([0xff, 0xfe]));
  writeFileSync(oversized, Buffer.alloc(131073, 32));
  const fixture = readFileSync(ordinary);
  writeFileSync(exact, Buffer.concat([fixture, Buffer.alloc(131072 - fixture.length, 32)]));
  const report = run(malformed, oversized, exact);
  assert.equal(report.status, 1);
  assert.deepEqual(report.rows.map(row => row.error?.code ?? row.valid), ['invalid_utf8', 'file_limit', true]);
});
