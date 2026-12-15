import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { createApp } from '../src/server.js';
import { createBankClient } from '../src/bank/client.ts';

const source = readFileSync(new URL('../examples/bank/decoy.json', import.meta.url), 'utf8');

async function fixture(t: TestContext, settings = {}) {
  const server = createApp(settings);
  const calls: string[] = [];
  server.on('request', req => calls.push(req.method + ' ' + req.url));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const port = address.port;
  const origin = 'http://127.0.0.1:' + port;
  async function post(path: string, body: string) {
    const res = await fetch(origin + path, {
      method: 'POST', body, headers: { 'content-type': 'application/json' },
    });
    assert.ok(res.ok);
    return res.json();
  }
  return { port, client: createBankClient({ port }), calls, post };
}

test('client resumes by handle with the original bytes using a passive read', async t => {
  const { client, post, calls, port } = await fixture(t);
  const { handle } = await post('/api/bank', source);
  const result = await client.resume(handle, source);
  assert.equal(result.report.unattributedPaise, 4000000);
  assert.deepEqual(result.report.actions[0].sources, ['C4']);
  assert.equal(result.handle, handle);
  assert.ok(!('packet' in result));
  assert.deepEqual(calls, ['POST /api/bank', 'GET /api/bank/' + handle + '/observation']);
  await assert.rejects(client.resume(handle, source + ' '), /original case/);
  await assert.rejects(createBankClient({ port, live: true }).resume(handle, source), /original case/);
});

test('client rejects unsafe paths and invalid local configuration before connecting', async t => {
  for (const port of [-1, 0, 65536, NaN, 3000.2]) assert.throws(() => createBankClient({ port }));
  assert.throws(() => createBankClient({ timeoutMs: 0 }));
  const { client, calls } = await fixture(t);
  await assert.rejects(client.resume(randomUUID() + '/decision', source), /opaque case/);
  assert.deepEqual(calls, []);
});

test('cancelled and missing reads cannot leak a path, packet or caller cancellation text', async t => {
  const { client, calls } = await fixture(t);
  const handle = randomUUID();
  const signal = AbortSignal.abort(new Error('synthetic-private-message'));
  await assert.rejects(client.resume(handle, source, { signal }), {
    code: 'cancelled', message: 'Local bank request cancelled.',
  });
  assert.deepEqual(calls, []);
  await assert.rejects(client.resume(handle, source), {
    code: 'rejected', status: 422, message: 'Local bank request rejected.',
  });
});

test('prepare validates locally and live mode cannot be enabled by a port choice', async t => {
  const { calls, port, client } = await fixture(t);
  assert.throws(() => client.prepare('{}'));
  assert.throws(() => client.prepare(source, 'bad-key'));
  const live = createBankClient({ live: true, port }).prepare(source);
  assert.deepEqual(calls, []);
  await assert.rejects(live.send(), /Unexpected Nori mode/);
  assert.deepEqual(calls, ['GET /api/mode']);
});

test('the same keyed packet reuses its handle while a deliberate new upload stays separate', async t => {
  const { client } = await fixture(t);
  const intent = client.prepare(source);
  const first = await intent.send();
  assert.equal(first.digest, intent.digest);
  const restored = client.prepare(source, intent.key);
  assert.equal((await restored.send()).handle, first.handle);
  assert.notEqual((await client.prepare(source).send()).handle, first.handle);
  await assert.rejects(client.prepare(source + ' ', intent.key).send(), { code: 'rejected', status: 409 });
});

test('one intent prevents double clicks and switches to observations after acknowledgement', async t => {
  const { client, calls } = await fixture(t);
  const intent = client.prepare(source);
  const started = intent.send();
  await assert.rejects(intent.send(), /already in progress/);
  const result = await started;
  const retry = await intent.send();
  assert.deepEqual(result, retry);
  assert.deepEqual(calls, ['GET /api/mode', 'POST /api/bank', 'GET /api/bank/' + result.handle + '/observation']);
});

