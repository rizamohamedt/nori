// Mutation testing for the bank reviewer. Each mutant injects one realistic rule bug
// into a disposable copy of the repository. A mutant is killed when any offline check
// (labelled scorer, holdout, rubric fuzz or context benchmark) exits nonzero.
// This is a report: survivors are printed, and the exit status stays 0.
// Usage: node eval/bank-mutation.ts [--json out.json]
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
const [flag, out] = process.argv.slice(2);
if (flag && (flag !== '--json' || !out)) {
  console.error('Usage: node eval/bank-mutation.ts [--json out.json]');
  process.exit(2);
}

const mutants: [string, string, string][] = [
  ['Review period start becomes exclusive', 'period.from <= date', 'period.from < date'],
  ['Review period end becomes exclusive', 'date <= period.to', 'date < period.to'],
  ['Evidence dates ignored', 'const active = packet.evidence.filter(e => covers(e, date));', 'const active = packet.evidence;'],
  ['Two owners no longer a conflict', "if (owners.some(e => e.personId !== personId)) return { ...base, verdict: 'owner_conflict' };", ''],
  ['Relationship to any recipient accepted', ' && e.recipientPersonId === packet.recipientPersonId', ''],
  ['Conflicting roles no longer a conflict', "if (links.some(e => e.role !== role)) return { ...owned, verdict: 'relationship_conflict' };", ''],
  ['Other relationship counted as family', "role === 'other' ? 'other' : 'family'", "'family'"],
  ['Customer claims accepted as ownership', "e.type === 'ownership' && e.senderId === senderId", "(e.type === 'ownership' || e.type === 'assertion') && e.senderId === senderId"],
  ['Wrong recipient counted', "row.recipientId !== packet.recipientId ? 'wrong_recipient'", "false ? 'wrong_recipient'"],
  ['Copies differing by one paise treated as identical', ' || c.paise !== first.paise', ''],
  ['Partial total never reported', "partial: exclusions.some(x => x.reason === 'conflicting_duplicate')", 'partial: false'],
  ['Missing flagged IDs ignored', '.filter(id => !present.has(id))', '.filter(() => false)'],
  ['Review action always added', "if (!actions.length) add('review'", "add('review'"],
  ['Citations left unsorted', 'rows.map(row => row.rowId).sort()', 'rows.map(row => row.rowId)'],
];
const checks: [string, string[]][] = [
  ['score', ['eval/bank-score.ts']],
  ['holdout', ['eval/holdout/grade.ts']],
  ['fuzz', ['eval/bank-fuzz.ts', '1000', '7']],
  ['benchmark', ['eval/bank-benchmark.ts']],
];

const engine = readFileSync(join(root, 'src/bank/engine.ts'), 'utf8');
const results: { mutant: string; killedBy: string[]; seconds: number }[] = [];
for (const [name, from, to] of mutants) {
  if (engine.split(from).length !== 2) throw new Error('Mutant does not match exactly once: ' + name);
  const dir = mkdtempSync(join(tmpdir(), 'nori-mutant-'));
  const start = performance.now();
  try {
    cpSync(root, dir, { recursive: true, filter: src => !/[\\/](\.git|\.live|node_modules|loanlens|rust|public|docs)([\\/]|$)/.test(src.slice(root.length)) });
    writeFileSync(join(dir, 'src/bank/engine.ts'), engine.replace(from, to));
    const killedBy = checks.filter(([, args]) =>
      spawnSync(process.execPath, ['--no-warnings', ...args], { cwd: dir, stdio: 'ignore', timeout: 120_000 }).status !== 0)
      .map(([check]) => check);
    results.push({ mutant: name, killedBy, seconds: Number(((performance.now() - start) / 1000).toFixed(1)) });
    console.log(`${killedBy.length ? 'killed  ' : 'SURVIVED'} ${name}${killedBy.length ? ' · ' + killedBy.join(', ') : ''}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
const killed = results.filter(r => r.killedBy.length).length;
const byCheck = Object.fromEntries(checks.map(([check]) => [check, results.filter(r => r.killedBy.includes(check)).length]));
console.log(`Mutation score ${killed}/${results.length} · killed by score ${byCheck.score}, holdout ${byCheck.holdout}, fuzz ${byCheck.fuzz}, benchmark ${byCheck.benchmark}`);
if (out) writeFileSync(out, JSON.stringify({ mutants: results.length, killed, byCheck, results }, null, 2) + '\n');
