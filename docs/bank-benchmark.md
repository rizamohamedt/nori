# Synthetic context benchmark

Run `node eval/bank-benchmark.ts` from the repository root. The [benchmark](../eval/bank-benchmark.ts) uses the validator and deterministic review rules with no inference, database or external service. A failed full-evidence answer exits nonzero and identifies the family, seed, input variant and failed fields.

## Question

What can an analyst establish with only the alerted credits, the complete supplied ledger or the ledger plus dated evidence? Compare the same [generated packets](../eval/bank-benchmark-data.ts) and full answer keys under three information conditions.

| Condition | Information available |
| --- | --- |
| Alert only | Header, flags and credit records matching flagged transaction IDs. Display names and evidence are withheld. |
| Ledger only | Header, flags and every credit row. Display names and evidence are withheld. |
| Evidence table | The entire input packet, including dated links and customer assertions. |

The first two conditions deliberately remove information. Their differences describe what the inputs allow. An exact zero family subtotal can occur even with no documents. Neither comparison estimates a model's accuracy or time saved by an analyst.

## Inputs and answer keys

The generator creates 60 base cases and 60 paired variants. The public development and challenge sets each have five distinct families and six separate seeds. Both sets are visible in source. An independent blind evaluation would require new inputs and previously unseen answers.

| Split | Seeds | Families |
| --- | --- | --- |
| Development | 1, 14, 23, 36, 41, 58 | Complete evidence, owner expiry, same-name claim, wrong relationship recipient, repeat with changed label |
| Challenge | 63, 72, 95, 104, 117, 132 | Maximum counts, account handover, conflicting links on different days, conflicting duplicate plus missing flag and scope exclusion, opposing coverage gaps |

Each seed controls booking dates, flag selection and amounts. In the maximum-count family, 50 accounts each have two credits and two records establishing ownership and relationship. The ledger in paise is `50 × 10,000,000,000 + 1,275 + 50 × seed`. Depending on the seed, 50 or 100 transactions are flagged. The other families have three base credits and inject specific exceptions. Expected postings, verdicts and source IDs come from the scenario construction. The generator never calls the matcher for answers.

The variant reverses all three arrays and removes display names or assigns one common label. The missing-flag pointer moves with the original flag. A pair passes only when both inputs match the full answer. This checks stability under these combined edits. It cannot isolate each edit's effect or measure population fairness.

## Reading the measurements

- **Exact gross and family subtotal** count variants with zero paise difference on the respective subtotal.
- **Exact case** requires the [grader](../eval/bank-grade.ts) to match transfer details, attribution, all three amounts, missing flags, exclusions, partial status, citations and follow-up sources. The benchmark also checks which follow-up comes first.
- **Absolute error** sums absolute differences across the three money fields. It catches cancellation and measures field error, not financial loss.
- **Evidence links** count the expected typed links present, with extras reported separately. Unsupported attributions include a wrong person, wrong role or unwarranted family verdict.

The same rules determine the evidence table used by the live agent. To assess the agent separately, inspect its selected follow-up, native approval event and actual receipt. See the [bank testing guide](bank-data.md) for the public register tests. Live-session performance and a human's choice of action cannot be inferred from this benchmark.
