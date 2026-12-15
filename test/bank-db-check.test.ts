import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkRegister } from '../eval/bank-db-check.ts';
import { createBankStore } from '../src/bank/store.ts';

function filename(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'nori-check-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'private-register.sqlite');
}
const command = fileURLToPath(new URL('../eval/bank-db-check.ts', import.meta.url));
const source = readFileSync(new URL('../examples/bank/ordinary.json', import.meta.url), 'utf8');

test('the offline check reports only counts and leaves the original file unchanged', t => {
  const path = filename(t);
  const store = createBankStore(path);
  try {
    for (const decision of ['preview', 'deny', 'submit'] as const) {
      const handle = store.load(source);
      const p = store.preview(handle, 'review');
      if (decision !== 'preview') store[decision](handle, p.proposalId);
    }
    store.load(source);
    const initial = readFileSync(path);
    const result = spawnSync(process.execPath, [command, path], { encoding: 'utf8' });
    assert.equal(result.status, 0);
    assert.deepEqual(JSON.parse(result.stdout), {
      ok: true, cases: 4, events: 9, loaded: 1, pending: 1, denied: 1, documented: 1, unresolved: 0,
    });
    assert.equal(result.stderr, '');
    assert.deepEqual(readFileSync(path), initial);
  } finally {
    store.close();
  }
});

test('offline checks never create, migrate or repair a file, and failures omit the case path', t => {
  const path = filename(t);
  assert.throws(() => checkRegister(path));
  assert.equal(existsSync(path), false);
  const store = createBankStore(path);
  store.load(source);
  store.close();
  const db = new DatabaseSync(path);
  db.exec("UPDATE packets SET report = 'invalid'");
  const result = spawnSync(process.execPath, [command, path], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '{"ok":false}\n');
  assert.equal(result.stderr, '');
  db.exec('DROP TABLE bank_reservations; DROP TABLE bank_events; PRAGMA user_version = 0; PRAGMA application_id = 0');
  const before = readFileSync(path);
  assert.throws(() => checkRegister(path), /current bank register/);
  assert.deepEqual(readFileSync(path), before);
  db.close();
});

test('a separately retained register fingerprint detects an older but valid backup', t => {
  const path = filename(t);
  const store = createBankStore(path);
  try {
    const handle = store.load(source);
    const before = checkRegister(path);
    const { proposalId } = store.preview(handle, 'review');
    store.submit(handle, proposalId);
    const after = checkRegister(path);
    assert.notEqual(before.fingerprint, after.fingerprint);
    store.submit(handle, proposalId);
    assert.deepEqual(checkRegister(path, after.fingerprint), after);
    const run = (...args: string[]) => spawnSync(process.execPath, [command, path, ...args], { encoding: 'utf8' });
    assert.equal(JSON.parse(run('--fingerprint').stdout).fingerprint, after.fingerprint);
    assert.equal(run('--expect', after.fingerprint).status, 0);
    assert.equal(run('--expect', before.fingerprint).status, 1);
    assert.equal(run('--expect', 'invalid').status, 2);
  } finally {
    store.close();
  }
});
