import { registerPath } from './bank/routes.js';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { model, modelConfig, testedModelDigest } from './agent.js';
import { startRuntime } from './runtime.js';
import { createApp } from './server.js';
import { configure, configureLoan, desk, launchBank, launchLoan, launchSession, sessionProgress } from './trueforge.js';

export async function checkModel(read = fetch) {
  if (modelConfig.mode === 'gateway') return;
  // Metadata only. TrueForge owns every inference request.
  const models = await read('http://127.0.0.1:11434/api/tags', {
    signal: AbortSignal.timeout(3000), redirect: 'error',
  }).then(r => r.ok ? r.json() : null).catch(() => null);
  if (!Array.isArray(models?.models)) throw new Error('Local Ollama metadata unavailable on port 11434.');
  const installed = models.models.find(m => m?.name === model);
  if (!installed) throw new Error('Required local Ollama model is missing: ' + model);
  return { model, matchesTestedBuild: installed.digest === testedModelDigest };
}

async function main() {
  const local = await checkModel();
  if (local && !local.matchesTestedBuild) {
    console.warn('Local model differs from the tested build. Recheck session results before using this configuration.');
  }
  const token = randomBytes(32).toString('hex');
  let ready = false;
  const server = createApp({ token, modelMode: modelConfig.mode, ready: () => ready, bankPath: registerPath(true), launchBank, launchLoan, launch: launchSession, progress: sessionProgress });
  server.listen(Number(new URL(desk).port), '127.0.0.1');
  await once(server, 'listening');
  let runtime;
  let stop;
  const stopped = new Promise(resolve => { stop = resolve; });
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  try {
    runtime = await startRuntime();
    await configure(token);
    await configureLoan(token);
    ready = true;
    console.log('Nori ready at ' + desk + '/');
    console.log('Nori · LoanLens ready at ' + desk + '/loanlens/');
    console.log('Nori · CreditMatch ready at ' + desk + '/creditmatch/');
    console.log('Nori · Inbound transfer review ready at ' + desk + '/bank/');
    console.log('Native approval required. Use synthetic batches only. Ctrl+C clears TrueForge sessions. Bank records stay in .live/.');
    await Promise.race([stopped, runtime.ended.then(() => {
      throw new Error('TrueForge stopped unexpectedly.');
    })]);
  } finally {
    ready = false;
    server.close();
    server.closeAllConnections();
    await runtime?.close();
    process.off('SIGTERM', stop);
    process.off('SIGINT', stop);
  }
}

if (import.meta.main) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
