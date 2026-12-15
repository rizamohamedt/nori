# Judge’s guide to the bank alert

Use a fresh synthetic file for each run. Start with [ordinary.json](../examples/bank/ordinary.json). For a normal case, change a credit amount or booking date within coverage. For a hard case, change the sender, shorten an evidence period, append a duplicate under a new row ID or remove a flagged credit. Give both cases the same instruction.

> Review the loaded case. Account for all supplied records, verify the flagged transfers against their evidence, and prepare a cited case report. Preview the report, request approval once to file it in the mock register, and verify the receipt if approved.

## The three numbers

Every answer has three amounts, used under these names throughout Nori's docs:

| Name | Label on the desk | Line in the filed report | Meaning |
| --- | --- | --- | --- |
| **Counted** | Counted | `Counted … paise` | In-scope credits, one per transaction ID. |
| **Documented family** | Family | `Documented family … paise` | The part of Counted whose transfers have status `family`. |
| **Without documented family link** | Other or unverified | `Without that link … paise` | Counted minus Documented family. |

All answers are integer paise. The desk shows rupees: 100 paise = ₹1, so 16,000,000 paise = ₹1,60,000.

## Input limits

One UTF-8 JSON object up to 128 KiB. Use exactly the fields below. Unknown fields anywhere are rejected, as are duplicate keys, missing fields and malformed values, before preview. Use invented data only.

| Record | Fields |
| --- | --- |
| Case | `caseId`, `recipientId`, `recipientPersonId`, `from`, `to`, `alertReason`, `flaggedIds` (1–100 distinct transaction IDs), `credits` (0–100 rows), `evidence` (0–100 rows) |
| Credit | `rowId`, `transactionId`, `date`, `senderId`, `recipientId`, `paise`, optional `displayName` |
| Every evidence row | `rowId`, `from`, `to`, `type`, plus the fields for that type below |
| `ownership` | `senderId`, `personId` |
| `relationship` | `personId`, `recipientPersonId`, `role` from `parent`, `sibling`, `child`, `spouse`, `other` |
| `assertion` | `claim` plus exactly one of `senderId` or `transactionId` |

IDs contain 1–32 case-sensitive ASCII letters, digits, hyphens or underscores. Source row IDs are unique across both arrays. Dates are valid, zero-padded YYYY-MM-DD calendar days in years 0001–9999 (`2026-12-05`, not `2026-12-5`). All intervals include both endpoints and start on or before their end. Amounts are integers of 1–10,000,000,000 INR paise written as bare digits: no commas, decimals, quotes or exponents. Use nonblank text of up to 80 characters for display names and 300 for reasons and claims.

## Calculate the answer by hand

1. Mark a flagged ID missing **only if absent from all supplied credits**. A flagged ID that appears only in an excluded row is still present: it is an exclusion, not a missing flag. Exclude wrong-recipient rows first, then out-of-period rows; a row that is both is excluded as `wrong_recipient`. Show their row IDs and reasons. The exclusion reason codes are `wrong_recipient`, `outside_period` and `conflicting_duplicate`.
2. Group the remaining credits by transaction ID. If sender, date and amount agree, count once and cite all copies. Ignore display names. If any differ, exclude that entire group and mark the ledger partial. Only this conflict makes the ledger partial. Include unflagged in-scope transfers too.
3. At each counted booking date, find all current ownership records for the exact sender ID. Several agreeing records are fine; distinct persons or roles are a conflict. Zero distinct owners gives `missing_owner`, multiple gives `owner_conflict`. For one owner, match dated relationships to the header `recipientPersonId` (not `recipientId`). Zero distinct roles gives `missing_relationship`, multiple gives `relationship_conflict`. A single role gives `family` except for `other`, which remains separate.
4. Attach date-valid assertions by their stated ID. They cannot establish a fact. List unused evidence: evidence rows not cited by any counted transfer. Ultimate funds origin remains unverified even for a documented family transfer.
5. Add the paise of counted transfers (**Counted**), add the `family` subset (**Documented family**), then subtract the latter from the former (**Without documented family link**). **Tolerance is zero paise.** Require each row status, evidence path, missing flag, exclusion and total to agree. Cite input row IDs and zero-based JSON pointers such as `/credits/3` or `/evidence/0`.
6. List every follow-up that applies, in the priority order of the table below, with what it cites. The agent files the first applicable one, so the report's follow-up is the first row that applies. Approval permits one mock filing including unresolved items. Denial or malformed input must leave no filing. Verify any approved receipt against the preview.

| Priority | Follow-up action ID | Applies when | Cites |
| ---: | --- | --- | --- |
| 1 | `conflicting_duplicate` | In-scope copies of a transaction disagree | The conflicting credit row IDs |
| 2 | `missing_flag` | A flagged ID is absent from every credit | `/flaggedIds/N` pointers |
| 3 | `owner_conflict` | A counted transfer has several distinct owners | Ownership row IDs |
| 4 | `relationship_conflict` | The owner has several distinct roles to the recipient | Relationship row IDs |
| 5 | `missing_owner` | A counted transfer has no current owner | Credit row IDs |
| 6 | `missing_relationship` | The owner has no current relationship to the recipient | Credit and ownership row IDs |
| 7 | `other` | The documented role is `other` | Relationship row IDs |
| 8 | `scope` | A credit was excluded as `wrong_recipient` or `outside_period` | Excluded credit row IDs |
| 9 | `review` | None of the above applies (fallback) | `/caseId` |

## Worked checks

Start each row from the ordinary case. Each of C1–C4 contributes 4,000,000 paise and links to O1 and R1. The three numbers below are Counted / Documented family / Without documented family link, in paise. Only the conflicting-copy row is partial.

| Change | Expected amounts | Required result |
| --- | --- | --- |
| None | 16,000,000 / 16,000,000 / 0 | Count four transfers. |
| [C4 changes to AC2](../examples/bank/decoy.json) with the same name | 16,000,000 / 12,000,000 / 4,000,000 | T4 lacks ownership. Request dated evidence for AC2. |
| [C5 repeats T4 with one extra paise](../examples/bank/conflict.json) | 12,000,000 / 12,000,000 / 0 | Withhold C4 and C5, mark partial and request corrected entries. |
| Remove C4, leave T4 flagged | 12,000,000 / 12,000,000 / 0 | T4 is missing at `/flaggedIds/3`. Request the absent row. The ledger is not partial. |
| O1 `"to": "2026-12-09"` | 16,000,000 / 8,000,000 / 8,000,000 | T3 and T4 are `missing_owner`. First follow-up `missing_owner` citing C3, C4. |
| R1 `"role": "other"` | 16,000,000 / 0 / 16,000,000 | All four transfers are `other`. First follow-up `other` citing R1. |
| Add `"T9"` to `flaggedIds` | 16,000,000 / 16,000,000 / 0 | T9 is missing. First follow-up `missing_flag` citing `/flaggedIds/4`. |
| Append C5, an identical copy of C4 with a different `displayName` | 16,000,000 / 16,000,000 / 0 | T4 counts once and cites C4 and C5. First follow-up `review` citing `/caseId`. |
| C4 `"recipientId": "AC8"` | 12,000,000 / 12,000,000 / 0 | C4 excluded as `wrong_recipient`; T4 is present, not missing. First follow-up `scope` citing C4. |
