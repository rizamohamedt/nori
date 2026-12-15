import type { DatabaseSync } from 'node:sqlite';

// File marker 'NORI'. Never claim a populated, unrecognized SQLite file.
const applicationId = 0x4e4f5249;
const version = 3;
const tables = [
  `CREATE TABLE packets (
    handle TEXT PRIMARY KEY, digest TEXT NOT NULL, source TEXT NOT NULL, report TEXT NOT NULL
  ) STRICT`,
  `CREATE TABLE proposals (
    handle TEXT PRIMARY KEY REFERENCES packets, preview TEXT NOT NULL,
    denied INTEGER NOT NULL DEFAULT 0
  ) STRICT`,
  `CREATE TABLE filings (
    handle TEXT PRIMARY KEY REFERENCES proposals, proposal TEXT UNIQUE NOT NULL,
    report TEXT NOT NULL, receipt TEXT NOT NULL
  ) STRICT`,
];

const events = `CREATE TABLE bank_events (
  handle TEXT NOT NULL REFERENCES packets,
  sequence INTEGER NOT NULL CHECK(sequence BETWEEN 1 AND 3),
  event TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('loaded','previewed','denied','filed')),
  at TEXT NOT NULL, previousHash TEXT, hash TEXT NOT NULL,
  PRIMARY KEY (handle, sequence)
) STRICT`;

const reservations = `CREATE TABLE bank_reservations (
  keyHash TEXT PRIMARY KEY CHECK(length(keyHash) = 64 AND keyHash NOT GLOB '*[^a-f0-9]*'),
  handle TEXT UNIQUE NOT NULL REFERENCES packets
) STRICT`;

function checkSchema(db: DatabaseSync, expected: string[]) {
  const entries = db.prepare("SELECT sql FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'").all();
  // Published layouts have fixed declarations. Reject unknown indexes, views
  // and triggers in the register, including partial or renamed tables.
  const normalize = (sql: string) => sql.replace(/\s/g, '');
  const known = new Set(expected.map(normalize));
  if (entries.length !== known.size || entries.some(row => !known.has(normalize(String(row.sql))))) {
    throw new Error('Unknown bank register schema.');
  }
  if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Orphaned bank register rows.');
}

export function checkCurrentSchema(db: DatabaseSync) {
  if (db.prepare('PRAGMA application_id').get()?.application_id !== applicationId ||
      db.prepare('PRAGMA user_version').get()?.user_version !== version) {
    throw new Error('A current bank register is required.');
  }
  checkSchema(db, [...tables, events, reservations]);
}

// Called in a single immediate transaction, including initial schema creation.
export function initialize(db: DatabaseSync, importCase: (handle: string) => void) {
  const marker = db.prepare('PRAGMA application_id').get()?.application_id;
  const current = db.prepare('PRAGMA user_version').get()?.user_version;
  if (marker === applicationId && current === version) {
    checkSchema(db, [...tables, events, reservations]);
    return;
  }
  if (marker === applicationId && current === 2) {
    checkSchema(db, [...tables, events]);
  } else {
    const initial = marker === 0 && current === 0;
    if (!initial && !(marker === applicationId && current === 1)) throw new Error('Unknown bank register version.');
    if (initial && !db.prepare('SELECT name FROM sqlite_schema LIMIT 1').get()) {
      for (const sql of tables) db.exec(sql);
    }
    checkSchema(db, tables);
    db.exec(events);
    // Record one import event at migration time. Legacy stores did not keep
    // original timestamps, so none are inferred.
    for (const { handle } of db.prepare('SELECT handle FROM packets').iterate()) importCase(String(handle));
  }
  db.exec(reservations);
  db.exec('PRAGMA application_id = ' + applicationId);
  db.exec('PRAGMA user_version = ' + version);
}
