import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { bankRoutes } from '../src/bank/routes.js';
import { createBankStore, sha } from '../src/bank/store.ts';
import { bankTools } from '../src/bank/tools.ts';
import { launchBank } from '../src/trueforge.js';

const source = readFileSync(new URL('../examples/bank/ordinary.json', import.meta.url), 'utf8');
const key = 'bank-recovery-test';
const hour = 3600000;

// Exercise the real launch phases without a server, model or external requests.
function fixture(t, path = ':memory:') {
  const state = { now: 1000, attempts: 0, sessions: 0, turns: 0, failure: 'discovery' };
  const routes = bankRoutes({
    live: true, bankPath: path, bankNow: () => state.now,
    async launchBank(instruction, token, name) {
      state.attempts++;
      const failure = state.failure;
      if (failure === 'generic') throw new Error('Unknown launch failure');
      let spec;
      return launchBank(instruction, token, name, async (path, body) => {
        if (path === 'settings/mcp-servers') return;
        if (path.endsWith('/tools')) {
          if (failure === 'expired') state.now += hour;
          if (failure === 'discovery' || failure === 'expired') return [];
          return bankTools();
        }
        if (path === 'agents') { spec = body; return { id: name }; }
        if (path === 'agents/' + name) return failure === 'policy' ? {} : spec;
        if (path === 'sessions') {
          state.sessions++;
          if (failure === 'session') throw new Error('Session creation timed out');
          return failure === 'invalid' ? {} : { id: 'review' };
        }
        assert.equal(path, 'sessions/review/turns');
        state.turns++;
        if (failure === 'turn') throw new Error('Turn acknowledgement lost');
      });
    },
  });
  t.after(routes.close);
  async function post(packet = source, id = key) {
    const req = Object.assign(Readable.from([Buffer.from(packet)]), {
      method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': id },
    });
    const res = {
      setHeader(name, value) { if (name === 'idempotency-replayed') this.replayed = value; },
      writeHead(status) { this.status = status; },
      end(text) { this.data = JSON.parse(text); },
    };
    await routes.route(req, res, '/api/bank');
    return { status: res.status, replayed: res.replayed, ...res.data };
  }
  return { state, post };
}

function register(t) {
  const dir = mkdtempSync(join(tmpdir(), 'nori-recovery-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const path = join(dir, 'cases.sqlite');
  const store = createBankStore(path);
  t.after(store.close);
  return { path, store };
}

test('only an exact resubmission recovers failed setup, once, on the reserved handle', async t => {
  const { path, store } = register(t);
  const { state, post } = fixture(t, path);
  await Promise.all([post(), post()].map(p => assert.rejects(p, { status: 503 })));
  assert.equal(state.attempts, 1);
  assert.equal(state.sessions, 0);
  const original = store.reserve(source, sha(key));
  assert.equal(original.created, false);
  state.failure = null;
  await assert.rejects(post(source + ' '), { status: 409 });
  assert.equal(state.attempts, 1);
  const replies = await Promise.all([post(), post(), post()]);
  for (const reply of replies) {
    assert.equal(reply.handle, original.handle);
    assert.equal(reply.status, 200);
    assert.equal(reply.replayed, 'true');
    assert.equal(reply.agentUrl, 'http://127.0.0.1:18891/sessions/review');
    assert.equal(reply.uncertain, false);
    assert.deepEqual(reply.history.map(e => e.event), ['loaded']);
  }
  assert.deepEqual(await post(), replies[0]);
  assert.equal(state.attempts, 2);
  assert.equal(state.sessions, 1);
  assert.equal(state.turns, 1);
});

test('only another confirmed setup failure can rearm recovery', async t => {
  const { state, post } = fixture(t);
  for (const failure of ['discovery', 'policy', 'session']) {
    state.failure = failure;
    await assert.rejects(post(), { status: 503 });
  }
  state.failure = null;
  assert.equal((await post()).agentUrl, null);
  assert.equal(state.attempts, 3);
  assert.equal(state.sessions, 1);
  assert.equal(state.turns, 0);
});

test('unknown errors, session creation failures and expired attempts cannot relaunch', async t => {
  for (const failure of ['generic', 'session', 'invalid', 'expired']) {
    const { state, post } = fixture(t);
    state.failure = failure;
    await assert.rejects(post(), { status: 503 });
    state.failure = null;
    const replay = await post();
    assert.equal(replay.uncertain, true);
    assert.equal(replay.agentUrl, null);
    assert.equal(state.attempts, 1, failure);
    assert.equal(state.turns, 0);
  }
});

test('an uncertain turn after recovery and its later expiry never start another turn', async t => {
  const { state, post } = fixture(t);
  await assert.rejects(post(), { status: 503 });
  state.failure = 'turn';
  const result = await post();
  assert.equal(result.uncertain, true);
  assert.ok(result.agentUrl);
  assert.deepEqual(await post(), result);
  state.now += hour;
  assert.equal((await post()).agentUrl, null);
  assert.equal(state.sessions, 1);
  assert.equal(state.turns, 1);
});

test('a new route instance cannot infer retry permission from a loaded case', async t => {
  const { path } = register(t);
  await assert.rejects(fixture(t, path).post(), { status: 503 });
  const { state, post } = fixture(t, path);
  state.failure = null;
  assert.equal((await post()).agentUrl, null);
  assert.equal(state.attempts, 0);
});

test('a preview or decision recorded after setup failed blocks relaunch', async t => {
  for (const decision of [null, 'submit', 'deny']) {
    const { path, store } = register(t);
    const { state, post } = fixture(t, path);
    await assert.rejects(post(), { status: 503 });
    const { handle } = store.reserve(source, sha(key));
    const p = store.preview(handle, 'review');
    if (decision) store[decision](handle, p.proposalId);
    state.failure = null;
    assert.deepEqual((await post()).receipt, store.view(handle).receipt);
    assert.equal(state.attempts, 1);
  }
});

test('setup recovery is bounded by age and number of retained cases', async t => {
  const { state, post } = fixture(t);
  await assert.rejects(post(), { status: 503 });
  state.now += hour - 1;
  await assert.rejects(post(), { status: 503 });
  state.now++; // The second failure must not extend the original window.
  state.failure = null;
  assert.equal((await post()).agentUrl, null);
  state.failure = 'discovery';
  for (let i = 0; i < 129; i++) await assert.rejects(post(source, key + i), { status: 503 });
  state.failure = null;
  assert.equal((await post(source, key + 0)).agentUrl, null);
  assert.ok((await post(source, key + 128)).agentUrl);
  assert.equal(state.sessions, 1);
});
