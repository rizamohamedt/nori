# Cross-account bank review

On 16 December 2026 Nori’s offline engine matched all 19 fields on **10/10** new synthetic packets. GPT-6.1 Sol also matched 10/10. GPT-6.1 Terra matched 6/10, with three incorrect answers and one unusable call. On the nine packets with a usable Terra answer, Nori and Sol each scored 9/9 and Terra scored 6/9.

| System and saved attempts | All 19 fields | Original 11 | Owner 8 | Invalid calls |
| --- | ---: | ---: | ---: | ---: |
| [Nori](results/nori.jsonl) | 10/10 | 10/10 | 10/10 | 0 |
| [gpt-6.1-sol](results/gpt-6.1-sol.jsonl) | 10/10 | 10/10 | 10/10 | 0 |
| [gpt-6.1-terra](results/gpt-6.1-terra.jsonl) | 6/10 | 6/10 | 7/10 | 1 |

Each column scores whole packets from the same attempt. The [original task](../review-challenge/protocol.js) covers ledger totals, unresolved amounts, scope, priority, citations and the largest sender gap. The [eight added fields](protocol.js) split the gap by cause and identify the leading documented person, their amounts, accounts, transfers and source rows. Exact credit requires every field in the column. One paisa or one wrong citation loses credit. Lists are sets with no duplicates.

## What changed in Nori

[The earlier engine](https://github.com/rizamohamedt/nori/tree/2f10fc160daf22be811778ef43d41b2262037dd9) also scored [10/10 on the shared 11 fields](results/previous.json). Its adapter did not produce the eight new fields. The [new analysis](../../src/bank/analysis.ts) groups relationship gaps across accounts by the owner documented on each transfer date. Missing or conflicting ownership stays unassigned. The sender view, the person view and flagged subtotals reconcile to the same ledger.

In X01 the largest single sender gap was **499,222,941 paise**. The leading person had **751,596,614 paise** across two other accounts. Open **Senders → Relationship gaps by person** in the [local desk](../../docs/bank-sender-triage.md) to inspect all seven source rows. The ranking measures missing documentation and leaves filing priority unchanged.

## Where Terra differed

| Packet | Comparison with the [answer key](answers.json) |
| --- | --- |
| X04 | The answer omitted absent transaction `Tf5120` and its flag pointer `/flaggedIds/3`. |
| X05 | The runner recorded `unexpected-events-or-tool`. No usable answer was retained. The event category alone cannot tell us why. This counted as a failed attempt. |
| X06 | The family subtotal was 34,119,438 paise too high. The total gap, largest sender gap and relationship gap were each short by that amount. The matching amount on `T985f6` has no valid relationship on 15 March. One entry targets the account ID and the applicable sibling record starts on 16 March. |
| X10 | Documented other was 186,442,866 paise too high and both gap totals were short by that amount. The first action omitted `Ccbede` and `E2064a`. That booking was on 19 October, one day before the other relationship began. |

All nine usable Terra answers matched the top person, person amounts, account IDs, transfer IDs and person citations. The misses concern other fields. These comparisons describe the returned values. They cannot establish a model’s internal reasoning.

## How the test was held out

1. The [engine change](https://github.com/rizamohamedt/nori/commit/a028b2577cc17a9afe892c96bb9a6c9f3babaec9) preceded the [frozen design](https://github.com/rizamohamedt/nori/commit/3b429146a58f759a600e1b5feee9a9c9e2ce1abd), including the [plan](PLAN.md), [generator](generate.js), [reference calculation](reference.js), prompt and scorer.
2. One random [seed](seed.txt) instantiated all ten designed profiles. The [seed and key](https://github.com/rizamohamedt/nori/commit/0931a131a9a1fa04b9f3616fef01f2ecc6a12a98) were committed before any candidate run. The packets contain 13–21 credit rows and 13–19 evidence rows each, compared with 3–5 and 2–5 in the [earlier eight cases](../review-challenge/README.md). Five leading people span multiple accounts, three have one and two packets have no eligible person.
3. Nori received the original packets and ran its deterministic rules. Each hosted model received the same packet, explicit rules and JSON schema, without the key or Nori tools. The [runner](../paired/models.js) used Codex CLI 0.164.0, medium effort, one fresh session per packet, a 120-second timeout and no harness retries. The names identify the requested models. Backend versions were not independently attested.
4. A separate [Python calculation](check_key.py) from the packets and rules agreed with the fixed key on all 190 values. [Regression tests](verify.test.js) check each prompt hash, key, saved run digest, field error and table score. Hashes detect changes to these records but do not authenticate a remote service.

The exact packets were new when scored. The task and difficulty profiles were known. These are now public regression cases. A single run on ten related synthetic examples cannot establish general superiority, model repeatability or performance on real bank data. No live agent or approval flow was scored.

## Verify offline

Use Node 24.19+ and Python 3.11+ from the repo root. The first command prints the packets to the independent verifier. The second reruns Nori. The others rescore all saved attempts and check the evidence.

```sh
node eval/owner-challenge/protocol.js | python3 -I -B eval/owner-challenge/check_key.py
node eval/owner-challenge/run.js
node eval/owner-challenge/run.js eval/owner-challenge/results/*.jsonl
node --test eval/owner-challenge/verify.test.js
```

Load [X01.json](X01.json) in the local bank desk or run `node eval/bank-sender-triage.ts eval/owner-challenge/X01.json` for the [sender and person queues](../../docs/bank-sender-triage.md).

Optional fresh hosted calls consume account quota and can differ from the saved run. With the [existing CLI setup](../paired/README.md#optional-hosted-inference), run `node eval/paired/models.js MODEL --owner-challenge` once per requested model, replacing `MODEL` with the exact table ID. Keep any new output separate from the original evidence.

## Follow-up work on the same ten packets

Run `npm run score:owners` to repeat this offline check on Node 24.19+. The [workflow scorer](workflow.js) runs the production review, compares every answer with the original key and calls the same grouping function as **Follow-ups**. The fixed packets were already public when this feature was built.

| Packet | Relationship entries by account | Requests by documented owner and reason |
| --- | ---: | ---: |
| X01 | 3 | 2 |
| X02 | 3 | 2 |
| X03 | 3 | 2 |
| X04 | 3 | 2 |
| X05 | 4 | 4 |
| X06 | 4 | 3 |
| X07 | 2 | 2 |
| X08 | 0 | 0 |
| X09 | 0 | 0 |
| X10 | 7 | 3 |
| **Total** | **29** | **20** |

Six packets needed fewer relationship requests. The original checklist had one entry per account, documented owner and reason within a case. Grouping omits the account from that key, keeping the dates, amounts and citations inside the request. Missing records stay separate from conflicting records, including when both affect the same person on X05. Ownership gaps and unpriced tasks stay outside both counts.

All 19 answers still matched on 10/10 packets. The check also preserved every account entry exactly once and reconciled its group to the relationship gap in the answer key. Each packet went through two separate [temporary register probes](../paired/approvals.js). Ten scripted approvals produced ten verified mock filings. Ten denials produced none. Replaying each decision preserved its result.

This is a count of checklist entries. It does not measure time saved, actual requests sent, model performance or a live approval rate. [Walk through X01 and correct an owner](../../docs/bank-sender-triage.md#work-through-a-cross-account-correction).
