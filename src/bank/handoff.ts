import { replayFiling } from './verify.ts';
import type { Credit, Issue, Verdict } from './types.ts';

const findings: Record<Verdict, string> = {
  family: 'Documented family', other: 'Other relationship',
  missing_owner: 'Owner missing', owner_conflict: 'Ownership conflict',
  missing_relationship: 'Relationship missing', relationship_conflict: 'Relationship conflict',
};
const excluded: Record<Issue['reason'], string> = {
  wrong_recipient: 'Different recipient', outside_period: 'Outside review period',
  conflicting_duplicate: 'Conflicting copies withheld',
};
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
const money = (paise: number) => inr.format(paise / 100);
const text = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

// Compare only rows withheld together by the reviewer. Other copies of the
// same transaction may be outside scope. Never select a winning value.
function differences(rows: Credit[]) {
  const labels = { senderId: 'Sender', date: 'Booking date', paise: 'Amount' };
  return (['senderId', 'date', 'paise'] as const).flatMap(field => {
    const values = Map.groupBy(rows, row => row[field]);
    if (values.size < 2) return [];
    const sides = [...values].map(([value, copies]) =>
      text(copies.map(c => c.rowId).join(', ') + ' = ' + (typeof value === 'number' ? money(value) : value)));
    return `<small>${labels[field]} · ${sides.join(' vs ')}</small>`;
  }).join('');
}

/** Static, local reading copy. Render only after the complete export matches. */
export function filingHandoff(source: string, artifact: string, expectedHash: string) {
  const { summary, packet, content, receipt } = replayFiling(source, artifact, expectedHash);
  if (!summary.anchored) throw new Error('Expected an independent export digest.');
  const { report, action } = content;
  const credits = new Map(packet.credits.map(row => [row.rowId, row]));
  const pointers = new Map<string, string>();
  for (const key of ['credits', 'evidence'] as const) {
    packet[key].forEach((row, index) => pointers.set(row.rowId, `/${key}/${index}`));
  }
  const cite = (ids: string[]) => ids.map(id => text(pointers.has(id) ? id + ' ' + pointers.get(id) : id)).join(', ');
  const flagIndexes = new Map(packet.flaggedIds.map((id, index) => [id, index]));
  const transfer = (id: string) => {
    const index = flagIndexes.get(id);
    return text(id) + (index === undefined ? ' · Unflagged' : ` · Flagged<small>/flaggedIds/${index}</small>`);
  };
  const followUp = (item: typeof action) => `<p>${text(item.text)}<small>${cite(item.sources)}</small></p>`;
  const others = report.actions.filter(item => item.id !== action.id);
  const exceptions = report.exclusions.map(issue => {
    const rows = issue.creditIds.map(id => credits.get(id)!);
    return `<p><b>${excluded[issue.reason]}</b> · ${transfer(issue.transactionId)}
      <small>${cite(issue.creditIds)}</small>${issue.reason === 'conflicting_duplicate' ? differences(rows) : ''}</p>`;
  });
  for (const id of report.missingFlags) {
    exceptions.push(`<p><b>Missing credit</b> · ${transfer(id)}</p>`);
  }
  const bookings = report.transfers.map(t => `<tr>
    <th scope="row">${transfer(t.transactionId)}<small>${t.date} · ${text(t.senderId)}</small></th>
    <td>${money(t.paise)}<small>${cite(t.creditIds)}</small></td>
    <td>${findings[t.verdict]}${t.role && t.verdict === 'family' ? ' · ' + text(t.role) : ''}
      ${t.ownerIds.length ? `<small>Ownership · ${cite(t.ownerIds)}</small>` : ''}
      ${t.relationshipIds.length ? `<small>Relationship · ${cite(t.relationshipIds)}</small>` : ''}
      ${t.assertionIds.length ? `<small>Assertion only · ${cite(t.assertionIds)}</small>` : ''}</td>
  </tr>`);
  return `<!doctype html>
<html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Nori · ${text(content.caseId)} · Analyst handoff</title>
<style>
  body{margin:2rem auto;padding:0 5%;max-width:56rem;color:#143735;font:15px/1.45 system-ui,sans-serif;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
  header,footer{border-top:2px solid #126046;padding-top:.8em}
  header b{color:#126046;letter-spacing:.08em;text-transform:uppercase;font-size:.82em}
  h1{font:normal 2.2em Georgia,serif;margin:.3em 0}
  h2{font-size:1.14em;margin:1.35em 0 .45em;break-after:avoid}
  p{margin:.45em 0}small{display:block;font-size:.86em;color:#526865;font-weight:400}
  dl{display:flex;flex-wrap:wrap;gap:1em;border-block:1px solid #afc5b9;padding:1em 0}
  dl div{flex:1 1 12em}dd{font-size:1.33em;font-weight:600;margin:0}
  strong{color:#854313}table{width:100%;text-align:left;border-collapse:collapse;table-layout:fixed}
  th,td{padding:.55em .5em .55em 0;border-bottom:1px solid #d7e0db;vertical-align:top}
  th:first-child{width:24%}footer{margin-top:2em;font-size:.86em}p,tr,footer{break-inside:avoid}
  @media screen and (max-width:32rem){body{font-size:14px}th:first-child{width:31%}}
  @media print{body{margin:0;padding:0;font-size:10pt}}
</style>
<body>
<header><b>Nori · Analyst handoff · Synthetic ${summary.mode} filing</b>
<h1>${text(content.caseId)} · ${summary.status}</h1>
<p>${packet.from} to ${packet.to} · Alert remains open. Origin of funds unverified.</p></header>
${report.partial ? '<p><strong>Partial ledger. Conflicting copies have no assigned amount.</strong></p>' : ''}
<dl><div><dt>Counted</dt><dd>${money(report.ledgerPaise)}</dd></div>
<div><dt>Documented family</dt><dd>${money(report.familyPaise)}</dd></div>
<div><dt>Without that link</dt><dd>${money(report.unattributedPaise)}</dd></div></dl>
<h2>Filed follow-up</h2>${followUp(action)}
${others.length ? '<h2>Other recommendations</h2>' + others.map(followUp).join('') : ''}
${exceptions.length ? '<h2>Outside the totals</h2>' + exceptions.join('') : ''}
<h2>Counted transfers</h2>
${bookings.length ? `<table><thead><tr><th>Transfer</th><th>Amount and rows</th><th>Finding and evidence</th></tr></thead>
<tbody>${bookings.join('')}</tbody></table>` : '<p>No transfers counted.</p>'}
${report.unusedEvidenceIds.length ? `<p>Unused evidence<small>${cite(report.unusedEvidenceIds)}</small></p>` : ''}
<footer>Receipt <code>${receipt.receiptId}</code>
<p>Export SHA-256 <code>${summary.exportDigest}</code></p>
The supplied digest matched the JSON export. Retain the original files and approval trace for verification.</footer>
</body></html>`;
}
