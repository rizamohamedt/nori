import assert from 'node:assert/strict';
import test from 'node:test';
import { modelSettings } from '../src/model-provider.js';

const gateway = {
  NORI_MODEL_PROVIDER: 'gateway',
  NORI_GATEWAY_BASE_URL: 'https://gateway.truefoundry.ai/team-id/',
  NORI_GATEWAY_MODEL: 'example/synthetic',
  NORI_GATEWAY_API_KEY: 'fake-test-key',
};

test('Gateway config pins the egress host and preserves the tenant URL and model ID', () => {
  const config = modelSettings(gateway);
  assert.deepEqual(config.allowedHosts, ['127.0.0.1', 'gateway.truefoundry.ai']);
  assert.equal(config.provider.manifest.base_url, 'https://gateway.truefoundry.ai/team-id');
  assert.equal(config.provider.manifest.auth.api_key, 'fake-test-key');
  assert.equal(config.provider.manifest.models[0].model_id, 'example/synthetic');
  assert.equal(config.fixedName, 'nori-gateway/review');
});

test('refuse credential-bearing or foreign endpoints and missing gateway keys', () => {
  for (const base of [
    'https://gateway.truefoundry.ai.example.com', 'http://gateway.truefoundry.ai',
    'https://user@gateway.truefoundry.ai', 'https://gateway.truefoundry.ai?key=value',
  ]) {
    assert.throws(() => modelSettings({ ...gateway, NORI_GATEWAY_BASE_URL: base }), /Gateway base URL/);
  }
  assert.throws(() => modelSettings({ ...gateway, NORI_GATEWAY_API_KEY: '' }), /setup:gateway/);
  assert.deepEqual(modelSettings({}).allowedHosts, ['127.0.0.1']);
});

test('Gateway live startup skips local model discovery', async () => {
  const { execFileSync } = await import('node:child_process');
  const check = `
    import { checkModel } from './src/live.js';
    const local = await checkModel(() => { throw new Error('Unexpected Ollama lookup'); });
    if (local !== undefined) throw new Error('Unexpected local model');
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', check], { env: gateway });
});
