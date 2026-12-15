// Differential fuzz: an independent answer key written only from docs/bank-rubric.md,
// compared against the parser, reviewer and store on random packets.
// The oracle deliberately does not import src/bank/engine.ts.
// Usage: node eval/bank-fuzz.ts [cases=3000] [seeds=1,2,3]
import { isDeepStrictEqual as same } from 'node:util';
import { createBankStore } from '../src/bank/store.ts';
import { reviewText } from '../src/bank/tools.ts';

export function parseFuzzArgs(args: string[]) {
  const [casesArg = '3000', seedsArg = '1,2,3'] = args;
  const count = Number(casesArg);
  const parts = seedsArg.split(',');
  const seeds = parts.map(Number);
  if (args.length > 2 || !/^\d+$/.test(casesArg) || count < 1 ||
      !Number.isSafeInteger(count * seeds.length) ||
      parts.some((s, i) => !/^\d+$/.test(s) || seeds[i] > 0xffffffff) ||
      new Set(seeds).size !== seeds.length) return null;
  return { count, seeds };
}

let seed = 0;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];
const chance = (p: number) => rnd() < p;
const day = (d: number) => new Date(Date.UTC(2026, 0, 1) + d * 864e5).toISOString().slice(0, 10);

function generate() {
  const from = 31, to = 58; // 2026-02-01 .. 2026-02-28
  const senders = ['AC1', 'AC2', 'AC3', 'AC4'];
  const persons = ['P1', 'P2', 'P3', 'P4'];
  const credits: any[] = [];
  const nTx = 1 + Math.floor(rnd() * 8);
  let row = 0;
  for (let t = 1; t <= nTx; t++) {
    const base = {
      transactionId: 'T' + t, date: day(chance(0.12) ? pick([25, 30, 59, 62]) : from + Math.floor(rnd() * 28)),
      senderId: pick(senders), recipientId: chance(0.08) ? 'ACX' : 'ACR',
      paise: pick([4000000, 1, 2500050, 9999999999, 123456]),
    };
    const copies = chance(0.2) ? 2 : 1;
    for (let c = 0; c < copies; c++) {
      const copy = { ...base };
      if (c && chance(0.5)) {
        const f = pick(['paise', 'date', 'senderId', 'recipientId']);
        if (f === 'paise') copy.paise = base.paise + 1;
        if (f === 'date') copy.date = day(from + Math.floor(rnd() * 28));
        if (f === 'senderId') copy.senderId = pick(senders);
        if (f === 'recipientId') copy.recipientId = base.recipientId === 'ACR' ? 'ACX' : 'ACR';
      }
      credits.push({ rowId: 'C' + (++row), ...copy, ...(chance(0.6) ? { displayName: pick(['Asha Rao', 'A. Rao', 'Ravi K']) } : {}) });
    }
  }
  const evidence: any[] = [];
  const period = () => {
    if (chance(0.6)) return { from: day(0), to: day(90) };
    const a = Math.floor(rnd() * 80), b = a + Math.floor(rnd() * 40);
    return { from: day(a), to: day(b) };
  };
  let e = 0;
  for (let i = 0; i < 1 + Math.floor(rnd() * 7); i++) {
    const kind = rnd();
    if (kind < 0.45) evidence.push({ rowId: 'O' + (++e), ...period(), type: 'ownership', senderId: pick(senders), personId: pick(persons) });
    else if (kind < 0.85) evidence.push({ rowId: 'R' + (++e), ...period(), type: 'relationship', personId: pick(persons), recipientPersonId: chance(0.85) ? 'P9' : 'P8', role: pick(['parent', 'sibling', 'child', 'spouse', 'other']) });
    else evidence.push({ rowId: 'A' + (++e), ...period(), type: 'assertion', claim: 'Sent by my mother.', ...(chance(0.5) ? { senderId: pick(senders) } : { transactionId: 'T' + (1 + Math.floor(rnd() * nTx)) }) });
  }
  const ids = [...new Set(credits.map(c => c.transactionId))];
  const flaggedIds = [...new Set([...ids.filter(() => chance(0.6)), ...(chance(0.2) ? ['T99'] : [])])];
  if (!flaggedIds.length) flaggedIds.push(ids[0]);
  return {
    caseId: 'FZ' + Math.floor(rnd() * 1e6), recipientId: 'ACR', recipientPersonId: 'P9',
    from: day(from), to: day(to), alertReason: 'Repeated inbound transfers above usual pattern.',
    flaggedIds, credits, evidence,
  };
}

