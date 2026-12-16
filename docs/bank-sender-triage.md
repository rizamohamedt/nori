# Which sender accounts need evidence first?

Use the [local command](../eval/bank-sender-triage.ts) on one synthetic packet before filing. It reads the original file and writes JSON or CSV to standard output. It never opens a register, starts a session, contacts a sender or changes a decision.

```sh
node eval/bank-sender-triage.ts examples/bank/decoy.json
node eval/bank-sender-triage.ts --csv examples/bank/conflict.json
```

In [Same name](../examples/bank/decoy.json), AC1 accounts for ₹1,20,000 of the ₹1,60,000 ledger. Its family links are documented. Only AC2 appears in the queue. To check its ₹40,000 gap, open C4 at `/credits/3` and look for ownership evidence covering 15 December 2026. The shared display name proves nothing about the owner.

## Read the queue

1. Check `partial`, `priority` and `unpriced` first. In [Conflicting rows](../examples/bank/conflict.json), the queue is empty but C4 and C5 disagree. The ledger is partial and the first action is still `conflicting_duplicate`. Missing flags and out-of-scope rows also get follow-ups without amounts.
2. Review `senders` in descending order of counted paise with missing or conflicting ownership or relationship evidence. Ties favor more flagged paise, then ascending case-sensitive account ID. Each booking identifies the reason, next step, date, transaction and source rows. A non-null `flagPointer` locates the transaction ID in the alert. Unflagged bookings count too.
3. Check `other` separately. A documented other relationship needs review even though there is no evidence gap. For the counted ledger, `familyPaise + otherPaise + gapPaise = ledgerPaise`. The flagged gap is already included in the gap total.

The order helps an analyst choose records to check. It leaves the [case action priority](bank-rubric.md#calculate-the-answer-by-hand) intact. The amounts measure gaps in documentation. They cannot establish risk, loss, funds origin or misconduct.

## Trace the same person across accounts

In **Senders**, expand **Relationship gaps by person**. The JSON field `people` ranks documented owners by their total relationship gap, then flagged gap, then ascending ASCII person ID. Each entry lists the affected accounts, transactions and source rows. Agreeing credit copies add citations but count once. A change of owner takes effect on the dates in the evidence.

`ownerGapPaise` covers missing or conflicting ownership. That money stays outside the person ranking. `relationshipGapPaise` covers missing or conflicting relationships for bookings with a single documented owner. These two amounts sum to `gapPaise`. The person and sender views describe the same money.

The agent's `inspect_evidence` summary includes the leading person's amounts, counts and up to three row IDs. The desk and JSON have the full list. The filing order and approval requirements stay the same.

## Work through a cross-account correction

1. Start the local desk with `npm start`. Open [Across accounts](http://127.0.0.1:4280/bank/?sample=X01) and run Case A. This loads the exact [X01 packet](../eval/owner-challenge/X01.json). All decisions here are simulated.
2. Open **Follow-ups**. The first priority still concerns missing ownership. Under the relationship request, expand `Pa900c`. Two accounts need the same kind of proof for the same person. Their separate dates, amounts and source rows appear together under ₹75,15,966.14. A conflict and a missing record remain two different requests, even for the same person.
3. Deny the proposal. Choose **Compare corrected evidence**. In the synthetic draft, change only `personId` on rows `Edea83` and `E2a175` from `Pa900c` to `PNEW`. Compare the draft with the denied report.
4. Every transfer verdict and ledger total stays fixed. The largest relationship gap now belongs to `P19cf9` at ₹49,92,229.41. Inspect the three affected bookings to see the reassignment. The original denial stands. Filing a corrected report requires a new proposal and decision.

The [workflow check](../eval/owner-challenge/workflow.js) counts the groups in **Follow-ups**. Each starts with a single packet. A person ID on another alert has no effect on this case.

## Use the export

In the bank desk, open **Senders** for dates, reasons and supporting rows. Choose **Download follow-ups (CSV)** under **Evidence breakdown** for the full worklist. The link appears whenever there is a task, even if the only issue is an absent flag. Downloading reads one checked local snapshot. It never polls TrueForge or records a decision. Refresh the register first if you just acted in TrueForge.

The first 14 CSV columns keep their original order. Five columns follow them.

| Column | Meaning |
| --- | --- |
| `action_id` | Recommended action for this item. Case priority can differ. |
| `case_status` | Local register state at download. The command reads only the packet and always reports `unverified`. |
| `follow_up_status` | Only the selected action can be in a preview, denied or expired preview, or mock filing. Other steps stay `suggested`. |
| `action_pointers` | Input locations cited for this specific step. The broader booking evidence remains under `sources`. |
| `person_rank` | Rank across documented owners for relationship gaps only. Filter by rank and reason to reconstruct a grouped request. Ownership gaps, other relationships and unpriced tasks have no person rank. |

A mock filing records a recommendation. It leaves the alert open and contacts nobody. Keep the [verified filing](bank-verification.md) separately for its receipt and approval details.

CSV has one line per affected booking, followed by any unpriced tasks. Only bookings with evidence gaps carry a sender rank. A documented `other` booking stays unranked even if another booking from that account has a gap. Sum the two paise columns separately. Identical copies share one amount and retain all credit citations. Blank amounts mean no value was assigned.

Text prefixes preserve literal IDs such as `tx:001`. Each cited row has the form `row:C4@/credits/3`. If there are no tasks, CSV contains only the header. Use JSON to see the digest, totals and priority in that case.

Keep both outputs private. They include identifiers, financial figures and the SHA-256 digest of the original input. Neither contains display names, assertion text or the alert narrative. The digest identifies the input bytes and gives no assurance of approval.

Supply one regular UTF-8 [bank packet](bank-contract.md) up to 128 KiB. Use `--` before a path beginning with a dash. Exit 0 means the report was produced, 1 means the file or review failed, and 2 means invalid arguments. Use `node eval/bank-lint.ts packet.json` to diagnose input errors.

Run `node --test test/bank-sender-triage.test.ts` to check the [worked cases](../test/bank-sender-triage.test.ts).
