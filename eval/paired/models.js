// Opt-in model requests only. Keep this file out of the offline runner's imports.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir, cpus } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const json = JSON.stringify;
const hash = text => createHash('sha256').update(text).digest('hex');
const challenge = process.argv[3];
if (challenge && !['--review-challenge', '--owner-challenge'].includes(challenge)) throw Error('Unknown benchmark option.');
const protocol = challenge === '--owner-challenge' ? await import('../owner-challenge/protocol.js')
  : challenge ? await import('../review-challenge/protocol.js') : await import('./protocol.js');
const { cases, suite } = protocol;
const prompt = c => challenge ? protocol.prompt(c.packet) : protocol.prompt(c);
const outputSchema = c => challenge ? protocol.schema : protocol.schema[c.task];

const host = 'http://127.0.0.1:21567';
const timeout = 120000;
const options = { seed: 42, temperature: 0, num_ctx: 8192, num_predict: 1024 };
const local = ['qwen3.5:9b', 'gemma3:4b', 'deepseek-r1:14b', 'dolphin3:8b', 'qwen2.5vl:3b'];
const hosted = ['gpt-6.1-terra', 'gpt-6.1-sol'];

async function request(path, body) {
  const res = await fetch(host + path, {
    signal: AbortSignal.timeout(timeout), redirect: 'error',
    ...(body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: json(body) }),
  });
  if (!res.ok) throw Error('http-' + res.status);
  return res.json();
}

async function ollama(model) {
  const { models } = await request('/api/tags');
  const info = models.find(m => m.name === model);
  if (!info || info.remote_host || info.remote_model) throw Error('Local weights required');
  const { version } = await request('/api/version');
  const metadata = { runner: 'ollama', version, model, digest: info.digest, quant: info.details.quantization_level,
    options, think: false };
  async function ask(c) {
    const response = await request('/api/chat', {
      model, stream: false, think: false, options, format: outputSchema(c),
      messages: [{ role: 'user', content: prompt(c) }],
    });
    const { message, done, done_reason, prompt_eval_count, eval_count, load_duration } = response;
    return { output: message?.content ?? '', inputTokens: prompt_eval_count, outputTokens: eval_count,
      loadMs: load_duration / 1e6, stop: done_reason,
      ...(!done || done_reason !== 'stop' || message?.tool_calls?.length ? { error: 'incomplete-or-tool' } : {}) };
  }
  return { metadata, ask };
}

// One ephemeral session per case. Never persist CLI event logs, paths or session IDs.
function codex(model) {
  const version = spawnSync('codex', ['--version'], { encoding: 'utf8' }).stdout.trim();
  const args = ['exec', '--ignore-user-config', '--ephemeral', '--skip-git-repo-check', '-s', 'read-only',
    '--disable', 'apps', '--disable', 'shell_tool', '--disable', 'multi_agent', '--disable', 'hooks',
    '-c', 'web_search="disabled"', '-c', 'model_reasoning_effort="medium"', '-m', model, '--json',
    '--output-schema', 'schema.json', '-'];
  function ask(c) {
    const cwd = mkdtempSync(join(tmpdir(), 'paired-cli-'));
    try {
      writeFileSync(join(cwd, 'schema.json'), json(outputSchema(c)));
      const res = spawnSync('codex', args, { cwd, input: prompt(c), encoding: 'utf8', timeout });
      if (res.error || res.status !== 0) return { error: res.error?.code || 'cli-exit-' + res.status };
      const events = res.stdout.trim().split('\n').map(line => JSON.parse(line));
      const items = events.filter(e => e.type === 'item.completed').map(e => e.item);
      const messages = items.filter(i => i.type === 'agent_message');
      const usage = events.find(e => e.type === 'turn.completed')?.usage;
      if (!usage || messages.length !== 1 || items.some(i => !['agent_message', 'reasoning'].includes(i.type))) {
        return { error: 'unexpected-events-or-tool' };
      }
      return { output: messages[0].text, inputTokens: usage.input_tokens,
        cachedTokens: usage.cached_input_tokens, outputTokens: usage.output_tokens };
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  }
  return { metadata: { runner: 'codex', version, model, effort: 'medium' }, ask };
}

const model = process.argv[2];
if (!local.includes(model) && !hosted.includes(model)) throw Error('Choose ' + [...local, ...hosted].join(', '));
const { metadata, ask } = hosted.includes(model) ? codex(model) : await ollama(model);
console.log(json({ ...metadata, suite, node: process.version, cpu: cpus()[0].model,
  started: new Date().toISOString(), timeout }));
for (const c of cases) {
  const start = performance.now();
  let result;
  try {
    result = await ask(c);
  } catch (e) {
    result = { error: /^http-\d+$/.test(e.message) ? e.message : e.name };
  }
  console.log(json({ id: c.id, promptHash: hash(prompt(c)), ms: performance.now() - start, ...result }));
  console.error(model, c.id, result.error || 'received');
}
