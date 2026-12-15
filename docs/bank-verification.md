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

## Three digests, three different checks

| Value | What it covers |
| --- | --- |
| Input digest | Exact UTF-8 packet, including any display labels and assertions. |
| Report digest | The approved report, chosen action, linked input digest, case ID and open-alert status. |
| Export digest | Entire versioned JSON export, including mode and receipt identifiers. |

The export contains synthetic transaction and evidence identifiers and financial figures. It omits the case handle, session link, raw alert text, display names, assertion text and model conversation. Keep it outside source control.

A checksum alone cannot authenticate the source or the reviewer. Anyone able to replace a file and its saved checksum could make them agree. Keep an independent copy of the expected value and inspect the original approval trace. For a register-wide check see [storage and recovery](bank-storage.md).
