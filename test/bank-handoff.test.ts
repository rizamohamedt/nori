import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { filing } from '../src/bank/filing.ts';
import { filingHandoff } from '../src/bank/handoff.ts';
import { parsePacket } from '../src/bank/parse.ts';
import { createBankStore, sha } from '../src/bank/store.ts';
import type { Packet } from '../src/bank/types.ts';

function sample(name: string) {
  return parsePacket(readFileSync(new URL('../examples/bank/' + name + '.json', import.meta.url), 'utf8'));
}

function filed(packet: Packet, action?: string) {
  const source = JSON.stringify(packet);
  const store = createBankStore();
  try {
    const handle = store.load(source);
    const preview = store.preview(handle, action ?? store.view(handle).report.actions[0].id);
    store.submit(handle, preview.proposalId);
    const artifact = JSON.stringify(filing(store.view(handle), false));
    const hash = sha(artifact);
    return { source, artifact, hash, html: filingHandoff(source, artifact, hash) };
  } finally { store.close(); }
}

test('handoff traces the same-name exception without disclosing packet prose or treating claims as proof', () => {
  const packet = sample('decoy');
  packet.alertReason = 'PRIVATE ALERT';
  packet.evidence.push({ type: 'assertion', transactionId: 'T4', rowId: 'A1',
    claim: '<script>PRIVATE CLAIM</script>', from: packet.from, to: packet.to });
  const { html, hash, artifact } = filed(packet);
  assert.match(html, /Synthetic rehearsal filing/);
  assert.match(html, /CASE4714 · unresolved/);
  assert.match(html, /Alert remains open. Origin of funds unverified/);
  assert.match(html, /₹1,60,000\.00.*₹1,20,000\.00.*₹40,000\.00/s);
  assert.match(html, /Filed follow-up.*Request proof of sender account ownership.*C4 \/credits\/3/s);
  assert.match(html, /Ownership · O1 \/evidence\/0/);
  assert.match(html, /Relationship · R1 \/evidence\/1/);
  const last = html.slice(html.indexOf('T4 · Flagged'));
  assert.match(last, /AC2.*Owner missing.*Assertion only · A1 \/evidence\/2/s);
  assert.doesNotMatch(last, /Ownership · O1|Relationship · R1/);
  assert.doesNotMatch(html, /PRIVATE|River Linden|<script|https?:\/\//i);
  assert.ok(html.includes(hash) && html.includes(JSON.parse(artifact).receipt.receiptId));
});

test('only disputed fields of in-scope copies are compared, never added to counted amounts', () => {
  const packet = sample('conflict');
  const original = packet.credits[3];
  packet.credits.push({ ...original, rowId: 'C6', displayName: 'Different label' },
    { ...original, rowId: 'C7', recipientId: 'AWAY', paise: 42 },
    { ...original, rowId: 'C8', date: '2026-11-30', transactionId: 'T8' });
  const { html } = filed(packet);
  assert.match(html, /Partial ledger.*Counted<\/dt><dd>₹1,20,000\.00/s);
  assert.match(html, /Conflicting copies withheld.*T4 · Flagged.*\/flaggedIds\/3/s);
  assert.match(html, /Amount · C4, C6 = ₹40,000\.00 vs C5 = ₹40,000\.01/);
  assert.match(html, /Different recipient.*T4 · Flagged.*C7 \/credits\/6/s);
  assert.match(html, /Outside review period.*T8 · Unflagged.*C8 \/credits\/7/s);
  assert.doesNotMatch(html, /₹0\.42|Booking date ·|Sender ·|Different label/);
  assert.doesNotMatch(html.split('<tbody>')[1], /T4|C4|C5|C6/);
  packet.credits[4] = { ...original, rowId: 'C5', senderId: 'AC3', date: packet.from };
  const changed = filed(packet).html;
  assert.match(changed, /Sender · C4, C6 = AC1 vs C5 = AC3/);
  assert.match(changed, /Booking date · C4, C6 = 2026-12-15 vs C5 = 2026-12-01/);
  assert.doesNotMatch(changed, /Amount ·/);
});

test('the filed action stays separate from other recommendations on an empty ledger', () => {
  const packet = sample('ordinary');
  packet.credits = [{ ...packet.credits[0], recipientId: 'AWAY' }];
  const { html } = filed(packet, 'scope');
  assert.match(html, /Filed follow-up.*Check the excluded recipient.*Other recommendations.*Request the statement/s);
  assert.match(html, /Missing credit<\/b> · T2 · Flagged<small>\/flaggedIds\/1/);
  assert.equal(html.match(/Missing credit/g)?.length, 3);
  assert.match(html, /No transfers counted/);
  assert.match(html, /Unused evidence.*O1 \/evidence\/0, R1 \/evidence\/1/s);
  assert.doesNotMatch(html, /Partial ledger/);
});

test('each counted booking appears once with every identical copy, down to one paisa', () => {
  const packet = sample('ordinary');
  packet.flaggedIds = ['T1'];
  packet.credits[1].paise = 1;
  packet.credits.push({ ...packet.credits[1], rowId: 'C5' });
  const { html } = filed(packet);
  assert.match(html, /CASE4714 · documented/);
  assert.match(html, /₹1,20,000\.01/);
  assert.match(html, /T2 · Unflagged.*₹0\.01.*C2 \/credits\/1, C5 \/credits\/4/s);
  assert.equal(html.match(/<th scope="row">/g)?.length, 4);
  assert.doesNotMatch(html, /Other recommendations|Outside the totals/);
});

test('the largest allowed set of credits keeps every flag, source pointer and exact paise', () => {
  const packet = sample('ordinary');
  packet.credits = Array.from({ length: 100 }, (_, i) => ({
    ...packet.credits[0], transactionId: 'T' + i, rowId: 'C' + i, paise: 10_000_000_000 - (i === 99 ? 1 : 0),
  }));
  packet.flaggedIds = packet.credits.map(row => row.transactionId).reverse();
  const { html } = filed(packet);
  assert.equal(html.match(/<th scope="row">/g)?.length, 100);
  assert.ok(html.includes('₹9,99,99,99,999.99'));
  assert.ok(html.includes('T0 · Flagged<small>/flaggedIds/99'));
  assert.ok(html.includes('T99 · Flagged<small>/flaggedIds/0'));
  for (let i = 0; i < 100; i++) assert.ok(html.includes('C' + i + ' /credits/' + i + '<'));
});

test('CLI requires the separate export digest, preserves JSON defaults and emits nothing on failure', t => {
  const dir = mkdtempSync(join(tmpdir(), 'nori-handoff-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { source, artifact, hash, html } = filed(sample('conflict'));
  const packet = join(dir, 'packet.json');
  const file = join(dir, 'filing.json');
  writeFileSync(packet, source);
  writeFileSync(file, artifact);
  const run = (...args: string[]) => spawnSync(process.execPath, ['eval/bank-verify.ts', ...args], { encoding: 'utf8' });
  const regular = JSON.parse(run(packet, file).stdout);
  assert.deepEqual(Object.keys(regular), ['status', 'mode', 'inputDigest', 'reportDigest', 'exportDigest', 'anchored']);
  assert.equal(regular.anchored, false);
  const args = ['--handoff', packet, file];
  const result = run(...args, hash);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, html + '\n');
  function rejected(code: number, ...extra: string[]) {
    const failure = run(...args, ...extra);
    assert.equal(failure.status, code);
    assert.equal(failure.stdout, '');
    assert.ok(!failure.stderr.includes(dir) && !failure.stderr.includes('CASE4714'));
  }
  rejected(2);
  rejected(2, 'invalid');
  rejected(1, sha(source));
  writeFileSync(packet, source + ' ');
  rejected(1, hash);
  writeFileSync(packet, source);
  const altered = JSON.parse(artifact);
  const denied = JSON.stringify({ ...altered, receipt: { applied: false, status: 'denied' } });
  assert.throws(() => filingHandoff(source, denied, sha(denied)), /Invalid filing metadata/);
  altered.content.report.partial = false;
  altered.receipt.reportDigest = sha(JSON.stringify(altered.content));
  const forged = JSON.stringify(altered);
  writeFileSync(file, forged);
  rejected(1, sha(forged));
});

function booking(html: string, id: string) {
  const row = html.split('<tr>').find(part => part.includes('<th scope="row">' + id + ' ·'));
  assert.ok(row);
  return row.split('</tr>')[0];
}

test('missing proof shows the nearest matching boundaries, including records used on other dates', () => {
  const packet = sample('ordinary');
  packet.evidence[0].to = '2026-12-05';
  packet.evidence.push(
    { type: 'ownership', rowId: 'OLD', senderId: 'AC1', personId: 'P1', from: packet.from, to: '2026-12-04' },
    { type: 'ownership', rowId: 'NEXT', senderId: 'AC1', personId: 'P1', from: '2026-12-15', to: packet.to },
    { type: 'ownership', rowId: 'WRONG', senderId: 'AC8', personId: 'P1', from: packet.from, to: '2026-12-09' });
  const { html } = filed(packet);
  const third = booking(html, 'T3');
  assert.match(third, /Owner missing.*Outside booking date.*O1 \/evidence\/0 ended 2026-12-05.*NEXT \/evidence\/3 starts 2026-12-15/s);
  assert.doesNotMatch(third, /OLD|WRONG|Ownership ·|Relationship ·/);
  packet.evidence.push({ ...packet.evidence[0], rowId: 'TIED' });
  assert.match(booking(filed(packet).html, 'T3'), /O1 \/evidence\/0 ended 2026-12-05.*TIED \/evidence\/5 ended 2026-12-05/);
  for (const id of ['T2', 'T4']) {
    assert.match(booking(html, id), /Documented family/);
    assert.doesNotMatch(booking(html, id), /Outside booking date/);
  }
  assert.match(booking(filed(sample('decoy')).html, 'T4'), /No matching ownership record for AC2/);
});

test('a relationship gap requires the documented owner and the exact recipient', () => {
  const packet = sample('ordinary');
  packet.evidence[1].to = '2026-12-10';
  packet.evidence.push({ type: 'relationship', rowId: 'R2', personId: 'P1', recipientPersonId: 'P8',
    role: 'parent', from: packet.from, to: '2026-12-14' });
  const last = booking(filed(packet).html, 'T4');
  assert.match(last, /Relationship missing.*P1 and P9.*R1 \/evidence\/1 ended 2026-12-10/s);
  assert.doesNotMatch(last, /R2|P8/);
  packet.evidence.splice(1, 1);
  assert.match(booking(filed(packet).html, 'T4'), /No matching relationship record for P1 and P9/);
});

test('dated conflicts preserve all competing facts and rank counted amounts independently of the filed choice', () => {
  const packet = sample('ordinary');
  packet.credits[0].paise = 1;
  packet.credits.push({ ...packet.credits[0], rowId: 'C5' });
  packet.evidence.push(
    { type: 'ownership', rowId: 'O2', senderId: 'AC1', personId: 'P2', from: packet.from, to: packet.from },
    { type: 'relationship', rowId: 'R2', personId: 'P1', recipientPersonId: 'P9',
      role: 'sibling', from: packet.from, to: '2026-12-10' });
  const { html } = filed(packet, 'relationship_conflict');
  assert.match(html, /Filed follow-up.*Priority 2 · ₹80,000\.00 counted · T2, T3.*Other recommendations.*Priority 1 · ₹0\.01 counted · T1/s);
  assert.match(booking(html, 'T1'), /O1 \/evidence\/0 · P1 · 2026-12-01 to 2026-12-15.*O2 \/evidence\/2 · P2 · 2026-12-01 to 2026-12-01/s);
  assert.doesNotMatch(booking(html, 'T1'), /Relationship ·|parent|sibling/);
  assert.match(booking(html, 'T2'), /R1 \/evidence\/1 · parent · 2026-12-01 to 2026-12-15.*R2 \/evidence\/3 · sibling · 2026-12-01 to 2026-12-10/s);
  assert.doesNotMatch(booking(html, 'T4'), /R2|O2/);
});

test('unpriced exceptions never borrow a counted amount, and other remains a documented role', () => {
  const packet = sample('conflict');
  packet.flaggedIds.push('MISSING');
  packet.credits.push({ ...packet.credits[0], rowId: 'C6', recipientId: 'AWAY' });
  packet.evidence[1] = { type: 'relationship', rowId: 'R1', personId: 'P1', recipientPersonId: 'P9',
    role: 'other', from: packet.from, to: packet.to };
  const { html } = filed(packet);
  assert.equal(html.match(/No amount assigned/g)?.length, 3);
  assert.match(html, /Priority 3 · ₹1,20,000\.00 counted · T1, T2, T3/);
  assert.doesNotMatch(html, /Outside booking date|No matching/);
});
