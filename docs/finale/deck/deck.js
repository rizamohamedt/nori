// Builds the six-slide Nori finale deck in the website's theme.
const pptxgen = require("pptxgenjs");
const path = require("path");
const { applyTheme } = require("/home/dikshitrj/.claude/skills/synced/3050adbd-fa89-4184-a359-e7cb4ad30e6d_2dbb2c5c-18e1-47de-bf28-f0ff6fd52807/pptx/scripts/apply_theme.js");

const OUT = process.argv[2];
const A = (f) => path.join(__dirname, "assets", f);

// Website tokens (public/home/style.css :root)
const K = { paper: "F8F7F3", ink: "1A1A1A", muted: "4A4A46", red: "C3212E", gold: "F7D27E", fog: "EFEDE7", line: "D9D8D3", green: "518563" };
const THEME = {
  name: "Nori", headFontFace: "Sentient", bodyFontFace: "Geist",
  colors: { dk1: K.ink, lt1: K.paper, dk2: K.muted, lt2: K.fog, accent1: K.red, accent2: K.gold, accent3: K.green, accent4: "9F1724", accent5: "E05851", accent6: "AFDABD", hlink: K.red, folHlink: K.muted },
};
const D = "Sentient", B = "Geist";

const pres = new pptxgen();
pres.layout = "LAYOUT_WIDE"; // 13.333 x 7.5 in
pres.title = "Nori: Forge-a-thon finale";
pres.author = "Baddie Janta Party";
pres.theme = { headFontFace: D, bodyFontFace: B };
const C = pres.SchemeColor;

const M = 0.6, W = 13.333, CW = W - 2 * M;

pres.defineSlideMaster({
  title: "Paper",
  background: { color: K.paper },
  objects: [
    { image: { path: A("mark-red.png"), x: M, y: 0.46, w: 0.26, h: 0.26 } },
    { text: { text: "Nori", options: { x: M + 0.32, y: 0.38, w: 1.2, h: 0.42, fontFace: D, fontSize: 19, color: K.ink, margin: 0, valign: "middle", charSpacing: -0.5 } } },
  ],
  placeholders: [],
});
pres.defineSlideMaster({ title: "Red", background: { color: K.red }, objects: [] });

const tb = (s, text, o) => s.addText(text, Object.assign({ isTextBox: true, margin: 0, fontFace: B, color: K.ink }, o));

// Shared header: two-line serif headline left, one muted sentence right.
function header(s, title, aside) {
  tb(s, title, { x: M, y: 1.0, w: 7.4, h: 1.55, fontFace: D, fontSize: 46, lineSpacingMultiple: 0.92, charSpacing: -1.4, valign: "bottom", objectName: "Title" });
  tb(s, aside, { x: 8.35, y: 1.65, w: CW - 7.75, h: 0.9, fontSize: 15, color: K.muted, valign: "bottom", lineSpacingMultiple: 1.15, objectName: "Aside" });
}

// Giant cropped wordmark, as in the site footer.
function wordmark(s) {
  tb(s, "Nori", { x: 0.9, y: 3.15, w: 11.6, h: 5.6, fontFace: D, fontSize: 400, color: K.gold, align: "center", valign: "top", charSpacing: -14, objectName: "Wordmark" });
}

// ---------- 1. Title ----------
{
  const s = pres.addSlide({ masterName: "Red" });
  tb(s, "Forge-a-thon finale, built on TrueForge", { x: M, y: 0.45, w: 6, h: 0.3, fontSize: 13, color: K.gold });
  tb(s, "16 December 2026", { x: W - M - 4, y: 0.45, w: 4, h: 0.3, fontSize: 13, color: K.gold, align: "right" });
  tb(s, "Palantir for financial systems,\nand much more.", { x: M, y: 1.15, w: 9, h: 1.5, fontFace: D, fontSize: 44, color: K.paper, lineSpacingMultiple: 0.95, charSpacing: -1.2, objectName: "Tagline" });
  tb(s, "Nori is independent and has no affiliation with Palantir.", { x: M, y: 2.75, w: 7, h: 0.3, fontSize: 12, color: K.paper, transparency: 20 });
  wordmark(s);
  s.addNotes("Nori. We're building toward Palantir for financial systems: an ontology of accounts, people and records, with actions that only a human can approve. Our first workflow reviews flagged bank transfers, and it runs as an agent on TrueForge.");
}

