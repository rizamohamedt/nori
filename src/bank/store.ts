import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { ToolError } from '../tools.js';
import { parsePacket } from './parse.ts';
import { append, previewLifetimeMs, verifyHistory } from './db-history.ts';
import { initialize } from './db-schema.ts';
import { assertionFirstReport, review } from './engine.ts';
import { reconcile } from './reconcile.ts';
import type { Packet, Report, Action } from './types.ts';

type Preview = {
  proposalId: string; status: 'documented' | 'unresolved'; digest: string;
  reportDigest: string; action: Action; expiresAt: string;
};
type Receipt = {
  applied: false; status: 'pending' | 'denied';
  proposalId?: never; receiptId?: never; reportId?: never;
} | {
  applied: true; status: Preview['status']; proposalId: string; reportId: string;
  receiptId: string; digest: string; reportDigest: string;
};
export type Snapshot = {
  handle: string; digest: string; packet: Packet; report: Report;
  preview: Preview | null; receipt: Receipt;
};

export const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const content = (s: Snapshot, action: Action, status: Preview['status']) => JSON.stringify({
  digest: s.digest, caseId: s.packet.caseId, status, report: s.report, action,
  fundsOrigin: 'unverified', alertDisposition: 'open',
});

function expectOne(result: { changes: number | bigint }) {
  if (result.changes !== 1) throw new ToolError('Bank register change unconfirmed.');
}

function readObject(value: unknown): Record<string, unknown> {
  try {
    const data = JSON.parse(String(value));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {
    // The parser's error string can contain input text.
  }
  throw new ToolError('Unreadable bank record. No decision confirmed.');
}

function clock(now: () => number) {
  const value = now();
  if (!Number.isSafeInteger(value) || !Number.isFinite(new Date(value + previewLifetimeMs).valueOf())) {
    throw new ToolError('Register clock unavailable.');
  }
  return value;
}

function checkedId(id: unknown): string {
  if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) {
    throw new ToolError('Invalid record identifier.');
  }
  return id;
}

function proposalFor(s: Snapshot, action: Action, proposalId: string, expiresAt: string): Preview {
  const status = action.id === 'review' ? 'documented' : 'unresolved';
  return { proposalId, digest: s.digest, action, status, reportDigest: sha(content(s, action, status)), expiresAt };
}

function checkedPreview(s: Snapshot, stored: unknown): Preview {
  const { proposalId, expiresAt, action } = readObject(stored);
  if (typeof expiresAt !== 'string' || !Number.isFinite(Date.parse(expiresAt)) ||
      new Date(expiresAt).toISOString() !== expiresAt) {
    throw new ToolError('Invalid proposal expiry.');
  }
  const choice = s.report.actions.find(a => a.id === (action as Action | null)?.id);
  if (!choice) throw new ToolError('Unsupported stored action.');
  const expected = proposalFor(s, choice, checkedId(proposalId), expiresAt);
  if (JSON.stringify(expected) !== stored) throw new ToolError('Preview no longer matches the packet.');
  return expected;
}

function receiptFor(p: Preview, receiptId: string, reportId: string): Receipt {
  return {
    applied: true, proposalId: p.proposalId, digest: p.digest, reportDigest: p.reportDigest,
    status: p.status, receiptId, reportId,
  };
}

function snapshot(db: DatabaseSync, handle: string): Snapshot {
  const row = db.prepare(`SELECT p.*, q.preview, q.denied, f.proposal, f.receipt, f.report AS filed
    FROM packets p LEFT JOIN proposals q USING(handle)
    LEFT JOIN filings f USING(handle) WHERE handle = ?`).get(handle);
  if (!row) throw new ToolError('Unknown bank case.');
  checkedId(handle);
  if (sha(String(row.source)) !== row.digest) throw new ToolError('Case digest mismatch.');
  // Rebuild from the validated original rather than trusting stored totals
  // or recommendations when the reviewer next opens an unfiled case.
  let packet: Packet;
  try {
    packet = parsePacket(String(row.source));
  } catch {
    throw new ToolError('Stored packet is invalid.');
  }
  // Keep the validated input intact for independent checks even if a
  // reviewer accidentally changes a row while computing its report.
  let report = review(structuredClone(packet));
  if (JSON.stringify(report) !== row.report) {
    report = assertionFirstReport(report);
    if (JSON.stringify(report) !== row.report) throw new ToolError('Report does not match the input evidence.');
  }
  if (row.preview !== null && row.denied !== 0 && row.denied !== 1) {
    throw new ToolError('Invalid proposal decision.');
  }
  const snapshot: Snapshot = {
    handle, digest: String(row.digest), packet, report, preview: null,
    receipt: { applied: false, status: row.denied ? 'denied' : 'pending' },
  };
  if (row.preview !== null) snapshot.preview = checkedPreview(snapshot, row.preview);
  const p = snapshot.preview;
  if (p?.proposalId === handle) throw new ToolError('Ambiguous bank record identifiers.');
  if (row.receipt !== null) {
    if (!p || row.denied !== 0 || row.proposal !== p.proposalId || sha(String(row.filed)) !== p.reportDigest) {
      throw new ToolError('Filing unconfirmed. Check stored report and receipt.');
    }
    const { receiptId, reportId } = readObject(row.receipt);
    if (new Set([handle, p.proposalId, receiptId, reportId]).size !== 4) {
      throw new ToolError('Ambiguous bank record identifiers.');
    }
    snapshot.receipt = receiptFor(p, checkedId(receiptId), checkedId(reportId));
    if (JSON.stringify(snapshot.receipt) !== row.receipt) {
      throw new ToolError('Receipt differs from the proposed filing.');
    }
  }
  return snapshot;
}

