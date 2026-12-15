import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { createBankStore, sha } from '../src/bank/store.ts';
import { filing } from '../src/bank/filing.ts';
import { verifyFiling } from '../src/bank/verify.ts';

function example(name: string) {
  const source = readFileSync(new URL('../examples/bank/' + name + '.json', import.meta.url), 'utf8');
  const db = createBankStore();
  try {
    const h = db.load(source);
    const p = db.preview(h, db.view(h).report.actions[0].id);
    db.submit(h, p.proposalId);
    return { source, artifact: JSON.stringify(filing(db.view(h), false)) };
  } finally { db.close(); }
}

test('replay checks exact exported contents, full source bytes and external file anchor', () => {
  for (const sample of ['ordinary', 'decoy', 'conflict']) {
    const { source, artifact } = example(sample);
    const result = verifyFiling(source, artifact, sha(artifact));
    assert.equal(result.status, sample === 'ordinary' ? 'documented' : 'unresolved');
    assert.equal(result.mode, 'rehearsal');
    assert.ok(result.anchored);
    assert.throws(() => verifyFiling(source + ' ', artifact), /packet digest/);
    assert.throws(() => verifyFiling(source, artifact, sha(source)), /hash/);
    assert.throws(() => verifyFiling(source, artifact.replace('{', '{"unit":"rupees",')), /recomputed/);
  }
});

test('a recomputed report hash cannot legitimize a changed amount or evidence path', () => {
  const { source, artifact } = example('decoy');
  const data = JSON.parse(artifact);
  data.content.report.transfers[3].ownerIds.push('O1');
  data.content.report.familyPaise += 1;
  data.receipt.reportDigest = sha(JSON.stringify(data.content));
  assert.throws(() => verifyFiling(source, JSON.stringify(data)), /recomputed/);
  data.content.action.id = 'review';
  assert.throws(() => verifyFiling(source, JSON.stringify(data)), /follow-up/);
});

test('offline filing verifier returns machine readable results without echoing local inputs', t => {
  const dir = mkdtempSync(join(tmpdir(), 'nori-verify-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { source, artifact } = example('ordinary');
  const packet = join(dir, 'packet.json');
  const report = join(dir, 'filing.json');
  writeFileSync(packet, source);
  writeFileSync(report, artifact);
  const run = (...args: string[]) => spawnSync(process.execPath, ['eval/bank-verify.ts', ...args], { encoding: 'utf8' });
  const result = run(packet, report, sha(artifact));
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout).anchored, true);
  assert.equal(JSON.parse(run(packet, report).stdout).anchored, false);
  assert.equal(run(packet).status, 2);
  assert.equal(run(packet, report, 'invalid').status, 2);
  assert.equal(run(packet, report, sha(source)).status, 1);
  writeFileSync(packet, Buffer.from([0xff]));
  const rejected = run(packet, report);
  assert.equal(rejected.status, 1);
  assert.equal(rejected.stdout, '');
  assert.ok(!rejected.stderr.includes(dir));
});
