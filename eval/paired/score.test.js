import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { grade, score } from './score.js';
import { project } from './offline.js';
import { cases, json, prompt } from './protocol.js';

const example = id => structuredClone(cases.find(c => c.id === id));
function change(id, mutate) {
  const c = example(id);
  const output = structuredClone(c.expected);
  mutate(output);
  return grade(c, { output: json(output) });
}

test('the shared model prompt contains only the rules, schema and supplied packet', () => {
  assert.equal(new Set(cases.map(c => json(c.input))).size, 20);
  for (const c of cases) {
    assert.equal(prompt(c), prompt({ task: c.task, input: c.input }));
    assert.ok(prompt(c).endsWith('\n' + json(c.input)));
  }
});

test('Nori projections match hand labels on both tasks', () => {
  for (const c of cases) {
    const output = json(project(c.task, json(c.input)));
    assert.deepEqual(grade(c, { output }).failures, [], c.id);
  }
});

test('row and citation order do not matter but a duplicate, extra or misplaced citation does', () => {
  assert.ok(change('B01', a => a.rows.reverse().forEach(r => r.cites.reverse())).exact);
  assert.deepEqual(change('B01', a => a.rows[0].cites.push('L1')).failures, ['citations']);
  assert.equal(change('B01', a => a.sources.push('O1')).returned, 9);
  const swapped = change('C01', a => a.rows.forEach((r, i) => { r.cites = [i ? 'B2' : 'B1']; }));
  assert.deepEqual(swapped.failures, ['citations']);
  assert.equal(swapped.hits, 0);
  assert.ok(!change('C03', a => a.rows.pop()).citations); // dropped row had zero links
});

test('partial, priority, row identity and exact paise are binding', () => {
  assert.deepEqual(change('B06', a => { a.partial = false; }).failures, ['partial']);
  assert.deepEqual(change('B07', a => { a.followUp = 'owner_conflict'; }).failures, ['citations', 'followUp']);
  assert.deepEqual(change('C01', a => { a.verified--; }).failures, ['amounts']);
  assert.ok(!change('C08', a => a.rows.push(a.rows[0])).exact);
});

test('a false positive or positive subtotal overstatement fails the overclaim check', () => {
  const falsePositive = change('B02', a => { a.rows[1].status = 'family'; });
  assert.ok(falsePositive.unsupported && !falsePositive.completeWithoutOverclaim);
  const wrongAmount = change('C05', a => { a.verified++; });
  assert.ok(wrongAmount.overstated && !wrongAmount.completeWithoutOverclaim);
  const underclaim = change('B01', a => { a.family = 0; });
  assert.ok(underclaim.completeWithoutOverclaim && !underclaim.exact);
});

test('malformed outputs, duplicate keys, extra fields and failed calls cannot earn credit', () => {
  const c = example('C01');
  const ok = json(c.expected);
  for (const record of [{ output: ok.slice(0, -1) }, { output: '{"verified":0,' + ok.slice(1) },
    { output: json({ ...c.expected, extra: true }) }, { output: ok, error: 'timeout' }]) {
    const result = grade(c, record);
    assert.equal(result.exact, false);
    assert.equal(result.valid, false);
    assert.equal(result.hits, 0);
    assert.equal(result.required, 2);
  }
});

test('score rejects missing, mismatched or reordered records and checks approval evidence', () => {
  const raw = readFileSync(new URL('./results/nori.jsonl', import.meta.url), 'utf8');
  const lines = raw.trim().split('\n');
  assert.throws(() => score(lines.slice(0, -1).join('\n')), /record count/);
  assert.throws(() => score(raw.replace('promptHash', 'different')), /prompt/);
  assert.throws(() => score(raw.replace(lines[2], lines[1])), /Unexpected ID/);
  const result = score(raw.replace('"filings":0', '"filings":1'));
  assert.deepEqual(result.approvals.deny.failures, ['B01']);
  assert.equal(result.approvals.approve.passed, '12/12');
  assert.equal(result.linkRecall, '95/95');
});

test('the integration replay has identical answers and register observations apart from timing', () => {
  function observations(file) {
    const text = readFileSync(new URL(file, import.meta.url), 'utf8');
    const result = score(text);
    assert.equal(result.exact, '20/20');
    assert.equal(result.approvals.approve.passed, '12/12');
    assert.equal(result.approvals.deny.passed, '12/12');
    return text.trim().split('\n').slice(1).map(line => {
      const { ms, ...observation } = JSON.parse(line);
      return observation;
    });
  }
  assert.deepEqual(observations('./verification/77dd82b.jsonl'), observations('./results/nori.jsonl'));
});

test('a length stop earns no partial credit and stays in the attempted case denominator', () => {
  const lines = readFileSync(new URL('./results/qwen3.5.jsonl', import.meta.url), 'utf8').trim().split('\n');
  const fixture = example('B01');
  const first = JSON.parse(lines[1]);
  first.output = json(fixture.expected);
  first.error = 'incomplete-or-tool';
  first.stop = 'length';
  lines[1] = json(first);
  const result = score(lines.join('\n'));
  assert.deepEqual(result.failures.B01, ['incomplete-or-tool']);
  delete first.error;
  lines[1] = json(first);
  assert.equal(score(lines.join('\n')).valid, '19/20');
  assert.equal(result.valid, '19/20');
  assert.match(result.exact, /\/20$/);
  assert.match(result.unsupported, /\/19$/);
  assert.equal(result.approvals, null);
});
