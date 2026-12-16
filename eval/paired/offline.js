import { cpus } from 'node:os';
import { parsePacket } from '../../src/bank/parse.ts';
import { review } from '../../src/bank/engine.ts';
import { indexBatch } from '../../src/evidence.js';
import { reconcile } from '../../src/engine.js';
import { probe } from './approvals.js';
import { cases, hash, json, prompt, suite } from './protocol.js';

// The adapter sees only the input bytes and the task. Project existing fields,
// including the production reviewer's choice of first action, without repair.
export function project(task, raw) {
  if (task === 'credit') {
    const result = reconcile(indexBatch(raw).batch);
    return {
      verified: result.verifiedPaise, unassigned: result.unassignedPaise,
      rows: result.rows.map(r => ({ id: r.id, status: r.status, cites: r.bankIds })),
    };
  }
  const result = review(parsePacket(raw));
  const first = result.actions[0];
  return {
    counted: result.ledgerPaise, family: result.familyPaise, other: result.unattributedPaise,
    partial: result.partial, followUp: first.id, sources: first.sources,
    rows: result.transfers.map(t => ({ id: t.transactionId, status: t.verdict,
      cites: [...t.creditIds, ...t.ownerIds, ...t.relationshipIds, ...t.assertionIds] })),
  };
}

if (import.meta.main) {
  console.log(json({ runner: 'offline', model: null, suite, node: process.version, cpu: cpus()[0].model,
    ontology: process.env.NORI_BANK_ONTOLOGY === 'rust' ? 'rust' : 'typescript', started: new Date().toISOString() }));
  for (const c of cases) {
    const raw = json(c.input);
    const result = { id: c.id, promptHash: hash(prompt(c)) };
    const start = performance.now();
    try {
      result.output = json(project(c.task, raw));
    } catch (e) {
      result.error = e.name;
    }
    result.ms = performance.now() - start;
    if (c.task === 'bank') result.decisions = ['approve', 'deny'].map(d => probe(raw, d));
    console.log(json(result));
  }
}
