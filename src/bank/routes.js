import { bookingMatches, byteLimit, preflight } from './contract.ts';
import { compareRevisions } from './delta.ts';
import { parsePacket } from './parse.ts';
import { review } from './engine.ts';
import { isDeepStrictEqual } from 'node:util';
import { intakeQueue } from './intake.js';
import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { parseSource } from '../vendor/source-map.js';
import { HttpError, json, readText } from '../http.js';
import { handleMcp } from '../mcp.js';
import { bankConnector, bankTools, conflictDetails, instruction } from './tools.ts';
import { filing } from './filing.ts';
import { sensitivity } from './sensitivity.ts';
import { analyze } from './analysis.ts';
import { senderTriageCsv, senderTriageForSnapshot } from './sender-triage.ts';
import { createBankStore, sha } from './store.ts';

// Decision envelopes must not silently choose one of two conflicting fields.
// Do not echo field values in parse errors.
async function readControl(req) {
  const text = await readText(req);
  try {
    return parseSource(text).data;
  } catch {
    throw new HttpError(400, 'Expected unambiguous JSON with unique keys.');
  }
}

export function registerPath(live) {
  mkdirSync('.live', { recursive: true, mode: 0o700 });
  return live ? '.live/bank.sqlite' : '.live/rehearsal.sqlite';
}

