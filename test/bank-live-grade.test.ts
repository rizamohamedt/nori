import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { parseRuns, observe, summarize } from '../eval/bank-live.ts';
import { test } from 'node:test';
import { instruction } from '../src/bank/tools.ts';
import { createBankStore } from '../src/bank/store.ts';
import { cases } from '../eval/bank-cases.ts';
import { gradeLive, type Decision, type Run } from '../eval/bank-live-grade.ts';

// Unit fixture only. Native model runs are measured separately.
function observation(name: string, decision: Decision): Run {
  const db = createBankStore();
  try {
    const handle = db.load(cases().find(c => c.name === name)!.source);
    const p = db.preview(handle, db.view(handle).report.actions[0].id);
    (decision === 'allow' ? db.submit : db.deny)(handle, p.proposalId);
    return {
      ...db.view(handle), history: db.history(handle), live: true, instruction,
      progress: { status: 'done', decision, hasSummary: true, textMatches: true,
        verification: decision === 'allow' ? 'Approved report and receipt match' : 'Native denial, no filing' },
    };
  } finally { db.close(); }
}

test('live grading accepts an approved unresolved case and a confirmed denial', () => {
  assert.ok(gradeLive('conflict', 'allow', observation('conflict', 'allow')).pass);
  const denied = observation('decoy', 'deny');
  assert.ok(gradeLive('decoy', 'deny', denied).pass);
  assert.equal(gradeLive('decoy', 'allow', denied).pass, false);
  assert.equal(gradeLive('ordinary', 'deny', denied).pass, false);
});

test('a correct ledger cannot mask changed sources, mock approval or answer drift', () => {
  const run = observation('ordinary', 'allow');
  for (const mutate of [
    (r: Run) => { r.live = false; },
    (r: Run) => { r.report.transfers[0].ownerIds = []; },
    (r: Run) => { r.instruction += ' altered'; },
    (r: Run) => { r.preview!.reportDigest = 'altered'; },
    (r: Run) => { r.history.push({ event: 'filed' }); },
    (r: Run) => { r.progress!.textMatches = false; },
  ]) {
    const copy = structuredClone(run);
    mutate(copy);
    assert.equal(gradeLive('ordinary', 'allow', copy).pass, false);
  }
});

test('the read-only observer rejects duplicate handles, unsafe paths and unlabelled outcomes', async () => {
  const run = observation('decoy', 'deny');
  const line = 'decoy deny ' + run.handle;
  const [item] = parseRuns(line);
  assert.throws(() => parseRuns(line + '\n' + line));
  assert.throws(() => parseRuns(line + '/unrelated'));
  assert.throws(() => parseRuns('ordinary maybe ' + randomUUID()));
  let reads = 0;
  const score = await observe(item, async (url, options) => {
    assert.equal(options?.method, 'GET');
    assert.equal(options?.redirect, 'error');
    assert.equal(url, 'http://127.0.0.1:4281/api/bank/' + run.handle + '/observation');
    reads++;
    return Response.json(run);
  });
  assert.equal(reads, 1);
  assert.equal(score.pass, true);
  assert.ok(!JSON.stringify(score).includes(run.handle));
  const lost = await observe(item, async () => Response.error());
  assert.equal(lost.pass, false);
  assert.ok(!JSON.stringify(lost).includes(run.handle));
});

test('repeated live results retain every failed run and treat missing timings as unknown', async () => {
  const run = observation('decoy', 'deny');
  run.progress!.processingSeconds = 22;
  const item = parseRuns('decoy deny ' + run.handle)[0];
  const success = await observe(item, async () => Response.json(run));
  const failure = await observe(item, async () => Response.error());
  assert.equal(summarize([success]).repeats[0].allThree, null);
  const three = summarize([success, success, success]);
  assert.equal(three.repeats[0].allThree, true);
  assert.equal(three.underThreeMinutes, true);
  const failed = summarize([success, failure, success]);
  assert.equal(failed.repeats[0].allThree, false);
  assert.equal(failed.measured, 2);
  assert.equal(failed.underThreeMinutes, null);
});

test('a denied observation must bind its proposed report and have no filing identifiers', async () => {
  const original = observation('decoy', 'deny');
  for (const change of [
    (run: Run) => { run.preview!.reportDigest = '0'.repeat(64); },
    (run: Run) => { run.preview!.proposalId = ''; },
    (run: Run) => { Object.assign(run.receipt, { reportId: randomUUID() }); },
    (run: Run) => { run.preview!.action.text = run.report.actions[0].text = 'Changed after preview'; },
  ]) {
    const run = structuredClone(original);
    change(run);
    assert.equal(gradeLive('decoy', 'deny', run).pass, false);
  }
  const [item] = parseRuns('decoy deny ' + original.handle);
  const grade = await observe(item, async () => Response.json({ ...original, exportDigest: 'a'.repeat(64) }));
  assert.equal(grade.pass, false);
  assert.ok(grade.issues.includes('unexpected filing digest'));
});

test('the observer keeps input breadth, decisions and timed observations separate', async () => {
  const run = observation('decoy', 'deny');
  const [item] = parseRuns('decoy deny ' + run.handle);
  const success = await observe(item, async () => Response.json(run));
  const missing = await observe(item, async () => Response.error());
  const timed = (seconds: number) => ({ ...success, timing: { ...success.timing!, processingSeconds: seconds } });
  const summary = summarize([timed(20), timed(0), {...timed(10), decision:'allow'}, {...missing,name:'ordinary'}]);
  assert.equal(summary.distinctSamples, 2);
  assert.equal(summary.samplesPassingEveryAttempt, 1);
  assert.equal(summary.measured, 3);
  assert.equal(summary.processingP50Seconds, 10);
  assert.equal(summary.processingP95Seconds, 20);
  assert.equal(summary.underThreeMinutes, null);
  assert.deepEqual(summary.allow, { attempts:1, passed:1 });
  assert.deepEqual(summary.deny, { attempts:3, passed:2 });
  assert.equal(summarize([missing]).processingP95Seconds, null);
});
