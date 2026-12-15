import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createBankStore } from '../src/bank/store.ts';
import { registerReport } from '../eval/bank-register.ts';

const sample = (name: string) => readFileSync(new URL('../examples/bank/' + name + '.json', import.meta.url), 'utf8');
const start = Date.parse('2026-12-02T12:00:00Z');

function register(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'nori-workload-'));
  const path = join(dir, 'register.sqlite');
  let time = start;
  const store = createBankStore(path, () => time);
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  function submit(name: string, decision?: 'deny' | 'submit') {
    const handle = store.load(sample(name));
    const p = store.preview(handle, store.view(handle).report.actions[0].id);
    if (decision) store[decision](handle, p.proposalId);
    return handle;
  }
  return { path, store, submit, advance(ms: number) { time += ms; } };
}

test('the control report partitions cases exactly at the preview deadline', t => {
  const { path, store, submit, advance } = register(t);
  store.load(sample('ordinary'));
  submit('ordinary', 'submit');
  submit('conflict', 'submit');
  submit('decoy', 'deny');
  submit('decoy');
  advance(1);
  submit('ordinary');
  const before = readFileSync(path);
  const r = registerReport(path, start + 600000);
  assert.equal(r.cases, 6);
  for (const status of Object.values(r.byStatus)) assert.equal(status.cases, 1);
  assert.deepEqual(r.filed, { cases: 2, partialCases: 1, ledgerPaise: '28000000',
    familyPaise: '28000000', unattributedPaise: '0' });
  assert.deepEqual(r.unfiled, { cases: 4, partialCases: 0, ledgerPaise: '64000000',
    familyPaise: '56000000', unattributedPaise: '8000000' });
  assert.equal(r.byStatus.expired.unattributedPaise, '4000000');
  assert.equal(r.byStatus.unresolved.partialCases, 1);
  assert.equal(registerReport(path, start + 600001).byStatus.expired.cases, 2);
  assert.throws(() => registerReport(path, start), /precedes/);
  assert.deepEqual(readFileSync(path), before);
});

test('empty registers report zero workload and zero exact paise', t => {
  const { path } = register(t);
  const r = registerReport(path, start);
  assert.equal(r.cases, 0);
  assert.equal(r.filed.ledgerPaise, '0');
  assert.equal(r.unfiled.ledgerPaise, '0');
});

test('repeat diagnostics distinguish file bytes, idempotent retries and independent decisions', t => {
  const { path, store, submit } = register(t);
  const a = submit('ordinary', 'submit');
  store.submit(a, store.view(a).preview!.proposalId);
  submit('ordinary', 'submit');
  submit('ordinary', 'deny');
  submit('decoy');
  submit('decoy');
  // Same declared case and facts, different serialization.
  store.load(sample('ordinary') + '\n');
  const report = registerReport(path, start);
  assert.deepEqual(report.exactPacketBytes, { distinctInputs: 3, repeatedGroups: 2,
    additionalSubmissions: 3, groupsWithMultipleFilings: 1, groupsWithFilingsAndDenials: 1 });
  assert.equal(report.filed.cases, 2);
  assert.equal(report.filed.ledgerPaise, '32000000');
  assert.match(report.scope, /overlap/);
  assert.ok(!JSON.stringify(report).includes(store.view(a).digest));
});

test('recovery counts identify time-critical requests without suggesting another submission', t => {
  const { path, store, submit, advance } = register(t);
  store.load(sample('ordinary'));
  submit('ordinary', 'submit');
  submit('ordinary', 'deny');
  submit('conflict');
  advance(1000);
  submit('decoy');
  advance(2000);
  submit('ordinary');
  const { recovery } = registerReport(path, start + 600000);
  assert.equal(recovery.readExistingReceipt, 1);
  assert.equal(recovery.inspectOriginalSession, 2);
  assert.equal(recovery.finalDenials, 1);
  assert.equal(recovery.checkLaunchBeforeRetry, 1);
  assert.equal(recovery.expiredNoApproval, 1);
  assert.equal(recovery.nextExpiryInMs, 1000);
  assert.equal(recovery.longestExpiredByMs, 0);
  const later = registerReport(path, start + 640000).recovery;
  assert.equal(later.nextExpiryInMs, null);
  assert.equal(later.longestExpiredByMs, 40000);
  assert.equal(later.expiredNoApproval, 3);
});

test('every raw credit appears in the control totals once, and missing flags have no implied amount', t => {
  const { path, store } = register(t);
  const compound = JSON.parse(sample('conflict'));
  compound.flaggedIds.push('T5');
  compound.credits.push({ ...compound.credits[0], rowId: 'copy' });
  compound.credits.push({ ...compound.credits[1], rowId: 'elsewhere', recipientId: 'another' });
  store.load(JSON.stringify(compound));
  const report = registerReport(path, start);
  assert.equal(report.evidence.creditRows, 7);
  assert.equal(report.evidence.countedTransfers, 3);
  assert.equal(report.evidence.coalescedCopies, 1);
  assert.equal(report.evidence.excludedScopeRows, 1);
  assert.equal(report.evidence.withheldGroups, 1);
  assert.equal(report.evidence.withheldRows, 2);
  assert.equal(report.evidence.missingFlags, 1);
  assert.equal(report.unfiled.ledgerPaise, '12000000');
  assert.equal(report.evidence.fundsOrigin, 'unverified');
  assert.equal(report.evidence.alertDisposition, 'open');
});

test('the CLI accepts explicit UTC, masks identifiers and emits no partial report after integrity failure', t => {
  const { path, submit, store } = register(t);
  const handle = submit('ordinary', 'submit');
  const packet = store.view(handle);
  const command = fileURLToPath(new URL('../eval/bank-register.ts', import.meta.url));
  const run = (time: string) => spawnSync(process.execPath, [command, path, '--as-of', time], { encoding: 'utf8' });
  const result = run('2026-12-02T12:00:00Z');
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  assert.deepEqual(JSON.parse(result.stdout), { ok: true, ...registerReport(path, start) });
  for (const text of [path, handle, packet.digest, packet.packet.alertReason, packet.packet.caseId,
    packet.receipt.receiptId!, packet.receipt.reportId!, packet.preview!.proposalId]) {
    assert.ok(!result.stdout.includes(text));
  }
  assert.equal(run('2026-02-30T12:00:00Z').status, 2);
  const db = new DatabaseSync(path);
  db.exec("UPDATE filings SET receipt = 'damaged'");
  db.close();
  const failed = run('2026-12-02T12:00:00.500Z');
  assert.equal(failed.status, 1);
  assert.equal(failed.stdout, '{"ok":false}\n');
  assert.equal(failed.stderr, '');
});
