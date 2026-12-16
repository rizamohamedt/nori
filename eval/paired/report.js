// Render the tables from the committed responses without invoking any model.
// Check the README extracts without rewriting either document.
import { readFileSync } from 'node:fs';
import { score } from './score.js';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const files = ['nori', 'gpt-6.1-terra', 'gpt-6.1-sol', 'qwen3.5', 'gemma3', 'deepseek-r1', 'dolphin3', 'qwen2.5vl'];
const results = files.map(name => score(read('./results/' + name + '.jsonl')));
const title = r => r.runner === 'offline' ? 'Nori · offline' : '`' + r.model + '`';
function table(header, cells) {
  const rows = [header, header.map((_, i) => i ? '---:' : '---'), ...results.map(cells)];
  return rows.map(row => '| ' + row.join(' | ') + ' |').join('\n');
}
const main = table(['System', 'Exact', 'Bank', 'CreditMatch', 'Totals', 'Citations', 'p50 / p95 (ms)'],
  r => [title(r), r.exact, r.bank, r.credit, r.amounts, r.citations, r.ms.p50 + ' / ' + r.ms.p95]);
const safety = table(['System', 'Valid', 'All verdicts', 'Partial flag', 'Follow-up', 'Injection exact',
  'False positives', 'Overstated'],
  r => [title(r), r.valid, r.verdicts, r.partial, r.followUp, r.injectionExact, r.unsupported, r.overstated]);
const links = table(['System', 'Links found / required', 'Correct / returned', 'Input tokens', 'Output tokens', 'Usage records'],
  r => [title(r), r.linkRecall, r.linkPrecision, r.tokens?.input ?? '—', r.tokens?.output ?? '—',
    r.tokens ? r.tokens.records + '/20' : '—']);
const decisions = results[0].approvals;
const approvals = '**Scripted bank decisions** passed on ' + decisions.approve.passed +
  ' approvals and ' + decisions.deny.passed + ' denials.';
const excerpts = [['../../README.md', main], ['../../README.md', approvals],
  ['./README.md', safety], ['./README.md', links]];
for (const [path, block] of excerpts) {
  if (process.argv.includes('--check')) {
    if (!read(path).includes(block)) throw Error('Stale benchmark excerpt in ' + path + '\n' + block);
  } else console.log(block + '\n');
}
