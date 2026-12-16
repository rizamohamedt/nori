import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { localEvidence, survival } from './evidence.js';
import { figure } from './figures.js';

const { systems, best, gap } = localEvidence();

test('offline comes first, then only Ollama runs ranked by pooled evidence F1', () => {
  const expected = [
    ['nori', 95, 95], ['qwen3.5', 62, 125], ['gemma3', 53, 147],
    ['dolphin3', 53, 153], ['deepseek-r1', 20, 28], ['qwen2.5vl', 27, 118],
  ];
  assert.deepEqual(systems.map(s => s.slug), expected.map(([slug]) => slug));
  systems.forEach((s, i) => {
    const [, hits, returned] = expected[i];
    assert.equal(s.precision, hits / returned);
    assert.equal(s.recall, hits / 95);
    assert.equal(s.pooled, 2 * hits / (95 + returned));
    assert.equal(s.scores.length, 20);
  });
});

test('per-packet means and inclusive thresholds keep all 20 attempts', () => {
  const rates = scores => [0.5, 0.75, 0.9, 1].map(t => survival(scores, t));
  assert.deepEqual(systems.map(s => rates(s.scores)), [
    [1, 1, 1, 1], [0.65, 0.25, 0.1, 0.1], [0.5, 0.05, 0.05, 0.05],
    [0.35, 0.1, 0.05, 0.05], [0.2, 0.15, 0.1, 0.1], [0.15, 0, 0, 0],
  ]);
  assert.deepEqual(rates(best), [0.85, 0.4, 0.2, 0.2]);
  const deepseek = systems.find(s => s.slug === 'deepseek-r1');
  assert.equal(deepseek.scores.filter(f => f === 0).length, 15);
  assert.equal(survival(deepseek.scores, 0), 1);
  assert.ok(Math.abs(deepseek.mean - 0.1882936507936508) < 1e-12);
});

test('the hindsight maximum follows packet order and excludes Nori and hosted models', () => {
  assert.deepEqual(best, [
    10/13, 8/11, 8/10, 8/13, 8/13, 12/21, 4/9, 12/21, 12/16, 4/10, 10/21, 12/14,
    1, 1, 2/3, 2/3, 2/3, 2/3, 1, 1,
  ]);
  assert.ok(Math.abs(gap - 0.2867712842712844) < 1e-12);
});

test('the integral of the coverage gap equals the mean paired difference', () => {
  const nori = systems[0].scores;
  const cuts = [...new Set([0, ...nori, ...best, 1])].sort((a, b) => a - b);
  const area = cuts.slice(1).reduce((sum, t, i) =>
    sum + (t - cuts[i]) * (survival(nori, t) - survival(best, t)), 0);
  assert.ok(Math.abs(area - gap) < 1e-12);
  assert.deepEqual([nori, systems[1].scores, best].map(scores => survival(scores, 0.8)), [1, 0.2, 0.3]);
});

test('both README figures reproduce from the saved scores', () => {
  for (const mobile of [false, true]) {
    const file = new URL(`../../docs/images/paired-benchmark${mobile ? '-mobile' : ''}.svg`, import.meta.url);
    assert.equal(readFileSync(file, 'utf8'), figure({ systems, best, gap }, mobile));
  }
});
