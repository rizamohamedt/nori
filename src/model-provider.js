const gatewayHost = 'gateway.truefoundry.ai';

export function modelSettings(env = process.env) {
  const providerMode = env.NORI_MODEL_PROVIDER ?? 'ollama';
  const properties = { context_length: 32768, max_output_tokens: 3000, reasoning_efforts: ['none'] };
  if (providerMode === 'ollama') {
    const model = 'qwen3.5:9b';
    return {
      mode: providerMode, model, fixedName: 'ollama/qwen-local', allowedHosts: ['127.0.0.1'],
      provider: { manifest: {
        type: 'custom', name: 'ollama', base_url: 'http://127.0.0.1:11434/v1',
        models: [{ name: 'qwen-local', model_id: model, properties }],
      } },
    };
  }
  if (providerMode !== 'gateway') throw new Error('Set NORI_MODEL_PROVIDER to ollama or gateway.');
  const model = env.NORI_GATEWAY_MODEL?.trim();
  const key = env.NORI_GATEWAY_API_KEY?.trim();
  if (!model || !key) throw new Error('Run npm run setup:gateway and start with npm run live:gateway.');
  let url;
  try {
    url = new URL(env.NORI_GATEWAY_BASE_URL || 'https://' + gatewayHost);
  } catch {
    throw new Error('Use the Gateway base URL from the TrueFoundry code snippet.');
  }
  if (url.protocol !== 'https:' || url.host !== gatewayHost || url.username || url.password ||
      url.search || url.hash) {
    throw new Error('Gateway base URL must use HTTPS on gateway.truefoundry.ai, without embedded credentials.');
  }
  return {
    mode: providerMode, model, fixedName: 'nori-gateway/review', allowedHosts: ['127.0.0.1', gatewayHost],
    provider: { manifest: {
      type: 'custom', name: 'nori-gateway', base_url: url.href.replace(/\/+$/, ''),
      auth: { api_key: key }, models: [{ name: 'review', model_id: model, properties }],
    } },
  };
}
