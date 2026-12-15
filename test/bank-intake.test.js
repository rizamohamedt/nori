import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { intakeQueue } from '../src/bank/intake.js';
import { sha } from '../src/bank/store.ts';

test('duplicate concurrent intake waits for the first launch and never forwards raw keys', async t => {
  const key = randomUUID();
  const ready = Promise.withResolvers();
  const start = t.mock.fn(() => ready.promise);
  const load = intakeQueue(start);
  const first = load('packet', key);
  const second = load('packet', key);
  await assert.rejects(load('different', key), { status: 409 });
  assert.equal(start.mock.callCount(), 1);
  assert.deepEqual(start.mock.calls[0].arguments, ['packet', sha(key)]);
  ready.resolve({ handle: 'one' });
  assert.deepEqual(await first, { handle: 'one' });
  assert.deepEqual(await second, { handle: 'one', replayed: true });
});

test('a rejected intake clears its waiters and other keys launch independently', async t => {
  const key = randomUUID();
  const start = t.mock.fn(async s => {
    if (s === 'bad') throw new Error('invalid');
    return { handle: s };
  });
  const load = intakeQueue(start);
  for (const invalid of ['', 'X'.repeat(97), 'X'.repeat(20) + ',']) {
    await assert.rejects(load('good', invalid), { status: 400 });
  }
  assert.equal(start.mock.callCount(), 0);
  const batch = await Promise.allSettled([load('bad', key), load('bad', key), load('ok', randomUUID())]);
  assert.deepEqual(batch.map(x => x.status), ['rejected', 'rejected', 'fulfilled']);
  await Promise.all([load('fixed', key), load('fixed'), load('fixed')]);
  assert.equal(start.mock.callCount(), 5);
});
