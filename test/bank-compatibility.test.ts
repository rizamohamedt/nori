import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { assertionFirstReport, review } from '../src/bank/engine.ts';
import { filing } from '../src/bank/filing.ts';
import { parsePacket } from '../src/bank/parse.ts';
import { createBankStore, sha } from '../src/bank/store.ts';
import { verifyFiling } from '../src/bank/verify.ts';

const source = readFileSync(new URL('../examples/bank/decoy.json', import.meta.url), 'utf8');
// Hashes of the approved content from the two historical engines on this exact fixture.
const originalDigest = '0ac9c8327970572cc9a8cd13bb78358eb0781aa25de2d20dbfc9d30f4e40965b'; // d4ca542
const ontologyDigest = '95295a4cc2785b386a466a9994cb7ca0ed11d1dec3dd3687c10ff315b53eecc9'; // a5e2cc8

test('new approvals retain the original digest with either evidence engine', t => {
  const store = createBankStore();
  t.after(() => store.close());
  const handle = store.load(source);
  const proposal = store.preview(handle, 'missing_owner');
  assert.equal(proposal.reportDigest, originalDigest);
  store.submit(handle, proposal.proposalId);
  const artifact = JSON.stringify(filing(store.view(handle), false));
  assert.equal(verifyFiling(source, artifact).reportDigest, originalDigest);
});

test('importing a public ontology register preserves its approval, receipt and exported content bytes', t => {
  const dir = mkdtempSync(join(tmpdir(), 'nori-compat-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'bank.sqlite');
  createBankStore(path).close();
  const packet = parsePacket(source);
  const report = assertionFirstReport(review(packet));
  const action = report.actions[0];
  const digest = sha(source);
  const status = 'unresolved';
  const content = JSON.stringify({ digest, caseId: packet.caseId, status, report, action,
    fundsOrigin: 'unverified', alertDisposition: 'open' });
  assert.equal(sha(content), ontologyDigest);

  const now = Date.UTC(2026, 11, 16);
  const expiresAt = new Date(now + 600000).toISOString();
  const handle = randomUUID();
  const pending = randomUUID();
  const proposalId = randomUUID();
  const pendingId = randomUUID();
  const receipt = { applied: true, proposalId, digest, reportDigest: ontologyDigest, status,
    receiptId: randomUUID(), reportId: randomUUID() };
  const db = new DatabaseSync(path);
  try {
    db.exec('DROP TABLE bank_reservations; DROP TABLE bank_events; PRAGMA application_id = 0; PRAGMA user_version = 0');
    for (const [id, proposal] of [[handle, proposalId], [pending, pendingId]]) {
      db.prepare('INSERT INTO packets VALUES (?, ?, ?, ?)').run(id, digest, source, JSON.stringify(report));
      db.prepare('INSERT INTO proposals (handle, preview) VALUES (?, ?)').run(id, JSON.stringify({
        proposalId: proposal, digest, action, status, reportDigest: ontologyDigest, expiresAt,
      }));
    }
    db.prepare('INSERT INTO filings VALUES (?, ?, ?, ?)').run(handle, proposalId, content, JSON.stringify(receipt));
  } finally { db.close(); }

  const imported = createBankStore(path, () => now);
  try {
    assert.deepEqual(imported.submit(handle, proposalId), receipt);
    assert.deepEqual(imported.history(handle).map(e => e.event), ['imported']);
    assert.equal(imported.submit(pending, pendingId).applied, true);
  } finally { imported.close(); }
  const reopened = createBankStore(path);
  t.after(() => reopened.close());
  for (const id of [handle, pending]) {
    const exported = filing(reopened.view(id), false);
    assert.equal(JSON.stringify(exported.content), content);
    const artifact = JSON.stringify(exported);
    assert.equal(verifyFiling(source, artifact, sha(artifact)).reportDigest, ontologyDigest);
  }

  // A hybrid layout has the same semantic values but was never an accepted encoding.
  const changed = filing(reopened.view(handle), false);
  changed.content.report.transfers[0] = review(packet).transfers[0];
  changed.receipt.reportDigest = sha(JSON.stringify(changed.content));
  assert.throws(() => verifyFiling(source, JSON.stringify(changed)), /recomputed/);
});
