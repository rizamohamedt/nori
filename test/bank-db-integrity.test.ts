import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { createBankStore, sha } from '../src/bank/store.ts';

const example = readFileSync(new URL('../examples/bank/decoy.json', import.meta.url), 'utf8');

// A separate connection lets us inject disk inconsistencies without exposing
// raw database access from the review desk.
function fixture(t: TestContext, now = Date.now) {
  const dir = mkdtempSync(join(tmpdir(), 'nori-fault-'));
  const path = join(dir, 'test.sqlite');
  const store = createBankStore(path, now);
  const db = new DatabaseSync(path);
  t.after(() => {
    db.close();
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const handle = store.load(example);
  return { path, handle, store, db };
}

test('report amounts are checked against the original before preview', t => {
  const { db, handle, store } = fixture(t);
  const report = store.view(handle).report;
  report.ledgerPaise++;
  db.prepare('UPDATE packets SET report = ?').run(JSON.stringify(report));
  assert.throws(() => store.preview(handle, 'missing_owner'), /Report does not match/);
  assert.equal(db.prepare('SELECT * FROM proposals').get(), undefined);
});

test('a changed source must still be valid even if its digest was updated', t => {
  const { db, handle, store } = fixture(t);
  const source = '{"caseId":"invalid-record"}';
  db.prepare('UPDATE packets SET source = ?, digest = ?').run(source, sha(source));
  assert.throws(() => store.view(handle), /Stored packet is invalid/);
});

test('a damaged expiry or substituted action cannot produce a filing', t => {
  const { db, handle, store } = fixture(t);
  const preview = store.preview(handle, 'missing_owner');
  const write = db.prepare('UPDATE proposals SET preview = ?');
  for (const invalid of [
    { ...preview, expiresAt: 'unknown' },
    { ...preview, proposalId: '' },
    { ...preview, action: { ...preview.action, id: 'review' } },
    { ...preview, status: 'documented' },
    { ...preview, extra: 1 },
    null,
  ]) {
    write.run(JSON.stringify(invalid));
    assert.throws(() => store.submit(handle, preview.proposalId));
  }
  write.run('{malformed-proposal');
  assert.throws(() => store.view(handle), /Unreadable bank record/);
  assert.equal(db.prepare('SELECT * FROM filings').get(), undefined);
});

test('readback and replay require a matching filing, proposal and canonical applied receipt', t => {
  const { db, handle, store } = fixture(t);
  const p = store.preview(handle, 'missing_owner');
  const receipt = store.submit(handle, p.proposalId);
  const report = String(db.prepare('SELECT report FROM filings').get()?.report);
  for (const damage of [
    "UPDATE filings SET report = '{}'",
    "UPDATE filings SET proposal = 'wrong'",
    'UPDATE proposals SET denied = 1',
    'UPDATE proposals SET denied = 2',
    "UPDATE filings SET receipt = ''",
    "UPDATE filings SET receipt = json_remove(receipt, '$.reportId')",
    "UPDATE filings SET receipt = json_set(receipt, '$.applied', json('false'))",
  ]) {
    db.exec(damage);
    assert.throws(() => store.view(handle));
    assert.throws(() => store.submit(handle, p.proposalId));
    db.prepare('UPDATE filings SET report = ?, proposal = ?, receipt = ?')
      .run(report, p.proposalId, JSON.stringify(receipt));
    db.exec('UPDATE proposals SET denied = 0');
    assert.deepEqual(store.view(handle).receipt, receipt);
  }
});

test('a skipped write cannot return an invented handle, preview or decision', t => {
  const { db, handle, store } = fixture(t);
  function ignore(action: string, fn: () => unknown) {
    db.exec('CREATE TRIGGER stop_change BEFORE ' + action + ' BEGIN SELECT RAISE(IGNORE); END');
    assert.throws(fn, /change unconfirmed/);
    db.exec('DROP TRIGGER stop_change');
  }
  ignore('INSERT ON packets', () => store.load(example));
  ignore('INSERT ON proposals', () => store.preview(handle, 'missing_owner'));
  const { proposalId } = store.preview(handle, 'missing_owner');
  ignore('UPDATE ON proposals', () => store.deny(handle, proposalId));
  ignore('INSERT ON filings', () => store.submit(handle, proposalId));
  assert.equal(store.view(handle).receipt.status, 'pending');
});

test('a storage rollback preserves the original cause and allows retry after recovery', t => {
  const { db, handle, store } = fixture(t);
  const { proposalId } = store.preview(handle, 'missing_owner');
  db.exec(`CREATE TRIGGER fault AFTER INSERT ON filings
    BEGIN SELECT RAISE(ROLLBACK, 'simulated storage failure'); END`);
  assert.throws(() => store.submit(handle, proposalId), /simulated storage failure/);
  assert.equal(store.view(handle).receipt.status, 'pending');
  db.exec('DROP TRIGGER fault');
  assert.equal(store.submit(handle, proposalId).applied, true);
});

test('a bad or reversed clock cannot extend a pending preview', t => {
  const start = Date.parse('2026-12-01T00:00:00Z');
  let time = start;
  const { store, handle } = fixture(t, () => time);
  const proposal = store.preview(handle, 'missing_owner');
  for (const unsafe of [NaN, Infinity, start - 1, start + 600000]) {
    time = unsafe;
    assert.throws(() => store.submit(handle, proposal.proposalId), /clock|expired/);
    assert.equal(store.view(handle).receipt.status, 'pending');
    assert.deepEqual(store.preview(handle, 'missing_owner'), proposal);
  }
  time = start + 599999;
  const filed = store.submit(handle, proposal.proposalId);
  assert.equal(filed.applied, true);
  time = start + 700000;
  assert.deepEqual(store.submit(handle, proposal.proposalId), filed);
});

test('a concurrent reader sees one committed case and its corresponding timeline', t => {
  const { handle, path, store } = fixture(t);
  const reader = createBankStore(path);
  t.after(() => reader.close());
  const proposal = store.preview(handle, 'missing_owner');
  const pending = reader.inspect(handle);
  assert.equal(pending.entries.at(-1)?.event, 'previewed');
  assert.equal(pending.snapshot.receipt.status, 'pending');
  const receipt = store.submit(handle, proposal.proposalId);
  const committed = reader.inspect(handle);
  assert.deepEqual(committed.snapshot.receipt, receipt);
  assert.equal(committed.entries.at(-1)?.event, 'filed');
  assert.deepEqual(committed.entries.slice(0, -1), pending.entries);
  assert.equal(pending.snapshot.receipt.status, 'pending');
});

test('a missing or modified timeline prevents further decisions on that case', t => {
  const { handle, db, store } = fixture(t);
  const { proposalId } = store.preview(handle, 'missing_owner');
  const unaffected = store.load(example);
  db.prepare("UPDATE bank_events SET hash = 'changed' WHERE handle = ? AND sequence = 1").run(handle);
  assert.throws(() => store.inspect(handle), /event chain/);
  assert.throws(() => store.submit(handle, proposalId), /event chain/);
  db.prepare('DELETE FROM bank_events WHERE handle = ?').run(handle);
  assert.throws(() => store.deny(handle, proposalId), /history/);
  assert.equal(store.view(unaffected).receipt.status, 'pending');
  assert.equal(db.prepare('SELECT * FROM filings').get(), undefined);
});

test('a timeline failure rolls back the associated filing and permits a single retry', t => {
  const { handle, db, store } = fixture(t);
  const { proposalId } = store.preview(handle, 'missing_owner');
  db.exec(`CREATE TRIGGER stop_event BEFORE INSERT ON bank_events
    WHEN NEW.event = 'filed' BEGIN SELECT RAISE(IGNORE); END`);
  assert.throws(() => store.submit(handle, proposalId), /history/);
  assert.equal(store.view(handle).receipt.status, 'pending');
  assert.equal(db.prepare('SELECT * FROM filings').get(), undefined);
  db.exec('DROP TRIGGER stop_event');
  const receipt = store.submit(handle, proposalId);
  assert.equal(receipt.applied, true);
  assert.equal(store.history(handle).filter(e => e.event === 'filed').length, 1);
});

test('a missing filed row cannot masquerade as a pending request', t => {
  const { handle, db, store } = fixture(t);
  const { proposalId } = store.preview(handle, 'missing_owner');
  store.submit(handle, proposalId);
  db.exec('DELETE FROM filings');
  assert.throws(() => store.view(handle), /event chain/);
  assert.throws(() => store.submit(handle, proposalId), /event chain/);
});

test('upload reservations coalesce across connections and reopens by exact source bytes', t => {
  const { store, path, db } = fixture(t);
  const key = sha('stable-retry');
  const result = store.reserve(example, key);
  assert.equal(result.created, true);
  const fresh = createBankStore(path);
  try {
    assert.deepEqual(fresh.reserve(example, key), { handle: result.handle, created: false });
    assert.throws(() => fresh.reserve(example + ' ', key), { code: 'IDEMPOTENCY_CONFLICT' });
    assert.notEqual(fresh.reserve(example, sha('other-try')).handle, result.handle);
    const p = fresh.preview(result.handle, 'missing_owner');
    const receipt = fresh.submit(result.handle, p.proposalId);
    assert.deepEqual(store.view(store.reserve(example, key).handle).receipt, receipt);
    assert.equal(store.history(result.handle).length, 3);
    assert.equal(db.prepare('SELECT count(*) AS n FROM bank_reservations').get()?.n, 2);
  } finally {
    fresh.close();
  }
});

test('upload key and packet are created atomically, and key substitution breaks verification', t => {
  const { store, db } = fixture(t);
  const key = sha('retry');
  assert.throws(() => store.reserve(example, 'raw-string'), /digest/);
  assert.throws(() => store.reserve('{}', key), TypeError);
  db.exec('CREATE TRIGGER skip_key BEFORE INSERT ON bank_reservations BEGIN SELECT RAISE(IGNORE); END');
  assert.throws(() => store.reserve(example, key), /unconfirmed/);
  db.exec('DROP TRIGGER skip_key');
  assert.equal(db.prepare('SELECT count(*) AS n FROM packets').get()?.n, 1);
  const result = store.reserve(example, key);
  db.prepare('UPDATE bank_reservations SET keyHash = ?').run(sha('different'));
  assert.throws(() => store.view(result.handle), /event chain/);
});

test('post-write inconsistency aborts the transaction before returning a proposal or receipt', t => {
  const { handle, store, db } = fixture(t);
  db.exec(`CREATE TRIGGER damage_preview AFTER INSERT ON proposals
    BEGIN UPDATE proposals SET preview = '{}' WHERE handle = NEW.handle; END`);
  assert.throws(() => store.preview(handle, 'missing_owner'), /expiry/);
  assert.equal(store.view(handle).preview, null);
  db.exec('DROP TRIGGER damage_preview');
  const proposal = store.preview(handle, 'missing_owner');
  db.exec(`CREATE TRIGGER damage_outcome AFTER INSERT ON bank_events
    BEGIN UPDATE bank_events SET hash = 'damaged' WHERE handle = NEW.handle; END`);
  assert.throws(() => store.submit(handle, proposal.proposalId), /event chain/);
  assert.equal(store.view(handle).receipt.status, 'pending');
  assert.equal(db.prepare('SELECT * FROM filings').get(), undefined);
});
