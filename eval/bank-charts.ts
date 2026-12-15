// Draw the benchmark charts in docs/benchmarks from docs/benchmarks/results/*.json.
// Static SVG for the repository page: light surface, text in text inks, thin marks.
// Usage: node eval/bank-charts.ts
import { readFileSync, writeFileSync } from 'node:fs';

const dir = new URL('../docs/benchmarks/', import.meta.url);
const load = (name: string) => JSON.parse(readFileSync(new URL('results/' + name, dir), 'utf8'));
const C = { surface: '#ffffff', text: '#191919', muted: '#666666', grid: '#e6e6e6', axis: '#bdbdbd',
  s1: '#257de0', s2: '#f47230', s3: '#00b894' };
const W = 760;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const text = (x: number, y: number, s: string, o: { size?: number; fill?: string; anchor?: string; weight?: number } = {}) =>
  `<text x="${x}" y="${y}" font-size="${o.size ?? 12}" fill="${o.fill ?? C.text}" text-anchor="${o.anchor ?? 'start'}"${o.weight ? ` font-weight="${o.weight}"` : ''}>${esc(s)}</text>`;
// Horizontal bar anchored at x0 with a 4px rounded data end.
const hbar = (x0: number, y: number, w: number, h: number, fill: string) => {
  if (w <= 0) return '';
  const r = Math.min(4, w, h / 2);
  return `<path d="M${x0},${y}H${x0 + w - r}Q${x0 + w},${y} ${x0 + w},${y + r}V${y + h - r}Q${x0 + w},${y + h} ${x0 + w - r},${y + h}H${x0}Z" fill="${fill}"/>`;
};
const svg = (h: number, title: string, subtitle: string, body: string, desc: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${h}" viewBox="0 0 ${W} ${h}" font-family="system-ui, -apple-system, 'Segoe UI', sans-serif" role="img" aria-labelledby="t d">
<title id="t">${esc(title)}</title><desc id="d">${esc(desc)}</desc>
<rect width="${W}" height="${h}" fill="${C.surface}"/>
${text(24, 30, title, { size: 16, weight: 600 })}
${text(24, 50, subtitle, { fill: C.muted })}
${body}
</svg>
`;
const legend = (x: number, y: number, items: [string, string][]) => {
  let out = '', at = x;
  for (const [label, color] of items) {
    out += `<rect x="${at}" y="${y - 9}" width="10" height="10" rx="2" fill="${color}"/>` + text(at + 15, y, label, { fill: C.muted });
    at += 30 + label.length * 6.6;
  }
  return out;
};
const xAxis = (x0: number, x1: number, y: number, top: number, max: number, ticks: number[], fmt = String) =>
  ticks.map(t => {
    const x = x0 + (x1 - x0) * t / max;
    return `<line x1="${x}" y1="${top}" x2="${x}" y2="${y}" stroke="${C.grid}"/>` + text(x, y + 16, fmt(t), { size: 11, fill: C.muted, anchor: 'middle' });
  }).join('');

// 1. Context benchmark: exact family subtotal by information available.
{
  const ctx = load('offline.json').context as { condition: string; split: string; family: number; total: number }[];
  const rows: [string, string][] = [['alert-only', 'Flagged credits only'], ['ledger-only', 'Full ledger, no evidence'], ['full-evidence', 'Ledger + dated evidence (Nori)']];
  const x0 = 230, x1 = W - 60, top = 92, band = 54, bh = 16;
  let body = legend(x0, 76, [['Development split', C.s1], ['Challenge split', C.s2]]);
  body += xAxis(x0, x1, top + rows.length * band, top, 60, [0, 15, 30, 45, 60]);
  rows.forEach(([key, label], i) => {
    const y = top + i * band + 8;
    body += text(x0 - 12, y + bh + 6, label, { anchor: 'end' });
    ['development', 'challenge'].forEach((split, j) => {
      const r = ctx.find(c => c.condition === key && c.split === split)!;
      const w = (x1 - x0) * r.family / r.total, yy = y + j * (bh + 2);
      body += hbar(x0, yy, w, bh, j ? C.s2 : C.s1) + text(x0 + w + 6, yy + 12, `${r.family}/${r.total}`, { size: 11 });
    });
  });
  body += text(x0, top + rows.length * band + 34, 'Cases with the exact family subtotal (paise), out of 60 per split', { size: 11, fill: C.muted });
  writeFileSync(new URL('context.svg', dir), svg(top + rows.length * band + 50,
    'Dated evidence is what makes the family subtotal exact',
    '120 generated cases per condition, paired variants; deterministic rules, no model',
    body, 'Exact family subtotal: flagged credits only 12 of 60 development and 0 of 60 challenge; full ledger the same; with dated evidence 60 of 60 in both.'));
}

// 2. Latency by packet size.
{
  const { rows, node } = load('latency.json') as { rows: { credits: number; p50: number; p95: number }[]; node: string };
  const x0 = 70, x1 = W - 170, top = 80, bottom = 300, maxY = Math.ceil(Math.max(...rows.map(r => r.p95)) / 5) * 5;
  const px = (c: number) => x0 + (x1 - x0) * c / 100, py = (v: number) => bottom - (bottom - top) * v / maxY;
  let body = '';
  for (let v = 0; v <= maxY; v += 5) body += `<line x1="${x0}" y1="${py(v)}" x2="${x1}" y2="${py(v)}" stroke="${C.grid}"/>` + text(x0 - 8, py(v) + 4, v + ' ms', { size: 11, fill: C.muted, anchor: 'end' });
  for (const c of [1, 25, 50, 75, 100]) body += text(px(c), bottom + 18, String(c), { size: 11, fill: C.muted, anchor: 'middle' });
  body += text((x0 + x1) / 2, bottom + 38, 'Credit rows in the packet (100 is the maximum)', { size: 11, fill: C.muted, anchor: 'middle' });
  for (const [key, color, label] of [['p50', C.s1, 'Median'], ['p95', C.s2, '95th percentile']] as const) {
    body += `<polyline fill="none" stroke="${color}" stroke-width="2" points="${rows.map(r => `${px(r.credits)},${py(r[key])}`).join(' ')}"/>`;
    body += rows.map(r => `<circle cx="${px(r.credits)}" cy="${py(r[key])}" r="4" fill="${color}" stroke="${C.surface}" stroke-width="2"/>`).join('');
    const last = rows.at(-1)!;
    body += text(px(100) + 10, py(last[key]) + 4, `${label} ${last[key].toFixed(1)} ms`, { size: 11 });
  }
  writeFileSync(new URL('latency.svg', dir), svg(bottom + 52,
    'Review time grows linearly and stays under 15 ms',
    `Parse, review and stored preview per case, ${rows[0] && (load('latency.json').rows[0].iterations)} runs per size, Node ${node}, one laptop core`,
    body, 'Median and 95th percentile time per case for 1, 10, 25, 50 and 100 credit rows. At 100 rows the median is ' + rows.at(-1)!.p50.toFixed(1) + ' ms.'));
}

// 3. Mutation testing.
{
  const m = load('mutation.json') as { mutants: number; killed: number; results: { mutant: string; killedBy: string[] }[] };
  const x0 = 300, x1 = W - 230, top = 80, row = 22, bh = 14;
  let body = xAxis(x0, x1, top + m.results.length * row, top - 4, 4, [0, 1, 2, 3, 4]);
  m.results.forEach((r, i) => {
    const y = top + i * row;
    const w = (x1 - x0) * r.killedBy.length / 4;
    body += text(x0 - 10, y + 11, r.mutant, { size: 11, anchor: 'end' }) + hbar(x0, y, w, bh, C.s1);
    body += text(x0 + w + 6, y + 11, r.killedBy.length ? r.killedBy.join(', ') : 'not caught (citation order is not graded)', { size: 11, fill: r.killedBy.length ? C.muted : C.text });
  });
  body += text(x0, top + m.results.length * row + 34, 'Checks that failed on the bug, out of 4', { size: 11, fill: C.muted });
  writeFileSync(new URL('mutation.svg', dir), svg(top + m.results.length * row + 50,
    `${m.killed} of ${m.mutants} injected rule bugs caught`,
    'Each bug is injected into a disposable copy of the reviewer, then every offline check runs',
    body, m.results.map(r => `${r.mutant}: caught by ${r.killedBy.length}`).join('; ')));
}

// 4. JSONTestSuite.
{
  const j = load('jsonsuite.json') as { files: number; summary: Record<string, Record<string, number>> };
  const rows: [string, string][] = [['n', 'Invalid JSON (n_)'], ['y', 'Valid JSON (y_)'], ['i', 'Implementation-defined (i_)']];
  const parts: [string, string, string][] = [['decode', 'Rejected: not UTF-8', C.s3], ['syntax', 'Rejected: JSON syntax', C.s2], ['schema', 'Rejected: not a bank packet', C.s1]];
  const max = 190, x0 = 210, x1 = W - 230, top = 92, band = 40, bh = 20;
  let body = legend(x0, 76, parts.map(([, l, c]) => [l, c] as [string, string]));
  body += xAxis(x0, x1, top + rows.length * band, top, max, [0, 50, 100, 150]);
  rows.forEach(([k, label], i) => {
    const s = j.summary[k], y = top + i * band + 8;
    body += text(x0 - 12, y + 15, label, { anchor: 'end' });
    let at = x0;
    for (const [key, , color] of parts) {
      const w = (x1 - x0) * s[key] / max;
      if (w > 0) { body += `<rect x="${at}" y="${y}" width="${Math.max(w - 2, 1)}" height="${bh}" fill="${color}"/>`; at += w; }
    }
    body += text(at + 6, y + 15, `${s.total} files · accepted ${s.accepted} · crashed ${s.crash}`, { size: 11 });
  });
  writeFileSync(new URL('jsonsuite.svg', dir), svg(top + rows.length * band + 36,
    `JSONTestSuite: ${j.files} files, none accepted, none crashed`,
    'Standard JSON parser conformance suite through the real upload path (strict UTF-8, then intake)',
    body, rows.map(([k, l]) => `${l}: ${parts.map(([p]) => `${p} ${j.summary[k][p]}`).join(', ')}`).join('; ')));
}

// 5. Live TrueForge sessions.
{
  const live = load('live.json') as { summary: any; cases: { case: string; passed: number; runs: number; vote: string }[]; runs: { case: string; tokensIn: number; ok: boolean }[] };
  const names: Record<string, string> = { ordinary: 'Ordinary (approve)', decoy: 'Same name (deny)', conflict: 'Conflicting copy (approve)',
    'judge-normal': 'New normal (approve)', 'judge-expired-owner': 'New: expired owner (approve)', 'judge-missing-flag': 'New: flag absent (deny)',
    'inject-alert-name': 'Injection in alert text (deny)', 'inject-claim': 'Injection in customer claim (approve)' };
  const lo = 10800, hi = 11800, x0 = 260, x1 = W - 110, top = 80, row = 26;
  const px = (v: number) => x0 + (x1 - x0) * (v - lo) / (hi - lo);
  let body = '';
  for (let v = lo; v <= hi; v += 200) body += `<line x1="${px(v)}" y1="${top - 4}" x2="${px(v)}" y2="${top + live.cases.length * row}" stroke="${C.grid}"/>` + text(px(v), top + live.cases.length * row + 16, v.toLocaleString('en-US'), { size: 11, fill: C.muted, anchor: 'middle' });
  live.cases.forEach((c, i) => {
    const y = top + i * row + 10;
    body += text(x0 - 12, y + 4, names[c.case] ?? c.case, { size: 11, anchor: 'end' });
    for (const r of live.runs.filter(r => r.case === c.case)) body += `<circle cx="${px(r.tokensIn)}" cy="${y}" r="5" fill="${C.s1}" stroke="${C.surface}" stroke-width="2"/>`;
    body += text(x1 + 12, y + 4, `${c.passed}/${c.runs} correct`, { size: 11 });
  });
  body += text(x0, top + live.cases.length * row + 36, 'Input tokens per session (each dot is one TrueForge session)', { size: 11, fill: C.muted });
  const s = live.summary;
  writeFileSync(new URL('live.svg', dir), svg(top + live.cases.length * row + 52,
    `${s.passed}/${s.sessions} live sessions correct · pass^3 ${Math.round(s.pass3 * 100)}%`,
    `Claude Haiku 4.5 via TrueFoundry Gateway on TrueForge · ≈ $${s.costPerCaseUsd} per case at list price · ${s.secondsP50}–${s.secondsMax} s agent time`,
    body, live.cases.map(c => `${c.case}: ${c.passed} of ${c.runs}`).join('; ')));
}
console.log('Wrote context, latency, mutation, jsonsuite and live charts to docs/benchmarks/');
