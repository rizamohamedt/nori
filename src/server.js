import { bankRoutes, registerPath } from './bank/routes.js';
import { createLoanDesk, loanTools } from './loan.js';
import { createServer } from 'node:http';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { readFile } from 'node:fs/promises';
import { authenticateConnector, guard, HttpError, json, readJson, readText } from './http.js';
import { createRegister } from './register.js';
import { handleMcp } from './mcp.js';
import { ToolError } from './tools.js';
import { describeCase, rehearse } from './workflow.js';

const files = new Map([
  ['/', ['public/home/index.html', 'text/html']],
  ['/home/style.css', ['public/home/style.css', 'text/css']],
  ['/home/app.js', ['public/home/app.js', 'text/javascript']],
  ['/home/people.jpg', ['public/home/people.jpg', 'image/jpeg']],
  ['/review/', ['public/review/index.html', 'text/html']],
  ['/review/style.css', ['public/review/style.css', 'text/css']],
  ['/review/app.js', ['public/review/app.js', 'text/javascript']],
  ['/review/engine.js', ['public/review/engine.js', 'text/javascript']],
  ['/review/decision.js', ['public/review/decision.js', 'text/javascript']],
  ['/bank/', ['public/bank/index.html', 'text/html']],
  ['/bank/app.js', ['public/bank/app.js', 'text/javascript']],
  ['/bank/style.css', ['public/bank/style.css', 'text/css']],
  ['/examples/bank/X01.json', ['eval/owner-challenge/X01.json', 'application/json']],
  ...['ordinary', 'decoy', 'conflict'].map(name => [
    '/examples/bank/' + name + '.json', ['examples/bank/' + name + '.json', 'application/json'],
  ]),
  ['/creditmatch/', ['public/index.html', 'text/html']],
  ['/loanlens/', ['loanlens/frontend/dist/index.html', 'text/html']],
  ['/loanlens/app.js', ['loanlens/frontend/dist/app.js', 'text/javascript']],
  ['/loanlens/app.css', ['loanlens/frontend/dist/app.css', 'text/css']],
  ...['complete', 'conflict', 'missing'].map(name => [
    '/loanlens/examples/' + name + '.json', ['loanlens/examples/' + name + '.json', 'application/json'],
  ]),
  ['/icon.svg', ['public/icon.svg', 'image/svg+xml']],
  ['/app.js', ['public/app.js', 'text/javascript']],
  ['/style.css', ['public/style.css', 'text/css']],
  ...['ordinary', 'contested', 'repeated'].map(name => [
    '/examples/' + name + '.json', ['examples/' + name + '.json', 'application/json'],
  ]),
]);

// Only the fixed, public JS and CSS paths qualify. Never store API bodies,
// user input or example packets. A changed asset replaces the previous entry.
const gzipBytes = promisify(gzip);
const compressed = new Map();
async function sendAsset(req, res, [file, mime]) {
  const bytes = await readFile(new URL('../' + file, import.meta.url));
  res.setHeader('content-type', mime === 'image/jpeg' ? mime : mime + '; charset=utf-8');
  if (mime !== 'text/css' && mime !== 'text/javascript') return res.end(bytes);

  res.setHeader('vary', 'Accept-Encoding');
  const codings = (req.headers['accept-encoding'] ?? '').split(',');
  const acceptsGzip = codings.some(value => {
    const match = /^\s*gzip\s*(?:;\s*q\s*=\s*(1(?:\.0{0,3})?|0(?:\.\d{0,3})?))?\s*$/i.exec(value);
    return match && Number(match[1] ?? 1) > 0;
  });
  if (!acceptsGzip) return res.end(bytes);

  let entry = compressed.get(file);
  if (!entry?.original.equals(bytes)) {
    entry = { original: bytes, body: gzipBytes(bytes, { level: 5 }) };
    compressed.set(file, entry);
  }
  const body = await entry.body.catch(() => {
    if (compressed.get(file) === entry) compressed.delete(file);
    return null;
  });
  if (!body) return res.end(bytes);
  res.setHeader('content-encoding', 'gzip');
  res.end(body);
}

