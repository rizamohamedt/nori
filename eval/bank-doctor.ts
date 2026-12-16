import { once } from 'node:events';
import { get } from 'node:http';
import { parseSource } from '../src/vendor/source-map.js';

const usage = 'Usage: node eval/bank-doctor.ts [live|gateway|ollama|rehearsal] [desk-port] [forge-port]';
const version = '0.189.0'; // Match the runtime pin in src/runtime.js.

// Direct loopback GETs only. Do not load provider settings, follow redirects,
// create cases or echo a response from whatever is listening on these ports.
async function probe(port: number, path: '/api/mode' | '/api/ready' | '/healthz') {
  try {
    const request = get({ hostname: '127.0.0.1', port, path, agent: false, signal: AbortSignal.timeout(2500) });
    const [response] = await once(request, 'response');
    if (response.statusCode !== 200 || response.headers['content-type']?.split(';')[0] !== 'application/json') {
      response.destroy();
      return null;
    }
    let text = '';
    for await (const chunk of response.setEncoding('utf8')) {
      text += chunk;
      if (text.length > 4096) return null;
    }
    return parseSource(text).data;
  } catch {
    return null;
  }
}

export async function doctor(args: string[] = []) {
  const [expected = 'live', desk = expected === 'rehearsal' ? '4280' : '4281', forge = '18891'] = args;
  const live = expected !== 'rehearsal';
  if (!['live', 'gateway', 'ollama', 'rehearsal'].includes(expected) ||
      args.length > (live ? 3 : 2) || [desk, forge].some(p => !/^[1-9]\d{0,4}$/.test(p) || Number(p) > 65535)) {
    throw new TypeError(usage);
  }
  const [mode, ready] = await Promise.all([probe(+desk, '/api/mode'), probe(+desk, '/api/ready')]);
  const issues: string[] = [];
  const observed = mode?.live === true ? 'live' : mode?.live === false ? 'rehearsal' : 'unknown';
  const provider = mode?.provider === 'ollama' || mode?.provider === 'gateway' ? mode.provider : null;
  const backend = mode?.ontology === 'typescript' || mode?.ontology === 'rust' ? mode.ontology : null;
  if (observed === 'unknown') issues.push('Check the Nori desk process and port ' + desk + '.');
  else if (mode.live !== live) issues.push('Wrong desk mode. Check the selected port before loading a case.');
  else {
    if (ready?.live !== live || ready.ready !== true) issues.push('Wait for the desk to finish starting and check again.');
    if (backend !== 'typescript') issues.push('Confirm the rehearsed TypeScript bank backend.');
    const providerMatches = live ? provider && (expected === 'live' || expected === provider) : mode.provider === null;
    if (!providerMatches) issues.push('Confirm the provider and desk port match the selected rehearsal setup.');
  }
  let trueForge: string | null = null;
  if (live && observed === 'live') {
    const health = await probe(+forge, '/healthz');
    if (health?.status === 'ok' && health.version === version) trueForge = version;
    else issues.push('Check TrueForge ' + version + ' on port ' + forge + '.');
  }
  return { servicesReady: !issues.length, expected, observed, provider, backend, trueForge, issues,
    scope: 'This check covers local services only. Model access, inference and native approval have not been tested.' };
}

if (import.meta.main) {
  try {
    const result = await doctor(process.argv.slice(2));
    console.log(JSON.stringify(result, null, 2));
    if (!result.servicesReady) process.exitCode = 1;
  } catch {
    console.error(usage);
    process.exitCode = 2;
  }
}