export function bankRoutes({ live, bankPath, launchBank, progress, bankNow = Date.now }) {
  const store = createBankStore(bankPath);
  const connectors = new Map();
  const sessions = new Map();
  function expireConnections() {
    const now = bankNow();
    for (const [key, connection] of connectors) {
      if (now >= connection.expires) {
        connectors.delete(key);
        sessions.delete(connection.handle);
      }
    }
  }
  function inspect(handle) {
    const { snapshot, entries: history } = store.inspect(handle);
    return { ...snapshot, history, live, instruction, agentUrl: null, uncertain: live && !sessions.has(handle),
      ...sessions.get(handle) };
  }

  function present(current, compact = false) {
    const { handle, digest, receipt, preview, history, agentUrl, uncertain, progress } = current;
    const exportDigest = receipt.applied ? sha(JSON.stringify(filing(current, live))) : null;
    // A status read must verify the original just like a full read. It needs
    // neither a second copy of the evidence nor fresh dashboard analytics.
    if (compact) return { handle, digest, live, receipt, preview, history, agentUrl, uncertain, exportDigest, progress };
    const matches = bookingMatches(current.report.transfers).map(({ rows }) => rows.map(t => t.transactionId));
    const analysis = analyze(current.packet, current.report);
    const triageCsv = Boolean(analysis.requests.length || analysis.triage.unpriced.length);
    return { ...current, exportDigest, matches, analysis, triageCsv, conflicts: conflictDetails(current) };
  }

  function view(handle) {
    return present(inspect(handle));
  }

  async function refresh(handle, { recordDenial = true, compact = false } = {}) {
    const current = inspect(handle);
    if (!current.agentUrl || !progress) return present(current, compact);
    const info = await progress(current.agentUrl, current).catch(() => ({ status: 'unavailable' }));
    if (recordDenial && info.decision === 'deny' && current.preview && current.receipt.status === 'pending') {
      store.deny(handle, current.preview.proposalId);
    }
    // Re-read after the asynchronous call. A decision can arrive while waiting.
    return present({ ...inspect(handle), progress: info }, compact);
  }
  // Only this process knows that setup stopped before session creation.
  // A missing session alone (including after restart) never permits a retry.
  const failedSetups = new Map();
  const intake = intakeQueue(async (source, keyHash) => {
    let handle, created;
    try {
      ({ handle, created } = keyHash
        ? store.reserve(source, keyHash)
        : { handle: store.load(source), created: true });
    } catch (error) {
      if (error.code === 'IDEMPOTENCY_CONFLICT') {
        throw new HttpError(409, 'This retry key belongs to a different packet.');
      }
      if (error instanceof TypeError) throw new HttpError(400, error.message);
      throw error;
    }
    const retryUntil = failedSetups.get(handle);
    if (!created) {
      // reserve has verified the key and exact bytes. Consume the marker
      // before yielding, while intakeQueue holds all same-key waiters.
      failedSetups.delete(handle);
      const current = store.view(handle);
      if (!live && !current.preview) store.preview(handle, current.report.actions[0].id);
      const retry = live && keyHash && retryUntil !== undefined && bankNow() < retryUntil &&
        !sessions.has(handle) && !current.preview && current.receipt.status === 'pending';
      if (!retry) return { handle, replayed: true };
    }
    if (live) {
      const secret = randomBytes(32).toString('hex');
      const key = sha('Bearer ' + secret);
      const serverName = 'bank-' + randomBytes(6).toString('hex');
      const connection = { handle, connector: bankConnector(store, handle), expires: bankNow() + 3600000 };
      connectors.set(key, connection);
      try {
        const { agentUrl, uncertain } = await launchBank(instruction, secret, serverName);
        if (!connectors.has(key)) throw new Error('Session expired during launch.');
        sessions.set(handle, { agentUrl, uncertain, serverName });
      } catch (error) {
        const active = connectors.delete(key);
        const deadline = retryUntil ?? connection.expires;
        connection.expires = 0; // Invalidate outstanding discovery requests as well.
        if (active && keyHash && error?.code === 'NORI_BANK_SETUP_FAILED' && bankNow() < deadline) {
          if (failedSetups.size >= 128) failedSetups.delete(failedSetups.keys().next().value);
          failedSetups.set(handle, deadline);
        }
        throw new HttpError(503, 'Unable to launch bank review. Check the local TrueForge runtime.');
      }
    } else {
      store.preview(handle, store.view(handle).report.actions[0].id);
    }
    return { handle, replayed: !created };
  });

  async function route(req, res, path) {
    expireConnections();
    if (path === '/bank-mcp') {
      if (!live) throw new HttpError(404, 'Connectors require live mode.');
      const scope = connectors.get(sha(req.headers.authorization ?? ''));
      if (!scope) throw new HttpError(401, 'Bank connector authentication required.');
      const body = req.method === 'POST' ? await readControl(req) : null;
      // Also verify the native session event against this exact proposal. The
      // caller cannot authorize a filing by supplying a flag in MCP arguments.
      if (body?.method === 'tools/call' && body.params?.name === 'submit_case_report') {
        const current = await refresh(scope.handle, { compact: true });
        if (current.progress?.decision !== 'allow' || !current.preview ||
            body.params.arguments?.proposalId !== current.preview.proposalId) {
          throw new HttpError(403, 'Native approval for this proposal is unconfirmed.');
        }
      }
      if (body?.method === 'tools/call' && body.params?.name === 'read_receipt') await refresh(scope.handle, { compact: true });
      if (bankNow() >= scope.expires) throw new HttpError(401, 'Bank connector expired.');
      return handleMcp(req, res, scope.connector, body, bankTools);
    }
    if (path === '/api/bank/preflight' && req.method === 'POST') {
      const source = await readText(req, byteLimit);
      return json(res, 200, { digest: sha(source), ...preflight(source) });
    }
    if (path === '/api/bank' && req.method === 'POST') {
      const source = await readText(req, byteLimit);
      const { handle, replayed } = await intake(source, req.headers['idempotency-key']);
      if (replayed) res.setHeader('idempotency-replayed', 'true');
      return json(res, replayed ? 200 : 201, view(handle));
    }
    // A refusal is final. Compare a proposed correction without allocating a
    // handle, launching a turn, carrying over consent or modifying the register.
    const revision = path.match(/^\/api\/bank\/([a-f0-9-]{36})\/revision$/)?.[1];
    if (revision && req.method === 'POST') {
      const source = await readText(req, byteLimit);
      const original = store.view(revision);
      if (original.receipt.status !== 'denied') throw new HttpError(409, 'A confirmed denial is required.');
      let packet;
      try { packet = parsePacket(source); }
      catch (error) {
        if (error instanceof TypeError) throw new HttpError(400, error.message);
        throw error;
      }
      const result = reconcile(original.packet, packet);
      const report = review(packet);
      const affected = result.movements.filter(row => row.changed);
      // Many credits can cite the same dated rows. Share those ID lists and
      // keep assertion text, names and the full revision replay off this route.
      const paths = new Map();
      // Use only the owner established for this particular counted booking.
      // A surviving row ID alone cannot identify who owns the revised credit.
      const owners = review => new Map(review.transfers.map(t => [t.transactionId, t.personId]));
      const priorOwners = owners(original.report);
      const nextOwners = owners(report);
      function position(input, owners, id, row) {
        const { state, verdict, paise, creditIds, excluded } = row;
        const flagPointer = row.flagged ? '/flaggedIds/' + input.flaggedIds.indexOf(id) : null;
        const links = [...row.ownerIds, ...row.relationshipIds];
        const key = JSON.stringify(links);
        if (links.length && !paths.has(key)) paths.set(key, paths.size);
        return { state, verdict, paise, personId: owners.get(id) ?? null,
          flagPointer, creditIds, excluded, evidence: paths.get(key) };
      }
      const shifts = affected.map(({ transactionId, before, after }) => ({
        transactionId, before: position(original.packet, priorOwners, transactionId, before),
        after: position(packet, nextOwners, transactionId, after),
      }));
      const priorTriage = analyze(original.packet, original.report).triage;
      const nextTriage = analyze(packet, report).triage;
      const gapChange = nextTriage.flaggedGapPaise - priorTriage.flaggedGapPaise;
      function leading({ people }) {
        if (!people.length) return null;
        const { personId, gapPaise, flaggedGapPaise, senderIds, transactionIds } = people[0];
        return { personId, gapPaise, flaggedGapPaise, senderIds, transactionIds };
      }
      return json(res, 200, {
        inputDigest: { before: original.digest, after: sha(source) },
        changed: !isDeepStrictEqual(original.report, report),
        before: result.before, after: result.after, change: result.change,
        prior: original.report.actions[0], next: report.actions[0],
        leadingPerson: { before: leading(priorTriage), after: leading(nextTriage) },
        affected: affected.map(row => row.transactionId),
        turnover: result.turnover, flaggedChange: { ...result.exposureChange.flagged, gapPaise: gapChange },
        shifts, evidencePaths: Array.from(paths.keys(), key => JSON.parse(key)),
        // A reused row ID can hide a changed role, owner or date behind the same verdict.
        sourceEdits: result.sources.map(({ rowId, status, fields }) =>
          ({ rowId, status, fields: status === 'edited' || status === 'retargeted' ? fields : [] })),
      });
    }
    // Both handles are required. No lookup by case ID or sender name.
    if (path === '/api/bank/compare' && req.method === 'POST') {
      const pair = await readControl(req);
      if (!pair || Object.keys(pair).length !== 2 || !['original', 'revised'].every(k =>
        typeof pair[k] === 'string' && /^[a-f0-9-]{36}$/.test(pair[k])) || pair.original === pair.revised) {
        throw new HttpError(400, 'Select two different case handles.');
      }
      const original = store.view(pair.original);
      const revised = store.view(pair.revised);
      const result = reconcile(original.packet, revised.packet);
      return json(res, 200, { inputDigest: { before: original.digest, after: revised.digest }, ...result });
    }
    const simulation = path.match(/^\/api\/bank\/([a-f0-9-]{36})\/sensitivity$/)?.[1];
    if (simulation && req.method === 'GET') {
      const { packet, report, digest } = store.view(simulation);
      return json(res, 200, { handle: simulation, digest, ...sensitivity(packet, report) });
    }
    const status = path.match(/^\/api\/bank\/([a-f0-9-]{36})\/status$/)?.[1];
    if (status && req.method === 'GET') {
      return json(res, 200, await refresh(status, { compact: true }));
    }
    // Benchmark reads cannot prompt, reconcile a denial or submit anything.
    const observation = path.match(/^\/api\/bank\/([a-f0-9-]{36})\/observation$/)?.[1];
    if (observation && req.method === 'GET') {
      return json(res, 200, await refresh(observation, { recordDenial: false }));
    }
    // Read one verified register snapshot. Refreshing the remote session here
    // could consume a pending denial as a side effect of downloading the CSV.
    const queue = path.match(/^\/api\/bank\/([a-f0-9-]{36})\/triage\.csv$/)?.[1];
    if (queue && req.method === 'GET') {
      const triage = senderTriageForSnapshot(store.view(queue), bankNow());
      const csv = senderTriageCsv(triage);
      res.setHeader('content-type', 'text/csv; charset=utf-8');
      res.setHeader('content-digest', 'sha-256=:' + Buffer.from(sha(csv), 'hex').toString('base64') + ':');
      res.setHeader('content-disposition', 'attachment; filename="nori-follow-ups-' +
        triage.inputDigest.slice(0, 12) + '-' + triage.caseStatus + '.csv"');
      return res.end(csv);
    }
    const exportHandle = path.match(/^\/api\/bank\/([a-f0-9-]{36})\/filing\.json$/)?.[1];
    if (exportHandle && req.method === 'GET') {
      const result = filing(store.view(exportHandle), live);
      res.setHeader('content-digest', 'sha-256=:' + Buffer.from(sha(JSON.stringify(result)), 'hex').toString('base64') + ':');
      res.setHeader('content-disposition', 'attachment; filename="nori-' + result.receipt.reportId + '.json"');
      return json(res, 200, result);
    }
    const match = path.match(/^\/api\/bank\/([a-f0-9-]{36})(\/decision)?$/);
    if (match) {
      const [, handle, action] = match;
      if (req.method === 'GET' && !action) return json(res, 200, await refresh(handle));
      if (req.method === 'POST' && action) {
        if (live) throw new HttpError(403, 'Decide in TrueForge.');
        const body = await readControl(req);
        if (typeof body?.proposalId !== 'string' || !['approve', 'deny'].includes(body.decision) ||
            Object.keys(body).length !== 2) throw new HttpError(400, 'Select a decision for this preview.');
        if (body.decision === 'approve') store.submit(handle, body.proposalId);
        else store.deny(handle, body.proposalId);
        return json(res, 200, view(handle));
      }
    }
    throw new HttpError(404, 'Unknown bank route.');
  }
  return { route, close: store.close };
}

function reconcile(original, revised) {
  if (['caseId', 'recipientId', 'recipientPersonId', 'from', 'to'].some(k => original[k] !== revised[k])) {
    throw new HttpError(409, 'Comparison requires the same alert, recipient and coverage dates.');
  }
  return compareRevisions(original, revised);
}
