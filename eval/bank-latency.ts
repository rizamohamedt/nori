// Latency of the deterministic bank path by packet size: parse and review, then the
// stored preview, in a disposable in-memory register. No model or network is used.
// Usage: node eval/bank-latency.ts [iterations=200] [--json out.json]
import { writeFileSync } from 'node:fs';
import { createBankStore } from '../src/bank/store.ts';

const args = process.argv.slice(2);
const at = args.indexOf('--json');
const out = at >= 0 ? args[at + 1] : undefined;
const iterations = Number(args.find((a, i) => /^\d+$/.test(a) && i !== at + 1) ?? 200);
if (!Number.isSafeInteger(iterations) || iterations < 10 || (at >= 0 && !out)) {
  console.error('Usage: node eval/bank-latency.ts [iterations>=10] [--json out.json]');
  process.exit(2);
}

// n credits from ten senders. Each sender has dated ownership and relationship evidence.
function packet(n: number) {
  const day = (d: number) => '2026-12-' + String(d).padStart(2, '0');
  const credits = Array.from({ length: n }, (_, i) => ({
    rowId: 'C' + (i + 1), transactionId: 'T' + (i + 1), date: day(1 + (i % 15)),
    senderId: 'AC' + (i % 10), displayName: 'Sender ' + (i % 10), recipientId: 'AC99', paise: 1000000 + i,
  }));
  const evidence = Array.from({ length: 10 }, (_, s) => [
    { rowId: 'O' + s, type: 'ownership', senderId: 'AC' + s, personId: 'P' + s, from: day(1), to: day(15) },
    { rowId: 'R' + s, type: 'relationship', personId: 'P' + s, recipientPersonId: 'P99',
      role: ['parent', 'sibling', 'child', 'spouse', 'other'][s % 5], from: day(1), to: day(15) },
  ]).flat();
  return JSON.stringify({ caseId: 'LAT' + n, recipientId: 'AC99', recipientPersonId: 'P99', from: day(1), to: day(15),
    alertReason: 'Latency benchmark.', flaggedIds: credits.slice(0, Math.min(n, 100)).map(c => c.transactionId),
    credits, evidence });
}
const pct = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil(p / 100 * sorted.length) - 1)];

const store = createBankStore();
const rows = [];
for (const n of [1, 10, 25, 50, 100]) {
  const source = packet(n);
  const times: number[] = [];
  for (let i = 0; i < iterations + 20; i++) {
    const start = performance.now();
    const handle = store.load(source);
    store.preview(handle, store.view(handle).report.actions[0].id);
    if (i >= 20) times.push(performance.now() - start); // first 20 are warm-up
  }
  times.sort((a, b) => a - b);
  const row = { credits: n, bytes: Buffer.byteLength(source), iterations,
    p50: pct(times, 50), p95: pct(times, 95), p99: pct(times, 99), max: times.at(-1)!,
    perSecond: 1000 / (times.reduce((a, b) => a + b, 0) / times.length) };
  rows.push(row);
  console.log(`${String(n).padStart(3)} credits · ${String(row.bytes).padStart(6)} B · p50 ${row.p50.toFixed(2)} ms · p95 ${row.p95.toFixed(2)} ms · p99 ${row.p99.toFixed(2)} ms · ${row.perSecond.toFixed(0)} cases/s`);
}
store.close();
const round = (x: number) => Number(x.toFixed(3));
if (out) writeFileSync(out, JSON.stringify({ node: process.version, platform: process.platform,
  rows: rows.map(r => ({ ...r, p50: round(r.p50), p95: round(r.p95), p99: round(r.p99), max: round(r.max), perSecond: Math.round(r.perSecond) })) }, null, 2) + '\n');
