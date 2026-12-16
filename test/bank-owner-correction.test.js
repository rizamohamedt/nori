import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { correctionDetails } from '../public/bank/app.js';
import { createApp } from '../src/server.js';

const packet = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));

async function compareDenied(t, original, revised) {
  const server = createApp({ bankPath: ':memory:' });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/bank';
  async function request(path, body, status = 200) {
    const response = await fetch(url + path, body === undefined ? {} : {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal(response.status, status);
    return response.json();
  }
  const { handle, preview } = await request('', original, 201);
  const path = '/' + handle;
  const denied = await request(path + '/decision', { proposalId: preview.proposalId, decision: 'deny' });
  assert.equal(denied.receipt.status, 'denied');
  const result = await request(path + '/revision', revised);
  assert.deepEqual(await request(path), denied);
  await request(path + '/filing.json', undefined, 422);
  return result;
}

test('correcting one of two accounts changes the leading person without changing any verdict or total', async t => {
  const original = packet('../eval/owner-challenge/X01.json');
  const revised = structuredClone(original);
  // The early parent record covers the 6 October credit only. Both later
  // bookings on A75239 still lack a relationship, but now belong to PNEW.
  for (const id of ['Edea83', 'E2a175']) revised.evidence.find(e => e.rowId === id).personId = 'PNEW';
  const result = await compareDenied(t, original, revised);
  assert.equal(result.changed, true);
  assert.deepEqual(result.change, { ledgerPaise: 0, familyPaise: 0, unattributedPaise: 0 });
  assert.deepEqual(result.flaggedChange, { ...result.change, gapPaise: 0 });
  assert.deepEqual(result.prior, result.next);
  assert.deepEqual(result.leadingPerson, {
    before: {
      personId: 'Pa900c', gapPaise: 751596614, flaggedGapPaise: 418988833,
      senderIds: ['A75239', 'Ae9aeb'], transactionIds: ['Tafadf', 'Tbbb21', 'Tf052b', 'Tf251d'],
    },
    after: {
      personId: 'P19cf9', gapPaise: 499222941, flaggedGapPaise: 499222941,
      senderIds: ['A17a35'], transactionIds: ['T79505', 'T87366'],
    },
  });
  assert.deepEqual(result.shifts.map(row => row.transactionId), ['T72130', 'Tafadf', 'Tf251d']);
  for (const { before, after } of result.shifts) {
    assert.equal(before.verdict, after.verdict);
    assert.equal(before.personId, 'Pa900c');
    assert.equal(after.personId, 'PNEW');
  }
  const html = correctionDetails(result).value;
  for (const label of ['Leading relationship gap', 'Pa900c', 'P19cf9', 'PNEW', '₹75,15,966.14', '₹49,92,229.41']) {
    assert.ok(html.includes(label), 'Missing correction detail: ' + label);
  }
  assert.doesNotMatch(html, /S\. Jain|The second account belongs|data-act=|<button/);
});

test('missing or disputed owners cannot inherit the previous relationship gap', async t => {
  const original = packet('../examples/bank/ordinary.json');
  original.evidence = original.evidence.filter(e => e.type === 'ownership');
  const revised = structuredClone(original);
  const owner = revised.evidence[0];
  owner.to = owner.from;
  revised.evidence.push({ ...owner, rowId: 'O2', personId: 'P2' });
  const result = await compareDenied(t, original, revised);
  assert.equal(result.leadingPerson.before.personId, 'P1');
  assert.equal(result.leadingPerson.after, null);
  assert.equal(result.flaggedChange.gapPaise, 0);
  assert.deepEqual(result.shifts.map(({ after }) => after.verdict),
    ['owner_conflict', 'missing_owner', 'missing_owner', 'missing_owner']);
  for (const { before, after } of result.shifts) {
    assert.equal(before.personId, 'P1');
    assert.equal(after.personId, null);
  }
  assert.doesNotMatch(correctionDetails(result).value, /undefined|\bnull\b/);
});

test('a changed disputed owner remains visible even when the review is identical', async t => {
  const original = packet('../examples/bank/ordinary.json');
  original.evidence.push({ ...original.evidence[0], rowId: 'O2', personId: 'P2' });
  const revised = structuredClone(original);
  revised.evidence.at(-1).personId = 'P3';
  const result = await compareDenied(t, original, revised);
  assert.equal(result.changed, false);
  const html = correctionDetails(result).value;
  assert.match(html, /original denial stands/);
  assert.match(html, /O2 · edited personId/);
  assert.match(html, /Affected transfers · T1, T2, T3, T4/);
  assert.doesNotMatch(html, /<button|P2|P3|Documented owner/);
});
