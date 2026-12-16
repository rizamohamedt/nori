// Run with --check to compare the README plots with the saved benchmark runs.
import { readFileSync, writeFileSync } from 'node:fs';
import { localEvidence, survival } from './evidence.js';

const names = {
  nori: 'Nori (offline)', 'qwen3.5': 'Qwen3.5 9B', gemma3: 'Gemma 3 4B',
  dolphin3: 'Dolphin 3 8B', 'deepseek-r1': 'DeepSeek R1 14B', 'qwen2.5vl': 'Qwen2.5-VL 3B',
};
const round = v => Number(v.toFixed(3));
const sub = s => `<tspan baseline-shift="sub" font-size="70%" font-style="normal">${s}</tspan>`;
const f1 = 'F' + sub(1);
const center = 'text-anchor="middle"', end = 'text-anchor="end"';
const italic = 'font-style="italic"', bold = 'font-weight="bold"';
const halo = 'stroke="white" stroke-width="6" stroke-linejoin="round" paint-order="stroke"';

// F1=f implies (R-f/2)(P-f/2)=(f/2)^2. Parametrize the two factors by
// exp(z) and exp(-z), matching endpoints, tangents and midpoint of each cubic.
function contour(f, X, Y) {
  const k = f / 2, limit = Math.log((2 - f) / f);
  const steps = 2 * Math.ceil(limit / 0.56), dz = 2 * limit / steps;
  const tangent = 4 / 3 * Math.tanh(dz / 4);
  const point = (z, offset = 0) =>
    `${X(k * (1 + Math.exp(z) * (1 + offset)))} ${Y(k * (1 + Math.exp(-z) * (1 - offset)))}`;
  const segments = Array.from({ length: steps }, (_, j) => {
    const z = -limit + dz * j;
    return `${point(z, tangent)} ${point(z + dz, -tangent)} ${point(z + dz)}`;
  });
  return `M${point(-limit)}C${segments.join(' ')}`;
}

// At every distinct threshold the horizontal segment includes its right end.
function stairs(scores, X, Y) {
  const thresholds = [...new Set([...scores, 1])].sort((a, b) => a - b);
  return `M${X(0)} ${Y(1)}` + thresholds.map(t => `V${Y(survival(scores, t))}H${X(t)}`).join('');
}

