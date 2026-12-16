import { bankMetrics } from './bank/metrics.js';
import { bankTrace } from './bank/trace.js';
import { bankTools, reviewText } from './bank/tools.ts';
import { checkNote } from './note-trace.js';
import { verifyTrace } from './trace.js';
import { loanTools } from './loan.js';
import { agent, loanAgent, provider, bankAgent } from './agent.js';
import { toolDefinitions } from './tools.js';

// An isolated rehearsal may run alongside the presentation. Only the two
// local ports are configurable. The model and connector stay on their own host.
export function liveEndpoints(env = process.env) {
  const { NORI_DESK_PORT: desk = '4281', NORI_FORGE_PORT: forge = '18891' } = env;
  if (desk === forge || [desk, forge].some(p => typeof p !== 'string' ||
      !/^[1-9]\d{3,4}$/.test(p) || Number(p) < 1024 || Number(p) > 65535)) {
    throw new Error('Choose two distinct local ports between 1024 and 65535.');
  }
  return { desk: 'http://127.0.0.1:' + desk, forge: 'http://127.0.0.1:' + forge };
}

export const { forge, desk } = liveEndpoints();

// Configuration responses can carry connector credentials. Never print their bodies.
async function request(path, data) {
  const response = await fetch(forge + '/api/v1/' + path, {
    method: data ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(20_000),
    redirect: 'error',
  });
  if (!response.ok) throw new Error('TrueForge ' + path + ' returned HTTP ' + response.status);
  return (await response.json()).data;
}

export async function configure(token, send = request) {
  await send('settings/model-providers', provider);
  await connect(send, token, agent, '/mcp', toolDefinitions, 'apply_register');
}

export async function configureLoan(token, send = request) {
  await connect(send, token, loanAgent, '/loan-mcp', loanTools, 'record_note');
}

export async function launchBank(instruction, token, name, send = request) {
  try {
    await connect(send, token, bankAgent(name), '/bank-mcp', bankTools, 'submit_case_report');
  } catch {
    throw Object.assign(new Error('Bank setup failed. Check discovery and native approval settings.'), {
      code: 'NORI_BANK_SETUP_FAILED',
    });
  }
  // Even a failed session creation request may have reached TrueForge.
  return launchSession(instruction, send, name);
}

async function connect(send, token, spec, path, definitions, write) {
  await send('settings/mcp-servers', {
    manifest: {
      name: spec.name, type: 'remote', url: desk + path,
      description: spec.description,
      auth: { type: 'header', headers: { Authorization: 'Bearer ' + token } },
    },
  });
  const tools = await send('mcp-servers/' + spec.name + '/tools');
  const expected = definitions().map(tool => tool.name).sort();
  if (!Array.isArray(tools) || tools.map(tool => tool.name).sort().join() !== expected.join()) {
    throw new Error('TrueForge did not discover the expected tool set.');
  }
  const created = await send('agents', spec);
  const saved = await send('agents/' + created.id);
  const servers = saved?.manifest?.mcp_servers;
  if (servers?.length !== 1 || servers[0].name !== spec.name
    || !servers[0].require_approval_for_tools?.includes(write)) {
    throw new Error('Native write approval could not be verified.');
  }
}

// Called once on explicit live submission. Readback requests never create turns.
export const launchLoan = instruction => launchSession(instruction, request, loanAgent.name);

export async function launchSession(instruction, send = request, name = agent.name) {
  const session = await send('sessions', { agent: { name } });
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(session?.id ?? '')) {
    throw new Error('No TrueForge session ID.');
  }
  const url = forge + '/sessions/' + session.id;
  try {
    await send('sessions/' + session.id + '/turns', {
      input: [{ type: 'user.message', content: instruction }], stream: false,
    });
  } catch {
    // A lost ACK does not prove the turn failed. Never replay automatically.
    return { agentUrl: url, uncertain: true };
  }
  return { agentUrl: url, uncertain: false };
}

// The dedicated session starts with one submitted turn. Do not expose model text,
// tool payloads or approval messages through this compact status endpoint.
export async function sessionProgress(agentUrl, snapshot, send = request) {
  const target = new URL(agentUrl);
  if (target.origin !== forge || target.username || target.password || target.search || target.hash) {
    throw new Error('Unexpected session origin or parameters.');
  }
  const path = target.pathname;
  if (!/^\/sessions\/[a-zA-Z0-9_-]+$/.test(path)) throw new Error('Invalid session link.');
  const entries = await send(path.slice(1) + '/events');
  if (!Array.isArray(entries) || entries.some(e => !e?.event || typeof e.event.type !== 'string')) {
    throw new Error('Incomplete session event feed.');
  }
  if (snapshot?.handle) {
    const turns = new Set(entries.map(entry => entry.turn_id));
    if (turns.size > 1 || entries.filter(e => e.event.type === 'turn.created').length > 1) {
      throw new Error('Expected a single bank review turn.');
    }
  }
  const events = entries.map(entry => entry.event).toReversed();
  const start = events.find(e => e.type === 'turn.created');
  const state = events.findLast(e => e.type === 'turn.created' || e.type === 'turn.update' || e.type === 'turn.done');
  const metrics = state?.state?.metrics;
  const completed = state?.type === 'turn.done' && snapshot;
  const bank = snapshot?.handle ? bankTrace(events, snapshot) : null;
  const loan = completed && snapshot.preview?.note;
  const clean = value => String(value ?? '').trim().replace(/\s+/g, ' ');
  const approval = events.findLast(e => e.type === 'user.tool_approval');
  return {
    status: state?.state?.status ?? 'unknown',
    decision: bank ? bank.decision : approval?.approval?.status ?? null,
    verification: completed ? (bank?.verification ?? (loan ? checkNote : verifyTrace)(events, snapshot)) : null,
    ...(bank ? bankMetrics(events, bank.decision) : {}),
    ...(completed && bank ? { textMatches: clean(state.state?.output?.content) === clean(reviewText(snapshot)) } : {}),
    ...(loan ? { textMatches: clean(state.state?.output?.content) === clean(snapshot.reviewText) } : {}),
    hasSummary: state?.type === 'turn.done' ? Boolean(state.state?.output?.content?.trim()) : null,
    seconds: start && state?.type === 'turn.done'
      ? Math.ceil((Date.parse(state.created_at) - Date.parse(start.created_at)) / 1000)
      : null,
    inputTokens: metrics?.total_input_tokens ?? null,
    outputTokens: metrics?.total_output_tokens ?? null,
  };
}
