# Which evidence changes the review?

Open a cited evidence row in the [bank desk](../README.md) to inspect one hypothetical omission. The preview, original evidence and mock register stay unchanged. A conflict disappearing after a document is omitted does not tell the analyst which document to trust.

## A worked omission

In the [same-name sample](../examples/bank/decoy.json), O1 and R1 jointly support C1 through C3. Without O1 those bookings lack a documented owner. Without R1 they lack a documented relationship. In either simulation the documented family subtotal falls by ₹1,20,000. C4 still lacks an owner and the counted ledger stays at ₹1,60,000.

**Never sum the scenarios.** Both rows support the same bookings. Adding those two reductions would exceed the entire ledger.

## How to read the result

The read-only route `GET /api/bank/:handle/sensitivity` returns the case handle and digest, original ledger and family paise, the partial flag, and one result per evidence row. Each simulation starts with the original packet. No model runs or approval decisions are involved.

| Field | Meaning |
| --- | --- |
| `supportCount` | Number of counted transactions citing this row in the original report, including conflicting evidence and contextual assertions. |
| `affected` | Changed verdicts with the transaction ID, cited credit rows and original amount. A new verdict can leave the monetary totals unchanged. |
| `gainedFamilyPaise`, `lostFamilyPaise` | Amounts entering and leaving the documented family subtotal in this comparison. Check both for offsetting changes. |
| `deltaFamilyPaise` | Hypothetical family subtotal less original subtotal. Positive values can follow a suppressed conflict. |
| `conflictsRemoved` | Transactions going from an ownership or relationship conflict to a non-conflict verdict. A missing link may remain. |
| `revealedEvidenceIds` | Relationship rows newly reached when an owner dispute no longer stops the check. Inspect them even if a second conflict remains. |

The effect is `verdict_change` if any counted classification changes. With no such change, a cited assertion is `assertion_only`, an uncited record is `unused`, and a cited ownership or relationship record is `redundant_support`. Redundancy here means the same verdict would remain. That verdict can itself be a conflict.

## Checks and limits

[The implementation](../src/bank/sensitivity.ts) first checks the supplied report against the original packet. It examines each booking's active ownership and relationship groups independently. Omitting a record cannot change the verdict if the same fact still has another citation or at least two distinct facts still conflict. Only potentially consequential omissions require another ledger review. The [differential tests](../test/bank-sensitivity.test.ts) compare this shortcut with exhaustive replays across overlapping coverage, repeated records and competing facts.

The booking sequence, account IDs, dates, amounts, credit citations, gross total and partial status must remain stable. The signed family change must equal gains less losses and the opposite change in the remaining amount.

Run `node --test test/bank-sensitivity*.test.ts` to check the examples and the [100-credit, 100-record profiles](../test/bank-sensitivity-load.test.ts). Each timing is the median of three local computations. It excludes the HTTP round trip, rendering, database reads and agent execution. Timings depend on the machine and do not establish a production service level.