test('a cancellation after intake is recoverable without starting a second live turn', async t => {
  const launch = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const launchBank = t.mock.fn(async () => {
    launch.resolve();
    await finish.promise;
    return { agentUrl: 'http://127.0.0.1:18891/sessions/demo', uncertain: true };
  });
  const { port, calls } = await fixture(t, { token: randomUUID(), launchBank });
  const intent = createBankClient({ port, live: true }).prepare(source);
  const control = new AbortController();
  const task = intent.send({ signal: control.signal });
  const expected = assert.rejects(task, { code: 'cancelled' });
  await launch.promise;
  control.abort();
  await expected;
  assert.equal(calls.filter(s => s === 'POST /api/bank').length, 1);
  finish.resolve();
  const recovered = await intent.send();
  assert.equal(recovered.digest, intent.digest);
  assert.equal(recovered.sessionUncertain, true);
  assert.equal(launchBank.mock.callCount(), 1);
  assert.equal(calls.filter(s => s === 'POST /api/bank').length, 2);
});

test('readback separates unresolved approved filings from denials with no export', async t => {
  const { client, post, calls } = await fixture(t);
  for (const decision of ['approve', 'deny']) {
    const intent = client.prepare(source);
    const open = await intent.send();
    assert.equal(open.receipt.status, 'pending');
    assert.equal(open.exportDigest, null);
    // Rehearsal fixture substitutes for operator action outside the client.
    await post('/api/bank/' + open.handle + '/decision', JSON.stringify({
      decision, proposalId: open.preview?.proposalId,
    }));
    const result = await intent.send();
    assert.equal(result.receipt.status, decision === 'approve' ? 'unresolved' : 'denied');
    assert.equal(result.receipt.applied, decision === 'approve');
    assert.equal(result.exportDigest !== null, result.receipt.applied);
    assert.equal(result.sessionUncertain, false);
  }
  assert.equal(calls.filter(c => c.includes('/decision')).length, 2);
});

test('filing export uses original packet, anchored bytes and the exact receipt', async t => {
  const { client, post, calls } = await fixture(t);
  const intent = client.prepare(source);
  const draft = await intent.send();
  await assert.rejects(client.readFiling(draft, source), /confirmed filing/);
  const approved = await post('/api/bank/' + draft.handle + '/decision',
    JSON.stringify({ decision: 'approve', proposalId: draft.preview?.proposalId }));
  const filed = await intent.send();
  await assert.rejects(client.readFiling(filed, source, { expectedDigest: '0'.repeat(64) }), /confirmed filing/);
  await assert.rejects(client.readFiling(filed, source + ' '), /confirmed filing/);
  const text = await client.readFiling(filed, source, { expectedDigest: approved.exportDigest });
  assert.deepEqual(JSON.parse(text).receipt, approved.receipt);
  assert.equal(calls.filter(c => c.endsWith('/filing.json')).length, 1);
  const changed = structuredClone(filed);
  if (changed.receipt.applied) changed.receipt.receiptId = randomUUID();
  await assert.rejects(client.readFiling(changed, source), /receipt changed/);
});

test('partner rehearsal returns only aggregate checks and leaves both cases unfiled', async () => {
  const { clientDemo } = await import('../eval/bank-client-demo.ts');
  assert.deepEqual(await clientDemo(), {
    mode: 'in-memory rehearsal', cases: 2, decisions: 0, ledgerPaisePerCase: 16000000,
    documentedDecreasePaise: 4000000, nextAction: 'missing_owner', recoveredOriginal: true,
  });
});

test('a marked upload retains its byte identity from preflight through export', async t => {
  const { client, post } = await fixture(t);
  const marked = '\uFEFF' + source;
  const check = await post('/api/bank/preflight', marked);
  assert.equal(check.valid, true);
  const intent = client.prepare(marked);
  assert.equal(check.digest, intent.digest);
  assert.notEqual(check.digest, client.prepare(source).digest);

  const first = await intent.send();
  assert.equal((await client.prepare(marked, intent.key).send()).handle, first.handle);
  await assert.rejects(client.prepare(source, intent.key).send(), { code: 'rejected', status: 409 });
  const approved = await post('/api/bank/' + first.handle + '/decision',
    JSON.stringify({ decision: 'approve', proposalId: first.preview?.proposalId }));
  const filed = await client.resume(first.handle, marked);
  const exported = await client.readFiling(filed, marked, { expectedDigest: approved.exportDigest });
  assert.equal(JSON.parse(exported).receipt.digest, check.digest);
  await assert.rejects(client.readFiling(filed, source), /confirmed filing/);
});
