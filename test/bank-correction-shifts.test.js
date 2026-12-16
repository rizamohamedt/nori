import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createApp } from '../src/server.js';
import { correctionDetails } from '../public/bank/app.js';

const sample = name => JSON.parse(readFileSync(new URL('../examples/bank/' + name + '.json', import.meta.url), 'utf8'));

async function deniedCase(t, packet) {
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
  const { handle, preview } = await request('', packet, 201);
  const path = '/' + handle;
  const compare = (input, status) => request(path + '/revision', input, status);
  await compare(packet, 409);
  const denied = await request(path + '/decision', { proposalId: preview.proposalId, decision: 'deny' });
  return {
    compare,
    async checkUnchanged() {
      assert.equal(denied.receipt.status, 'denied');
      assert.deepEqual(await request(path), denied);
      await request(path + '/filing.json', undefined, 422);
    },
  };
}

test('opposite moves expose a new flagged gap even when all totals and the priority stay fixed', async t => {
  const packet = sample('decoy');
  packet.flaggedIds = ['T1', 'T2', 'T3', 'T5'];
  const { compare, checkUnchanged } = await deniedCase(t, packet);
  packet.credits[2].senderId = 'AC2';
  packet.credits[3].senderId = 'AC1';
  const result = await compare(packet);
  assert.deepEqual(result.change, { ledgerPaise: 0, familyPaise: 0, unattributedPaise: 0 });
  assert.deepEqual(result.prior, result.next);
  assert.deepEqual(result.affected, ['T3', 'T4']);
  assert.deepEqual(result.flaggedChange, {
    ledgerPaise: 0, familyPaise: -4000000, unattributedPaise: 4000000, gapPaise: 4000000,
  });
  assert.deepEqual(result.shifts.map(r => [r.transactionId, r.before.verdict, r.after.verdict]),
    [['T3', 'family', 'missing_owner'], ['T4', 'missing_owner', 'family']]);
  assert.deepEqual(result.evidencePaths, [['O1', 'R1']]);
  const view = correctionDetails(result).value;
  assert.match(view, /Increases ₹40,000.00 · Decreases ₹40,000.00/);
  assert.match(view, /Flagged evidence gaps · \+₹40,000.00/);
  assert.match(view, /T3[\s\S]+Family link[\s\S]+O1, R1[\s\S]+Owner missing[\s\S]+\/flaggedIds\/2[\s\S]+C3/);
  assert.match(view, /T4[\s\S]+Unflagged[\s\S]+C4[\s\S]+Family link/);
  assert.match(view, /fresh decision/);
  assert.doesNotMatch(view, /data-act=|<button/);
  await checkUnchanged();
});

test('documented other and missing evidence can trade places inside the flagged remainder', async t => {
  const packet = sample('ordinary');
  packet.evidence[1].role = 'other';
  const { compare } = await deniedCase(t, packet);
  packet.evidence[1].to = '2026-12-10';
  const result = await compare(packet);
  assert.equal(result.flaggedChange.unattributedPaise, 0);
  assert.equal(result.flaggedChange.gapPaise, 4000000);
  const view = correctionDetails(result).value;
  assert.match(view, /Documented other · -₹40,000.00/);
  assert.match(view, /Flagged evidence gaps · \+₹40,000.00/);
  assert.match(view, /Documented other relationship[\s\S]+Relationship missing/);
  packet.flaggedIds.pop();
  const unflagged = await compare(packet);
  assert.equal(unflagged.flaggedChange.gapPaise, 0);
  assert.equal(unflagged.flaggedChange.unattributedPaise, -4000000);
  assert.equal(unflagged.shifts.find(row => row.transactionId === 'T4').after.flagPointer, null);
});

test('unpriced flags, conflicts and scope exclusions retain their own references and no amount', async t => {
  const packet = sample('conflict');
  packet.flaggedIds.push('Absent');
  const { compare, checkUnchanged } = await deniedCase(t, packet);
  await compare({ ...packet, recipientPersonId: 'P8' }, 409);
  packet.flaggedIds[4] = 'New';
  packet.credits[4].date = '2026-12-20';
  packet.credits[1].recipientId = 'Elsewhere';
  const result = await compare(packet);
  assert.deepEqual(result.affected, ['Absent', 'New', 'T2', 'T4']);
  const [removed, added, excluded, resolved] = result.shifts;
  assert.equal(removed.before.flagPointer, '/flaggedIds/4');
  assert.equal(added.after.flagPointer, '/flaggedIds/4');
  for (const side of [removed.before, removed.after, added.before, added.after, excluded.after, resolved.before]) {
    assert.equal(side.paise, null);
  }
  assert.deepEqual(resolved.after.creditIds, ['C4']);
  assert.equal(resolved.after.paise, 4000000);
  assert.equal(result.flaggedChange.gapPaise, 0);
  const view = correctionDetails(result).value;
  assert.match(view, /Missing flagged ID · Amount unknown\s+· Flagged \/flaggedIds\/4/);
  assert.match(view, /Different recipient · C2 · No amount assigned/);
  assert.match(view, /Conflicting duplicates · withheld · C4, C5 · No amount assigned/);
  assert.match(view, /Outside period · C5 · No amount assigned/);
  assert.doesNotMatch(view, /₹40,000.01/);
  await checkUnchanged();
});

test('a changed role is visible even when the verdict, row IDs and amounts stay the same', async t => {
  const packet = sample('ordinary');
  const { compare } = await deniedCase(t, packet);
  packet.evidence[1].role = 'sibling';
  const result = await compare(packet);
  assert.equal(result.changed, true);
  assert.equal(result.change.familyPaise, 0);
  assert.deepEqual(result.sourceEdits, [{ rowId: 'R1', status: 'edited', fields: ['role'] }]);
  assert.match(correctionDetails(result).value, /R1 · edited role/);
});

test('many changed credits share citations without copying full reports or assertion prose', async t => {
  const packet = sample('ordinary');
  const ids = Array.from({length:100}, (_, i) => 'T' + i);
  packet.credits = ids.map((transactionId, i) => ({ ...packet.credits[0], transactionId, rowId: 'C' + i }));
  packet.flaggedIds = ids;
  packet.evidence = Array.from({length:99}, (_, i) => ({ ...packet.evidence[i%2], rowId: 'Evidence' + i }));
  packet.evidence.push({ type:'assertion', rowId:'A', senderId:'AC1', from:packet.from, to:packet.to, claim:'private text' });
  const { compare } = await deniedCase(t, packet);
  packet.flaggedIds = ['New'];
  const result = await compare(packet);
  assert.equal(result.shifts.length, 101);
  assert.equal(result.evidencePaths.length, 1);
  assert.equal(result.evidencePaths[0].length, 99);
  assert.equal(result.flaggedChange.familyPaise, -400000000);
  assert.equal(result.flaggedChange.gapPaise, 0);
  const body = JSON.stringify(result);
  assert.doesNotMatch(body, /private text|River Linden|alertReason|assertionIds|proposalId|handle/);
  assert.ok(Buffer.byteLength(body) < 60000);
});
