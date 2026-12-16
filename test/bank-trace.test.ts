import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { bankConnector, bankTools, instruction } from '../src/bank/tools.ts';
import { createBankStore } from '../src/bank/store.ts';
import { bankTrace } from '../src/bank/trace.js';
import { launchBank, sessionProgress } from '../src/trueforge.js';

const sample = readFileSync(new URL('../examples/bank/decoy.json', import.meta.url), 'utf8');

test('bank setup checks approval before sending a single fixed instruction', async () => {
  const name = 'bank-test';
  let saved: unknown;
  const sent: string[] = [];
  const send = async (path: string, body: any) => {
    if (path.endsWith('/tools')) return bankTools();
    if (path === 'agents') {
      saved = body;
      return { id: name };
    }
    if (path === 'agents/' + name) return saved;
    if (path === 'sessions') return { id: 'current' };
    if (path.endsWith('/turns')) sent.push(body.input[0].content);
  };
  await launchBank(instruction, randomUUID(), name, send);
  assert.deepEqual(sent, [instruction]);
  await assert.rejects(launchBank(instruction, randomUUID(), name, async (path: string, body: any) =>
    path === 'agents/' + name ? { manifest: { mcp_servers: [{ name }] } } : send(path, body)), /approval/);
  assert.deepEqual(sent, [instruction]);
});

function approvedTrace(t: TestContext) {
  const store = createBankStore();
  t.after(() => store.close());
  const handle = store.load(sample);
  const { call } = bankConnector(store, handle);
  const serverName = 'bank-synthetic';
  const events: any[] = [];
  const invoke = (name: string, args = {}) => {
    const id = name;
    const tool = { id, tool_info: { server_name: serverName }, function: { name, arguments: JSON.stringify(args) } };
    events.push({ type: 'model.message', tool_calls: [tool] });
    if (name === 'submit_case_report') {
      events.push({ type: 'tool.approval_required', tool_calls: [{ id }] },
        { type: 'user.tool_approval', tool_call_id: id, approval: { status: 'allow' } });
    }
    const value = call(name, args);
    events.push({ type: 'tool.response', tool_call_id: id, content: JSON.stringify(value) });
  };
  assert.throws(() => call('preview_report', { actionId: 'missing_owner' }));
  invoke('inspect_case');
  invoke('inspect_evidence');
  invoke('preview_report', { actionId: 'missing_owner' });
  invoke('submit_case_report', { proposalId: store.view(handle).preview?.proposalId });
  invoke('read_receipt');
  const snapshot = { ...store.view(handle), serverName };
  return { events, snapshot };
}

test('a changed or absent sender breakdown cannot confirm the native vote', t => {
  const { events, snapshot } = approvedTrace(t);
  const response = events.find(e => e.tool_call_id === 'inspect_evidence');
  const data = JSON.parse(response.content);
  assert.equal(data.triage.largestGap.senderId, 'AC2');
  data.triage.largestGap.paise++;
  response.content = JSON.stringify(data);
  assert.equal(bankTrace(events, snapshot).decision, null);
  delete data.triage;
  response.content = JSON.stringify(data);
  assert.equal(bankTrace(events, snapshot).decision, null);
});

