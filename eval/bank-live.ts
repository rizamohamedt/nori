import { stdin } from 'node:process';
import { isDeepStrictEqual } from 'node:util';
import { desk } from '../src/trueforge.js';
import { gradeLive, type Decision, type Run } from './bank-live-grade.ts';
import { verifyFiling } from '../src/bank/verify.ts';
import { rehearsalCase, sampleNames } from './bank-rehearsal.ts';

export type Item = { name: string; decision: Decision; handle: string };
export function parseRuns(text: string): Item[] {
  const rows = text.trim().split(/\r?\n/);
  if (rows.length > 30) throw new Error('Too many observations.');
  const seen = new Set<string>();
  return rows.map(row => {
    const [name, decision, handle, ...extra] = row.trim().split(/\s+/);
    if (extra.length || !sampleNames.includes(name) ||
        (decision !== 'allow' && decision !== 'deny') || seen.has(handle) ||
        !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(handle ?? '')) {
      throw new Error('Expected one unique handle per sample and decision.');
    }
    seen.add(handle);
    return { name, decision, handle };
  });
}

export async function observe(item: Item, request: typeof fetch = fetch) {
  const { name, decision, handle } = item;
  const path = desk + '/api/bank/' + handle;
  const read = async (part: 'observation' | 'filing.json') => {
    const response = await request(path + '/' + part, {
      method: 'GET', redirect: 'error', signal: AbortSignal.timeout(25000),
    });
    if (!response.ok) throw new Error('Observation unavailable.');
    return response;
  };
  try {
    const state: Run & { exportDigest: string | null } = await (await read('observation')).json();
    if (state.handle !== handle) throw new Error('Observation mismatch.');
    const grade = gradeLive(name, decision, state);
    if (!state.receipt.applied && state.exportDigest != null) {
      grade.issues.push('unexpected filing digest');
      grade.pass = false;
    }
    if (state.receipt.applied) {
      const source = rehearsalCase(name).source;
      if (!state.exportDigest) throw new Error('Missing anchor.');
      const data = await (await read('filing.json')).text();
      const audit = verifyFiling(source, data, state.exportDigest);
      if (audit.mode !== 'trueforge' || audit.reportDigest !== state.receipt.reportDigest ||
          !isDeepStrictEqual(JSON.parse(data).receipt, state.receipt)) throw new Error('Filing mismatch.');
    }
    const p = state.progress;
    const metric = (n?: number) => typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : null;
    return { ...grade, timing: {
      processingSeconds: metric(p?.processingSeconds), reviewSeconds: metric(p?.reviewSeconds),
      timeToApprovalSeconds: metric(p?.timeToApprovalSeconds),
      inputTokens: metric(p?.inputTokens), outputTokens: metric(p?.outputTokens),
      modelCalls: metric(p?.modelCalls), toolCalls: metric(p?.toolCalls),
    } };
  } catch {
    return { name, decision, pass: false, timing: null, issues: ['unavailable observation or unverified filing'] };
  }
}

export function summarize(scores: Awaited<ReturnType<typeof observe>>[]) {
  const groups = Map.groupBy(scores, s => s.name + ' ' + s.decision);
  const repeats = [...groups.entries()].map(([sample, runs]) => ({
    sample, runs: runs.length, passes: runs.filter(r => r.pass).length,
    allThree: runs.length === 3 ? runs.every(r => r.pass) : null,
  }));
  const processing = scores.flatMap(row => row.timing?.processingSeconds == null ? [] : [row.timing.processingSeconds])
    .sort((a,b) => a-b);
  const inputs = Map.groupBy(scores, row => row.name);
  const decisions = (choice: Item['decision']) => {
    const rows = scores.filter(s => s.decision === choice);
    return {attempts: rows.length, passed: rows.filter(s => s.pass).length};
  };
  const percentile = (fraction: number) => processing[Math.ceil(fraction * processing.length) - 1] ?? null;
  return {
    attempts: scores.length, passed: scores.filter(r => r.pass).length, repeats,
    distinctSamples: inputs.size, samplesPassingEveryAttempt: [...inputs.values()].filter(rows => rows.every(r => r.pass)).length,
    allow: decisions('allow'), deny: decisions('deny'),
    processingP50Seconds: percentile(0.5), processingP95Seconds: percentile(0.95),
    measured: processing.length, worstProcessingSeconds: processing.length ? Math.max(...processing) : null,
    underThreeMinutes: processing.length && processing.length === scores.length
      ? scores.every(s => s.pass) && Math.max(...processing) <= 180 : null,
  };
}

if (import.meta.main) {
  try {
    let input = '';
    for await (const chunk of stdin.setEncoding('utf8')) {
      input += chunk;
      if (input.length > 4096) throw new Error('Excess input.');
    }
    const observations = [];
    for (const item of parseRuns(input)) {
      const score = await observe(item);
      observations.push(score);
      console.log(JSON.stringify(score));
      if (!score.pass) process.exitCode = 1;
    }
    console.log(JSON.stringify(summarize(observations)));
  } catch {
    console.error('Supply up to 30 lines on stdin. Each needs a sample name, allow or deny, and a distinct case handle.');
    process.exitCode = 2;
  }
}
