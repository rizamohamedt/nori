import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { byteLimit } from '../src/bank/contract.ts';
import { senderTriage } from '../src/bank/sender-triage.ts';

type Triage = ReturnType<typeof senderTriage>;
type Item = Triage['other'][number] | Triage['unpriced'][number];

function csv(report: Triage) {
  const lines = [
    'input_sha256,partial,priority,rank,sender,transaction,date,flag_pointer,owner,reason,gap_paise,other_paise,sources,next_step',
  ];
  function append(item: Item, rank?: number) {
    const booking = 'paise' in item ? item : null;
    // Give IDs a text prefix so spreadsheets preserve leading zeros and
    // treat a leading hyphen as part of the ID. Never include uploaded prose.
    const fields = [
      'sha256:' + report.inputDigest, report.partial, report.priority, rank ?? '',
      booking ? 'sender:' + booking.senderId : '', 'tx:' + item.transactionId,
      booking?.date ?? '', item.flagPointer ?? '', booking?.personId ? 'person:' + booking.personId : '',
      item.reason, booking && booking.reason !== 'other' ? booking.paise : '',
      booking?.reason === 'other' ? booking.paise : '',
      item.sources.map(s => 'row:' + s.rowId + '@' + s.pointer).join(' '), item.nextStep,
    ];
    lines.push(fields.map(value => '"' + String(value).replaceAll('"', '""') + '"').join(','));
  }
  report.senders.forEach((sender, i) => sender.bookings.forEach(item => append(item, i + 1)));
  for (const item of report.other) append(item);
  for (const item of report.unpriced) append(item);
  return lines.join('\r\n') + '\r\n';
}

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
      process.stdout.write(asCsv ? csv(result) : JSON.stringify(result, null, 2) + '\n');
    } catch {
      console.error('Cannot build sender triage. Check the original UTF-8 packet with bank-lint.');
      process.exitCode = 1;
    }
  }
}
