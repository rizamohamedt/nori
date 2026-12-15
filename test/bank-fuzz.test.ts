import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { matchesTotals, parseFuzzArgs } from '../eval/bank-fuzz.ts';

test('fuzz defaults and both unsigned 32-bit seed endpoints remain reproducible', () => {
  assert.deepEqual(parseFuzzArgs([]), { count: 3000, seeds: [1, 2, 3] });
  assert.deepEqual(parseFuzzArgs(['4']), { count: 4, seeds: [1, 2, 3] });
  assert.deepEqual(parseFuzzArgs(['2', '0,4294967295']), { count: 2, seeds: [0, 4294967295] });
});

test('fuzz CLI rejects empty runs, malformed counts and seeds that would repeat or wrap', () => {
  for (const count of ['', '0', '-2', '0.5', '2e2', 'Infinity', 'NaN', '9007199254740992']) {
    assert.equal(parseFuzzArgs([count]), null);
  }
  for (const seeds of ['', '1,', '2,,3', '-1', '1.5', '0x2', '4294967296', '2,2', '1,01']) {
    assert.equal(parseFuzzArgs(['1', seeds]), null);
  }
  assert.equal(parseFuzzArgs(['1', '2', '3']), null);
});

test('a matching subtotal cannot hide a wrong ledger, missing label or wrong partial status', () => {
  const expected = { ledger: 400, partial: true, family: 0, unattributed: 400 };
  const text = 'Counted (partial) 400 paise [C1].\nDocumented family 0 paise. Without that link 400 paise [/credits].';
  assert.ok(matchesTotals(text, expected));
  assert.ok(!matchesTotals(text.replace('400', '401'), expected));
  assert.ok(!matchesTotals(text.replace('Counted', 'Unknown'), expected));
  assert.ok(!matchesTotals(text.replace(' (partial)', ''), expected));
  assert.ok(!matchesTotals(text.replace('family 0', 'family 1'), expected));
  assert.ok(!matchesTotals(text.replace('link 400', 'link 0'), expected));
});

test('the command runs each seed once and rejects invalid batches before reporting any score', () => {
  const run = (...args: string[]) =>
    spawnSync(process.execPath, ['eval/bank-fuzz.ts', ...args], { encoding: 'utf8', timeout: 15000 });
  const result = run('3', '0,42');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.stdout.trim().split('\n').map(line => line.split(' · ').slice(0, 3)), [
    ['fuzz seed 0', 'cases 3', 'mismatches 0'],
    ['fuzz seed 42', 'cases 3', 'mismatches 0'],
  ]);
  for (const args of [['0'], ['-1'], ['1', '1,2,1']]) {
    const bad = run(...args);
    assert.equal(bad.status, 2);
    assert.equal(bad.stdout, '');
    assert.match(bad.stderr, /positive integer/);
  }
});
