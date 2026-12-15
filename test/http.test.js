import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { get as httpGet } from 'node:http';
import { buffer } from 'node:stream/consumers';
import { gunzipSync } from 'node:zlib';
import { createApp } from '../src/server.js';
import { task } from '../src/workflow.js';

async function fixture(t, options) {
  const server = createApp(options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const origin = 'http://127.0.0.1:' + server.address().port;
  const get = path => fetch(origin + path);
  const post = (path, body, headers = {}) => fetch(origin + path, {
    method: 'POST', headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const sample = await (await get('/examples/ordinary.json')).json();
  return { origin, get, post, sample };
}

// fetch transparently decompresses responses and supplies Accept-Encoding.
async function wireGet(origin, path, encoding) {
  const headers = encoding === undefined ? {} : { 'accept-encoding': encoding };
  const [res] = await once(httpGet(origin + path, { headers }), 'response');
  const body = await buffer(res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.headers['cache-control'], 'no-store');
  return { headers: res.headers, body };
}

test('bank assets negotiate gzip without changing the decoded bytes or caching policy', async t => {
  const { origin } = await fixture(t);
  for (const path of ['/bank/app.js', '/bank/style.css']) {
    const original = await readFile(new URL('../public' + path, import.meta.url));
    const compressed = await wireGet(origin, path, 'gzip, deflate, br');
    assert.equal(compressed.headers['content-encoding'], 'gzip');
    assert.match(compressed.headers.vary, /\baccept-encoding\b/i);
    assert.ok(compressed.body.length < original.length);
    assert.deepEqual(gunzipSync(compressed.body), original);
    for (const encoding of [undefined, 'br, deflate', 'gzip;q=0', 'gzip;q=0, *;q=1']) {
      const plain = await wireGet(origin, path, encoding);
      assert.equal(plain.headers['content-encoding'], undefined);
      assert.match(plain.headers.vary, /\baccept-encoding\b/i);
      assert.deepEqual(plain.body, original);
    }
  }
});

test('gzip stays off for runtime settings and synthetic packet responses', async t => {
  const { origin } = await fixture(t);
  for (const path of ['/api/mode', '/examples/bank/ordinary.json']) {
    const { headers, body } = await wireGet(origin, path, 'gzip');
    assert.equal(headers['content-encoding'], undefined);
    assert.deepEqual(body, (await wireGet(origin, path)).body);
  }
});

test('invalid input stops before session creation', async t => {
  const { get, post, sample } = await fixture(t, {
    token: randomUUID(), launch: t.mock.fn(() => assert.fail('unexpected turn')),
  });
  const send = (body, headers) => post('/api/cases', body, headers);
  assert.equal((await send('{')).status, 400);
  assert.equal((await send(' '.repeat(65537))).status, 413);
  assert.equal((await send(sample, { 'content-type': 'text/plain' })).status, 415);
  assert.equal((await send(sample, { origin: 'https://example.invalid' })).status, 403);
  assert.equal((await send({ ...sample, claims: [] })).status, 422);
  assert.equal((await get('/src/server.js')).status, 404);
  const page = await get('/');
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
});

test('practice denial changes nothing and duplicate approval returns one receipt', async t => {
  const { post, get, sample } = await fixture(t);
  assert.equal((await post('/mcp', {})).status, 404);
  const { caseId, preview } = await (await post('/api/cases', sample)).json();
  const decide = decision => post('/api/decision', { decision, caseId, proposalId: preview.proposalId });
  assert.equal((await (await decide('deny')).json()).receipt.applied, false);
  const receipt = (await (await decide('approve')).json()).receipt;
  assert.equal(receipt.verifiedPaise, 80000);
  assert.deepEqual((await (await decide('approve')).json()).receipt, receipt);
  assert.deepEqual((await (await get('/api/cases/' + caseId)).json()).receipt, receipt);
  assert.equal((await decide('deny')).status, 409);
});

test('live mode starts one fixed turn, blocks local approval and protects MCP', async t => {
  const token = randomUUID();
  const launch = t.mock.fn(async () => ({ agentUrl: 'http://127.0.0.1:18891/sessions/demo' }));
  const { get, post, sample } = await fixture(t, { token, launch });
  const loaded = await (await post('/api/cases', sample)).json();
  const { caseId, preview, agentUrl } = loaded;
  assert.ok(!JSON.stringify(loaded).includes(token));
  assert.deepEqual(launch.mock.calls[0].arguments, [task + '\nCase ID: ' + caseId]);
  assert.equal((await post('/api/decision', {
    caseId, proposalId: preview.proposalId, decision: 'approve',
  })).status, 403);
  const latest = await (await get('/api/cases/' + caseId)).json();
  assert.equal(latest.receipt.applied, false);
  assert.equal(latest.agentUrl, agentUrl);
  assert.equal(launch.mock.callCount(), 1);
  const rpc = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
  assert.equal((await post('/mcp', rpc)).status, 401);
  const authorized = await post('/mcp', rpc, { authorization: 'Bearer ' + token });
  assert.equal((await authorized.json()).result.tools.length, 6);
});

test('runtime discovery is reachable while all new desks wait for approval setup', async t => {
  const token = randomUUID();
  let ready = false;
  const { get, post } = await fixture(t, { ready: () => ready, token });
  const health = await get('/api/ready');
  assert.equal(health.status, 503);
  assert.deepEqual(await health.json(), { live: true, ready: false });
  for (const path of ['/api/bank', '/api/loanlens', '/api/cases']) {
    const waiting = await post(path, {});
    assert.equal(waiting.status, 503);
    assert.equal(waiting.headers.get('retry-after'), '2');
  }
  const list = await post('/mcp', { id: 1, jsonrpc: '2.0', method: 'tools/list' },
    { authorization: 'Bearer ' + token });
  assert.equal(list.status, 200);
  ready = true;
  assert.deepEqual(await (await get('/api/ready')).json(), { live: true, ready: true });
});

test('mode identifies the configured inference path without exposing provider settings', async t => {
  const ontology = process.env.NORI_BANK_ONTOLOGY === 'rust' ? 'rust' : 'typescript';
  for (const [token, modelMode, provider] of [
    [undefined, 'gateway', null], [randomUUID(), 'gateway', 'gateway'],
    [randomUUID(), 'ollama', 'ollama'], [randomUUID(), 'private-tenant', null],
  ]) {
    const { get } = await fixture(t, { token, modelMode });
    assert.deepEqual(await (await get('/api/mode')).json(), { live: Boolean(token), provider, ontology });
  }
});