// ---------- 2. Problem ----------
{
  const s = pres.addSlide({ masterName: "Paper" });
  header(s, "The name matches.\nThe account changed.", "Banks have the ledger. They lack the context. Four payments share a sender name. Which have a documented family link?");
  const py = 2.85, ph = 4.15;
  s.addImage({ path: A("sun-red.png"), x: M, y: py, w: CW, h: ph, objectName: "Panel" });
  const cx = 2.9, cw = 7.53, cy = 3.1, ch = 3.65;
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: cx, y: cy, w: cw, h: ch, rectRadius: 0.08, fill: { color: K.paper }, line: { type: "none" }, shadow: { type: "outer", color: "311B15", opacity: 0.22, blur: 18, offset: 6, angle: 90 }, objectName: "Case card" });
  const ix = cx + 0.35, iw = cw - 0.7;
  s.addImage({ path: A("mark-red.png"), x: ix, y: cy + 0.3, w: 0.2, h: 0.2 });
  tb(s, "Nori", { x: ix + 0.25, y: cy + 0.25, w: 1, h: 0.3, fontFace: D, fontSize: 15 });
  tb(s, "CASE4714  /  Synthetic", { x: ix + iw - 3, y: cy + 0.25, w: 3, h: 0.3, fontSize: 11, color: K.muted, align: "right" });
  tb(s, "No owner on record for AC2", { x: ix, y: cy + 0.68, w: iw, h: 0.55, fontFace: D, fontSize: 28, align: "center", charSpacing: -0.8 });
  const chain = [["Credit row", "C4"], ["Sender", "AC2"], ["Owner", "Missing"], ["Family link", "Unverified"]];
  const bw = 1.5, gap = (iw - 4 * bw) / 3, by = cy + 1.4, bh = 0.82;
  chain.forEach(([l, v], i) => {
    const x = ix + i * (bw + gap);
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y: by, w: bw, h: bh, rectRadius: 0.05, fill: { color: "FFFFFF" }, line: { color: K.line, width: 0.75 } });
    tb(s, l, { x, y: by + 0.14, w: bw, h: 0.24, fontSize: 10.5, color: K.muted, align: "center" });
    tb(s, v, { x, y: by + 0.4, w: bw, h: 0.3, fontSize: 15, align: "center", color: i >= 2 ? K.red : K.ink });
    if (i < 3) tb(s, "→", { x: x + bw, y: by + 0.26, w: gap, h: 0.3, fontSize: 11, color: K.red, align: "center" });
  });
  const sy = cy + 2.42, sh = 0.95;
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: ix, y: sy, w: iw, h: sh, rectRadius: 0.05, fill: { color: K.fog }, line: { type: "none" } });
  [["Counted", "₹1,60,000", K.ink], ["Documented family", "₹1,20,000", K.ink], ["Without a family link", "₹40,000", K.red]].forEach(([l, v, c], i) => {
    const x = ix + i * (iw / 3);
    tb(s, l, { x, y: sy + 0.14, w: iw / 3, h: 0.24, fontSize: 10.5, color: K.muted, align: "center" });
    tb(s, v, { x, y: sy + 0.4, w: iw / 3, h: 0.42, fontFace: D, fontSize: 24, color: c, align: "center", charSpacing: -0.6 });
  });
  s.addNotes("The Same name case. Four ₹40,000 credits all show the sender name River Linden. The ledger totals ₹1,60,000 either way. But on 15 December the sending account changed to AC2, which has no ownership record. So only ₹1,20,000 has a documented family link. A name is not an identity.");
}

