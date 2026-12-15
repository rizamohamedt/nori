import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { reviewWalletExports } from './review.ts';

function readPacket(path: string) {
  const before = lstatSync(path, { bigint: true });
  if (!before.isFile()) throw new TypeError('Expected one regular wallet packet file');
  if (before.size > 131072n) throw new TypeError('Wallet packet exceeds 128 KiB');
  const unchanged = (stat: typeof before) => stat.isFile() && stat.dev === before.dev &&
    stat.ino === before.ino && stat.size === before.size && stat.ctimeNs === before.ctimeNs &&
    stat.mtimeNs === before.mtimeNs;
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    if (!unchanged(fstatSync(fd, { bigint: true }))) throw new TypeError('Wallet packet changed');
    // An extra byte detects growth even if the original length is restored.
    const buffer = Buffer.alloc(Number(before.size) + 1);
    let length = 0;
    while (length < buffer.length) {
      const bytes = readSync(fd, buffer, length, buffer.length - length, null);
      if (!bytes) break;
      length += bytes;
    }
    if (BigInt(length) !== before.size || !unchanged(fstatSync(fd, { bigint: true })) ||
        !unchanged(lstatSync(path, { bigint: true }))) throw new TypeError('Wallet packet changed');
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, length));
  } finally {
    closeSync(fd);
  }
}

try {
  if (process.argv.length !== 3 || !process.argv[2]) {
    throw new TypeError('Usage: npm run review:wallet -- examples/wallet/three-wallets.json');
  }
  console.log(JSON.stringify(reviewWalletExports(readPacket(process.argv[2])), null, 2));
} catch (error) {
  console.error(error instanceof TypeError && !('code' in error) ? error.message : 'Unable to read a valid wallet packet');
  process.exitCode = 1;
}
