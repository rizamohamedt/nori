import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../src/server.js';
import { filingHandoff } from '../src/bank/handoff.ts';
import { senderTriage, senderTriageCsv } from '../src/bank/sender-triage.ts';
import { analysisMenu, trace, validationPanel, conflictPanel } from '../public/bank/app.js';

async function fixture(t, options = {}) {
  const server = createApp({ bankPath: ':memory:', ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  async function request(path, body, status = 200, secret) {
    const headers = { 'content-type': 'application/json' };
    if (secret) headers.authorization = 'Bearer ' + secret;
    const response = await fetch(origin + path, {
      method: body === undefined ? 'GET' : 'POST', headers,
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    if (path.endsWith('/status')) assert.equal(response.headers.get('cache-control'), 'no-store');
    const result = await response.json();
    assert.equal(response.status, status, path + ' ' + (result.error ?? ''));
    return result;
  }
  const sample = name => request('/examples/bank/' + name + '.json');
  const load = async name => request('/api/bank', await sample(name), 201);
  const view = handle => request('/api/bank/' + handle);
  const status = handle => request('/api/bank/' + handle + '/status');
  const decide = (handle, body, status) => request('/api/bank/' + handle + '/decision', body, status);
  async function retry(key, packet, status = 200) {
    const result = await fetch(origin + '/api/bank', {
      method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': key },
      body: JSON.stringify(packet),
    });
    assert.equal(result.status, status);
    assert.equal(result.headers.get('idempotency-replayed'), status === 200 ? 'true' : null);
    return result.json();
  }
  return { origin, request, sample, load, view, status, decide, retry };
}

test('equal bookings stay separate and visible per account even if the reviewer skips preflight', async t => {
  const { request, sample } = await fixture(t);
  const packet = await sample('ordinary');
  packet.credits[1].date = '2026-12-02';
  packet.credits[2].senderId = 'AC2';
  Object.assign(packet.credits[3], { senderId: 'AC2', date: '2026-12-10' });
  packet.credits.push({ ...packet.credits[0], rowId: 'C5' });
  const loaded = await request('/api/bank', packet, 201);
  assert.deepEqual(loaded.matches, [['T1', 'T2'], ['T3', 'T4']]);
  assert.equal(loaded.report.ledgerPaise, 16000000);
  assert.equal(loaded.report.transfers.length, 4);
  assert.equal(loaded.preview.action.id, 'missing_owner');
  const markup = analysisMenu(loaded).value;
  assert.match(markup, /AC1 · ₹40,000\.00 each[\s\S]*T1[\s\S]*data-source="C5"[\s\S]*T2/);
  assert.match(markup, /AC2 · ₹40,000\.00 each[\s\S]*T3[\s\S]*T4/);
  assert.doesNotMatch(analysisMenu({ ...loaded, matches: undefined }).value, /Check equal credits/);
  const warnings = validationPanel(await request('/api/bank/preflight', packet)).value;
  assert.match(warnings, /consecutive days[\s\S]*Each distinct booking still counts/);
});

test('a corrected duplicate changes the totals without clearing a missing flag or expired ownership', async t => {
  const { origin, request, sample, view, decide } = await fixture(t);
  const packet = await sample('conflict');
  packet.evidence[0].to = '2026-12-09';
  packet.flaggedIds.push('T9');
  packet.credits[1].date = packet.credits[0].date;
  const intake = await request('/api/bank/preflight', packet);
  assert.deepEqual(intake.warnings.find(w => w.code === 'same_sender_date_and_amount')?.pointers,
    ['/credits/0', '/credits/1']);
  const first = await request('/api/bank', packet, 201);
  assert.equal(first.report.ledgerPaise, 12000000);
  assert.equal(first.report.familyPaise, 8000000);
  const t3 = first.report.transfers.find(row => row.transactionId === 'T3');
  assert.match(trace(first, t3).value, /O1 · Coverage ended 2026-12-09/);
  assert.equal(senderTriage(JSON.stringify(packet)).gapPaise, 4000000);
  const denied = await decide(first.handle, { decision: 'deny', proposalId: first.preview.proposalId });
  assert.equal(denied.exportDigest, null);
  await request('/api/bank/' + first.handle + '/filing.json', undefined, 422);

  packet.credits[4].paise = packet.credits[3].paise;
  const source = JSON.stringify(packet);
  const revision = await request('/api/bank/' + first.handle + '/revision', source);
  assert.equal(revision.prior.id, 'conflicting_duplicate');
  assert.equal(revision.next.id, 'missing_flag');
  const next = await request('/api/bank', source, 201);
  const queue = senderTriage(source);
  assert.equal(next.digest, queue.inputDigest);
  assert.equal(next.report.ledgerPaise, 16000000);
  assert.equal(next.report.familyPaise, 8000000);
  assert.equal(queue.gapPaise, 8000000);
  assert.equal(queue.priority, revision.next.id);
  assert.notEqual(next.preview.proposalId, first.preview.proposalId);
  await decide(next.handle, { decision: 'approve', proposalId: first.preview.proposalId }, 422);
  const filed = await decide(next.handle, { decision: 'approve', proposalId: next.preview.proposalId });
  assert.equal(filed.receipt.status, 'unresolved');
  assert.deepEqual(filed.history.map(row => row.event), ['loaded', 'previewed', 'filed']);
  const response = await fetch(origin + '/api/bank/' + next.handle + '/filing.json');
  assert.equal(response.status, 200);
  const html = filingHandoff(source, await response.text(), filed.exportDigest);
  assert.ok(html.includes(filed.receipt.receiptId));
  assert.ok(html.includes('/flaggedIds/4'));
  assert.deepEqual(await view(first.handle), denied);
});

function statusFields(snapshot) {
  const keys = ['handle', 'digest', 'live', 'receipt', 'preview', 'history', 'exportDigest', 'agentUrl', 'uncertain'];
  if (Object.hasOwn(snapshot, 'progress')) keys.push('progress');
  return Object.fromEntries(keys.map(key => [key, snapshot[key]]));
}

test('compact status returns only the verified case fields and rejects invalid reads', async t => {
  const { load, request, status, view } = await fixture(t);
  const a = await load('ordinary');
  const b = await load('decoy');
  assert.equal(a.packet.caseId, b.packet.caseId);
  for (const packet of [a, b]) {
    const compact = await status(packet.handle);
    assert.deepEqual(compact, statusFields(packet));
    assert.deepEqual(compact.receipt, { applied: false, status: 'pending' });
    assert.equal(compact.exportDigest, null);
    assert.equal(compact.preview.digest, packet.digest);
    assert.deepEqual(await view(packet.handle), packet);
  }
  await request('/api/bank/' + a.packet.caseId + '/status', undefined, 404);
  await request('/api/bank/' + randomUUID() + '/status', undefined, 422);
  await request('/api/bank/' + a.handle + '/status', {}, 404);
});

test('compact status preserves evidence identity when progress fails and the session expires', async t => {
  let now = 0;
  const progress = t.mock.fn(async () => { throw new Error('synthetic runtime unavailable'); });
  const { load, status, view } = await fixture(t, {
    token: randomUUID(), bankNow: () => now, progress,
    async launchBank() { return { agentUrl: 'http://127.0.0.1/sessions/mock', uncertain: false }; },
  });
  const initial = await load('ordinary');
  assert.deepEqual(await status(initial.handle), { ...statusFields(initial), progress: { status: 'unavailable' } });
  now = 3600000;
  const expired = await status(initial.handle);
  assert.deepEqual(expired, { ...statusFields(initial), agentUrl: null, uncertain: true });
  assert.deepEqual(expired, statusFields(await view(initial.handle)));
  assert.equal(progress.mock.callCount(), 1);
});

test('bank intake counts UTF-8 bytes and rejects invalid packets before launch', async t => {
  const launchBank = t.mock.fn(async () => ({ agentUrl: 'http://127.0.0.1/sessions/demo' }));
  const { request, sample } = await fixture(t, { token: randomUUID(), launchBank });
  const packet = await sample('ordinary');
  const text = JSON.stringify({ ...packet, alertReason: 'Review ₹ transfers' });
  const exact = text + ' '.repeat(128 * 1024 - Buffer.byteLength(text));
  await request('/api/bank', exact + ' ', 413);
  await request('/api/bank', { ...packet, decision: 'approve' }, 400);
  assert.equal(launchBank.mock.callCount(), 0);
  const loaded = await request('/api/bank', exact, 201);
  assert.equal(loaded.digest, createHash('sha256').update(exact).digest('hex'));
  assert.equal(launchBank.mock.callCount(), 1);
});

test('rehearsal accepts only a decision for the staged proposal and keeps denials final', async t => {
  const { request, load, view, decide } = await fixture(t);
  await request('/bank-mcp', {}, 404);
  const first = await load('ordinary');
  const second = await load('decoy');
  assert.equal(first.live, false);
  const accept = { proposalId: first.preview.proposalId, decision: 'approve' };
  await decide(second.handle, accept, 422);
  await decide(first.handle, { ...accept, decision: 'allow' }, 400);
  await decide(first.handle, { ...accept, digest: second.digest }, 400);
  await decide(first.handle, { ...accept, status: 'documented' }, 400);
  assert.equal((await view(first.handle)).receipt.status, 'pending');
  const deny = { proposalId: second.preview.proposalId, decision: 'deny' };
  const denied = await decide(second.handle, deny);
  assert.deepEqual(denied.receipt, { applied: false, status: 'denied' });
  await decide(second.handle, { ...deny, decision: 'approve' }, 422);
  const { receipt } = await decide(first.handle, accept);
  assert.equal(receipt.applied, true);
  assert.equal(receipt.status, 'documented');
  assert.equal(receipt.reportDigest, first.preview.reportDigest);
  assert.deepEqual((await view(first.handle)).receipt, receipt);
  assert.deepEqual((await view(second.handle)).receipt, denied.receipt);
});

// Only the runtime is mocked. HTTP, MCP, preview generation and SQLite are real.
async function runtime(t) {
  const sessions = new Map();
  const token = randomUUID();
  const app = await fixture(t, {
    token,
    async launchBank(instruction, secret, serverName) {
      const agentUrl = 'http://127.0.0.1/sessions/' + serverName;
      sessions.set(agentUrl, { instruction, secret, serverName, decision: null });
      return { agentUrl, uncertain: false };
    },
    async progress(url, snapshot) {
      const session = sessions.get(url);
      assert.equal(snapshot.serverName, session.serverName);
      return { decision: session.decision };
    },
  });
  async function open(name) {
    const loaded = await app.load(name);
    const session = sessions.get(loaded.agentUrl);
    assert.equal(loaded.live, true);
    assert.equal(loaded.preview, null);
    assert.equal(loaded.instruction, session.instruction);
    assert.ok(session.secret && !JSON.stringify(loaded).includes(session.secret));
    async function call(tool, args = {}, expected = 200) {
      const rpc = { id: 1, jsonrpc: '2.0', method: 'tools/call', params: { name: tool, arguments: args } };
      const response = await app.request('/bank-mcp', rpc, expected === 'toolError' ? 200 : expected, session.secret);
      if (expected === 'toolError') return assert.equal(response.result.isError, true, tool);
      if (expected !== 200) return assert.ok(response.error);
      assert.equal(response.result.isError, false, tool);
      return response.result.structuredContent;
    }
    return { loaded, session, call };
  }
  return { ...app, token, open };
}

test('follow-up downloads preserve original bytes, cited steps and distinct case outcomes', async t => {
  const { origin, request, sample, decide, view } = await fixture(t);
  const packet = await sample('decoy');
  packet.flaggedIds.push('Absent');
  packet.credits.push({ ...packet.credits[3], rowId: 'C5' });
  const raw = '\uFEFF' + JSON.stringify(packet);
  const input = raw + ' '.repeat(131072 - Buffer.byteLength(raw));
  const offline = senderTriageCsv(senderTriage(input));
  for (const decision of ['approve', 'deny']) {
    const initial = await request('/api/bank', input, 201);
    const path = '/api/bank/' + initial.handle + '/triage.csv';
    assert.ok(analysisMenu(initial).value.includes(path));
    assert.doesNotMatch(analysisMenu({ ...initial, triageCsv: undefined }).value, /triage\.csv/);
    const state = await decide(initial.handle, { decision, proposalId: initial.preview.proposalId });
    const response = await fetch(origin + path);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/csv; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const csv = await response.text();
    const digest = createHash('sha256').update(csv).digest('base64');
    assert.equal(response.headers.get('content-digest'), 'sha-256=:' + digest + ':');
    const [status, step] = decision === 'approve' ? ['mock_filed', 'in_mock_filing'] : ['denied', 'in_denied_preview'];
    assert.equal(response.headers.get('content-disposition'),
      'attachment; filename="nori-follow-ups-' + state.digest.slice(0, 12) + '-' + status + '.csv"');
    assert.equal(csv, offline.replaceAll('"unverified"', '"' + status + '"')
      .replace('"suggested","/flaggedIds/4"', '"' + step + '","/flaggedIds/4"'));
    assert.ok(csv.includes('row:C4@/credits/3 row:C5@/credits/4'));
    assert.ok(!csv.includes(initial.handle) && !csv.includes(packet.alertReason));
    assert.deepEqual(await view(initial.handle), state);
    await request(path, {}, 404);
  }
  await request('/api/bank/' + randomUUID() + '/triage.csv', undefined, 422);
});

test('case export includes missing-only tasks and suppresses an empty download in the desk', async t => {
  const { origin, request, load, sample } = await fixture(t);
  const ordinary = await load('ordinary');
  assert.doesNotMatch(analysisMenu(ordinary).value, /triage\.csv/);
  const packet = { ...await sample('ordinary'), credits: [], flaggedIds: ['Absent'] };
  const missing = await request('/api/bank', packet, 201);
  assert.match(analysisMenu(missing).value, /triage\.csv/);
  const csv = await (await fetch(origin + '/api/bank/' + missing.handle + '/triage.csv')).text();
  assert.match(csv, /"tx:Absent","","\/flaggedIds\/0","","missing_flag","",""/);
  assert.match(csv, /"pending","in_preview"/);
});

test('downloading the worklist never reconciles a live vote or starts a turn', async t => {
  const { origin, open, status } = await runtime(t);
  const { loaded, session, call } = await open('decoy');
  const csv = async () => (await fetch(origin + '/api/bank/' + loaded.handle + '/triage.csv')).text();
  assert.match(await csv(), /"loaded","suggested"/);
  await call('inspect_case');
  await call('inspect_evidence');
  await call('preview_report', { actionId: 'missing_owner' });
  session.decision = 'deny';
  assert.match(await csv(), /"pending","in_preview"/);
  assert.match(await csv(), /"pending","in_preview"/);
  const readback = await status(loaded.handle);
  assert.deepEqual(readback.history.map(e => e.event), ['loaded', 'previewed', 'denied']);
  assert.match(await csv(), /"denied","in_denied_preview"/);
});

test('compact status reconciles a native denial once and agrees with full readback', async t => {
  const { open, status, view } = await runtime(t);
  const { call, loaded, session } = await open('decoy');
  await call('inspect_case');
  await call('inspect_evidence');
  await call('preview_report', { actionId: 'missing_owner' });
  const pending = await status(loaded.handle);
  assert.deepEqual(pending, statusFields(await view(loaded.handle)));
  assert.equal(pending.receipt.status, 'pending');
  session.decision = 'deny';
  const denied = await status(loaded.handle);
  assert.deepEqual(denied.receipt, { applied: false, status: 'denied' });
  assert.equal(denied.exportDigest, null);
  assert.deepEqual(denied.history.map(entry => entry.event), ['loaded', 'previewed', 'denied']);
  assert.deepEqual(denied.preview, pending.preview);
  assert.deepEqual(await status(loaded.handle), denied);
  assert.deepEqual(denied, statusFields(await view(loaded.handle)));
});

test('each live connector sees only its own case and must inspect its own evidence', async t => {
  const { request, token, open, view } = await runtime(t);
  const a = await open('ordinary');
  const b = await open('decoy');
  assert.equal(a.loaded.packet.caseId, b.loaded.packet.caseId);
  assert.notEqual(a.session.secret, b.session.secret);
  assert.notEqual(a.session.serverName, b.session.serverName);
  const list = { id: 1, jsonrpc: '2.0', method: 'tools/list' };
  await request('/bank-mcp', list, 401);
  await request('/bank-mcp', list, 401, token);
  await a.call('inspect_case', { handle: b.loaded.handle }, 'toolError');
  assert.equal((await a.call('inspect_case')).familyPaise, 16000000);
  await a.call('preview_report', { actionId: 'review' }, 'toolError');
  await a.call('inspect_evidence');
  const first = await a.call('preview_report', { actionId: 'review' });
  await b.call('inspect_evidence', {}, 'toolError');
  assert.equal((await b.call('inspect_case')).familyPaise, 12000000);
  await b.call('inspect_evidence');
  const second = await b.call('preview_report', { actionId: 'missing_owner' });
  assert.equal(second.digest, b.loaded.digest);
  assert.notEqual(first.proposalId, second.proposalId);
  b.session.decision = 'allow';
  await b.call('submit_case_report', { proposalId: first.proposalId }, 403);
  await a.call('submit_case_report', { proposalId: first.proposalId }, 403);
  for (const { loaded } of [a, b]) assert.equal((await view(loaded.handle)).receipt.status, 'pending');
});

test('unconfirmed and denied native decisions block filing even after a later allow', async t => {
  const { open, decide, view } = await runtime(t);
  const { call, session, loaded } = await open('ordinary');
  await call('inspect_case');
  await call('inspect_evidence');
  const { proposalId } = await call('preview_report', { actionId: 'review' });
  await decide(loaded.handle, { proposalId, decision: 'approve' }, 403);
  await call('submit_case_report', { proposalId, decision: 'allow' }, 403);
  await call('submit_case_report', { proposalId }, 403);
  assert.equal((await call('read_receipt')).status, 'pending');
  session.decision = 'deny';
  await call('submit_case_report', { proposalId }, 403);
  assert.equal((await call('read_receipt')).status, 'denied');
  session.decision = 'allow';
  await call('submit_case_report', { proposalId }, 'toolError');
  assert.deepEqual((await view(loaded.handle)).receipt, { applied: false, status: 'denied' });
});

test('approval files only the exact preview, with identical MCP and HTTP receipts on replay', async t => {
  const { open, view } = await runtime(t);
  const { call, session, loaded } = await open('decoy');
  await call('inspect_case');
  const evidence = await call('inspect_evidence');
  const preview = await call('preview_report', { actionId: evidence.actions[0].id });
  const { proposalId } = preview;
  session.decision = 'allow';
  for (const extra of [{ digest: '0'.repeat(64) }, { decision: 'deny' }, { approved: true }]) {
    await call('submit_case_report', { proposalId, ...extra }, 'toolError');
  }
  assert.equal((await call('read_receipt')).status, 'pending');
  const receipt = await call('submit_case_report', { proposalId });
  assert.equal(receipt.applied, true);
  assert.equal(receipt.status, 'unresolved');
  assert.equal(receipt.proposalId, proposalId);
  assert.equal(receipt.digest, loaded.digest);
  assert.equal(receipt.reportDigest, preview.reportDigest);
  assert.ok(receipt.receiptId && receipt.reportId);
  assert.deepEqual(await call('submit_case_report', { proposalId }), receipt);
  const { reviewText, ...readBack } = await call('read_receipt');
  assert.ok(reviewText.includes(receipt.receiptId));
  assert.deepEqual(readBack, receipt);
  assert.deepEqual((await view(loaded.handle)).receipt, receipt);
});

test('bank case and readback expose the same reconciled exposure without attributing by name', async t => {
  const { load, view } = await fixture(t);
  const { handle, analysis } = await load('decoy');
  assert.deepEqual((await view(handle)).analysis, analysis);
  assert.equal(analysis.flagged.ledgerPaise, 16000000);
  assert.equal(analysis.unflagged.count, 0);
  assert.equal(analysis.collisions.length, 1);
  assert.deepEqual(analysis.collisions[0].senderIds, ['AC1', 'AC2']);
  assert.equal(analysis.requests[0].paise, 4000000);
  const conflict = await load('conflict');
  assert.equal(conflict.analysis.checks.withheldRows, 2);
  assert.equal(conflict.analysis.flagged.ledgerPaise, 12000000);
});

test('export is limited to a confirmed filing and omits case handles and untrusted prose', async t => {
  const { request, sample, decide } = await fixture(t);
  const packet = await sample('decoy');
  packet.alertReason = packet.credits[0].displayName = 'synthetic-private-text';
  for (const decision of ['deny', 'approve']) {
    const { handle, preview } = await request('/api/bank', packet, 201);
    const url = '/api/bank/' + handle + '/filing.json';
    await request(url, undefined, 422);
    const { receipt, exportDigest } = await decide(handle, { proposalId: preview.proposalId, decision });
    if (decision === 'deny') {
      await request(url, undefined, 422);
      continue;
    }
    const result = await request(url);
    assert.equal(exportDigest, createHash('sha256').update(JSON.stringify(result)).digest('hex'));
    assert.equal(result.mode, 'rehearsal');
    assert.equal(result.content.status, 'unresolved');
    assert.equal(result.content.alertDisposition, 'open');
    assert.equal(result.content.fundsOrigin, 'unverified');
    assert.equal(result.receipt.reportDigest, createHash('sha256').update(JSON.stringify(result.content)).digest('hex'));
    assert.deepEqual(result.receipt, receipt);
    assert.ok(!JSON.stringify(result).includes(handle));
    assert.ok(!JSON.stringify(result).includes('synthetic-private-text'));
    assert.deepEqual(await request(url), result);
  }
});

test('bank snapshots present the ordered history without turning reads into events', async t => {
  const { load, view, decide } = await fixture(t);
  for (const decision of ['approve', 'deny']) {
    const { handle, preview, history } = await load('ordinary');
    assert.deepEqual(history.map(e => e.event), ['loaded', 'previewed']);
    const result = await decide(handle, { decision, proposalId: preview.proposalId });
    assert.deepEqual(result.history.slice(0, 2), history);
    assert.equal(result.history[2].event, decision === 'approve' ? 'filed' : 'denied');
    assert.equal(result.history[2].previousHash, history[1].hash);
    assert.deepEqual((await view(handle)).history, result.history);
  }
});

test('ambiguous approval envelopes cannot silently select a decision', async t => {
  const { load, request, view } = await fixture(t);
  const { handle, preview } = await load('ordinary');
  const body = '{"decision":"deny","deci\\u0073ion":"approve","proposalId":"' + preview.proposalId + '"}';
  await request('/api/bank/' + handle + '/decision', body, 400);
  assert.equal((await view(handle)).receipt.status, 'pending');
  const live = await runtime(t);
  const { session } = await live.open('ordinary');
  await live.request('/bank-mcp',
    '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"inspect_case","name":"read_receipt"}}',
    400, session.secret);
});

test('expired live connectors lose access while durable case readback survives', async t => {
  let now = 0;
  let key;
  const { request, load, view } = await fixture(t, {
    token: randomUUID(), bankNow: () => now,
    async launchBank(_instruction, secret) {
      key = secret;
      return { agentUrl: 'http://127.0.0.1:18891/sessions/test' };
    },
  });
  const s = await load('ordinary');
  const list = { id: 1, jsonrpc: '2.0', method: 'tools/list' };
  now = 3599999;
  await request('/bank-mcp', list, 200, key);
  now++;
  await request('/bank-mcp', list, 401, key);
  const saved = await view(s.handle);
  assert.equal(saved.agentUrl, null);
  assert.deepEqual(saved.report, s.report);
  assert.deepEqual(saved.receipt, s.receipt);
});

test('keyed upload retains the same approval result and rejects changed input bytes', async t => {
  const { sample, decide, retry } = await fixture(t);
  const key = randomUUID();
  const packet = await sample('ordinary');
  const loaded = await retry(key, packet, 201);
  const result = await decide(loaded.handle, { proposalId: loaded.preview.proposalId, decision: 'approve' });
  const replay = await retry(key, packet);
  assert.deepEqual(replay, result);
  assert.ok(!JSON.stringify(replay).includes(key));
  await retry(key, { ...packet, alertReason: 'different' }, 409);
  assert.notEqual((await retry(randomUUID(), packet, 201)).handle, loaded.handle);
});

test('an ambiguous live launch returns the same session and cannot trigger a duplicate turn', async t => {
  const launchBank = t.mock.fn(async () => ({ agentUrl: 'http://127.0.0.1:18891/sessions/test', uncertain: true }));
  const { sample, retry } = await fixture(t, { token: randomUUID(), launchBank });
  const packet = await sample('decoy');
  const key = randomUUID();
  const loaded = await retry(key, packet, 201);
  const attempts = await Promise.all(Array.from({ length: 5 }, () => retry(key, packet)));
  for (const entry of attempts) assert.deepEqual(entry, loaded);
  assert.equal(launchBank.mock.callCount(), 1);
});

test('benchmark observation reports a native veto without reconciling it or invoking a write', async t => {
  const { request, open, view } = await runtime(t);
  const { loaded, session, call } = await open('ordinary');
  await call('inspect_case');
  await call('inspect_evidence');
  await call('preview_report', { actionId: 'review' });
  session.decision = 'deny';
  const url = '/api/bank/' + loaded.handle + '/observation';
  const sample = await request(url);
  assert.equal(sample.progress.decision, 'deny');
  assert.equal(sample.receipt.status, 'pending');
  assert.equal((await request(url)).history.length, 2);
  await request(url, { decision: 'approve' }, 404);
  assert.equal((await view(loaded.handle)).receipt.status, 'denied');
});

test('hypothetical evidence removal never edits a filed report or changes its receipt', async t => {
  const { request, load, decide, view } = await fixture(t);
  const { handle, digest, preview } = await load('ordinary');
  const filed = await decide(handle, { decision: 'approve', proposalId: preview.proposalId });
  const url = '/api/bank/' + handle + '/sensitivity';
  const projection = await request(url);
  assert.equal(projection.handle, handle);
  assert.equal(projection.digest, digest);
  assert.equal(projection.ledgerPaise, 16000000);
  assert.equal(projection.rows.find(r => r.rowId === 'O1').deltaFamilyPaise, -16000000);
  assert.equal(projection.rows.find(r => r.rowId === 'R1').affected.length, 4);
  await request(url, { remove: 'O1' }, 404);
  assert.deepEqual(await view(handle), filed);
});

test('preflight evaluates the exact draft without creating a case, launch or preview', async t => {
  const launchBank = t.mock.fn(() => assert.fail('no launch expected'));
  const { sample, request } = await fixture(t, { token: randomUUID(), launchBank });
  const packet = await sample('decoy');
  packet.alertReason = 'sensitive-synthetic-text';
  const draft = JSON.stringify(packet, null, 2);
  const result = await request('/api/bank/preflight', draft);
  assert.equal(result.digest, createHash('sha256').update(draft).digest('hex'));
  assert.deepEqual(Object.keys(result).sort(), ['digest', 'valid', 'warnings']);
  assert.ok(result.warnings.some(w => w.code === 'missing_owner'));
  assert.ok(!JSON.stringify(result).includes(packet.alertReason));
  const failed = await request('/api/bank/preflight', draft.replace('4000000', '1.5'));
  assert.equal(failed.valid, false);
  assert.equal(failed.error.code, 'invalid_paise');
  assert.ok(failed.error.line > 0);
  assert.equal(launchBank.mock.callCount(), 0);
});

test('paired revisions require both original handles and the same recipient and period', async t => {
  const { request, load, view, sample } = await fixture(t);
  const a = await load('ordinary');
  const b = await load('decoy');
  const compare = (id, status = 200) => request('/api/bank/compare', { original: a.handle, revised: id }, status);
  const result = await compare(b.handle);
  assert.deepEqual(result.inputDigest, { before: a.digest, after: b.digest });
  assert.equal(result.change.ledgerPaise, 0);
  assert.equal(result.change.familyPaise, -4000000);
  assert.ok(!JSON.stringify(result).includes(a.handle));
  assert.ok(!JSON.stringify(result).includes(a.packet.alertReason));
  await compare(a.handle, 400);
  await compare(a.packet.caseId, 400);
  for (const patch of [{ caseId: 'OTHER' }, { recipientPersonId: 'P8' }, { to: '2026-12-20' }]) {
    const other = await request('/api/bank', { ...await sample('ordinary'), ...patch }, 201);
    await compare(other.handle, 409);
  }
  assert.deepEqual(await view(a.handle), a);
  assert.deepEqual(await view(b.handle), b);
});

test('a correction is read-only, scoped to a denial and requires its own fresh decision', async t => {
  const { load, sample, view, request, decide } = await fixture(t);
  const baseline = await load('decoy');
  const corrected = await sample('ordinary');
  const url = '/api/bank/' + baseline.handle + '/revision';
  const deniedId = baseline.preview.proposalId;
  await request(url, corrected, 409);
  const denied = await decide(baseline.handle, { decision: 'deny', proposalId: deniedId });
  await request(url, '{', 400);
  await request(url, JSON.stringify(corrected).padEnd(131073), 413);
  for (const patch of [{ caseId: 'OTHER' }, { recipientId: 'OTHER' }, { to: '2026-12-16' }]) {
    await request(url, { ...corrected, ...patch }, 409);
  }
  assert.equal((await request(url, { ...baseline.packet, alertReason: 'Cosmetic change' })).changed, false);
  const result = await request(url, corrected);
  assert.equal(result.changed, true);
  assert.deepEqual(result.inputDigest, { before: denied.digest,
    after: createHash('sha256').update(JSON.stringify(corrected)).digest('hex') });
  assert.deepEqual(result.change, { ledgerPaise: 0, familyPaise: 4000000, unattributedPaise: -4000000 });
  assert.deepEqual(result.affected, ['T4']);
  assert.equal(result.prior.id, 'missing_owner');
  assert.deepEqual(result.prior.sources, ['C4']);
  assert.equal(result.next.id, 'review');
  assert.deepEqual(result.next.sources, ['/caseId']);
  for (const privateValue of [deniedId, denied.handle, corrected.alertReason]) {
    assert.ok(!JSON.stringify(result).includes(privateValue));
  }
  assert.deepEqual(await view(baseline.handle), denied);

  const next = await request('/api/bank', corrected, 201);
  assert.equal(next.digest, result.inputDigest.after);
  assert.equal(next.receipt.status, 'pending');
  assert.notEqual(next.preview.proposalId, deniedId);
  await decide(next.handle, { decision: 'approve', proposalId: deniedId }, 422);
  const filed = await decide(next.handle, { decision: 'approve', proposalId: next.preview.proposalId });
  assert.equal(filed.receipt.applied, true);
  assert.equal(filed.receipt.digest, next.digest);
  await request('/api/bank/' + next.handle + '/revision', corrected, 409);
  assert.deepEqual(await view(baseline.handle), denied);
});

test('correcting a one-paise dispute exposes the next missing flag without concealing expired ownership', async t => {
  const { sample, request, decide, view } = await fixture(t);
  const original = await sample('conflict');
  original.flaggedIds.push('T9');
  original.evidence[0].to = '2026-12-09';
  const { handle, preview } = await request('/api/bank', original, 201);
  const denied = await decide(handle, { decision: 'deny', proposalId: preview.proposalId });
  original.credits[4].paise--;
  const result = await request('/api/bank/' + handle + '/revision', original);
  assert.equal(result.before.partial, true);
  assert.equal(result.after.partial, false);
  assert.equal(result.prior.id, 'conflicting_duplicate');
  assert.equal(result.next.id, 'missing_flag');
  assert.deepEqual(result.next.sources, ['/flaggedIds/4']);
  assert.deepEqual(result.change, { ledgerPaise: 4000000, familyPaise: 0, unattributedPaise: 4000000 });
  assert.deepEqual(result.affected, ['T4']);
  assert.deepEqual(await view(handle), denied);
});

test('withheld copies have clickable field differences while status stays compact', async t => {
  const {load, status, request, sample} = await fixture(t);
  const result = await load('conflict');
  const [group] = result.conflicts;
  assert.deepEqual(group.fields, ['paise']);
  const html = conflictPanel(group).value;
  assert.match(html, /Amounts differ by 1 paisa/);
  assert.match(html, /40,000\.00/);
  assert.match(html, /40,000\.01/);
  assert.match(html, /data-source="C5"/);
  assert.match(html, /\/credits\/4/);
  assert.ok(!('conflicts' in await status(result.handle)));
  assert.deepEqual((await load('ordinary')).conflicts, []);
  const packet = await sample('conflict');
  packet.credits[4].paise = packet.credits[3].paise;
  packet.credits.push({...packet.credits[4], rowId:'C6', senderId:'S2', displayName:'hidden note'});
  const shifted = await request('/api/bank',packet,201);
  const view = conflictPanel(shifted.conflicts[0]).value;
  assert.match(view.split('<details>')[0], /data-source="C6"/);
  assert.match(view, /Show 1 more copy/);
  assert.doesNotMatch(view,/hidden note|40,000|Amounts differ/);
});
