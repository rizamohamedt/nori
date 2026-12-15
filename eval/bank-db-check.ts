import { createHash } from 'node:crypto';
import { statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { checkCurrentSchema } from '../src/bank/db-schema.ts';
import { verifiedCase } from '../src/bank/store.ts';

// Read one committed view of an existing file. No server, migrations, session
// credentials, model calls or writing connection are needed.
type CaseReader = (record: ReturnType<typeof verifiedCase>) => void;
export function checkRegister(path: string, anchor?: string, visit?: CaseReader) {
  if (!statSync(path).isFile()) throw new Error('Expected a register file.');
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    db.exec('PRAGMA query_only = ON; PRAGMA trusted_schema = OFF; BEGIN');
    checkCurrentSchema(db);
    const result = db.prepare('PRAGMA integrity_check').all();
    if (result.length !== 1 || result[0].integrity_check !== 'ok') throw new Error('SQLite integrity check failed.');
    const counts = { cases: 0, events: 0, loaded: 0, pending: 0, denied: 0, documented: 0, unresolved: 0 };
    // Each fixed-length chain head already commits to one unique case.
    // Stable ordering makes this independent of page layout and row IDs.
    const hash = createHash('sha256').update('nori-register-v1\n');
    for (const { handle } of db.prepare('SELECT handle FROM packets ORDER BY handle').iterate()) {
      const { snapshot, entries } = verifiedCase(db, String(handle));
      hash.update(entries.at(-1)!.hash);
      counts.cases++;
      counts.events += entries.length;
      counts[snapshot.preview ? snapshot.receipt.status : 'loaded']++;
      visit?.({ snapshot, entries });
    }
    const fingerprint = hash.digest('hex');
    if (anchor !== undefined && fingerprint !== anchor) throw new Error('Register fingerprint mismatch.');
    db.exec('COMMIT');
    return { counts, fingerprint };
  } finally {
    db.close();
  }
}

if (import.meta.main) {
  const [path, option, anchor, ...rest] = process.argv.slice(2);
  if (!path || rest.length || (option === '--expect'
    ? !anchor || !/^[0-9a-f]{64}$/.test(anchor)
    : option !== undefined && (option !== '--fingerprint' || anchor !== undefined))) {
    process.stderr.write('Usage: node eval/bank-db-check.ts <register.sqlite> [--fingerprint | --expect <sha256>]\n');
    process.exitCode = 2;
  } else {
    try {
      const { counts, fingerprint } = checkRegister(path, anchor);
      console.log(JSON.stringify({ ok: true, ...counts, ...(option === '--fingerprint' && { fingerprint }) }));
    } catch {
      // Filenames, case data and database errors must stay out of logs.
      console.log(JSON.stringify({ ok: false }));
      process.exitCode = 1;
    }
  }
}
