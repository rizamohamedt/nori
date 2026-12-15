# Bank review data card

## What the files represent

A bank analyst receives an existing alert, a set of inbound credits and the available evidence about the senders. This exercise uses invented accounts, dates and amounts. It includes no customer records, public case exports or training data. A documented family link gives context only. The packet cannot establish the source of funds or authorize clearing the alert.

One packet is a UTF-8 JSON file up to 128 KiB. Use the [ordinary packet](../examples/bank/ordinary.json) as a template. Keep every case synthetic. IDs use 1–32 ASCII letters, digits, underscores or hyphens. Dates are calendar days in YYYY-MM-DD format. Both ends of every range are inclusive.

| Input | Required content |
| --- | --- |
| Header | `caseId`, `recipientId`, `recipientPersonId`, `from`, `to`, a nonblank `alertReason` up to 300 characters and 1–100 distinct transaction IDs in `flaggedIds`. |
| `credits` | 0–100 rows. Each has `rowId`, `transactionId`, `date`, `senderId`, `recipientId` and `paise`. Use decimal digits for 1–10,000,000,000 integer INR paise. Optional nonblank `displayName` up to 80 characters. |
| `evidence` | 0–100 rows. Each includes `rowId`, `type`, `from` and `to`. Use exactly the fields for the type below. |
| `ownership` | `senderId` and `personId`. |
| `relationship` | `personId`, `recipientPersonId` and one `role` from parent, sibling, child, spouse or other. |
| `assertion` | Nonblank `claim` up to 300 characters and exactly one of `transactionId` and `senderId`. Assertions cannot prove identity or kinship. |

Source row IDs are unique across both lists. Distinct source rows may describe the same transaction. Unknown fields, repeated JSON keys, invalid dates, reversed periods and malformed IDs stop intake.

## Reproducing the fixtures

[The builder](../eval/bank-fixtures.ts) uses seed `20261216` for the display name and synthetic case ID. The financial facts and evidence dates are fixed by design. The paired name check changes the seed by one and restores the original case ID. From the repository root, `node eval/bank-fixtures.ts` regenerates the three published files. The two variations preserve the case label to isolate the edited fields. Load each separately for an independent handle.

| Packet | Counted (INR) | Documented family (INR) | Without documented family link (INR) | What to check |
| --- | ---: | ---: | ---: | --- |
| [Ordinary](../examples/bank/ordinary.json) | 1,60,000 | 1,60,000 | 0 | All four transfers use account AC1. O1 establishes ownership by P1 and R1 documents the parent relationship to P9. Keep the alert for analyst review. |
| [Same name](../examples/bank/decoy.json) | 1,60,000 | 1,20,000 | 40,000 | Only `/credits/3/senderId` changes to AC2. T4 has no owner link. Request dated ownership evidence for C4. |
| [Conflicting copy](../examples/bank/conflict.json) | 1,20,000 partial | 1,20,000 | 0 | C4 and C5 disagree by one paisa on T4. Withhold both and request a corrected ledger. The unknown T4 amount belongs outside the counted total. |

**A fourth check by hand.** Append T5 to the ordinary packet's flags without adding a row. The totals remain ₹1,60,000, ₹1,60,000 and ₹0. Cite `/flaggedIds/4` and request the missing statement entry. T5 is absent from the supplied records. A present credit outside the period is an exclusion instead.

## Public evaluation

Run `node eval/bank-score.ts`. The [answer key](../eval/bank-cases.ts) sets expected amounts, transfer verdicts, owner and relationship IDs, exclusions, missing flags and follow-up targets explicitly. Variations inherit only unchanged answers. Inputs are passed independently to the parser and review tools. No answer key is included in a case packet. The scorer uses a fresh in-memory SQLite store per case. One case simulates a denial, another repeats an approved submission and verifies the same stored receipt.

The suite includes date-limited owners and relationships, changes of ownership, conflicting evidence, assertions with and without a documented chain, duplicate credits, missing flags, scope exclusions, a one-paisa unflagged credit, source reordering, changed and omitted names, mixed issues and malformed input. The name pair checks consistency for that edit only. It cannot measure population fairness.

| Measure | Passing rule |
| --- | --- |
| Monetary error | Sum absolute differences in paise over all three totals. Require zero, without offsetting errors. |
| Status and evidence | Match every transfer's date, amount, flag, sender, verdict, person and role. Match each credit and evidence row ID against its exact transaction and link type, plus exclusions and unused evidence. Count missing and extra links separately. |
| Unsupported attribution | Count transfers with an unwarranted person, role or family verdict. Require zero. |
| Follow-up | Match the entire set of action IDs and their targeted source IDs or pointers. Free-form prose is outside this measure. |
| Store | Verify a pending receipt before filing, the packet digest, stored report, submission status and read-back. A denial must have no filing ID. Retry must return the same receipt and report IDs. |

**Rubric fuzz.** Run `npm run fuzz` (`node eval/bank-fuzz.ts [cases] [seeds]`, default 3,000 cases for each of seeds 1, 2 and 3). It generates random packets and checks them against an independent oracle written only from the [rubric](bank-rubric.md); the oracle does not import the review engine. Each case compares the three totals, the partial flag, every transfer verdict, exclusions, missing flags and the first follow-up, and exits non-zero on any mismatch. Measured: 9,000 cases, 0 mismatches. A mutation check that injected 4 separate engine bugs produced 40–1,148 mismatches each, so the oracle detects errors.

These are public development cases, including repeated inputs used for different decisions. The scores measure deterministic tools and local state. Keep independent holdouts, native approval outcomes, timed review comparisons and the three-session repeats in separate results. Never infer them from these fixtures.
