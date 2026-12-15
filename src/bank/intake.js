import { sha } from './store.ts';
import { HttpError } from '../http.js';

// Join identical concurrent uploads before starting a TrueForge turn. Cache
// only the in-flight promise, never a packet, a raw retry key or a stale view.
export function intakeQueue(start) {
  const pending = new Map();
  return async (source, key) => {
    if (key === undefined) return start(source);
    if (typeof key !== 'string' || !/^[a-zA-Z0-9_-]{16,96}$/.test(key)) {
      throw new HttpError(400, 'Provide an opaque 16–96 character Idempotency-Key.');
    }
    const hash = sha(key);
    const digest = sha(source);
    const current = pending.get(hash);
    if (current) {
      if (current.digest !== digest) throw new HttpError(409, 'This retry key belongs to a different packet.');
      return { ...await current.promise, replayed: true };
    }
    const promise = Promise.resolve().then(() => start(source, hash));
    pending.set(hash, { digest, promise });
    try {
      return await promise;
    } finally {
      pending.delete(hash);
    }
  };
}
