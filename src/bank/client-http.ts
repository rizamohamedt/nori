type Failure = 'unavailable' | 'cancelled' | 'timeout' | 'invalid' | 'rejected';
export class BankClientError extends Error {
  readonly code: Failure;
  readonly status?: number;
  constructor(code: Failure, status?: number) {
    super('Local bank request ' + code + '.');
    this.name = 'BankClientError';
    this.code = code;
    this.status = status;
  }
}

// Keep error bodies, submitted fields, URL handles and caller abort reasons
// out of thrown errors. Use one deadline for the complete body, not each chunk.
type Upload = { source: string; key: string };
export async function readLocal(url: string, signal: AbortSignal, upload?: Upload) {
  if (upload) {
    if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/api\/bank$/.test(url) ||
        !/^[A-Za-z0-9_-]{16,96}$/.test(upload.key)) throw new BankClientError('invalid');
  } else if (!/^http:\/\/127\.0\.0\.1:\d{1,5}\/api\/(?:mode|bank\/[0-9a-f-]{36}\/(?:observation|filing\.json))$/.test(url)) {
    throw new BankClientError('invalid');
  }
  try {
    signal.throwIfAborted();
    const response = await fetch(url, {
      credentials: 'omit', redirect: 'error', signal,
      ...upload ? {
        method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': upload.key },
        body: upload.source,
      } : { method: 'GET' },
    });
    if (response.status !== 200 && !(upload && response.status === 201)) {
      await response.body?.cancel();
      throw new BankClientError(response.status >= 500 ? 'unavailable' : 'rejected', response.status);
    }
    if (response.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
      await response.body?.cancel();
      throw new BankClientError('invalid');
    }
    if (!response.body) throw new BankClientError('invalid');
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.byteLength;
      // Dense 100-by-100 evidence and drilldowns can exceed one MiB.
      if (bytes > 8 * 1024 * 1024) throw new BankClientError('invalid');
      chunks.push(chunk);
    }
    try {
      const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
      // Preserve the exact bytes for canonical export verification.
      if (url.endsWith('/filing.json')) return text;
      const data = JSON.parse(text);
      // The local desk always serializes with JSON.stringify. Reject duplicate
      // control fields and numeric tokens rounded during parsing.
      if (JSON.stringify(data) !== text) throw new BankClientError('invalid');
      return data;
    } catch {
      throw new BankClientError('invalid');
    }
  } catch (error) {
    if (signal.aborted) {
      throw new BankClientError(signal.reason?.name === 'TimeoutError' ? 'timeout' : 'cancelled');
    }
    if (error instanceof BankClientError) throw error;
    throw new BankClientError(error instanceof SyntaxError ? 'invalid' : 'unavailable');
  }
}
