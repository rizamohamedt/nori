# Independent bank holdout

Synthetic packets and hand-computed answers that check the bank packet parser (`src/bank/parse.ts`) and reviewer (`src/bank/engine.ts`) independently of the public cases in `eval/bank-cases.ts`. All accounts, people, dates and amounts are invented.

## Rules

- The answers in `keys/` were worked out by hand from [the judge's guide](../../docs/bank-rubric.md) and [data card](../../docs/bank-data.md), before the parser or reviewer was run on any packet here. The keys are plain JSON. Nothing in this folder imports the implementation to produce an expected value.
- A key is never edited to match the code. A disagreement is recorded as a failure in the results below.
- All money is integer INR paise. Tolerance is zero paise.
- An invalid packet must be rejected at intake, before any preview or filing.

## Cases

| Case | Label | Covers |
| --- | --- | --- |
| H1 | regression (was blind) | Normal case: inclusive date boundaries across a leap day |
| H2 | holdout | One expired owner |
| H3 | holdout | Same-name sender with a customer claim |
| H4 | holdout | Two simultaneous owners |
| H5 | holdout | Conflicting relationships |
| H6 | holdout | Exact duplicate plus an out-of-period copy |
| H7 | regression (was blind) | Combined hard case: missing flag plus a conflicting duplicate |
| H8 | holdout | Invalid amount |

## Blind cases

H1 and H7 are kept out of the repository until B has run them blind. `reserved.sha256` records the SHA-256 of both packets and both keys before B's run. When they are added, the hashes must match, which shows the keys were not changed after B's results were seen.

Protocol:

1. B practises on the public packets in `examples/bank/`.
2. B then receives only the two unseen JSON inputs, never the keys.
3. B's first results are saved unchanged under `blind/first-attempt/` and graded against the frozen keys.
4. Any reruns are saved separately under `blind/reruns/` and never replace a first attempt.
5. Once H1 and H7 are shared for development, they are labelled **regression** cases.

The six committed keys and the two blind keys were worked out by one person. A second independent hand check was planned but did not run, so no keys were cross-checked.

## Results

Run on 2026-12-15 with Node 22.23.5. Every error count below must be zero.

### Parser and reviewer against the frozen keys

`node --test test/bank-holdout.test.ts` passes 25/25. `node eval/holdout/grade.ts --with-blind` reports:

| Measure | Result |
| --- | --- |
| Exact passes / attempts (valid packets) | 7/7 |
| Invalid amount rejected at `/credits/1/paise` before preview or filing (H8 plus seven spellings, live and rehearsal intake) | Yes |
| Absolute paise error | 0 |
| Unsupported links | 0 |
| Missing citations | 0 |
| Extra citations | 0 |

The keys were committed before the reviewer was first run on these packets, and none was changed afterwards. No failures were found.

`npm test` (94 Node and 15 Python tests) and `npm run score` (bank 29/29, CreditMatch 25/25, LoanLens 15/15) also pass.

### B, first attempt (blind)

B is a separate subagent standing in for the live agent. This container has no TrueForge or Ollama, so B used the rehearsal mock register. B practised on the three public samples first. B then received only `blind-1.json` (H1) and `blind-2.json` (H7). B called the five bank tools in order, approved the mock filing once and transcribed a report from the tool outputs alone. The files in `blind/first-attempt/` are B's unedited outputs. `results.json` maps them to H1 and H7.

| Measure | Result |
| --- | --- |
| Exact passes / attempts | 2/2 |
| Absolute paise error | 0 |
| Unsupported links | 0 |
| Missing citations | 0 |
| Extra citations | 0 |
| Receipts verified against the preview | 2/2 |

B did not rerun either case, so `blind/reruns/` is absent. Native TrueForge approval and model explanations are not measured here.

H1 and H7 have now been shared for development and are **regression** cases. Their files in `blind/` keep the exact bytes recorded in `reserved.sha256`, so the `label` field inside them still says `blind`. The test suite runs them as regression cases.
