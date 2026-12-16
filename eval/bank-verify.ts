import { closeSync, openSync, readFileSync, fstatSync } from 'node:fs';
import { verifyFiling } from '../src/bank/verify.ts';
import { filingHandoff } from '../src/bank/handoff.ts';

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
const handoff = args[0] === '--handoff';
if (handoff) args.shift();
const validArgs = args.length === 2 ? !handoff : args.length === 3 && /^[a-f0-9]{64}$/.test(args[2]);
if (!validArgs) {
  console.error('Usage: node eval/bank-verify.ts packet.json filing.json [expected-sha256]');
  console.error('       node eval/bank-verify.ts --handoff packet.json filing.json expected-sha256');
  process.exitCode = 2;
} else {
  try {
    const source = input(args[0], 131072);
    const artifact = input(args[1], 2097152);
    console.log(handoff ? filingHandoff(source, artifact, args[2])
      : JSON.stringify(verifyFiling(source, artifact, args[2])));
  } catch {
    console.error('Verification failed. Check both original UTF-8 files and any supplied SHA-256 digest.');
    process.exitCode = 1;
  }
}
