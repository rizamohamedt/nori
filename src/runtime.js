import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { forge } from './trueforge.js';
import { modelConfig } from './agent.js';

const cli = fileURLToPath(new URL('../.live/runtime/node_modules/@truefoundry/trueforge/dist/cli.js', import.meta.url));

export async function requireFreePort(port) {
  const probe = createServer();
  probe.listen(port, '127.0.0.1');
  try {
    await once(probe, 'listening');
  } catch {
    throw new Error('Local port ' + port + ' is busy. Leave existing services untouched.');
  }
  await new Promise(resolve => probe.close(resolve));
}

export async function startRuntime() {
  const port = new URL(forge).port;
  await requireFreePort(Number(port));
  await access(cli).catch(() => { throw new Error('Run npm run setup:forge first.'); });
  const home = await mkdtemp(join(tmpdir(), 'nori-'));
  // No inherited model credentials, current directory config or user database.
  const child = spawn(process.execPath, [cli, '--port', port], {
    cwd: home, stdio: 'ignore',
    env: {
      HOME: home, PATH: process.env.PATH, HOST: '127.0.0.1',
      // Concurrent local sessions can queue behind a long inference.
      MODEL_HTTP_HEADERS_TIMEOUT_MS: '120000',
      SQLITE_PATH: join(home, 'session.db'), OUTBOUND_URL_ALLOWED_HOSTS: JSON.stringify(modelConfig.allowedHosts),
    },
  });
  const ended = new Promise(resolve => child.once('close', resolve));
  child.on('error', () => {}); // Startup failure is reported without the child's configuration.
  async function close() {
    child.kill('SIGTERM');
    const force = setTimeout(() => child.kill('SIGKILL'), 5000);
    await ended;
    clearTimeout(force);
    await rm(home, { recursive: true, force: true });
  }

  try {
    for (let i = 0; i < 100 && child.exitCode === null && !child.signalCode; i++) {
      await delay(250);
      const info = await fetch(forge + '/healthz', {
        signal: AbortSignal.timeout(500), redirect: 'error',
      }).then(r => r.json()).catch(() => null);
      if (info?.status === 'ok' && info.version === '0.189.0') return { close, ended };
    }
    throw new Error('Dedicated TrueForge 0.189.0 instance failed to start.');
  } catch (error) {
    await close();
    throw error;
  }
}
