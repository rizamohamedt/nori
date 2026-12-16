// JSONTestSuite conformance for bank intake (https://github.com/nst/JSONTestSuite, MIT).
// Each file goes through the same path as an upload: strict UTF-8 decoding, then
// the register's intake. No file in the suite is a bank packet, so every file must be
// rejected with a clean validation error and none may crash or stall.
// Usage: node eval/bank-jsonsuite.ts <JSONTestSuite/test_parsing> [--json out.json]
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createBankStore } from '../src/bank/store.ts';

const [dir, flag, out] = process.argv.slice(2);
if (!dir || (flag && (flag !== '--json' || !out))) {
  console.error('Usage: node eval/bank-jsonsuite.ts <test_parsing dir> [--json out.json]');
  process.exit(2);
}

type Outcome = 'decode' | 'syntax' | 'schema' | 'accepted' | 'crash';
const store = createBankStore();
const rows: { file: string; kind: string; outcome: Outcome; ms: number }[] = [];
for (const file of readdirSync(dir).filter(f => f.endsWith('.json')).sort()) {
  const bytes = readFileSync(join(dir, file));
  const start = performance.now();
  let outcome: Outcome;
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    try {
      store.load(text);
      outcome = 'accepted';
    } catch (error) {
      outcome = !(error instanceof TypeError) ? 'crash'
        : /Invalid JSON|Duplicate field|128 KiB/.test(error.message) ? 'syntax' : 'schema';
    }
  } catch {
    outcome = 'decode';
  }
  rows.push({ file, kind: file.slice(0, 1), outcome, ms: performance.now() - start });
}
store.close();

const count = (kind: string, outcome?: Outcome) =>
  rows.filter(r => r.kind === kind && (!outcome || r.outcome === outcome)).length;
const summary = Object.fromEntries(['y', 'n', 'i'].map(kind => [kind, {
  total: count(kind),
  decode: count(kind, 'decode'),
  syntax: count(kind, 'syntax'),
  schema: count(kind, 'schema'),
  accepted: count(kind, 'accepted'),
  crash: count(kind, 'crash'),
} satisfies Record<Outcome | 'total', number>]));
const invalidRejected = count('n') - count('n', 'accepted') - count('n', 'crash');
const validAsSyntax = rows.filter(r => r.kind === 'y' && r.outcome === 'syntax').map(r => r.file);
const slowest = rows.reduce((a, b) => (b.ms > a.ms ? b : a));
const crashes = rows.filter(r => r.outcome === 'crash' || r.outcome === 'accepted').map(r => r.file);

console.log(`JSONTestSuite · ${rows.length} files · bank intake`);
for (const [kind, label] of [['y', 'valid JSON (y_)'], ['n', 'invalid JSON (n_)'], ['i', 'implementation-defined (i_)']]) {
  const s = summary[kind];
  console.log(`${label.padEnd(28)} ${String(s.total).padStart(3)} · decode ${s.decode} · syntax ${s.syntax} · schema ${s.schema} · accepted ${s.accepted} · crash ${s.crash}`);
}
console.log(`Invalid JSON rejected ${invalidRejected}/${count('n')} · crashes or acceptances ${crashes.length}`);
console.log(`Valid JSON reported as a syntax error ${validAsSyntax.length}/${count('y')} (depth limit or duplicate keys): ${validAsSyntax.join(', ') || 'none'}`);
console.log(`Slowest file ${slowest.file} ${slowest.ms.toFixed(1)} ms`);
if (out) writeFileSync(out, JSON.stringify({ files: rows.length, summary, invalidRejected, validAsSyntax, crashes,
  slowest: { file: slowest.file, ms: Number(slowest.ms.toFixed(2)) } }, null, 2) + '\n');
process.exit(crashes.length || invalidRejected !== count('n') ? 1 : 0);
