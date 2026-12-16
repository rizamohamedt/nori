# Transfer checks

Run `npm run score:transfers` on Node 24.19 or later. No credentials, model calls or persistent register are needed. The [12 synthetic inputs and answer keys](cases.json) use the [bank rubric](../../docs/bank-rubric.md). They are public regression cases. They were fixed before scoring and have no external judge labels.

## Results

| Offline check | Result |
| --- | ---: |
| Exact valid reports | 10/10 |
| Rejections at intake | 2/2 |
| Required source references matched | 57/57, zero extras |
| Absolute total error | 0 paise |
| Unsupported attributions | 0 |
| Approval and replay produced one matching mock filing | 10/10 |
| Denial and replay produced no filing | 10/10 |

The ten valid inputs contain 15 counted transfers. Together they exercise all six verdicts and all nine follow-up categories. Each link is scored in its own context. The 57 references include 47 attached to counted transfers, plus excluded credits and unused evidence. Follow-up priority and its sources are graded separately. [The adapter](fixtures.ts) expands the row IDs in the answer key to their original facts. It does not ask the reviewer which rows to use.

The [scorer](score.ts) uses the same packet twice in separate disposable registers, once for each scripted decision. The [register probe](../paired/approvals.js) checks the pending state, repeats the decision, inspects the filing count and verifies the receipt. Neither branch tests a person or a model.

## Try a difficult case

Generate an upload containing just the input. Keep the trailing newline so the live observer can check its digest.

```sh
node eval/bank-rehearsal.ts paisa-dispute > paisa-dispute.json
```

Open **Case B** in the bank desk and load that file. C1 and C2 disagree by a single paisa on B01. Both stay out of the total. B02 is missing. B03 is present but names the wrong recipient. The only counted credit is the unflagged B04 for ₹125.60. It has a documented family link. The ledger is partial.

Request corrected copies first, then the missing statement and the scope check. If the analyst denies filing, the register should show no filing. A correction requires a new proposal.

Other valid names are `leap-day`, `same-name`, `year-turn`, `staggered-proof`, `scope-first`, `overlap`, `untrusted-note`, `matching-majority` and `matching-records`. The two invalid inputs never qualify as live sessions.

For a **separate live rehearsal**, see the [read-only observer](../../docs/bank-live.md). A run on these published cases measures repeatability. Use independently prepared packets for a blind evaluation.
