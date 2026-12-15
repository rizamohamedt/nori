import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { createBankStore } from '../src/bank/store.ts';

function filename(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'nori-schema-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'register.sqlite');
}

test('startup leaves unrelated files, partial schema and unknown versions alone', t => {
  for (const initial of [
    'CREATE TABLE user_records (item TEXT)',
    'CREATE TABLE packets (handle TEXT)',
    'PRAGMA user_version = 999',
    'PRAGMA application_id = 7',
  ]) {
    const path = filename(t);
    const db = new DatabaseSync(path);
    try {
      db.exec(initial);
      const read = () => ['SELECT * FROM sqlite_schema', 'PRAGMA user_version', 'PRAGMA application_id']
        .map(sql => db.prepare(sql).all());
      const before = read();
      assert.throws(() => createBankStore(path), /Unknown bank register/);
      assert.deepEqual(read(), before);
    } finally {
      db.close();
    }
  }
});

test('a current register with a missing table or orphaned filing fails closed', t => {
  for (const damage of [
    'DROP TABLE filings',
    "INSERT INTO filings VALUES ('unknown', 'unknown', '{}', '{}')",
  ]) {
    const path = filename(t);
    createBankStore(path).close();
    const db = new DatabaseSync(path);
    db.exec('PRAGMA foreign_keys = OFF');
    db.exec(damage);
    db.close();
    assert.throws(() => createBankStore(path), /bank register/);
  }
});

test('upgrade an unversioned register without fabricating history or changing receipts', t => {
  const path = filename(t);
  const source = readFileSync(new URL('../examples/bank/ordinary.json', import.meta.url), 'utf8');
  const before = createBankStore(path);
  const pending = before.load(source);
  const approved = before.load(source);
  const denied = before.load(source);
  const p = before.preview(pending, 'review');
  const a = before.preview(approved, 'review');
  const receipt = before.submit(approved, a.proposalId);
  const d = before.preview(denied, 'review');
  before.deny(denied, d.proposalId);
  before.close();

  // The original version had these three application tables and no file markers.
  const db = new DatabaseSync(path);
  db.exec('DROP TABLE bank_reservations; DROP TABLE bank_events; PRAGMA application_id = 0; PRAGMA user_version = 0');
  db.close();
  const now = Date.now();
  const after = createBankStore(path, () => now);
  try {
    for (const handle of [approved, pending, denied]) {
      const events = after.history(handle);
      assert.equal(events.length, 1);
      assert.equal(events[0].event, 'imported');
      assert.equal(events[0].at, new Date(now).toISOString());
    }
    assert.deepEqual(after.submit(approved, a.proposalId), receipt);
    assert.throws(() => after.submit(denied, d.proposalId), /final/);
    assert.equal(after.submit(pending, p.proposalId).applied, true);
    assert.deepEqual(after.history(pending).map(e => e.event), ['imported', 'filed']);
  } finally {
    after.close();
  }
  const reopened = createBankStore(path);
  assert.equal(reopened.history(approved).length, 1);
  reopened.close();
});

test('legacy receipt inconsistencies roll back the whole upgrade including prior imports', t => {
  const path = filename(t);
  const source = readFileSync(new URL('../examples/bank/ordinary.json', import.meta.url), 'utf8');
  const store = createBankStore(path);
  store.load(source);
  const second = store.load(source);
  const proposal = store.preview(second, 'review');
  const receipt = store.submit(second, proposal.proposalId);
  store.close();
  const db = new DatabaseSync(path);
  try {
    db.exec('DROP TABLE bank_reservations; DROP TABLE bank_events; PRAGMA application_id = 0; PRAGMA user_version = 0');
    const write = db.prepare('UPDATE filings SET receipt = ?');
    write.run(JSON.stringify({ ...receipt, reportId: receipt.receiptId }));
    assert.throws(() => createBankStore(path), /Ambiguous bank record identifiers/);
    assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 0);
    assert.equal(db.prepare("SELECT * FROM sqlite_schema WHERE name = 'bank_events'").get(), undefined);
    write.run(JSON.stringify(receipt));
    const restored = createBankStore(path);
    assert.deepEqual(restored.view(second).receipt, receipt);
    restored.close();
  } finally {
    db.close();
  }
});

test('registers with existing event chains acquire upload bindings without rewriting history', t => {
  const path = filename(t);
  const old = createBankStore(path);
  const handle = old.load(readFileSync(new URL('../examples/bank/ordinary.json', import.meta.url), 'utf8'));
  const entries = old.history(handle);
  old.close();
  const db = new DatabaseSync(path);
  db.exec('DROP TABLE bank_reservations; PRAGMA user_version = 2');
  db.close();
  const upgraded = createBankStore(path);
  assert.deepEqual(upgraded.history(handle), entries);
  upgraded.close();
});
