import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test, type TestContext } from 'node:test';
import { doctor } from '../eval/bank-doctor.ts';

async function fixture(t: TestContext) {
  const requests: string[] = [];
  const mode = { live: true, provider: 'gateway' as string | null, ontology: 'typescript' };
  const ready = { live: true, ready: true };
  const health = { status: 'ok', version: '0.189.0' };
  const replies: Record<string, unknown> = { '/api/mode': mode, '/api/ready': ready, '/healthz': health };
  const server = createServer((req, res) => {
    requests.push(req.method + ' ' + req.url);
    const data = replies[req.url!];
    if (data === 'redirect') return res.writeHead(302, { location: '/unexpected' }).end();
    if (data === 'down') return res.destroy();
    res.writeHead(data === ready && !ready.ready ? 503 : 200, { 'content-type': 'application/json' });
    res.end(typeof data === 'string' ? data : JSON.stringify(data));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  const socket = server.address();
  assert.ok(socket && typeof socket !== 'string');
  return { port: String(socket.port), mode, ready, health, requests, replies };
}

test('doctor checks only service metadata and never certifies live inference', async t => {
  const { port, mode, requests } = await fixture(t);
  const result = await doctor(['gateway', port, port]);
  assert.equal(result.servicesReady, true);
  assert.equal(result.observed, 'live');
  assert.equal(result.trueForge, '0.189.0');
  assert.match(result.scope, /Model access.*not been tested/);
  assert.deepEqual(requests.sort(), ['GET /api/mode', 'GET /api/ready', 'GET /healthz']);
  mode.provider = 'ollama';
  assert.equal((await doctor(['live', port, port])).servicesReady, true);
  assert.equal((await doctor(['gateway', port, port])).servicesReady, false);
});

test('rehearsal skips TrueForge and cannot pass a live preflight', async t => {
  const { port, mode, ready, requests } = await fixture(t);
  ready.live = mode.live = false;
  mode.provider = null;
  const result = await doctor(['rehearsal', port]);
  assert.equal(result.servicesReady, true);
  assert.equal(result.trueForge, null);
  assert.equal((await doctor(['live', port, port])).servicesReady, false);
  assert.ok(!requests.includes('GET /healthz'));
});

test('doctor rejects inconsistent mode, starting desk, other backend and stale TrueForge', async t => {
  const { port, mode, ready, health } = await fixture(t);
  const check = () => doctor(['live', port, port]);
  ready.live = false;
  assert.equal((await check()).servicesReady, false);
  ready.live = true;
  ready.ready = false;
  assert.equal((await check()).servicesReady, false);
  ready.ready = true;
  mode.ontology = 'rust';
  assert.equal((await check()).servicesReady, false);
  mode.ontology = 'typescript';
  health.version = '0.188.0';
  assert.equal((await check()).servicesReady, false);
});

test('doctor fails closed on transport errors, redirects and ambiguous fields without leaking data', async t => {
  const { port, replies, requests } = await fixture(t);
  for (const value of ['down', 'redirect', '{"live":false,"live":true,"provider":"gateway","ontology":"typescript"}',
    '{"live":true,"provider":"untrusted-value","ontology":"typescript"}']) {
    replies['/api/mode'] = value;
    const result = await doctor(['live', port, port]);
    assert.equal(result.servicesReady, false);
    assert.ok(!JSON.stringify(result).includes('untrusted-value'));
  }
  assert.ok(!requests.includes('GET /unexpected'));
  for (const args of [['other'], ['live', '0'], ['live', '65536'], ['live', '4281/path'], ['rehearsal', '4280', '42']]) {
    await assert.rejects(doctor(args), /Usage/);
  }
});
