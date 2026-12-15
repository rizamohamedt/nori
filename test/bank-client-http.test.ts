import { createServer, type RequestListener } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createBankClient } from '../src/bank/client.ts';
import { createBankStore } from '../src/bank/store.ts';
import { readLocal } from '../src/bank/client-http.ts';

async function endpoint(t: TestContext, listener: RequestListener) {
  const server = createServer(listener);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const socket = server.address();
  assert.ok(socket && typeof socket !== 'string');
  return 'http://127.0.0.1:' + socket.port + '/api/bank/' + randomUUID() + '/observation';
}

test('local transport refuses unexpected paths and never follows a server redirect', async t => {
  let hits = 0;
  const url = await endpoint(t, (_req, res) => {
    hits++;
    res.writeHead(307, { location: '/unrelated' }).end();
  });
  const signal = AbortSignal.timeout(3000);
  await assert.rejects(readLocal(url + '?options', signal), { code: 'invalid' });
  await assert.rejects(readLocal(url.replace('127.0.0.1', 'bank.invalid'), signal), { code: 'invalid' });
  await assert.rejects(readLocal(url, signal), { code: 'unavailable' });
  assert.equal(hits, 1);
});

test('reject malformed UTF-8 and oversized bodies before trusting JSON evidence', async t => {
  const url = await endpoint(t, (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(Buffer.from([34, 255, 34]));
  });
  const large = await endpoint(t, (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(Buffer.alloc(8 * 1024 * 1024 + 1, 32));
  });
  await assert.rejects(readLocal(url, AbortSignal.timeout(5000)), { code: 'invalid' });
  await assert.rejects(readLocal(large, AbortSignal.timeout(5000)), { code: 'invalid' });
});

test('a stalled JSON body remains subject to the original request deadline', async t => {
  const url = await endpoint(t, (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.write('{"pending":');
  });
  await assert.rejects(readLocal(url, AbortSignal.timeout(100)), { code: 'timeout' });
});

test('ambiguous transport JSON cannot override an earlier field or round money', async t => {
  for (const text of ['{"live":false,"live":true}', '{"paise":4000000.0000000001}']) {
    const url = await endpoint(t, (_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(text);
    });
    await assert.rejects(readLocal(url, AbortSignal.timeout(3000)), { code: 'invalid' });
  }
});

test('reject added preview fields, shifted inputs and unsupported attributions on readback', async t => {
  const source = readFileSync(new URL('../examples/bank/decoy.json', import.meta.url), 'utf8');
  const db = createBankStore();
  t.after(() => db.close());
  const handle = db.load(source);
  db.preview(handle, 'missing_owner');
  const original = { ...db.view(handle), live: false, exportDigest: null };
  let response = original;
  const url = await endpoint(t, (_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(response));
  });
  const client = createBankClient({ port: Number(new URL(url).port) });
  await client.resume(handle, source);
  response = structuredClone(original);
  Object.assign(response.preview!, { hidden: 'unsupported message' });
  await assert.rejects(client.resume(handle, source), /preview/);
  response = structuredClone(original);
  response.report.transfers[3].verdict = 'family';
  await assert.rejects(client.resume(handle, source), /original case/);
  response = structuredClone(original);
  response.packet.credits[3].senderId = 'AC1';
  await assert.rejects(client.resume(handle, source), /original case/);
});

test('recovery detects a replaced proposal or stale status after a confirmed denial', async t => {
  const source = readFileSync(new URL('../examples/bank/ordinary.json', import.meta.url), 'utf8');
  const db = createBankStore();
  t.after(() => db.close());
  const handle = db.load(source);
  const { proposalId } = db.preview(handle, 'review');
  const view = () => ({ ...db.view(handle), live: false, exportDigest: null });
  const pending = view();
  db.deny(handle, proposalId);
  let next = view();
  const url = await endpoint(t, (req, res) => {
    req.resume();
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(req.url === '/api/mode' ? { live: false } : next));
  });
  const intent = createBankClient({ port: Number(new URL(url).port) }).prepare(source);
  const first = await intent.send();
  assert.equal(first.receipt.status, 'denied');
  first.receipt = pending.receipt;
  next = pending;
  await assert.rejects(intent.send(), /decision changed/);
  next = view();
  next.preview!.proposalId = randomUUID();
  await assert.rejects(intent.send(), /proposal changed/);
  next = view();
  assert.equal((await intent.send()).receipt.status, 'denied');
});
