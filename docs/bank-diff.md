# Compare two revisions of a bank alert

Use the [local comparison command](../eval/bank-diff.ts) when a corrected synthetic packet arrives. It reviews both files in memory. It never creates a session, requests approval or changes the register. A comparison cannot amend an existing filing.

## Run the examples

From the repository root, put the original packet first.

```sh
node eval/bank-diff.ts examples/bank/ordinary.json examples/bank/decoy.json
node eval/bank-diff.ts --details examples/bank/ordinary.json examples/bank/decoy.json
node eval/bank-diff.ts examples/bank/ordinary.json examples/bank/conflict.json
```

| Revised packet | Ledger change in paise | Change in documented family credits in paise | What to review |
| --- | ---: | ---: | --- |
| [Same display name](../examples/bank/decoy.json) | 0 | −4,000,000 | The sender account changed on row `C4` at `/credits/3`. The dated ownership record no longer supports that transfer. |
| [Conflicting credits](../examples/bank/conflict.json) | −4,000,000 | −4,000,000 | The reviewer withholds the disputed transfer. The revised ledger is partial. The decrease reflects an excluded contribution and gives no evidence of a debit. |

## Read the result

- The default JSON [summary](../src/bank/delta-summary.ts) omits entity and row IDs. `inputDigest` identifies the exact UTF-8 bytes of both files by SHA-256. Keep the digests, totals and any detailed output private.
- `change` is the revised amount minus the original amount in integer paise. `turnover.added` and `turnover.removed` show offsetting movements even when the net is zero. Check `before.partial` and `after.partial` before interpreting the totals.
- `priority` compares the first recommended follow-up and indicates whether the list of actions or targets changed. `flaggedChange` concerns only flagged transfers. Changing a flag can change that subtotal while the ledger stays fixed.
- `ledgerFirst` and `evidenceFirst` replay the edits in both orders. A nonzero `interactionPaise` means the attribution effect of updated evidence depends on which bookings it was applied to. Check `interactingTransfers` for effects that cancel out. These intermediate calculations cannot support a filing.
- `--details` returns the [full comparison](../src/bank/delta.ts) with source IDs, pointers into each packet, changed field names, individual transaction movements and follow-up targets. Inspect the original rows at those pointers. The command omits submitted prose.

## Input and exit status

Supply two regular UTF-8 JSON files up to 128 KiB each. Both must pass the [bank packet contract](bank-contract.md) and share the same case ID, recipient account, recipient person and review dates. The command rejects symbolic links. Use `--` before the two paths if a name begins with a dash.

| Exit | Meaning |
| --- | --- |
| 0 | One comparison on standard output. Changes, including partial results, are valid outcomes. |
| 1 | A JSON error on standard error and no comparison. `input` identifies the first or second file when applicable. Check the indicated packet with [bank-lint](../eval/bank-lint.ts). For `incompatible_scope`, choose two versions of the same case. |
| 2 | Invalid arguments. Read the usage message on standard error. |

Run `node --test test/bank-diff.test.ts test/bank-delta*.test.ts` to verify the examples, byte limits, failure handling and reconciliation checks.
