import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { ToolError } from '../tools.js';
import type { Snapshot } from './store.ts';

export const previewLifetimeMs = 10 * 60 * 1000;

type Stage = 'loaded' | 'previewed' | 'filed' | 'denied';
export type HistoryEntry = {
  event: Stage | 'imported';
  sequence: number;
  at: string;
  hash: string;
  previousHash: string | null;
};

function stage(s: Snapshot): Stage {
  if (s.receipt.applied) return 'filed';
  if (s.receipt.status === 'denied') return 'denied';
  return s.preview ? 'previewed' : 'loaded';
}

// Include the input digest, exact preview and terminal decision at the
// corresponding step. The journal never duplicates the raw source document.
function hashFor(s: Snapshot, entry: Omit<HistoryEntry, 'hash'>, state: Stage, keyHash?: string) {
  const encoded = JSON.stringify([
    'nori-bank-history-v1', s.handle, s.digest, entry.sequence, entry.previousHash,
    entry.at, entry.event, state, state === 'loaded' ? null : s.preview,
    state === 'filed' || state === 'denied' ? s.receipt : null,
    // Preserve the original digest format for cases without an upload key.
    ...(keyHash && entry.sequence === 1 ? [keyHash] : []),
  ]);
  return createHash('sha256').update(encoded).digest('hex');
}

export function append(db: DatabaseSync, s: Snapshot, at: number, previous?: HistoryEntry, imported = false, keyHash?: string) {
  const state = stage(s);
  const entry: Omit<HistoryEntry, 'hash'> = {
    sequence: (previous?.sequence ?? 0) + 1,
    previousHash: previous?.hash ?? null,
    event: imported ? 'imported' : state,
    at: new Date(at).toISOString(),
  };
  const change = db.prepare(`INSERT INTO bank_events
    (handle, sequence, event, state, at, previousHash, hash) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(s.handle, entry.sequence, entry.event, state, entry.at, entry.previousHash, hashFor(s, entry, state, keyHash));
  if (change.changes !== 1) throw new ToolError('Incomplete register history.');
}

function follows(last: Stage | undefined, state: Stage) {
  return last === 'loaded' ? state === 'previewed'
    : last === 'previewed' && (state === 'denied' || state === 'filed');
}

function verifyTime(entry: HistoryEntry, prior: HistoryEntry | undefined, preview: Snapshot['preview']) {
  const at = Date.parse(entry.at);
  if (!Number.isFinite(at) || new Date(at).toISOString() !== entry.at || (prior && at < Date.parse(prior.at))) {
    throw new ToolError('Inconsistent bank event time. Check the register clock and history.');
  }
  // An import dates the migration. Only subsequent events have known times.
  if (entry.event === 'loaded' || entry.event === 'imported') return;
  const deadline = Date.parse(preview?.expiresAt ?? '');
  const issued = deadline - previewLifetimeMs;
  // A late denial cannot authorize a filing, so it has no upper time limit.
  if (!Number.isFinite(deadline) || at < issued ||
      (entry.event === 'previewed' && at !== issued) ||
      (entry.event === 'filed' && at >= deadline)) {
    throw new ToolError('Bank event conflicts with the approval window.');
  }
}

export function verifyHistory(db: DatabaseSync, s: Snapshot): HistoryEntry[] {
  const entries: HistoryEntry[] = [];
  let last: Stage | undefined;
  const keyHash = db.prepare('SELECT keyHash FROM bank_reservations WHERE handle = ?').get(s.handle)?.keyHash;
  if (keyHash !== undefined && typeof keyHash !== 'string') throw new ToolError('Invalid upload binding.');
  const rows = db.prepare('SELECT * FROM bank_events WHERE handle = ? ORDER BY sequence').all(s.handle);
  for (const row of rows) {
    const { state, ...entry } = row as unknown as HistoryEntry & { state: Stage };
    const prior = entries.at(-1);
    const initial = entry.event === 'imported' || (entry.event === 'loaded' && state === 'loaded');
    if ((last ? entry.event !== state || !follows(last, state) : !initial) ||
        entry.sequence !== entries.length + 1 || entry.previousHash !== (prior?.hash ?? null) ||
        entry.hash !== hashFor(s, entry, state, keyHash)) {
      throw new ToolError('Inconsistent bank event chain.');
    }
    verifyTime(entry, prior, s.preview);
    entries.push({
      sequence: entry.sequence, event: entry.event, at: entry.at,
      hash: entry.hash, previousHash: entry.previousHash,
    });
    last = state;
  }
  if (last !== stage(s)) throw new ToolError('Incomplete register history.');
  return entries;
}
