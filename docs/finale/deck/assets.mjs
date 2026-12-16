import { chromium } from '/home/dikshitrj/.npm/_npx/705bc6b22212b352/node_modules/playwright-core/index.mjs';
const A = process.argv[2];
const b = await chromium.launch();
const p = await b.newPage({ deviceScaleFactor: 2 });
const panel = (base, wash, w, h) => `<html><body style="margin:0;background:transparent"><div style="width:${w}px;height:${h}px;border-radius:6px;background:repeating-conic-gradient(from 1deg at 52% 55%,transparent 0 7deg,#ffffff0e 7deg 14deg),radial-gradient(ellipse at 50% 70%,#fffff92b,transparent 75%),linear-gradient(171deg,${base},${wash})"></div></body></html>`;
// 96 px per inch
for (const [n, base, wash, w, h] of [['sun-red', '#9f1724', '#e05851', 12.13, 4.25], ['sun-green', '#518563', '#afdabd', 12.13, 3.0]]) {
  const W = Math.round(w * 96), H = Math.round(h * 96);
  await p.setViewportSize({ width: W, height: H });
  await p.setContent(panel(base, wash, W, H));
  await p.screenshot({ path: `${A}/${n}.png`, omitBackground: true });
}
const mark = (c) => `<html><body style="margin:0;background:transparent"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="240" height="240"><g fill="${c}" transform="translate(0.5 1)"><path d="M2 22 5 2h5l8 13 2-13h3l-3 20h-5L7 9 5 22z"/><path d="M11 2h6l-.5 3H13zm2 20H7l.5-3H11z"/></g></svg></body></html>`;
await p.setViewportSize({ width: 240, height: 240 });
for (const [n, c] of [['mark-red', '#c3212e'], ['mark-gold', '#f7d27e']]) { await p.setContent(mark(c)); await p.screenshot({ path: `${A}/${n}.png`, omitBackground: true }); }
await b.close();