export function figure({ systems, best, gap }, mobile) {
  const [nori] = systems;
  if (systems.length !== 6 || systems.some(s => !Object.hasOwn(names, s.slug)) ||
      nori.slug !== 'nori' || best.length !== 20) {
    throw Error('Review the benchmark panel and labels before redrawing');
  }
  const width = mobile ? 508 : 1180, height = mobile ? 1344 : 796;
  const margin = mobile ? 20 : 38, size = mobile ? 368 : 430;
  const left = mobile ? 74 : 96, top = mobile ? 144 : 174;
  const right = mobile ? left : 695, secondTop = mobile ? 882 : top;
  const out = [], add = line => out.push(line);
  const text = (x, y, content, font, attr = '') =>
    add(`<text x="${round(x)}" y="${round(y)}" font-size="${font}" ${attr}>${content}</text>`);
  const rule = y => add(`<path d="M${margin} ${y}H${width - margin}" stroke="black" stroke-width="1.6"/>`);
  const x = r => round(left + size * r), y = p => round(top + size * (1 - p));
  const u = t => round(right + size * t), v = s => round(secondTop + size * (1 - s));
  const delta = gap.toFixed(3);
  add(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title desc">
<title id="title">Nori versus five local models on 20 synthetic reviews</title>
<desc id="desc">Curves connect equal pooled evidence F1 scores. The second plot shows the fraction of cases reaching each F1 threshold. Offline Nori averages ${nori.mean.toFixed(3)} per case. Choosing the highest local model score separately for each case with the answer key averages ${(nori.mean - gap).toFixed(3)}. The hatched area is the difference of ${delta}.</desc>
<defs><pattern id="hatch" width="9" height="9" patternUnits="userSpaceOnUse"><path d="M-1 1L1 -1M0 9L9 0M8 10L10 8" fill="none" stroke="black" stroke-opacity=".53"/></pattern></defs>
<rect width="100%" height="100%" fill="white"/>
<g fill="black" font-family="Times New Roman, Times, serif">`);
  text(margin, mobile ? 45 : 56, 'Nori vs. five local models', mobile ? 37 : 48, 'letter-spacing="-1"');
  text(margin, mobile ? 79 : 91, '20 synthetic reviews  ·  95 required evidence links', mobile ? 19 : 22);
  rule(mobile ? 99 : 113);

  function axes(X, Y, xlabel, ylabel) {
    add(`<path d="M${X(0)} ${Y(1)}h${size}v${size}" fill="none" stroke="black" stroke-width=".9"/>
<path d="M${X(0)} ${Y(1)}v${size}h${size}" fill="none" stroke="black" stroke-width="1.8"/>`);
    for (let i = 0; i <= 10; i++) {
      const z = i / 10, len = i % 2 ? 5 : 9;
      add(`<path d="M${X(z)} ${Y(0)}v${len}M${X(0)} ${Y(z)}h-${len}" stroke="black" stroke-width="1.3"/>`);
      if (i % 2 === 0) {
        text(X(z), Y(0) + 30, z.toFixed(1), mobile ? 20 : 22, center);
        text(X(0) - 13, Y(z) + 7, z.toFixed(1), mobile ? 20 : 22, end);
      }
    }
    text(X(0.5), Y(0) + 60, xlabel, mobile ? 23 : 26, center);
    const axis = X(0) - (mobile ? 52 : 62);
    text(axis, Y(0.5), ylabel, mobile ? 23 : 26, `${center} transform="rotate(-90 ${axis} ${Y(0.5)})"`);
  }

  text(left, top - 17, `Pooled evidence ${f1}`, mobile ? 21 : 25, italic);
  add('<g id="contours" stroke="black" fill="none">');
  for (let i = 2; i < 100; i += 2) {
    const major = i % 10 === 0;
    add(`<path id="f${String(i).padStart(2, '0')}" stroke-width="${major ? 1.35 : 0.85}" stroke-opacity="${major ? 0.8 : 0.29}" d="${contour(i / 100, x, y)}"/>`);
  }
  add('</g>');
  axes(x, y, 'Recall, <tspan font-style="italic">R</tspan>', 'Precision, <tspan font-style="italic">P</tspan>');
  text(x(1) + 28, top + 21, f1, 22, italic + ' ' + center);
  for (let i = 1; i < 10; i++) {
    const f = i / 10, yEnd = y(f / (2 - f));
    add(`<path d="M${x(1)} ${yEnd}h6" stroke="black"/>`);
    text(x(1) + 11, yEnd + 6, f.toFixed(1), mobile ? 17 : 20);
  }

  const legend = mobile ? 581 : 683;
  rule(legend);
  const offsets = [[-51, 40], [48, -42], [-44, -43], [45, 42], [40, -42], [-42, -42]];
  systems.forEach((s, i) => {
    const letter = 'ABCDEF'[i], cx = x(s.recall), cy = y(s.precision);
    const [dx, dy] = offsets[i].map(n => n * (mobile ? 0.81 : 1));
    const leader = `M${cx} ${cy}l${round(dx * 0.72)} ${round(dy * 0.72)}`;
    const close = i === 2 || i === 3;
    add(`<g id="point-${letter}">
<path d="${leader}" stroke="white" stroke-width="5"/>
<path d="${leader}" stroke="black" stroke-width="1.6"/>`);
    if (i === 0) add(`<circle cx="${cx}" cy="${cy}" r="11" fill="white" stroke="black" stroke-width="2.5"/>`);
    add(`<circle cx="${cx}" cy="${cy}" r="${close ? size / 128 : 6.4}" stroke="white" stroke-width="${close ? 1.1 : 1.8}"/>`);
    text(cx + dx, cy + dy + 8, letter, mobile ? 24 : 28, [italic, center, bold, halo].join(' '));
    add(`</g><g id="row-${s.slug}">`);
    const col = mobile ? margin : 53 + 380 * (i % 3);
    const line = legend + (mobile ? 25 + i * 27 : 40 + 43 * Math.floor(i / 3));
    text(col, line, letter, mobile ? 21 : 25, italic + ' ' + bold);
    text(col + 34, line, names[s.slug], mobile ? 20 : 23, i === 0 ? bold : '');
    text(col + (mobile ? 462 : 312), line, s.pooled.toFixed(3), mobile ? 21 : 24, i === 0 ? end + ' ' + bold : end);
    add('</g>');
  });

  // The shaded area integrates the difference of the two survival functions.
  if (mobile) rule(764);
  const eqX = mobile ? 70 : 704, eqY = mobile ? 820 : 68, font = mobile ? 25 : 30;
  text(eqX, eqY, 'Δ =', font, italic);
  const sign = eqX + (mobile ? 51 : 63);
  text(sign, eqY + 3, '∫', mobile ? 47 : 57);
  text(sign + 25, eqY - 21, '1', 16);
  text(sign + 21, eqY + 15, '0', 16);
  text(sign + 44, eqY, `[ S${sub('N')}(t) − S${sub('∗')}(t) ] dt ≈ ${delta}`, font, italic);
  text(right, secondTop - 17, 'Case coverage', mobile ? 21 : 25, italic);
  text(u(1), secondTop - 17, `Nori, S${sub('N')}`, mobile ? 21 : 25, end + ' ' + italic);
  axes(u, v, `Case ${f1} threshold, <tspan font-style="italic">t</tspan>`,
    'Share of cases, <tspan font-style="italic">S(t)</tspan>');
  for (let i = 1; i < 5; i++) {
    add(`<path d="M${u(i / 5)} ${v(0)}V${v(1)}M${u(0)} ${v(i / 5)}H${u(1)}" stroke="black" opacity=".34" stroke-dasharray="2 5"/>`);
  }
  const steps = stairs(best, u, v), offline = stairs(nori.scores, u, v);
  const area = path => `${path}V${v(0)}H${u(0)}Z`;
  add(`<path d="${area(offline)}${area(steps)}" fill-rule="evenodd" fill="url(#hatch)"/>
<path id="nori-coverage" d="${offline}" fill="none" stroke="black" stroke-width="4.5"/>
<path id="best-coverage" d="${steps}" fill="none" stroke="black" stroke-width="2.6"/>`);
  for (const t of new Set(best)) {
    add(`<circle cx="${u(t)}" cy="${v(survival(best, t))}" r="3.7"/>`);
  }
  text(u(0.26), v(0.52), 'Best of five', mobile ? 23 : 26, center + ' ' + halo);
  text(u(0.26), v(0.52) + 30, `per case, S${sub('∗')}`, mobile ? 21 : 24, center + ' ' + italic + ' ' + halo);
  add(`<path d="M${u(0.43)} ${v(0.55)}L${u(0.58)} ${v(survival(best, 0.58)) + 7}" stroke="black" stroke-width="1.5"/>`);
  text(u(0.80), v(0.79), `Δ ≈ ${delta}`, mobile ? 23 : 27, [center, italic, halo].join(' '));
  add('</g>\n</svg>\n');
  return out.join('\n');
}

if (import.meta.main) {
  const results = localEvidence();
  for (const mobile of [false, true]) {
    const dest = new URL(`../../docs/images/paired-benchmark${mobile ? '-mobile' : ''}.svg`, import.meta.url);
    const svg = figure(results, mobile);
    if (!process.argv.includes('--check')) writeFileSync(dest, svg);
    else if (readFileSync(dest, 'utf8') !== svg) throw Error('Stale plot: ' + dest.pathname);
  }
}