// ---------- 3. Ontology ----------
{
  const s = pres.addSlide({ masterName: "Paper" });
  header(s, "Objects, links\nand actions.", "Nori models each alert as an ontology. Rules over it compute every rupee. The model explains, and never does the maths.");
  const node = (x, y, w, label, value, o = {}) => {
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h: 0.62, rectRadius: 0.05, fill: { color: o.fill || "FFFFFF" }, line: o.line || { color: K.line, width: 0.75 }, objectName: `Node ${value}` });
    tb(s, label, { x: x + 0.14, y: y + 0.08, w: w - 0.2, h: 0.2, fontSize: 9.5, color: o.lc || K.muted });
    tb(s, value, { x: x + 0.14, y: y + 0.29, w: w - 0.2, h: 0.26, fontSize: 13.5, color: o.vc || K.ink });
  };
  const line = (x1, y1, x2, y2, o = {}) => {
    const opts = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.max(Math.abs(x2 - x1), 0.001), h: Math.max(Math.abs(y2 - y1), 0.001), line: { color: o.color || K.muted, width: 1, dashType: o.dash ? "dash" : "solid", endArrowType: o.arrow === false ? "none" : "triangle" } };
    if ((x2 - x1) * (y2 - y1) < 0) opts.flipV = true;
    s.addShape(pres.shapes.LINE, opts);
  };
  const lab = (x, y, w, t, c) => tb(s, t, { x, y, w, h: 0.22, fontSize: 9.5, color: c || K.muted, align: "center" });

  const top = 2.85, mid = 3.55, low = 5.2; // node y positions
  // Credits
  const cxs = M, cw = 1.55;
  [["C1", top], ["C2", top + 0.7], ["C3", top + 1.4]].forEach(([id, y]) => { node(cxs, y, cw, "Credit " + id, "₹40,000"); line(cxs + cw, y + 0.31, 2.75, mid + 0.31); });
  node(cxs, low, cw, "Credit C4", "₹40,000");
  // Accounts
  node(2.75, mid, 1.35, "Account", "AC1");
  node(2.75, low, 1.35, "Account", "AC2");
  line(cxs + cw, low + 0.31, 2.75, low + 0.31);
  // Owners
  line(4.1, mid + 0.31, 5.35, mid + 0.31); lab(4.1, mid + 0.02, 1.25, "owns  O1");
  node(5.35, mid, 1.45, "Person", "P1");
  line(4.1, low + 0.31, 5.35, low + 0.31, { color: K.red, dash: true }); lab(4.1, low + 0.02, 1.25, "no record", K.red);
  node(5.35, low, 1.45, "Owner", "Missing", { fill: K.paper, line: { color: K.red, width: 1, dashType: "dash" }, lc: K.red, vc: K.red });
  // Relationship
  line(6.8, mid + 0.31, 8.05, mid + 0.31); lab(6.8, mid + 0.02, 1.25, "parent  R1");
  node(8.05, mid, 1.45, "Recipient", "P9");
  tb(s, "Each link is dated 1 to 15 Dec and cited to its source row.", { x: 4.1, y: mid + 0.78, w: 5.4, h: 0.24, fontSize: 10.5, color: K.muted, align: "center" });
  // Case and action
  line(9.5, mid + 0.31, 10.25, 4.25 + 0.31 - 0.12); // P9 -> case
  line(6.8, low + 0.31, 10.25, 4.25 + 0.31 + 0.12, { color: K.red, dash: true });
  node(10.25, 4.25, 2.48, "Case", "CASE4714");
  line(11.49, 4.87, 11.49, 5.25);
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: 10.25, y: 5.25, w: 2.48, h: 0.62, rectRadius: 0.05, fill: { color: K.red }, line: { type: "none" }, objectName: "Action" });
  tb(s, "Action, gated in TrueForge", { x: 10.39, y: 5.33, w: 2.2, h: 0.2, fontSize: 9.5, color: K.gold });
  tb(s, "File report, if approved", { x: 10.39, y: 5.54, w: 2.3, h: 0.26, fontSize: 13.5, color: K.paper });

  // Legend: the three primitives
  const ly = 6.3, lw = CW / 3;
  [["Objects", "Accounts, people, credits and cases."], ["Links", "Dated, typed and cited to a source row."], ["Actions", "Run only after a human approves."]].forEach(([h, t], i) => {
    const x = M + i * lw;
    s.addShape(pres.shapes.LINE, { x, y: ly - 0.12, w: lw - 0.3, h: 0, line: { color: K.line, width: 0.75 } });
    tb(s, [{ text: h, options: { fontFace: D, fontSize: 19, color: i === 2 ? K.red : K.ink, breakLine: true } }, { text: t, options: { fontSize: 13, color: K.muted } }], { x, y: ly, w: lw - 0.3, h: 0.7, valign: "top", lineSpacingMultiple: 1.1 });
  });
  s.addNotes("This is the Palantir-style core. Objects: accounts, people, credits, cases. Links: ownership and relationship records, each dated and cited to a row. Actions: filing a report, which only runs after a human approves. AC1 traces through O1 and R1 to the recipient. AC2 has no ownership record, so C4 stays unverified. Every total comes from deterministic rules over this graph, not from the model.");
}