test('trace binds exact evidence, proposal, connector, native vote and readback', t => {
  const { events, snapshot } = approvedTrace(t);
  assert.deepEqual(bankTrace(events, snapshot), { decision: 'allow', verification: 'Approved report and receipt match' });
  assert.equal(bankTrace(events.slice(0, -1), snapshot).verification, 'Receipt readback unconfirmed');
  assert.equal(bankTrace(events, { ...snapshot, serverName: 'bank-unrelated' }).decision, null);
  for (const remove of ['tool.approval_required', 'user.tool_approval']) {
    assert.equal(bankTrace(events.filter(e => e.type !== remove), snapshot).decision, null);
  }
  for (const field of ['inspect_case', 'inspect_evidence', 'preview_report']) {
    const copy = structuredClone(events);
    copy.find(e => e.tool_call_id === field).content = '{}';
    assert.equal(bankTrace(copy, snapshot).decision, null);
  }
  const early = structuredClone(events);
  const filing = early.splice(9, 1)[0];
  early.splice(8, 0, filing);
  assert.equal(bankTrace(early, snapshot).decision, null);
  const extra = structuredClone(events[0]);
  extra.tool_calls[0].id = 'unexpected';
  assert.equal(bankTrace([...events, extra], snapshot).decision, null);
  for (const index of [0, 2, 10]) {
    const altered = structuredClone(events);
    altered[index].tool_calls[0].function.arguments = '{"caseId":"other"}';
    assert.equal(bankTrace(altered, snapshot).decision, null);
  }
  const duplicate = structuredClone(events);
  duplicate[0].tool_calls[0].id = duplicate[2].tool_calls[0].id;
  assert.equal(bankTrace(duplicate, snapshot).decision, null);
  assert.equal(bankTrace([...events, events[1]], snapshot).decision, null);
  const emptyId = structuredClone(events);
  emptyId[0].tool_calls[0].id = emptyId[1].tool_call_id = '';
  assert.equal(bankTrace(emptyId, snapshot).decision, null);
  const vote = events.find(e => e.type === 'user.tool_approval');
  const pause = events.find(e => e.type === 'tool.approval_required');
  assert.equal(bankTrace([vote, ...events], snapshot).decision, null);
  assert.equal(bankTrace([...events, pause], snapshot).decision, null);
  for (const replacement of [
    { ...pause, thread_id: 'other' },
    { ...pause, tool_calls: [...pause.tool_calls, { id: 'extra' }] },
    { ...pause, tool_calls: [{ ...pause.tool_calls[0], source_event_id: 'earlier' }] },
  ]) {
    assert.equal(bankTrace(events.map(e => e === pause ? replacement : e), snapshot).decision, null);
  }
  assert.equal(bankTrace([...events, vote], snapshot).decision, null);
  vote.tool_call_id = 'unrelated';
  assert.equal(bankTrace(events, snapshot).decision, null);
});

test('native approval must refer to the exact requested action, connector and proposal', t => {
  const { events, snapshot } = approvedTrace(t);
  const request = events.find(e => e.type === 'model.message' && e.tool_calls[0].id === 'submit_case_report');
  const pause = events.find(e => e.type === 'tool.approval_required');
  const vote = events.find(e => e.type === 'user.tool_approval');
  const call = request.tool_calls[0];
  call.tool_info = { ...call.tool_info, name: call.function.name, type: 'mcp', server_id: 'bank-test' };
  request.id = 'request';
  const pending = { ...snapshot, receipt: { applied: false, status: 'pending' } };
  const throughVote = events.slice(0, events.indexOf(vote) + 1);
  for (const status of ['allow', 'deny']) {
    vote.approval.status = status;
    pause.tool_calls = [{ id: call.id, source_event_id: request.id }];
    assert.equal(bankTrace(throughVote, pending).decision, status);
    const full = { ...call, function: { ...call.function, arguments: ' ' + call.function.arguments } };
    pause.tool_calls = [full];
    assert.equal(bankTrace(throughVote, pending).decision, status);
    for (const change of [
      { function: { ...call.function, arguments: '{"proposalId":"other"}' } },
      { function: { ...call.function, name: 'read_receipt' } },
      { tool_info: { ...call.tool_info, server_name: 'other' } },
      { tool_info: { ...call.tool_info, server_id: 'other' } },
      { tool_info: { ...call.tool_info, name: 'read_receipt' } },
      { tool_info: null },
      { function: null },
    ]) {
      pause.tool_calls = [{ ...full, ...change }];
      assert.equal(bankTrace(throughVote, pending).decision, null);
    }
  }
});

test('a repeated proposal field is ambiguous in either the preview response or the approval', t => {
  const { events, snapshot } = approvedTrace(t);
  const preview = events.find(e => e.tool_call_id === 'preview_report');
  const original = preview.content;
  preview.content = '{"proposalId":"other",' + original.slice(1);
  assert.equal(bankTrace(events, snapshot).decision, null);
  preview.content = original;
  const call = events.find(e => e.type === 'model.message' && e.tool_calls[0].id === 'submit_case_report').tool_calls[0];
  call.function.arguments = '{"proposalId":"other",' + call.function.arguments.slice(1);
  assert.equal(bankTrace(events, snapshot).decision, null);
});

