import type { Report } from '../src/bank/types.ts';
import { checkRegister } from './bank-db-check.ts';

function subtotal() {
  return { cases: 0, partialCases: 0, ledgerPaise: 0n, familyPaise: 0n, unattributedPaise: 0n };
}

type Totals = ReturnType<typeof subtotal>;
function add(t: Totals, r: Report) {
  t.cases++;
  if (r.partial) t.partialCases++;
  t.ledgerPaise += BigInt(r.ledgerPaise);
  t.familyPaise += BigInt(r.familyPaise);
  t.unattributedPaise += BigInt(r.unattributedPaise);
}

function format(t: Totals) {
  if (t.ledgerPaise !== t.familyPaise + t.unattributedPaise) throw new Error('Subtotal does not balance.');
  return {
    cases: t.cases, partialCases: t.partialCases, ledgerPaise: String(t.ledgerPaise),
    familyPaise: String(t.familyPaise), unattributedPaise: String(t.unattributedPaise),
  };
}

// Verify a second accounting identity using the individual counted credits.
// This independent sum excludes withheld amounts and unlocated flags.
function reconcile(parts: Totals[], cases: number, credits: bigint) {
  const count = parts.reduce((n, t) => n + t.cases, 0);
  const paise = parts.reduce((n, t) => n + t.ledgerPaise, 0n);
  if (count !== cases || paise !== credits) throw new Error('Totals do not reconcile.');
}

// This indexes byte-identical packet digests only. Neither the supplied case
// ID, sender ID, recipient ID nor display name is a cross-case identity.
function digestCounter() {
  const groups = new Map<string, { submissions: number; filings: number; denied: boolean }>();
  return {
    count(digest: string, filed: boolean, denied: boolean) {
      const totals = groups.get(digest) ?? { submissions: 0, filings: 0, denied: false };
      totals.submissions++;
      if (filed) totals.filings++;
      totals.denied ||= denied;
      groups.set(digest, totals);
    },
    summary() {
      const counts = { distinctInputs: groups.size, repeatedGroups: 0, additionalSubmissions: 0,
        groupsWithMultipleFilings: 0, groupsWithFilingsAndDenials: 0 };
      for (const { submissions, filings, denied } of groups.values()) {
        if (submissions > 1) counts.repeatedGroups++;
        counts.additionalSubmissions += submissions - 1;
        if (filings > 1) counts.groupsWithMultipleFilings++;
        if (filings && denied) counts.groupsWithFilingsAndDenials++;
      }
      return counts;
    },
  };
}

export function registerReport(path: string, asOf = Date.now()) {
  const byStatus = {
    loaded: subtotal(), pending: subtotal(), expired: subtotal(), denied: subtotal(),
    documented: subtotal(), unresolved: subtotal(),
  };
  const inputs = digestCounter();
  const filed = subtotal();
  const unfiled = subtotal();
  let countedPaise = 0n;
  let leastRemainingMs: number | null = null;
  let mostOverdueMs: number | null = null;
  let imported = 0;
  const evidence = {
    countedTransfers: 0, coalescedCopies: 0, excludedScopeRows: 0,
    withheldGroups: 0, withheldRows: 0, missingFlags: 0, creditRows: 0,
  };
  const { counts } = checkRegister(path, undefined, ({ snapshot, entries }) => {
    if (entries.some(e => Date.parse(e.at) > asOf)) throw new Error('Clock precedes the current register.');
    const { preview, receipt, report } = snapshot;
    const status = !preview ? 'loaded' : receipt.status === 'pending' && Date.parse(preview.expiresAt) <= asOf
      ? 'expired' : receipt.status;
    if (entries[0].event === 'imported') imported++;
    if (preview && receipt.status === 'pending') {
      const remaining = Date.parse(preview.expiresAt) - asOf;
      if (remaining > 0) leastRemainingMs = Math.min(leastRemainingMs ?? remaining, remaining);
      else mostOverdueMs = Math.max(mostOverdueMs ?? -remaining, -remaining) || 0;
    }
    inputs.count(snapshot.digest, receipt.applied, receipt.status === 'denied');
    add(byStatus[status], report);
    add(receipt.applied ? filed : unfiled, report);
    evidence.creditRows += snapshot.packet.credits.length;
    evidence.missingFlags += report.missingFlags.length;
    for (const t of report.transfers) {
      countedPaise += BigInt(t.paise);
      evidence.countedTransfers++;
      evidence.coalescedCopies += t.creditIds.length - 1;
    }
    for (const excluded of report.exclusions) {
      if (excluded.reason === 'conflicting_duplicate') {
        evidence.withheldGroups++;
        evidence.withheldRows += excluded.creditIds.length;
      } else evidence.excludedScopeRows += excluded.creditIds.length;
    }
  });
  if (evidence.creditRows !== evidence.countedTransfers + evidence.coalescedCopies +
      evidence.excludedScopeRows + evidence.withheldRows) throw new Error('Credit rows do not reconcile.');
  reconcile([filed, unfiled], counts.cases, countedPaise);
  reconcile(Object.values(byStatus), counts.cases, countedPaise);
  return {
    asOf: new Date(asOf).toISOString(), currency: 'INR', unit: 'paise',
    scope: 'Workload across submitted packets. Amounts can overlap and cannot establish distinct funds.',
    cases: counts.cases, exactPacketBytes: inputs.summary(),
    filed: format(filed), unfiled: format(unfiled),
    evidence: {
      ...evidence, fundsOrigin: 'unverified', alertDisposition: 'open',
      limit: 'Amounts exclude conflicting groups. An absent flag has no known amount.',
    },
    recovery: {
      readExistingReceipt: filed.cases,
      inspectOriginalSession: byStatus.pending.cases,
      checkLaunchBeforeRetry: byStatus.loaded.cases,
      expiredNoApproval: byStatus.expired.cases,
      finalDenials: byStatus.denied.cases,
      importedCases: imported,
      nextExpiryInMs: leastRemainingMs,
      longestExpiredByMs: mostOverdueMs,
      limit: 'Register states only. Confirm live session availability and decisions in TrueForge.',
    },
    byStatus: Object.fromEntries(Object.entries(byStatus).map(([name, t]) => [name, format(t)])),
  };
}

function utc(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value)) return NaN;
  const date = Date.parse(value);
  return Number.isFinite(date) && new Date(date).toISOString() === value.replace(/(\d\d:\d\d:\d\d)Z$/, '$1.000Z')
    ? date : NaN;
}

if (import.meta.main) {
  const [path, flag, value, ...rest] = process.argv.slice(2);
  const asOf = flag === undefined ? Date.now() : utc(value);
  if (!path || rest.length || (flag !== undefined && flag !== '--as-of') || !Number.isFinite(asOf)) {
    process.stderr.write('Usage: node eval/bank-register.ts <register.sqlite> [--as-of <UTC timestamp>]\n');
    process.exitCode = 2;
  } else {
    try {
      console.log(JSON.stringify({ ok: true, ...registerReport(path, asOf) }));
    } catch {
      console.log(JSON.stringify({ ok: false }));
      process.exitCode = 1;
    }
  }
}
