// Run the offline bank checks and record their headline numbers as JSON for the charts.
// Usage: node eval/bank-report.ts <out.json>
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';

const out = process.argv[2];
if (!out) {
  console.error('Usage: node eval/bank-report.ts <out.json>');
  process.exit(2);
}
const run = (args: string[]) => {
  const result = spawnSync(process.execPath, ['--no-warnings', ...args], { encoding: 'utf8', timeout: 600_000 });
  if (result.status !== 0) throw new Error(args.join(' ') + ' failed:\n' + result.stdout + result.stderr);
  return result.stdout;
};
const num = (text: string, pattern: RegExp) => {
  const match = text.match(pattern);
  if (!match) throw new Error('Missing ' + pattern);
  return match.slice(1).map(Number);
};

const score = run(['eval/bank-score.ts']);
const holdout = run(['eval/holdout/grade.ts', '--with-blind']);
const fuzz = run(['eval/bank-fuzz.ts', '3000', '1,2,3']);
const context = run(['eval/bank-benchmark.ts']);
const [cases, caseTotal] = num(score, /Exact cases (\d+)\/(\d+)/);
const [citations, citationTotal] = num(score, /Exact citation sets (\d+)\/(\d+)/);
const [links, linkTotal, extra] = num(score, /cited links (\d+)\/(\d+) · extra links (\d+)/);
const [holdoutPass, holdoutTotal] = num(holdout, /Exact passes (\d+)\/(\d+)/);
const seeds = [...fuzz.matchAll(/fuzz seed (\d+) · cases (\d+) · mismatches (\d+) · ([\d.]+) ms/g)]
  .map(([, seed, n, mismatches, ms]) => ({ seed: +seed, cases: +n, mismatches: +mismatches, msPerCase: +ms }));
const conditions = [...context.matchAll(/^(alert-only|ledger-only) (development|challenge) exact gross (\d+)\/(\d+) exact family subtotal (\d+)\/(\d+)/gm)]
  .map(([, condition, split, gross, total, family]) => ({ condition, split, gross: +gross, family: +family, total: +total }));
for (const split of ['development', 'challenge']) {
  const [exact, total] = num(context, new RegExp(split + ' exact (\\d+)/(\\d+)'));
  conditions.push({ condition: 'full-evidence', split, gross: exact, family: exact, total });
}
writeFileSync(out, JSON.stringify({
  node: process.version,
  labelled: { cases, caseTotal, citations, citationTotal, links, linkTotal, extra },
  holdout: { passed: holdoutPass, total: holdoutTotal },
  fuzz: seeds,
  context: conditions,
}, null, 2) + '\n');
console.log(`Labelled ${cases}/${caseTotal} · holdout ${holdoutPass}/${holdoutTotal} · fuzz mismatches ${seeds.reduce((a, s) => a + s.mismatches, 0)} of ${seeds.reduce((a, s) => a + s.cases, 0)} · wrote ${out}`);
