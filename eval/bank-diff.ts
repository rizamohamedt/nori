import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { byteLimit, preflight, type Diagnostic } from '../src/bank/contract.ts';
import { compareSources } from '../src/bank/delta-packets.ts';
import { summarizeRevisions } from '../src/bank/delta-summary.ts';

class InputFailure extends Error {
  input: number;
  error: Diagnostic;

  constructor(input: number, reason: string | Diagnostic) {
    super('Cannot compare packet.');
    this.input = input;
    this.error = typeof reason === 'string' ? { code: reason, pointers: [''] } : reason;
  }
}

// Read at most the advertised length plus one byte. Reject replacement or
// modification during the read before calculating the original byte digest.
function readPacket(path: string, input: number) {
  try {
    const before = lstatSync(path, { bigint: true });
    if (!before.isFile()) throw new InputFailure(input, 'regular_file_required');
    if (before.size > BigInt(byteLimit)) throw new InputFailure(input, 'file_limit');
    const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    try {
      const unchanged = (stat: typeof before) => stat.isFile() && stat.dev === before.dev &&
        stat.ino === before.ino && stat.size === before.size && stat.ctimeNs === before.ctimeNs &&
        stat.mtimeNs === before.mtimeNs;
      if (!unchanged(fstatSync(fd, { bigint: true }))) throw new InputFailure(input, 'input_changed');
      const bytes = Buffer.alloc(Number(before.size) + 1);
      let length = 0;
      while (length < bytes.length) {
        const count = readSync(fd, bytes, length, bytes.length - length, null);
        if (!count) break;
        length += count;
      }
      if (BigInt(length) !== before.size || !unchanged(fstatSync(fd, { bigint: true })) ||
          !unchanged(lstatSync(path, { bigint: true }))) throw new InputFailure(input, 'input_changed');
      try {
        return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, length));
      } catch {
        throw new InputFailure(input, 'invalid_utf8');
      }
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    if (error instanceof InputFailure) throw error;
    throw new InputFailure(input, 'unavailable');
  }
}

function compare(files: string[], details: boolean) {
  const sources = files.map((path, i) => readPacket(path, i + 1));
  try {
    const result = compareSources(sources[0], sources[1]);
    return details ? result : summarizeRevisions(result);
  } catch (error) {
    // Obtain allowlisted diagnostics only for a failed parse. Never return
    // system paths, source values or exception messages to the caller.
    if (error instanceof TypeError) {
      for (const [i, source] of sources.entries()) {
        const checked = preflight(source);
        if (!checked.valid) throw new InputFailure(i + 1, checked.error);
      }
    }
    throw error;
  }
}

if (import.meta.main) {
  const files = process.argv.slice(2);
  const details = files[0] === '--details';
  if (details) files.shift();
  const literal = files[0] === '--';
  if (literal) files.shift();
  if (files.length !== 2 || (!literal && files.some(file => file.startsWith('-')))) {
    console.error('Usage: node eval/bank-diff.ts [--details] [--] original.json revised.json');
    process.exitCode = 2;
  } else {
    try {
      console.log(JSON.stringify(compare(files, details)));
    } catch (error) {
      const scope = error instanceof RangeError && error.message.startsWith('Incompatible revision scope at ');
      const result = error instanceof InputFailure ? { input: error.input, error: error.error }
        : { error: { code: scope ? 'incompatible_scope' : 'comparison_failed' } };
      console.error(JSON.stringify(result));
      process.exitCode = 1;
    }
  }
}
