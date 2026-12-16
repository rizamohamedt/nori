import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { checkRegister } from '../eval/bank-db-check.ts';
import { append } from '../src/bank/db-history.ts';
import { createBankStore, sha } from '../src/bank/store.ts';

const source = readFileSync(new URL('../examples/bank/decoy.json', import.meta.url), 'utf8');
const start = Date.parse('2026-12-16T12:00:00.000Z');

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'nori-time-'));
  const path = join(dir, 'register.sqlite');
  let now = start;
  const store = createBankStore(path, () => now);
  const db = new DatabaseSync(path);
  t.after(() => {
    db.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const handle = store.load(source);
  return { path, store, db, handle, setTime(ms: number) { now = start + ms; } };
}

test('a preview before intake rolls back, while events in the same millisecond are valid', t => {
  const { path, store, handle, setTime } = fixture(t);
  const before = checkRegister(path);
  setTime(-10000);
  assert.throws(() => store.preview(handle, 'missing_owner'), /event time/);
  assert.equal(store.view(handle).preview, null);
  assert.deepEqual(checkRegister(path), before);
  setTime(0);
  const p = store.preview(handle, 'missing_owner');
  const receipt = store.submit(handle, p.proposalId);
  assert.equal(receipt.status, 'unresolved');
  setTime(600000);
  assert.deepEqual(store.submit(handle, p.proposalId), receipt);
  assert.equal(checkRegister(path).counts.events, 3);
});

test('a denial cannot predate the preview but remains final even when recorded after expiry', t => {
  const { path, store, handle, setTime } = fixture(t);
  setTime(1);
  const p = store.preview(handle, 'missing_owner');
  const before = checkRegister(path);
  setTime(0);
  assert.throws(() => store.deny(handle, p.proposalId), /event time/);
  assert.equal(store.view(handle).receipt.status, 'pending');
  assert.deepEqual(checkRegister(path), before);
  setTime(600002);
  assert.equal(store.deny(handle, p.proposalId).status, 'denied');
  assert.throws(() => store.submit(handle, p.proposalId), /final/);
  assert.equal(checkRegister(path).counts.denied, 1);
});

test('readback and offline checks reject hash-consistent preview drift and filing at expiry', t => {
  const { path, store, handle, db, setTime } = fixture(t);
  const p = store.preview(handle, 'missing_owner');
  // Recreate the last event with the normal hash writer, so a broken link
  // cannot be the reason verification fails.
  function replaceLast(ms: number) {
    const { entries, snapshot } = store.inspect(handle);
    function write(at: number) {
      db.prepare('DELETE FROM bank_events WHERE handle = ? AND sequence = ?').run(handle, entries.length);
      append(db, snapshot, at, entries.at(-2));
    }
    write(start + ms);
    assert.throws(() => store.inspect(handle), /approval window/);
    assert.throws(() => store.submit(handle, p.proposalId), /approval window/);
    assert.throws(() => checkRegister(path), /approval window/);
    write(Date.parse(entries.at(-1)!.at));
  }
  replaceLast(1);
  setTime(599999);
  store.submit(handle, p.proposalId);
  assert.equal(checkRegister(path).counts.unresolved, 1);
  replaceLast(600000);
});

test('a hash-consistent load time must use the exact UTC timestamp format', t => {
  const { path, store, handle, db } = fixture(t);
  const { digest } = store.view(handle);
  for (const time of ['invalid', '2026-12-16T12:00:00Z', '2026-02-30T12:00:00.000Z']) {
    const hash = sha(JSON.stringify(['nori-bank-history-v1', handle, digest, 1, null, time, 'loaded', 'loaded', null, null]));
    db.prepare('UPDATE bank_events SET at = ?, hash = ? WHERE handle = ?').run(time, hash, handle);
    assert.throws(() => checkRegister(path), /event time/);
  }
});

test('an import time bounds new decisions without dating a legacy filing', t => {
  const { path, store, handle, db, setTime } = fixture(t);
  const p = store.preview(handle, 'missing_owner');
  const filed = store.load(source);
  const q = store.preview(filed, 'missing_owner');
  const receipt = store.submit(filed, q.proposalId);
  const pending = store.view(handle);
  const completed = store.view(filed);
  db.exec('DELETE FROM bank_events');
  append(db, pending, start + 5000, undefined, true);
  append(db, completed, start + 700000, undefined, true);
  setTime(4999);
  assert.throws(() => store.submit(handle, p.proposalId), /event time/);
  setTime(5000);
  assert.equal(store.submit(handle, p.proposalId).applied, true);
  assert.deepEqual(store.submit(filed, q.proposalId), receipt);
  assert.equal(checkRegister(path).counts.unresolved, 2);
});
