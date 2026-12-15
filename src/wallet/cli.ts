import { openSync, readSync, closeSync } from 'node:fs';
import { reviewWalletExports } from './review.ts';

function readPacket(path: string) {
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(131073);
    let length = 0;
    while (length < buffer.length) {
      const bytes = readSync(fd, buffer, length, buffer.length - length, null);
      if (!bytes) break;
      length += bytes;
    }
    if (length > 131072) throw new TypeError('Wallet packet exceeds 128 KiB');
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, length));
  } finally {
    closeSync(fd);
  }
}

try {
  if (!process.argv[2]) throw new TypeError('Usage: npm run review:wallet -- examples/wallet/three-wallets.json');
  console.log(JSON.stringify(reviewWalletExports(readPacket(process.argv[2])), null, 2));
} catch (error) {
  console.error(error instanceof TypeError && !('code' in error) ? error.message : 'Unable to read a valid wallet packet');
  process.exitCode = 1;
}
