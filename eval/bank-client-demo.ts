// Exercise the real HTTP and SQLite paths locally without a model or a decision.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createBankClient } from '../src/bank/client.ts';
import { createApp } from '../src/server.js';

export async function clientDemo() {
  const server = createApp();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const client = createBankClient({ port: address.port });
    const sample = (name: string) => readFileSync(new URL('../examples/bank/' + name + '.json', import.meta.url), 'utf8');
    const a = client.prepare(sample('ordinary'));
    const b = client.prepare(sample('decoy'));
    const [ordinary, decoy] = await Promise.all([a.send(), b.send()]);
    assert.notEqual(ordinary.handle, decoy.handle);
    assert.equal(ordinary.report.ledgerPaise, 16000000);
    assert.equal(decoy.report.ledgerPaise, ordinary.report.ledgerPaise);
    assert.equal(ordinary.report.familyPaise - decoy.report.familyPaise, 4000000);
    assert.deepEqual(decoy.report.actions[0].sources, ['C4']);

    // A caller recovered its original retry key but lost the acknowledgement.
    const recovered = await client.prepare(sample('decoy'), b.key).send();
    assert.deepEqual(recovered, decoy);
    assert.deepEqual(await client.resume(decoy.handle, sample('decoy')), decoy);
    for (const result of [ordinary, decoy]) {
      assert.equal(result.receipt.status, 'pending');
      assert.equal(result.exportDigest, null);
    }
    return {
      mode: 'in-memory rehearsal', cases: 2, decisions: 0,
      ledgerPaisePerCase: ordinary.report.ledgerPaise,
      documentedDecreasePaise: ordinary.report.familyPaise - decoy.report.familyPaise,
      nextAction: decoy.report.actions[0].id, recoveredOriginal: true,
    };
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
}

if (import.meta.main) {
  try {
    console.log(JSON.stringify(await clientDemo()));
  } catch {
    console.error('Client rehearsal failed. Check the synthetic examples and local Nori code.');
    process.exitCode = 1;
  }
}
