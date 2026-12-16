import { readdirSync, readFileSync } from 'node:fs';
import { cases } from './protocol.js';
import { grade, score } from './score.js';

const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;

export function survival(scores, t) {
  return scores.filter(value => value >= t).length / scores.length;
}

function evidence(slug, records) {
  const grades = cases.map((c, i) => grade(c, records[i]));
  const sum = key => grades.reduce((total, g) => total + g[key], 0);
  const hits = sum('hits'), required = sum('required'), returned = sum('returned');
  // All packets require evidence, so even an empty or truncated answer has a defined F1.
  const scores = grades.map(g => 2 * g.hits / (g.required + g.returned));
  return { slug, precision: returned ? hits / returned : null, recall: hits / required,
    pooled: 2 * hits / (required + returned), scores, mean: mean(scores) };
}

export function localEvidence() {
  const dir = new URL('./results/', import.meta.url);
  const models = [];
  let nori;
  for (const file of readdirSync(dir).sort()) {
    if (!file.endsWith('.jsonl')) continue;
    const text = readFileSync(new URL(file, dir), 'utf8');
    const [header, ...lines] = text.trim().split('\n');
    const { runner } = JSON.parse(header);
    if (runner !== 'offline' && runner !== 'ollama') continue;
    score(text); // Validate the suite, packet order and prompt hashes before pairing.
    const result = evidence(file.slice(0, -6), lines.map(line => JSON.parse(line)));
    if (runner === 'ollama') models.push(result);
    else if (nori) throw Error('Expected a single offline run');
    else nori = result;
  }
  if (!nori || !models.length) throw Error('Missing offline or Ollama results');
  models.sort((a, b) => b.pooled - a.pooled);
  // Hindsight bound: a different Ollama model may win on each packet.
  const best = cases.map((_, i) => Math.max(...models.map(model => model.scores[i])));
  return { systems: [nori, ...models], best, gap: nori.mean - mean(best) };
}

if (import.meta.main) console.log(JSON.stringify(localEvidence(), null, 2));
