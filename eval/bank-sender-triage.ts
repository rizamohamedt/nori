import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { byteLimit } from '../src/bank/contract.ts';
import { senderTriage, senderTriageCsv } from '../src/bank/sender-triage.ts';

function readSource(path: string) {
  const before = lstatSync(path, { bigint: true });
  if (!before.isFile() || before.size > BigInt(byteLimit)) throw new Error();
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stable = (stat: typeof before) => stat.isFile() && stat.dev === before.dev && stat.ino === before.ino
      && stat.size === before.size && stat.ctimeNs === before.ctimeNs && stat.mtimeNs === before.mtimeNs;
    if (!stable(fstatSync(fd, { bigint: true }))) throw new Error();
    const bytes = Buffer.alloc(Number(before.size) + 1);
    let length = 0;
    while (length < bytes.length) {
      const n = readSync(fd, bytes, length, bytes.length - length, null);
      if (!n) break;
      length += n;
    }
    if (BigInt(length) !== before.size || !stable(fstatSync(fd, { bigint: true })) ||
        !stable(lstatSync(path, { bigint: true }))) throw new Error();
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, length));
  } finally {
    closeSync(fd);
  }
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const asCsv = args[0] === '--csv';
  if (asCsv) args.shift();
  const literal = args[0] === '--';
  if (literal) args.shift();
  if (args.length !== 1 || (!literal && args[0].startsWith('-'))) {
    console.error('Usage: node eval/bank-sender-triage.ts [--csv] [--] packet.json');
    process.exitCode = 2;
  } else {
    try {
      const result = senderTriage(readSource(args[0]));
      process.stdout.write(asCsv ? senderTriageCsv(result) : JSON.stringify(result, null, 2) + '\n');
    } catch {
      console.error('Cannot build sender triage. Check the original UTF-8 packet with bank-lint.');
      process.exitCode = 1;
    }
  }
}
