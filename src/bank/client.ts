import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { verifyFiling } from './verify.ts';
import { filing } from './filing.ts';
import { readLocal } from './client-http.ts';
import { parsePacket } from './parse.ts';
import { review } from './engine.ts';
import { sha, type Snapshot } from './store.ts';

export { BankClientError } from './client-http.ts';

type Settings = { live?: boolean; port?: number; timeoutMs?: number };
type Observation = Snapshot & { live: boolean; uncertain?: boolean; exportDigest: string | null };
export type BankView = Omit<Observation, 'packet' | 'uncertain'> & { sessionUncertain: boolean };
type RequestOptions = { signal?: AbortSignal };

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function caseId(value: unknown): asserts value is string {
  if (typeof value !== 'string' || !uuid.test(value)) throw new Error('Expected an opaque case handle.');
}

// Bind every read to the exact input bytes retained by the caller. Do not
// expose free text, host URLs or unvalidated analytics through this client.
function evidence(source: string, live: boolean, handle: string, response: Observation): BankView {
  const packet = parsePacket(source);
  const digest = sha(source);
  const report = review(packet);
  if (response?.live !== live || response.handle !== handle || response.digest !== digest ||
      !isDeepStrictEqual(packet, response.packet) || !isDeepStrictEqual(report, response.report)) {
    throw new Error('Bank response does not match the original case.');
  }
  const { preview, receipt, exportDigest } = response;
  if (preview !== null) {
    const action = report.actions[0];
    const status = action.id === 'review' ? 'documented' : 'unresolved';
    const { proposalId, reportDigest, expiresAt } = preview ?? {};
    if (typeof proposalId !== 'string' || !uuid.test(proposalId) || proposalId === handle ||
        typeof reportDigest !== 'string' || !/^[a-f0-9]{64}$/.test(reportDigest) ||
        typeof expiresAt !== 'string' || !Number.isFinite(Date.parse(expiresAt)) ||
        new Date(expiresAt).toISOString() !== expiresAt ||
        !isDeepStrictEqual(preview, { proposalId, reportDigest, expiresAt, digest, status, action })) {
      throw new Error('Invalid bank preview.');
    }
  }
  if (receipt?.applied === true) {
    const artifact = JSON.stringify(filing(response, live));
    if (!exportDigest || receipt.reportId === handle || receipt.receiptId === handle) {
      throw new Error('Inconsistent bank filing.');
    }
    verifyFiling(source, artifact, exportDigest);
  } else if (exportDigest !== null || !isDeepStrictEqual(receipt, { applied: false, status: 'pending' }) &&
      !(preview && isDeepStrictEqual(receipt, { applied: false, status: 'denied' }))) {
    throw new Error('Inconsistent unfiled case.');
  }
  return { handle, digest, live, report, preview, receipt, exportDigest,
    sessionUncertain: live && response.uncertain !== false };
}

export function createBankClient({ live = false, port = live ? 4281 : 4280, timeoutMs = 30000 }: Settings = {}) {
  if (typeof live !== 'boolean' || !Number.isSafeInteger(port) || port < 1 || port > 65535) {
    throw new TypeError('Expected a local Nori mode and TCP port.');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300000) {
    throw new TypeError('Expected a timeout of 1 to 300000 milliseconds.');
  }
  const origin = 'http://127.0.0.1:' + port;

  function limit(signal?: AbortSignal) {
    const deadline = AbortSignal.timeout(timeoutMs);
    return signal ? AbortSignal.any([deadline, signal]) : deadline;
  }

  async function resume(handle: string, source: string, { signal }: RequestOptions = {}) {
    caseId(handle);
    const response = await readLocal(origin + '/api/bank/' + handle + '/observation', limit(signal));
    return evidence(source, live, handle, response);
  }

  function prepare(source: string, key: string = randomUUID()) {
    parsePacket(source);
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{16,96}$/.test(key)) throw new Error('Invalid retry key.');
    // Keep the confirmed control fields private so caller edits cannot
    // authorize replacing a proposal or reverting a final decision.
    let prior: Pick<BankView, 'handle' | 'preview' | 'receipt'> | undefined;
    let active = false;
    async function send({ signal }: RequestOptions = {}) {
      if (active) throw new Error('This upload is already in progress.');
      active = true;
      try {
        const next = prior ? await resume(prior.handle, source, { signal }) : await upload(limit(signal));
        if (prior?.preview && !isDeepStrictEqual(next.preview, prior.preview)) {
          throw new Error('The original proposal changed.');
        }
        if (prior && prior.receipt.status !== 'pending' && !isDeepStrictEqual(next.receipt, prior.receipt)) {
          throw new Error('The recorded decision changed.');
        }
        prior = structuredClone({ handle: next.handle, preview: next.preview, receipt: next.receipt });
        return next;
      } finally {
        active = false;
      }
    }

    async function upload(deadline: AbortSignal) {
      const mode = await readLocal(origin + '/api/mode', deadline);
      if (mode?.live !== live) throw new Error('Unexpected Nori mode. No case submitted.');
      const result = await readLocal(origin + '/api/bank', deadline, { source, key });
      caseId(result?.handle);
      return evidence(source, live, result.handle, result);
    }
    return Object.freeze({ key, digest: sha(source), send });
  }

  async function readFiling(view: BankView, source: string,
      { signal, expectedDigest }: RequestOptions & { expectedDigest?: string } = {}) {
    const { handle, receipt, exportDigest, digest } = view;
    caseId(handle);
    if (view.live !== live || !receipt.applied || !exportDigest || digest !== sha(source) ||
        (expectedDigest !== undefined && expectedDigest !== exportDigest)) {
      throw new Error('A matching confirmed filing is required.');
    }
    const text: string = await readLocal(origin + '/api/bank/' + handle + '/filing.json', limit(signal));
    const check = verifyFiling(source, text, exportDigest);
    if (check.mode !== (live ? 'trueforge' : 'rehearsal') ||
        !isDeepStrictEqual(JSON.parse(text).receipt, receipt)) throw new Error('Filing receipt changed.');
    return text;
  }

  return { resume, prepare, readFiling };
}
