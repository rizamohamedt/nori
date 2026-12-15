import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { toolDefinitions } from '../src/tools.js';
import { agent, model, testedModelDigest } from '../src/agent.js';
import { configure, desk, forge, launchSession, sessionProgress } from '../src/trueforge.js';

test('setup checks the stored write policy and exact tool inventory', async () => {
  const token = randomUUID();
  const responses = {
    'mcp-servers/creditmatch/tools': toolDefinitions(),
    agents: { id: 'demo' },
    'agents/demo': agent,
  };
  const send = async (path, body) => {
    if (path === 'settings/model-providers') {
      assert.equal(body.manifest.models[0].model_id, model);
      assert.equal(body.manifest.base_url, 'http://127.0.0.1:11434/v1');
    } else if (path === 'settings/mcp-servers') {
      assert.equal(body.manifest.url, desk + '/mcp');
      assert.equal(body.manifest.auth.headers.Authorization, 'Bearer ' + token);
    } else if (path === 'agents') {
      assert.equal(JSON.stringify(body).includes(token), false);
      assert.deepEqual(body.manifest.mcp_servers[0].require_approval_for_tools, ['apply_register']);
    }
    return responses[path];
  };
  await configure(token, send);
  responses['agents/demo'] = { manifest: { mcp_servers: [{ name: 'creditmatch' }] } };
  await assert.rejects(configure(token, send), /approval/);
  responses['mcp-servers/creditmatch/tools'] = toolDefinitions().slice(1);
  await assert.rejects(configure(token, send), /tool set/);
});

test('an uncertain turn start returns the session URL without replaying', async () => {
  const paths = [];
  const send = async (path, body) => {
    paths.push(path);
    if (path === 'sessions') {
      assert.deepEqual(body, { agent: { name: 'creditmatch' } });
      return { id: 'test1' };
    }
    assert.deepEqual(body, { input: [{ type: 'user.message', content: 'task' }], stream: false });
    throw new Error('lost acknowledgement');
  };
  assert.deepEqual(await launchSession('task', send), {
    agentUrl: forge + '/sessions/test1', uncertain: true,
  });
  assert.deepEqual(paths, ['sessions', 'sessions/test1/turns']);
});

test('only state, decision, wall time and usage leave the session event feed', async () => {
  const send = async path => {
    assert.equal(path, 'sessions/demo/events');
    return [
      { type: 'turn.done', state: { status: 'done', output: { content: 'omitted' },
        metrics: { total_input_tokens: 300, total_output_tokens: 40 } }, created_at: '2026-12-16T09:01:05Z' },
      { type: 'user.tool_approval', approval: { status: 'deny' } },
      { type: 'turn.created', created_at: '2026-12-16T09:00:45Z' },
    ].map(event => ({ event }));
  };
  assert.deepEqual(await sessionProgress(forge + '/sessions/demo', null, send), {
    status: 'done', decision: 'deny', verification: null, hasSummary: true, seconds: 20, inputTokens: 300, outputTokens: 40,
  });
});

test('bank progress never combines turns or reads an unrelated session origin', async () => {
  const bank = { handle: 'scoped' };
  const created = { turn_id: 'T1', event: { type: 'turn.created' } };
  const other = { turn_id: 'T2', event: { type: 'turn.update' } };
  const url = forge + '/sessions/demo';
  for (const feed of [[created, other], [created, created], [null], {}]) {
    await assert.rejects(sessionProgress(url, bank, async () => feed), /single bank|event feed/);
  }
  for (const target of [url + '?options=true', desk + '/sessions/demo', url + '#partial']) {
    await assert.rejects(sessionProgress(target, bank, async () => assert.fail('unexpected read')), /origin/);
  }
});

test('bank metrics separate decision time and reject inconsistent clocks', async () => {
  const { bankMetrics } = await import('../src/bank/metrics.js');
  const event = (type, sec) => ({ type, created_at: new Date(sec * 1000).toISOString() });
  const events = [
    event('turn.created', 0), { ...event('model.message', 2), tool_calls: [{}, {}] },
    event('tool.approval_required', 2.5), event('user.tool_approval', 8.25),
    event('model.message', 9), event('turn.done', 10),
  ];
  assert.deepEqual(bankMetrics(events, 'allow'), { modelCalls: 2, toolCalls: 2,
    timeToApprovalSeconds: 2.5, reviewSeconds: 5.75, processingSeconds: 4.25 });
  assert.equal(bankMetrics(events.slice(0, -1), 'deny').processingSeconds, null);
  assert.equal(bankMetrics(events, null).reviewSeconds, null);
  events[3] = event('user.tool_approval', 2);
  assert.equal(bankMetrics(events, 'allow').reviewSeconds, null);
});

test('live inference checks the tested local model identity using metadata only', async () => {
  const { checkModel } = await import('../src/live.js');
  const metadata = models => async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:11434/api/tags');
    assert.equal(options.redirect, 'error');
    assert.equal(options.body, undefined);
    return Response.json({ models });
  };
  await assert.rejects(checkModel(async () => Response.error()), /metadata unavailable/);
  await assert.rejects(checkModel(metadata([])), /missing/);
  const drift = await checkModel(metadata([{ name: model, digest: '56671c2ab938' + 'a'.repeat(52) }]));
  assert.equal(drift.matchesTestedBuild, false);
  const installed = await checkModel(metadata([{ name: model, digest: testedModelDigest }]));
  assert.equal(installed.matchesTestedBuild, true);
});