// Take one consistent SQLite snapshot across both the register and its
// history. Writers already hold the immediate transaction.
export function verifiedCase(db: DatabaseSync, handle: string) {
  if (!db.isTransaction) throw new Error('Use a read transaction to check the complete record.');
  const current = snapshot(db, handle);
  return { snapshot: current, entries: verifyHistory(db, current) };
}

// Snapshots and proposals are private staging data. Only the filings table
// represents a consequential change to the mock register.
export function createBankStore(path = ':memory:', now = Date.now) {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000; PRAGMA synchronous = FULL;');
    atomic(() => initialize(db, handle => {
      append(db, snapshot(db, handle), clock(now), undefined, true);
    }));
  } catch (error) {
    db.close();
    throw error;
  }

  function atomic<T>(fn: () => T, readOnly = false): T {
    db.exec(readOnly ? 'BEGIN' : 'BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      // SQLite can end a transaction itself on I/O failure or RAISE(ROLLBACK).
      if (db.isTransaction) db.exec('ROLLBACK');
      throw e;
    }
  }

  function insert(source: string, keyHash?: string) {
    const packet = parsePacket(source);
    const report = review(packet);
    const digest = sha(source);
    const handle = randomUUID();
    expectOne(db.prepare('INSERT INTO packets VALUES (?, ?, ?, ?)')
      .run(handle, digest, source, JSON.stringify(report)));
    if (keyHash) {
      expectOne(db.prepare('INSERT INTO bank_reservations VALUES (?, ?)').run(keyHash, handle));
    }
    const loaded: Snapshot = {
      handle, digest, packet, report,
      preview: null, receipt: { applied: false, status: 'pending' },
    };
    append(db, loaded, clock(now), undefined, false, keyHash);
    verifiedCase(db, handle);
    return handle;
  }

  function reserve(source: string, keyHash: string) {
    if (typeof keyHash !== 'string' || !/^[a-f0-9]{64}$/.test(keyHash)) {
      throw new ToolError('Expected a SHA-256 upload key digest.');
    }
    return atomic(() => {
      const match = db.prepare(`SELECT r.handle, p.source FROM bank_reservations r
        LEFT JOIN packets p USING(handle) WHERE keyHash = ?`).get(keyHash);
      if (!match) return { handle: insert(source, keyHash), created: true };
      const handle = String(match.handle);
      verifiedCase(db, handle);
      if (source !== match.source) {
        throw Object.assign(new ToolError('Upload key already bound to different input.'), {
          code: 'IDEMPOTENCY_CONFLICT',
        });
      }
      return { handle, created: false };
    });
  }

  function inspect(handle: string) {
    return atomic(() => verifiedCase(db, handle), true);
  }

  function preview(handle: string, actionId: string): Preview {
    return atomic(() => {
      const { snapshot: s, entries } = verifiedCase(db, handle);
      const action = s.report.actions.find(a => a.id === actionId);
      if (!action) throw new ToolError('Select a follow-up returned by inspect_evidence.');
      if (s.receipt.status === 'pending') reconcile(s.packet, s.report);
      if (s.preview) {
        if (s.preview.action.id !== actionId) throw new ToolError('A different follow-up is already bound.');
        return s.preview;
      }
      const at = clock(now);
      const proposal = proposalFor(s, action, randomUUID(), new Date(at + previewLifetimeMs).toISOString());
      expectOne(db.prepare('INSERT INTO proposals (handle, preview) VALUES (?, ?)').run(handle, JSON.stringify(proposal)));
      append(db, { ...s, preview: proposal }, at, entries.at(-1));
      const stored = verifiedCase(db, handle).snapshot.preview;
      if (!stored) throw new ToolError('Preview unconfirmed.');
      return stored;
    });
  }

  function decide(handle: string, proposalId: string, approve: boolean): Receipt {
    return atomic(() => {
      const { snapshot: s, entries } = verifiedCase(db, handle);
      const p = s.preview;
      if (!p || p.proposalId !== proposalId) throw new ToolError('Proposal does not belong to this case.');
      if (s.receipt.status !== 'pending') {
        if (approve !== s.receipt.applied) throw new ToolError('Decision is final.');
        return s.receipt;
      }
      if (approve) reconcile(s.packet, s.report);
      const at = clock(now);
      let receipt: Receipt;
      if (!approve) {
        receipt = { applied: false, status: 'denied' };
        expectOne(db.prepare('UPDATE proposals SET denied = 1 WHERE handle = ? AND denied = 0').run(handle));
      } else {
        const deadline = Date.parse(p.expiresAt);
        if (at < deadline - previewLifetimeMs) throw new ToolError('Register clock precedes the preview.');
        if (at >= deadline) throw new ToolError('Preview expired. No report filed.');
        receipt = receiptFor(p, randomUUID(), randomUUID());
        expectOne(db.prepare('INSERT INTO filings VALUES (?, ?, ?, ?)').run(
          handle, proposalId, content(s, p.action, p.status), JSON.stringify(receipt)));
      }
      // Bind the event to the intended outcome. Re-read after both writes
      // so any substitution aborts the transaction before the caller sees it.
      append(db, { ...s, receipt }, at, entries.at(-1));
      return verifiedCase(db, handle).snapshot.receipt;
    });
  }

  return {
    load: (source: string) => atomic(() => insert(source)),
    reserve, preview, inspect,
    view: (handle: string) => inspect(handle).snapshot,
    history: (handle: string) => inspect(handle).entries,
    submit: (handle: string, proposalId: string) => decide(handle, proposalId, true),
    deny: (handle: string, proposalId: string) => decide(handle, proposalId, false),
    close: () => db.close(),
  };
}
export type BankStore = ReturnType<typeof createBankStore>;