export function createApp({ register = createRegister(), token, modelMode = null, launch = null, progress = null, launchLoan = null, launchBank, bankPath, bankNow, ready = () => true } = {}) {
  const mode = { live: Boolean(token) };
  const sessions = new Map();
  const loans = createLoanDesk();
  const loanView = id => ({ ...mode, ...loans.view(id) });
  const view = id => describeCase(register, id, { ...mode, ...sessions.get(id) });
  const bank = bankRoutes({ ...mode, bankPath, launchBank, progress, bankNow });
  const server = createServer(async (req, res) => {
    try {
      guard(req, res);
      const path = req.url.split('?')[0];
      if (req.method === 'GET' && path === '/api/ready') {
        const available = Boolean(ready());
        return json(res, available ? 200 : 503, { ...mode, ready: available });
      }
      // The runtime needs its discovery endpoint before it can confirm the
      // approval policy. Do not create sessions during that interval.
      if (req.method === 'POST' && ['/api/bank', '/api/loanlens', '/api/cases'].includes(path) && !ready()) {
        res.setHeader('retry-after', '2');
        throw new HttpError(503, 'The review service is not ready. No case started.');
      }
      if (path === '/bank-mcp' || path === '/api/bank' || path.startsWith('/api/bank/')) {
        return await bank.route(req, res, path);
      }
      if (path === '/loan-mcp') {
        authenticateConnector(req, token);
        return handleMcp(req, res, loans, req.method === 'POST' ? await readJson(req) : null, loanTools);
      }
      if (req.method === 'POST' && path === '/api/loanlens') {
        const loanId = await loans.load(await readText(req));
        if (mode.live) {
          try {
            loans.connect(loanId, await launchLoan(loanView(loanId).instruction));
          } catch {
            throw new HttpError(503, 'Unable to open a TrueForge review session.');
          }
        }
        return json(res, 201, loanView(loanId));
      }
      const loanPath = path.match(/^\/api\/loanlens\/([a-f0-9-]{36})(\/decision)?$/);
      if (loanPath) {
        const [, caseId, action] = loanPath;
        if (req.method === 'GET' && !action) {
          const result = loanView(caseId);
          if (progress && result.agentUrl) {
            const info = await progress(result.agentUrl, result).catch(() => ({ status: 'unavailable' }));
            return json(res, 200, { ...loanView(caseId), progress: info });
          }
          return json(res, 200, result);
        }
        if (req.method === 'POST' && action) {
          if (mode.live) throw new HttpError(403, 'Decide in TrueForge.');
          const body = await readJson(req);
          if (body?.proposalId !== loanView(caseId).preview.proposalId ||
              !['approve', 'deny'].includes(body?.decision) || Object.keys(body).length !== 2) {
            throw new HttpError(400, 'Select a decision for this preview.');
          }
          if (body.decision === 'approve') {
            loans.call('record_note', { caseId, proposalId: body.proposalId });
          } else if (loanView(caseId).receipt.applied) {
            throw new HttpError(409, 'The review note has already been recorded.');
          }
          return json(res, 200, { ...loanView(caseId), decision: body.decision });
        }
      }
      if (path === '/mcp') {
        authenticateConnector(req, token);
        return handleMcp(req, res, register, req.method === 'POST' ? await readJson(req) : null);
      }
      if (req.method === 'GET') {
        if (path === '/api/mode') {
          // Only expose routing labels, never the provider manifest or tenant settings.
          const provider = mode.live && ['gateway', 'ollama'].includes(modelMode) ? modelMode : null;
          const ontology = process.env.NORI_BANK_ONTOLOGY === 'rust' ? 'rust' : 'typescript';
          return json(res, 200, { ...mode, provider, ontology });
        }
        const id = path.match(/^\/api\/cases\/([a-f0-9-]{36})$/)?.[1];
        if (id) {
          const result = view(id);
          if (result.agentUrl && progress) {
            const info = await progress(result.agentUrl, result).catch(() => ({ status: 'unavailable' }));
            return json(res, 200, { ...view(id), progress: info });
          }
          return json(res, 200, result);
        }
        if (files.has(path)) return await sendAsset(req, res, files.get(path));
      }
      if (req.method === 'POST' && path === '/api/cases') {
        const text = await readText(req);
        let id;
        try {
          id = register.loadSource(text);
        } catch (error) {
          if (error instanceof SyntaxError) throw new HttpError(400, error.message);
          throw error;
        }
        const result = view(id);
        if (mode.live) {
          let session;
          try {
            session = await launch(result.instruction);
          } catch {
            throw new HttpError(503, 'Unable to open TrueForge. Check the local runtime.');
          }
          for (const [key, value] of sessions) {
            if (Date.now() >= value.linkExpiry) sessions.delete(key);
          }
          sessions.set(id, { ...session, linkExpiry: Date.now() + 3_600_000 });
          Object.assign(result, session);
        }
        return json(res, 201, result);
      }
      if (req.method === 'POST' && path === '/api/decision') {
        return json(res, 200, rehearse(register, await readJson(req), mode));
      }
      throw new HttpError(404, 'Unknown route.');
    } catch (e) {
      const status = e instanceof HttpError ? e.status : e instanceof ToolError ? 422 : 500;
      json(res, status, { error: status === 500 ? 'Unable to process this case.' : e.message });
    }
  });
  server.once('close', bank.close);
  return server;
}

if (import.meta.main) {
  const port = Number(process.env.PORT || 4280);
  createApp({ bankPath: registerPath(false) }).listen(port, '127.0.0.1', () => {
    const origin = 'http://127.0.0.1:' + port;
    console.log('Nori rehearsal at ' + origin + '/');
    console.log('Inbound transfer review at ' + origin + '/bank/');
  });
}
