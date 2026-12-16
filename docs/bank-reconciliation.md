# Independent bank reconciliation

Before returning a pending preview and again before writing a new mock filing,
the [register](../src/bank/store.ts) checks the report against the validated
packet in the same SQLite transaction. Replaying the original reviewer can
detect a changed report, but a repeatable calculation error can survive replay.

The [second calculation](../src/bank/reconcile.ts) uses the
[bank rules](bank-rubric.md) without calling the reviewer or its evidence backend.

- Check flags against every supplied transaction ID, including excluded credits.
- Apply recipient and date scope before comparing copies. Count agreeing copies
  once, withhold conflicting copies, and check the partial marker and source rows.
- Resolve owners and relationships on each booking date. Check the verdict,
  person, role and supporting row IDs, even when two bookings have equal amounts.
- Add the documented family and remaining amounts separately. Check both
  subtotals and their sum in integer paise.
- Check which assertions were current for each booking and which evidence
  went unused. An assertion records a claim. It cannot establish a link.
- Rebuild every applicable follow-up in priority order. Compare each action ID
  and its exact source set, including missing flags at their original positions.

A disagreement stops the operation with a category such as `dated evidence`
or `paise totals`. The loaded case stays available for inspection. An existing
pending proposal can still be denied. Completed decisions retain their original
receipts. A correctly reported gap or conflict can still be filed as unresolved
after approval.

Both calculations rely on the same input validation and supplied records.
This check cannot authenticate the records, establish the truth of a claim,
determine funds origin or independently grade the wording of the report.
It adds no approval, schema field or export field.

Run `node --test test/bank-reconcile.test.ts` to exercise the checks, including
a simulated reviewer that repeatedly adds one paisa and a pending proposal
created before the check was introduced.