// ---------- 4. Human decision ----------
{
  const s = pres.addSlide({ masterName: "Paper" });
  header(s, "Keep the decision\nwith the analyst.", "The TrueForge agent works through five Nori MCP tools. Only one writes, and TrueForge pauses it for a human.");
  const py = 2.85, ph = 3.0;
  s.addImage({ path: A("sun-green.png"), x: M, y: py, w: CW, h: ph, objectName: "Panel" });
  const steps = [["Read", "Inspect the case", "inspect_case"], ["Read", "Check evidence", "inspect_evidence"], ["Preview", "Draft the report", "preview_report"], ["Write, TrueForge approval", "Submit report", "submit_case_report"], ["Read back", "Show receipt", "read_receipt"]];
  const sw = 2.12, gap = 0.2, sx0 = M + (CW - (5 * sw + 4 * gap)) / 2, sy = py + 0.4, sh = 2.2;
  steps.forEach(([k, h, tool], i) => {
    const x = sx0 + i * (sw + gap);
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y: sy, w: sw, h: sh, rectRadius: 0.08, fill: { color: K.paper }, line: { type: "none" }, shadow: { type: "outer", color: "311B15", opacity: 0.18, blur: 14, offset: 5, angle: 90 }, objectName: `Step ${tool}` });
    tb(s, k, { x: x + 0.2, y: sy + 0.2, w: sw - 0.4, h: 0.22, fontSize: 10.5, color: i === 3 ? K.red : K.muted });
    tb(s, h, { x: x + 0.2, y: sy + 0.5, w: sw - 0.4, h: 0.7, fontFace: D, fontSize: 21, lineSpacingMultiple: 0.95, charSpacing: -0.5, valign: "top" });
    tb(s, tool, { x: x + 0.2, y: sy + 1.25, w: sw - 0.3, h: 0.22, fontSize: 10, color: K.muted });
    if (i === 3) {
      s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: x + 0.2, y: sy + 1.62, w: 0.98, h: 0.36, rectRadius: 0.04, fill: { color: K.red }, line: { type: "none" } });
      tb(s, "Approve once", { x: x + 0.2, y: sy + 1.62, w: 0.98, h: 0.36, fontSize: 10, color: K.paper, align: "center", valign: "middle" });
      s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: x + 1.26, y: sy + 1.62, w: 0.66, h: 0.36, rectRadius: 0.04, fill: { color: K.paper }, line: { color: K.ink, width: 0.75 } });
      tb(s, "Deny", { x: x + 1.26, y: sy + 1.62, w: 0.66, h: 0.36, fontSize: 10, align: "center", valign: "middle" });
    }
  });
  const fy = 6.25, fw = CW / 3;
  [["TrueForge 0.189.0", "Claude Haiku 4.5 via TrueFoundry Gateway."], ["About $0.013 a case", "and 7 to 8 seconds of agent time."], ["Mock filings only.", "Nori never moves money or contacts customers."]].forEach(([h, t], i) => {
    const x = M + i * fw;
    tb(s, [{ text: h, options: { fontFace: D, fontSize: 19, breakLine: true } }, { text: t, options: { fontSize: 13, color: K.muted } }], { x, y: fy, w: fw - 0.1, h: 0.75, valign: "top", lineSpacingMultiple: 1.1 });
  });
  s.addNotes("Nori exposes five MCP tools to the TrueForge agent. Four only read. submit_case_report pauses for TrueForge's native approval: Approve once or Deny. Approval writes one mock filing and a receipt that read_receipt reads back. Denial writes nothing. Cost and time are from our live run on Claude Haiku 4.5; the cost is an estimate at list price.");
}

