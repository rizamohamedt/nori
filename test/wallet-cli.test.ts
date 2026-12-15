import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';

const sample = 'examples/wallet/three-wallets.json';
const source = readFileSync(sample, 'utf8');

function scratch(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'WALLET_FIXTURE-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function run(expected: number, ...args: string[]) {
  const result = spawnSync(process.execPath, ['src/wallet/cli.ts', ...args], { encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.status, expected, result.stderr);
  if (expected === 0) assert.equal(result.stderr, '');
  else {
    assert.equal(result.stdout, '');
    assert.ok(result.stderr.trim());
    assert.doesNotMatch(result.stderr, /WALLET_FIXTURE|0xaaaaaaaa|9007199254740993/);
  }
  return result;
}

test('wallet CLI requires one regular file and omits input paths on errors', t => {
  const dir = scratch(t);
  const path = join(dir, 'case.json');
  run(1);
  run(1, sample, path);
  run(1, dir);
  run(1, path);
  symlinkSync(resolve(sample), path);
  run(1, path);
});

test('wallet CLI keeps a single UTF-8 marker inside the raw 128 KiB limit', t => {
  const path = join(scratch(t), 'case.json');
  const marked = '\uFEFF' + source;
  const exact = marked + ' '.repeat(131072 - Buffer.byteLength(marked));
  writeFileSync(path, exact);
  assert.equal(run(0, path).stdout, run(0, sample).stdout);
  writeFileSync(path, exact + ' ');
  assert.match(run(1, path).stderr, /128 KiB/);
  writeFileSync(path, '\uFEFF' + marked);
  run(1, path);
  writeFileSync(path, Buffer.concat([Buffer.from(source), Buffer.from([0xc3])]));
  run(1, path);
});
