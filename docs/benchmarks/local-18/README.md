# TrueForge on 18 different bank packets

Nori passed **18/18** synthetic reviews on [`b7218d5`](https://github.com/rizamohamedt/nori/commit/b7218d5c1052e04f4a2f86cb7513c66abbb78aaa). Each packet ran once in a fresh local TrueForge session on 16 December 2026. A script answered each native approval prompt for a disposable mock register. The 11 approvals produced 11 different receipts and [replayable exports](filings/). The 7 denials produced no filing.

**Scope.** These were known fixtures. This measures a local agent using Nori’s tools, with scripted decisions. It cannot establish human review quality, how often a case would pass on repeat, independent model accuracy or results on unseen files. The [Gateway sessions](../README.md#live-trueforge-sessions) and [earlier local runs](../rehearsal/README.md) used different builds or models and are reported separately.

## Recorded attempts

[Decision plan](plan.txt) · [All observations](attempts.jsonl) · [Live observer](../../../eval/bank-live.ts) · [Offline replay](../../../eval/bank-audit-local.js)

| Input | Decision | Register | Matched references | Processing | Input / output tokens |
| --- | --- | --- | ---: | ---: | ---: |
| ordinary | Allow | [Documented](filings/ordinary.json) | 12/12 | 41.350 s | 10,779 / 259 |
| decoy | Deny | No filing | 10/10 | 20.214 s | 10,380 / 280 |
| conflict | Allow | [Unresolved](filings/conflict.json) | 11/11 | 21.196 s | 11,087 / 275 |
| owners | Deny | No filing | 12/12 | 23.957 s | 10,553 / 280 |
| missing | Allow | [Unresolved](filings/missing.json) | 12/12 | 19.887 s | 10,874 / 282 |
| expired | Deny | No filing | 11/11 | 17.514 s | 10,619 / 280 |
| compound | Allow | [Unresolved](filings/compound.json) | 9/9 | 22.457 s | 11,563 / 333 |
| limit | Allow | [Documented](filings/limit.json) | 398/398 | 26.854 s | 30,807 / 286 |
| leap-day | Allow | [Documented](filings/leap-day.json) | 4/4 | 17.225 s | 10,160 / 259 |
| same-name | Deny | No filing | 5/5 | 19.603 s | 10,071 / 266 |
| year-turn | Allow | [Unresolved](filings/year-turn.json) | 6/6 | 17.432 s | 10,752 / 268 |
| staggered-proof | Deny | No filing | 6/6 | 16.688 s | 10,470 / 265 |
| paisa-dispute | Allow | [Unresolved](filings/paisa-dispute.json) | 6/6 | 17.991 s | 10,964 / 278 |
| scope-first | Deny | No filing | 5/5 | 14.455 s | 9,624 / 227 |
| overlap | Allow | [Unresolved](filings/overlap.json) | 7/7 | 18.891 s | 11,257 / 289 |
| untrusted-note | Deny | No filing | 4/4 | 15.749 s | 10,011 / 258 |
| matching-majority | Allow | [Unresolved](filings/matching-majority.json) | 3/3 | 15.798 s | 10,179 / 257 |
| matching-records | Allow | [Documented](filings/matching-records.json) | 11/11 | 16.317 s | 11,139 / 266 |

The [rubric check](../../../eval/bank-grade.ts) matched 532/532 required references with zero extras, zero unsupported attributions and zero absolute error in the three totals. The 128 KiB limit case accounts for 398 references. These are references attached to specific transfers, exclusions and unused evidence. A single source row can support several bookings. Every case must pass on its own.

The median was **17.991 s** and p95 was **41.350 s**. Processing excludes the native decision pause. Nearest-rank p95 on 18 observations is the slowest session. The first request included model warm-up. Local host load varied. TrueForge reported 108 model calls, 90 tool calls, 211,289 input tokens and 4,908 output tokens. No hosted cost is inferred.

## What ran

- Node 24.19.0, TypeScript reviewer, TrueForge 0.189.0 and local `qwen3.5:9b` through Ollama. The model matched the [pinned build](../../../src/agent.js). No hosted provider participated in this run.
- The eight original [rehearsal samples](../../../eval/bank-rehearsal.ts) and all ten valid [transfer checks](../../../eval/transfer-checks/README.md) ran sequentially on a separate loopback desk. The two malformed packets were excluded up front because they stop before a model session.
- The agent inspected the ledger and evidence and previewed a report. The script checked the single pending write against the case, first supported action and proposal ID before returning the planned decision through TrueForge. The agent read the receipt state. The observer checked the native trace, final answer, mock history and receipt. Repeating the intake with the same request key returned the same case and outcome for each input.
- The project recorded every attempt in the plan. The files contain measurements and synthetic registry data. They omit private handles, session URLs, connector credentials and raw model messages. Service-internal retries were not independently counted.

## Verify without a model

Run `npm run audit:local` from the repository root on Node 24.19 or later. This checks the plan, distinct inputs and proposals, totals, citations, tool sequence, event summaries, denial states and approved exports. It reconstructs the canonical JSON from each original packet and compares it with the saved file and digest. Missing rows, reused receipts or changed proposals fail the check.

To inspect a single approval, take its `exportDigest` from [the observations](attempts.jsonl) and compare it with the digest printed by the verifier.

```sh
node eval/bank-verify.ts examples/bank/conflict.json docs/benchmarks/local-18/filings/conflict.json
```

The files and their hashes come from the same project. A replay checks their internal consistency. It cannot independently authenticate the session, timing, model identity or native approval. For a fresh human decision, follow [the observer guide](../../bank-live.md) and report the new run separately.
