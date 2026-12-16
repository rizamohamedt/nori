# Verify a mock bank filing

Use a synthetic packet and a trusted local installation. Only confirmed, filed reports have an **Export filed report** link. Pending, expired without approval and denied proposals cannot be exported. Rehearsal exports say `rehearsal`. A live export says `trueforge`. Neither mode clears an alert.

## Verify without running a model

1. After approving a proposal, refresh the original case. Record the input digest, proposal ID, receipt ID and export digest from the desk independently of the saved JSON.
2. Save the export and keep the original input bytes. The filename identifies the report. Use **Check saved report** on the same case to compare the bytes locally, or run the command below in the repository root with the actual file paths. Use the third argument for the separately retained 64-character lowercase export digest.
3. Check the mode and status. Confirm that `anchored` is true if you supplied the digest. A confirmed report with missing or contradictory evidence must stay unresolved.

```sh
node eval/bank-verify.ts packet.json filing.json "$EXPECTED_SHA256"
```

Omit the last argument to check internal consistency only. Exit code 0 means the [verifier](../src/bank/verify.ts) reconstructed the same credited amounts, status, source links, action and report digest. Code 1 indicates unreadable files or a mismatch. Code 2 indicates a usage error. Reformatted JSON or changed line endings fail the byte comparison even if the fields look identical.

## Prepare an analyst handoff

Use `--handoff` with the original packet, the saved filing and the **export digest recorded separately at the desk**. Choose a new, private output path outside the repository. Shell redirection can overwrite an existing file even if verification fails.

```sh
node eval/bank-verify.ts --handoff packet.json filing.json "$EXPECTED_SHA256" > handoff.html
```

On success, open the HTML locally or print it. The sheet distinguishes the filed follow-up from other recommendations. Read each counted amount alongside its credit, ownership and relationship citations. Search the original packet by row ID or follow the zero-based JSON pointers. Assertions provide context only.

Each follow-up shows its priority and the counted bookings it covers, if any. For competing links compare the dated owners or roles. When a link is missing, the closest earlier and later records can explain the gap. They cannot establish a link on the booking date.

For [conflicting rows](../examples/bank/conflict.json), the sheet shows C4 at ₹40,000.00 and C5 at ₹40,000.01 under **Outside the totals**. Both copies of T4 stay withheld. The partial ledger contains ₹1,20,000.00. A missing flag has no amount either.

The command emits no HTML on failure. A missing or malformed digest gives exit code 2, and a mismatch gives code 1. Keep the sheet private. It includes identifiers, figures and source references and omits free text from the packet. The digest covers the JSON export. Anyone can edit an HTML copy, so retain the originals and check the approval trace. Generating the sheet leaves the register and alert unchanged.

## Three digests, three different checks

| Value | What it covers |
| --- | --- |
| Input digest | Exact UTF-8 packet, including any display labels and assertions. |
| Report digest | The approved report, chosen action, linked input digest, case ID and open-alert status. |
| Export digest | Entire versioned JSON export, including mode and receipt identifiers. |

The export contains synthetic transaction and evidence identifiers and financial figures. It omits the case handle, session link, raw alert text, display names, assertion text and model conversation. Keep it outside source control.

A checksum alone cannot authenticate the source or the reviewer. Anyone able to replace a file and its saved checksum could make them agree. Keep an independent copy of the expected value and inspect the original approval trace. For a register-wide check see [storage and recovery](bank-storage.md).
