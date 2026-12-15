import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { createBankStore, sha } from '../src/bank/store.ts';

const example = readFileSync(new URL('../examples/bank/decoy.json', import.meta.url), 'utf8');
const keyHash = sha('coordinated-upload');
type Step = 'reserve' | 'submit' | 'deny';
type Work = { path: string; step: Step; handle?: string; proposalId?: string };

function dispatch({ path, step, handle, proposalId }: Work) {
  const writer = createBankStore(path);
  const port = parentPort!;
  port.once('message', () => {
    try {
      if (step === 'reserve') {
        const result = writer.reserve(example, keyHash);
        const p = writer.preview(result.handle, 'missing_owner');
        port.postMessage({ ...result, proposalId: p.proposalId });
      } else {
        const receipt = writer[step](handle!, proposalId!);
        port.postMessage({ receipt });
      }
    } catch (cause) {
      if (!(cause instanceof Error) || cause.message !== 'Decision is final.') throw cause;
      port.postMessage({ conflict: true });
    } finally {
      writer.close();
    }
  });
  port.postMessage('ready');
}

type Result = { handle?: string; proposalId?: string; created?: boolean; receipt?: unknown; conflict?: boolean };
async function race(jobs: Work[]): Promise<Result[]> {
  const workers = jobs.map(job => new Worker(new URL(import.meta.url), { workerData: job }));
  try {
    // Both connections open before either writer may begin. Neither outcome
    // relies on sleeping or on a particular thread winning the race.
    await Promise.all(workers.map(worker => once(worker, 'message')));
    const messages = workers.map(worker => once(worker, 'message'));
    for (const worker of workers) worker.postMessage('start');
    return (await Promise.all(messages)).map(([result]) => result);
  } finally {
    await Promise.all(workers.map(worker => worker.terminate()));
  }
}

if (!isMainThread) {
  dispatch(workerData);
} else {
  test('two independent upload and filing workers converge to one durable receipt', async t => {
    const dir = mkdtempSync(join(tmpdir(), 'nori-retry-'));
    const path = join(dir, 'retry.sqlite');
    const reader = createBankStore(path);
    t.after(() => {
      reader.close();
      rmSync(dir, { recursive: true, force: true });
    });
    const jobs: Work[] = [{ path, step: 'reserve' }, { path, step: 'reserve' }];
    const [a, b] = await race(jobs);
    assert.equal(a.handle, b.handle);
    assert.equal(a.proposalId, b.proposalId);
    assert.notEqual(a.created, b.created);
    const { handle, proposalId } = a;
    assert.ok(handle && proposalId);
    const [first, second] = await race(jobs.map(() => ({ step: 'submit', path, handle, proposalId })));
    assert.deepEqual(first.receipt, second.receipt);
    const { snapshot, entries } = reader.inspect(handle);
    assert.equal(snapshot.receipt.applied, true);
    assert.deepEqual(snapshot.receipt, first.receipt);
    assert.deepEqual(entries.map(e => e.event), ['loaded', 'previewed', 'filed']);
  });

  test('opposite decisions on separate connections have a single terminal outcome', async t => {
    const dir = mkdtempSync(join(tmpdir(), 'nori-decision-'));
    const path = join(dir, 'race.sqlite');
    const reader = createBankStore(path);
    t.after(() => {
      reader.close();
      rmSync(dir, { recursive: true, force: true });
    });
    const handle = reader.load(example);
    const { proposalId } = reader.preview(handle, 'missing_owner');
    const outcomes = await race([
      { path, step: 'submit', handle, proposalId },
      { path, step: 'deny', handle, proposalId },
    ]);
    assert.equal(outcomes.filter(result => result.conflict).length, 1);
    const { snapshot, entries } = reader.inspect(handle);
    assert.deepEqual(outcomes.find(result => !result.conflict)?.receipt, snapshot.receipt);
    assert.equal(entries.length, 3);
    assert.equal(entries[2].event, snapshot.receipt.applied ? 'filed' : 'denied');
  });
}