test('the session observer never confirms a response from a different thread in the same turn', async t => {
  const { events, snapshot } = approvedTrace(t);
  for (const e of events) e.thread_id = 'review';
  events.push({ type: 'turn.done', state: { status: 'completed' } });
  const observe = () => sessionProgress('http://127.0.0.1:18891/sessions/synthetic', snapshot,
    async () => events.toReversed().map(event => ({ turn_id: 'one', event })));
  assert.equal((await observe()).verification, 'Approved report and receipt match');
  for (const response of events.filter(e => e.type === 'tool.response')) {
    response.thread_id = 'other';
    const result = await observe();
    assert.equal(result.decision, null, response.tool_call_id);
    assert.equal(result.verification, 'Native decision unconfirmed');
    response.thread_id = 'review';
  }
});

test('proposal lifetime ends at ten minutes and untrusted prose stays outside model tools', t => {
  let now = Date.now();
  const store = createBankStore(':memory:', () => now);
  t.after(() => store.close());
  const packet = JSON.parse(sample);
  packet.alertReason = packet.credits[0].displayName = 'untrusted-text';
  packet.evidence.push({ type: 'assertion', rowId: 'A2', transactionId: 'T4',
    claim: 'untrusted-text', from: packet.from, to: packet.to });
  const handle = store.load(JSON.stringify(packet));
  const { call } = bankConnector(store, handle);
  for (const name of ['inspect_case', 'inspect_evidence', 'read_receipt']) {
    assert.doesNotMatch(JSON.stringify(call(name)), /untrusted-text/);
  }
  const { proposalId } = store.preview(handle, 'missing_owner');
  now += 600000;
  assert.throws(() => store.submit(handle, proposalId), /expired/);
  assert.equal(store.view(handle).receipt.applied, false);
});

test('the agent cannot downrank a missing flagged transaction behind an ownership gap', t => {
  const packet = JSON.parse(sample);
  packet.flaggedIds.push('T5');
  const db = createBankStore();
  t.after(() => db.close());
  const handle = db.load(JSON.stringify(packet));
  const { call } = bankConnector(db, handle);
  call('inspect_case');
  call('inspect_evidence');
  assert.throws(() => call('preview_report', { actionId: 'missing_owner' }), /first priority/);
  assert.equal(db.view(handle).preview, null);
  call('preview_report', { actionId: 'missing_flag' });
  assert.deepEqual(db.view(handle).preview?.action.sources, ['/flaggedIds/4']);
});

test('trace accepts the empty argument string a hosted model sends for tools without inputs', t => {
  for (const vote of ['allow', 'deny'] as const) {
    const store = createBankStore();
    t.after(() => store.close());
    const handle = store.load(sample);
    const { call } = bankConnector(store, handle);
    const serverName = 'bank-synthetic';
    const events: any[] = [];
    const invoke = (name: string, args: Record<string, string> = {}) => {
      const text = Object.keys(args).length ? JSON.stringify(args) : '';
      const tool = { id: name, tool_info: { server_name: serverName }, function: { name, arguments: text } };
      events.push({ type: 'model.message', tool_calls: [tool] });
      if (name === 'submit_case_report') {
        events.push({ type: 'tool.approval_required', tool_calls: [{ id: name }] },
          { type: 'user.tool_approval', tool_call_id: name, approval: { status: vote } });
        if (vote === 'deny') store.deny(handle, args.proposalId);
      }
      const value = vote === 'deny' && name === 'submit_case_report' ? { error: 'denied' } : call(name, args);
      events.push({ type: 'tool.response', tool_call_id: name, content: JSON.stringify(value) });
    };
    invoke('inspect_case');
    invoke('inspect_evidence');
    invoke('preview_report', { actionId: 'missing_owner' });
    invoke('submit_case_report', { proposalId: store.view(handle).preview!.proposalId });
    invoke('read_receipt');
    const snapshot = { ...store.view(handle), serverName };
    assert.equal(bankTrace(events, snapshot).decision, vote);
    const decisionWith = (name: string, value: string | undefined) => {
      const copy = structuredClone(events);
      const tool = copy.find(e => e.type === 'model.message' && e.tool_calls[0].id === name).tool_calls[0];
      tool.function.arguments = value;
      return bankTrace(copy, snapshot).decision;
    };
    for (const name of ['inspect_case', 'inspect_evidence', 'read_receipt']) {
      assert.equal(decisionWith(name, ' \t\n'), vote);
      assert.equal(decisionWith(name, '{'), null);
    }
    for (const name of ['preview_report', 'submit_case_report']) {
      for (const invalid of ['', ' \t\n', '{}', '{', undefined]) {
        assert.equal(decisionWith(name, invalid), null, `${name} needs its ID even on ${vote}`);
      }
    }
  }
});