// ---- Answer key from docs/bank-rubric.md "Calculate the answer by hand" ----
function oracle(p: any) {
  const inP = (r: any, d: string) => r.from <= d && d <= r.to;
  const missingFlags = p.flaggedIds.filter((id: string) => !p.credits.some((c: any) => c.transactionId === id)).sort();
  const exclusions: string[] = [];
  const kept = p.credits.filter((c: any) => {
    if (c.recipientId !== p.recipientId) { exclusions.push(c.rowId + ':wrong_recipient'); return false; }
    if (!inP(p, c.date)) { exclusions.push(c.rowId + ':outside_period'); return false; }
    return true;
  });
  const groups = new Map<string, any[]>();
  for (const c of kept) groups.set(c.transactionId, [...(groups.get(c.transactionId) ?? []), c]);
  let partial = false;
  const verdicts: Record<string, string> = {};
  let ledger = 0, family = 0;
  const held: Record<string, number> = {};
  for (const [tx, g] of groups) {
    const keys = new Set(g.map(c => c.senderId + '|' + c.date + '|' + c.paise));
    if (keys.size > 1) { partial = true; g.forEach(c => exclusions.push(c.rowId + ':conflicting_duplicate')); continue; }
    const c = g[0];
    ledger += c.paise;
    const owners = new Set(p.evidence.filter((e: any) => e.type === 'ownership' && e.senderId === c.senderId && inP(e, c.date)).map((e: any) => e.personId));
    let v: string;
    if (owners.size === 0) v = 'missing_owner';
    else if (owners.size > 1) v = 'owner_conflict';
    else {
      const person = [...owners][0];
      const roles = new Set(p.evidence.filter((e: any) => e.type === 'relationship' && e.personId === person && e.recipientPersonId === p.recipientPersonId && inP(e, c.date)).map((e: any) => e.role));
      if (roles.size === 0) v = 'missing_relationship';
      else if (roles.size > 1) v = 'relationship_conflict';
      else v = [...roles][0] === 'other' ? 'other' : 'family';
    }
    verdicts[tx] = v;
    held[v] = (held[v] ?? 0) + 1;
    if (v === 'family') family += c.paise;
  }
  const order: [string, boolean][] = [
    ['conflicting_duplicate', partial], ['missing_flag', missingFlags.length > 0],
    ['owner_conflict', !!held.owner_conflict], ['relationship_conflict', !!held.relationship_conflict],
    ['missing_owner', !!held.missing_owner], ['missing_relationship', !!held.missing_relationship],
    ['other', !!held.other], ['scope', exclusions.some(x => !x.endsWith('conflicting_duplicate'))],
  ];
  const actions = order.filter(([, on]) => on).map(([id]) => id);
  return { ledger, family, unattributed: ledger - family, partial, verdicts, missingFlags,
    exclusions: exclusions.sort(), firstAction: actions[0] ?? 'review' };
}

type Totals = Pick<ReturnType<typeof oracle>, 'ledger' | 'partial' | 'family' | 'unattributed'>;

// The ledger often equals one of the subtotals. Check the labelled lines so
// that a correct subtotal cannot mask a wrong or missing counted amount.
export function matchesTotals(text: string, want: Totals) {
  const [counted, attribution] = text.split('\n', 2);
  const label = want.partial ? 'Counted (partial)' : 'Counted';
  return counted.startsWith(label + ' ' + want.ledger + ' paise [') &&
    !!attribution?.startsWith('Documented family ' + want.family + ' paise. Without that link ' + want.unattributed + ' paise [');
}

function runSeed(n: number, initial: number) {
  seed = initial;
  let fail = 0;
  const t0 = performance.now();
  for (let i = 0; i < n; i++) {
    const packet = generate();
    const want = oracle(packet);
    const store = createBankStore(':memory:');
    try {
      const handle = store.load(JSON.stringify(packet, null, 2));
      const { report } = store.view(handle);
      const preview = store.preview(handle, report.actions[0].id);
      const text = reviewText(store.view(handle));
      const got = {
        ledger: report.ledgerPaise, family: report.familyPaise, unattributed: report.unattributedPaise, partial: report.partial,
        verdicts: Object.fromEntries(report.transfers.map(t => [t.transactionId, t.verdict])),
        missingFlags: report.missingFlags,
        exclusions: report.exclusions.flatMap(x => x.creditIds.map(id => id + ':' + x.reason)).sort(),
        firstAction: report.actions[0].id,
      };
      const textOk = matchesTotals(text, want);
      const previewOk = preview.action.id === want.firstAction &&
        preview.status === (want.firstAction === 'review' ? 'documented' : 'unresolved');
      if (!same(got, want) || !textOk || !previewOk) {
        if (fail++ < 3) console.log('MISMATCH case', i, JSON.stringify({ packet, want, got, textOk, previewOk }, null, 1));
      }
    } finally {
      store.close();
    }
  }
  const ms = performance.now() - t0;
  console.log(`fuzz seed ${initial} · cases ${n} · mismatches ${fail} · ${(ms / n).toFixed(2)} ms/case incl. parse, review, SQLite preview`);
  return fail;
}

if (import.meta.main) {
  const args = parseFuzzArgs(process.argv.slice(2));
  if (!args) {
    console.error('Expected a positive integer case count and comma-separated distinct unsigned 32-bit seeds.');
    process.exitCode = 2;
  } else {
    let failed = 0;
    for (const initial of args.seeds) failed += runSeed(args.count, initial);
    process.exitCode = failed ? 1 : 0;
  }
}