// ---------- 5. Results ----------
{
  const s = pres.addSlide({ masterName: "Paper" });
  header(s, "Show your work.", "Synthetic cases with known answers. Every check except the live sessions runs without a model.");
  const gy = 2.85, rh = 2.0, g = 0.15;
  const tile = (x, y, w, num, cap) => {
    s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h: rh, rectRadius: 0.06, fill: { color: K.fog }, line: { type: "none" }, objectName: `Tile ${num}` });
    tb(s, num, { x: x + 0.3, y: y + rh - 1.32, w: w - 0.5, h: 0.85, fontFace: D, fontSize: 58, color: K.red, charSpacing: -2, valign: "bottom" });
    tb(s, cap, { x: x + 0.3, y: y + rh - 0.47, w: w - 0.5, h: 0.28, fontSize: 13.5 });
  };
  const photo = (x, y, f) => s.addImage({ path: A(f), x, y, w: 2.6, h: rh, rounding: false, objectName: "Photo" });
  tile(M, gy, 4.9, "29/29", "Labelled bank cases, five rejected at intake");
  photo(M + 4.9 + g, gy, "photo-red.jpg");
  tile(M + 4.9 + 2.6 + 2 * g, gy, 4.33, "120/120", "Generated cases and variants, exact");
  const y2 = gy + rh + g;
  tile(M, y2, 4.33, "24/24", "Live TrueForge sessions, 8 cases run 3 times");
  photo(M + 4.33 + g, y2, "photo-yellow.jpg");
  tile(M + 4.33 + 2.6 + 2 * g, y2, 4.9, "9,000", "Fuzzed packets with zero rule mismatches");
  s.addNotes("29 of 29 labelled bank cases, including five rejected at intake, with zero paise error. 120 of 120 generated cases and their reordered or relabelled variants matched the full answer key. 24 of 24 live TrueForge sessions were correct: 8 cases, each right in all 3 runs, including two prompt-injection cases. 9,000 fuzzed packets showed zero mismatches against an independent oracle. All data is synthetic, and the live sample is small.");
}

// ---------- 6. Team ----------
{
  const s = pres.addSlide({ masterName: "Red" });
  tb(s, "Team", { x: M, y: 0.45, w: 4, h: 0.3, fontSize: 13, color: K.gold });
  tb(s, "rizamohamedt.github.io/nori", { x: W - M - 5, y: 0.45, w: 5, h: 0.3, fontSize: 13, color: K.gold, align: "right", hyperlink: { url: "https://rizamohamedt.github.io/nori/" } });
  tb(s, "Baddie Janta Party", { x: M, y: 1.05, w: 9, h: 0.9, fontFace: D, fontSize: 54, color: K.paper, charSpacing: -1.6 });
  const names = ["Dikshit Rishi Jain", "Jay Aditya", "Riza Mohamed T", "Anmol"];
  names.forEach((n, i) => tb(s, n, { x: M + i * 3.03, y: 2.2, w: 2.9, h: 0.4, fontSize: 18, color: K.paper }));
  wordmark(s);
  s.addNotes("We are Baddie Janta Party. Try the demo at rizamohamedt.github.io/nori. The code is at github.com/rizamohamedt/nori.");
}

pres.writeFile({ fileName: OUT }).then(async () => { await applyTheme(OUT, THEME); console.log("wrote", OUT); });
