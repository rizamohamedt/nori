import { closeSync, openSync, readFileSync, fstatSync } from 'node:fs';
import { verifyFiling } from '../src/bank/verify.ts';

function input(file: string, limit: number) {
  const fd = openSync(file, 'r');
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > limit) throw new Error();
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(fd));
  } finally {
    closeSync(fd);
  }
}

const args = process.argv.slice(2);
if (![2, 3].includes(args.length) || (args.length === 3 && !/^[a-f0-9]{64}$/.test(args[2]))) {
  console.error('Usage: node eval/bank-verify.ts packet.json filing.json [expected-sha256]');
  process.exitCode = 2;
} else {
  try {
    const result = verifyFiling(input(args[0], 131072), input(args[1], 2097152), args[2]);
    console.log(JSON.stringify(result));
  } catch {
    console.error('Verification failed. Check both original UTF-8 files and any supplied SHA-256 digest.');
    process.exitCode = 1;
  }
}
