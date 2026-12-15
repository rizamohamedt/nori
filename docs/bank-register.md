# Reconcile the bank review workload

Use the [local register report](../eval/bank-register.ts) after a rehearsal to answer three questions. How many reports were filed? Which cases still need attention? Did separate uploads reuse the same original bytes?

```sh
node eval/bank-register.ts .live/rehearsal.sqlite
```

The report uses one read-only SQLite snapshot. It runs the [integrity checks](bank-storage.md) before returning JSON. Keep the file and the aggregate output on the trusted demo machine. There is no model call, network connection or change to the register.

To evaluate remaining time at a fixed instant, append `--as-of 2026-12-16T08:00:00Z`. Use UTC with whole seconds or three fractional digits. The timestamp must be at least as late as every recorded event. It changes the expiry calculation only. The report cannot reconstruct past decisions.

## Review the counts

`filed` and `unfiled` partition the workload. The six buckets in `byStatus` provide a second breakdown. Each shows its number of cases, partial ledgers and summed ledger, family and unattributed amounts. Amounts are decimal strings in integer INR paise so their sum stays exact across large registers.

| Bucket | What to check |
| --- | --- |
| loaded | No preview. Check the existing session and launch status before considering a new upload. |
| pending | A preview exists and the deadline has not passed. Inspect the original session for a native decision. |
| expired | The preview window has ended without a registered decision. The original proposal cannot authorize a new filing. |
| denied | The decision is final. Do not submit again. |
| documented | A verified receipt exists for a packet with documented family links. |
| unresolved | A verified receipt exists for a report that retains exceptions. Follow the cited action. |

`recovery` groups cases by those next steps. It also reports the shortest remaining window and longest overdue interval in milliseconds. A null interval means the corresponding bucket is empty. The register cannot determine whether a TrueForge session still exists. Imported cases lack their original event timestamps.

The report reconciles both partitions to the number of packets and to the sum of individual counted transfers. The `evidence` section checks all supplied credit rows against the sum of counted transfers, coalesced copies, out-of-scope rows and withheld rows. It shows missing flags separately. Neither a missing flag nor a group with conflicting amounts gets an invented value.

## Interpret repeated packets

`exactPacketBytes` counts byte-identical inputs across independent cases. It reports repeated groups, submissions after the first in each group, groups with multiple filings and groups with both a filing and a denial. An idempotent retry that reopens the same case adds no submission. A formatting change can produce a different digest.

For example, submitting [ordinary](../examples/bank/ordinary.json) twice with fresh handles and approving both produces two documented cases and a filed workload of 32,000,000 paise. The original packet contains only 16,000,000 paise. The result identifies one repeated group with two filings. These sums describe review work. They cannot establish additional transfers, a balance, exposure or the ultimate source of funds. The alert remains open.

No case IDs, input digests, raw statements or individual receipts are printed. Aggregate amounts for a single-case register can still reveal that packet’s totals. Exit code 0 means the report reconciles, 1 means verification or the time check failed, and 2 means the command arguments are invalid. A failed check returns no partial totals.

Use `node --test test/bank-register.test.ts` to exercise these rules on new temporary synthetic registers.
