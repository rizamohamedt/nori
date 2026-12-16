# Reading the bank analysis

[The reviewer](../src/bank/engine.ts) classifies each counted transaction. [The analysis](../src/bank/analysis.ts) turns those results into checks and drilldowns. Neither step changes the bank alert. All examples use synthetic INR credits.

## Tie the import to the ledger

1. Start at the raw credit count. Each credit belongs to one category. Add counted transactions, extra copies of identical transactions, rows withheld for conflicting copies and rows excluded for scope. The sum must match the raw count. A conflict between two copies withholds both rows.
2. For every counted booking, compare the cited sender, date, recipient and paise with the import. Differences block the analysis even if the monetary errors cancel out.
3. Add the flagged and unflagged subtotals. Their gross, documented-family and remaining amounts must each reconcile to the corresponding ledger totals. Scope exclusions, withheld groups and missing IDs contribute no amount. A partial ledger cannot show how much the withheld transfer was worth.
4. For a flagged ID, a counted group takes precedence over an excluded copy. A withheld group takes precedence over scope exclusions. An excluded ID is still present. Only an ID absent from all credit rows is missing. Check the original flag array at the zero-based pointer in its sources.

## Follow an amount

**Other or unverified** includes two different amounts. **Documented other** has a dated owner and a single recorded non-family role. **Evidence gaps** covers missing or conflicting ownership and relationship records. The flagged amount is already included in the gap total.

Use **Evidence gaps only** to isolate those transfers. **Senders** ranks their accounts by total gap, then by flagged gap, then by account ID. Expand an account to inspect its transaction IDs and credit rows. The [sender command](bank-sender-triage.md) uses the same calculation. The agent receives the split and a bounded summary of the largest gap.

Use **Follow-ups** to see the first action and its sources. The [priority rules](bank-rubric.md#calculate-the-answer-by-hand) still apply even when a different issue affects more counted money. Excluded copies, missing flags and withheld groups have no assigned amount. When a transfer has both a counted copy and a scope exclusion, check the cited row IDs.

The [same-name packet](../examples/bank/decoy.json) has four flagged rows of 4,000,000 paise each. O1 and R1 establish the two links for AC1 on C1, C2 and C3. AC1 contributes 12,000,000 paise or 75% of counted credits. C4 contributes the remaining 4,000,000 paise under AC2. Both accounts use the same label. Look at the sender IDs before drawing conclusions.

- **Sender** groups only by sender account ID. The owner list records unique, supported links on the specific booking dates. Missing and disputed ownership can make the sum by owner smaller than the account total. Separate dates do not establish continuous ownership.
- **Share** allocates 10,000 basis points across counted accounts. Whole basis points come first. Remaining points go to accounts with the largest fractional remainders, with ties broken by ascending account ID. One basis point equals 0.01%. Very small transfers can display a zero share. Use the paise column for exact amounts.
- **Day** groups by booking date. Cumulative credits add only observed, counted bookings. Missing dates say nothing about account activity. There is no opening balance, debit ledger or source-of-funds verification.
- **Follow-up** groups the remaining amount by sender, issue and supported owner. Each request names the affected dates and source rows. A documented “other” role calls for separate review. The list starts with the issues prioritized by the case report, then the largest affected amounts.

## Check a missing link on one booking

Open a counted transfer in the ledger or compare it across cases. If the owner is missing, the desk checks for ownership records for that sender account. If the relationship is missing, it checks for records linking the documented owner to the recipient person.

The desk distinguishes an absent record from a gap in dates. Expand the nearest earlier or later record to inspect its original fields. Additional records appear under **More records outside this date**. These rows cannot establish a link for this booking.

For example, in a draft of the [ordinary packet](../examples/bank/ordinary.json), change O1’s end date to `2026-12-10`. O1 still covers T3 on that date, so it stays out of **Unused evidence**. Open T4 to see why O1 cannot support the ₹40,000 booking on 15 December.

## Inspect unused evidence

The date reasons below compare evidence coverage with **counted booking dates** for matching IDs. They do not refer to the system clock. Both endpoints of the evidence window count.

| Reason | Check |
| --- | --- |
| `expired`, `future`, `between_dates` | The evidence range ends before every candidate booking, starts after every booking or falls in a gap. |
| `other_recipient` | The relationship names a different recipient person. Compare the header and the cited row. |
| `no_sender`, `no_transaction` | No counted credit has the required account or transaction ID. |
| `no_owner` | No counted credit has a unique documented owner matching this relationship. |

An assertion can be relevant to a booking without proving either link. A name collision means different counted sender IDs share an exact display string. It establishes neither a relationship nor suspicious behavior. [Run the worked checks](../test/bank-analysis.test.ts) with `node --test test/bank-analysis.test.ts`.
