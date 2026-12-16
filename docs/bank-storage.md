# Bank register storage and recovery

The [bank desk](../README.md) stores synthetic packets and mock filings under `.live/`. The live file is `bank.sqlite` and the rehearsal file is `rehearsal.sqlite`. Keep both private. Files contain the original inputs in plain text and persist across restarts. The service trusts the local machine. It provides no tenant isolation, encryption or automatic retention policy.

## Check the register offline

Run the [read-only check](../eval/bank-db-check.ts) on a current register or a closed copy of it. The command opens an existing file in read-only mode. It cannot create, migrate or repair a register.

```sh
node eval/bank-db-check.ts .live/rehearsal.sqlite
node eval/bank-db-check.ts .live/rehearsal.sqlite --fingerprint
```

A successful check returns JSON with `ok`, the number of cases and events, and counts for five mutually exclusive states. A loaded case has no preview. Pending cases have previews without a final decision, including expired previews. Denied cases have no filing. Documented and unresolved cases both have approved filings. No case records, amounts, identifiers or file paths are printed.

The checker runs SQLite integrity and foreign key checks. It then recomputes every report from the source bytes, verifies the selected action and checks the stored receipt against the filing and linked history. Exit code 0 means all checks passed. Code 1 means the file is unavailable, the schema is unsupported, a record is inconsistent or an expected fingerprint did not match. Code 2 means the command arguments are invalid.

## Verify a recovery copy

1. Stop the local writers before making a file copy. Keep the original register and its SQLite side files together. Never replace a live file with a backup while the service is running.
2. Retain the output of `--fingerprint` separately from the backup. It hashes the verified event chain heads in handle order. An unchanged retry keeps the fingerprint. A new case, preview or decision changes it.
3. Compare a restored copy against the previously retained digest using `node eval/bank-db-check.ts restored.sqlite --expect "$EXPECTED_SHA256"`. If the check fails, preserve both copies for investigation and leave the case unconfirmed. Do not retry an uncertain write against a different copy.
4. Reopen a known good copy with the matching application version. If a client lost a response, read back the original case. Reusing the same upload key and exact source bytes retrieves the original handle. A new key or an unkeyed load creates a separate case.

A fingerprint can detect rollback or deletion relative to that saved reference. Local SHA-256 links alone cannot prove who approved a report or protect against an operator who can rewrite the file and its reference. Native authorization belongs to the TrueForge session. Recording a rehearsal decision exercises the storage mechanics only.

## What the register enforces

- [Transactions](../src/bank/store.ts) serialize writers with `BEGIN IMMEDIATE`, enable foreign keys and request full synchronization. A three-second busy timeout bounds lock waiting. Readback and journal checks run inside the transaction. A failed write rolls back all its records.
- A keyed upload reserves a unique SHA-256 key digest with the packet. The raw key stays outside the database. A changed input under the same key raises an idempotency conflict. A fresh upload can contain identical bytes, so the supplied case ID and input digest are never used as global deduplication keys.
- A case has at most one preview and one filing. A retry of an already accepted proposal returns the same identifiers even after expiry. A recorded denial prevents later filing.
- [Linked events](../src/bank/db-history.ts) bind the case, input digest, sequence, UTC time, previous hash and applicable preview or terminal receipt. A new case produces `loaded`, then `previewed`, then either `filed` or `denied`. Failed operations and matching retries add no event. Read operations check the current case and events in one SQLite snapshot.
- [Schema upgrades](../src/bank/db-schema.ts) run atomically when the writable service opens a recognized file. The original unversioned database and version 1 have no event times. Each existing case receives one `imported` event at migration time. Version 2 retains its event chains. Version 3 adds keyed uploads. Take a closed backup before upgrading. An unknown schema or a failed import stops startup.
- Stored reports replay against the current rule implementation and serialized record layout. Changes to those rules or that layout need compatibility testing and an explicit upgrade plan before deployment.

## Check the decision timeline

Both the desk and the offline checker verify the times in each case, even when all event hashes match. Times must be UTC with milliseconds and can stay the same or move forward. The preview must be dated exactly ten minutes before its expiry. Filing can occur at the preview time and up to the last millisecond before expiry. A denial can still be recorded after expiry.

An `imported` event dates the migration. A legacy filing can predate that event by any amount. New events must be at least as recent as the import, and an imported pending preview keeps its original deadline.

If the clock moves backwards and a write fails, the transaction rolls back. A denial that failed this check leaves the proposal pending. Check the clock, then read the original case and confirm the decision in the original session. Existing histories with inconsistent times fail verification and remain unchanged. Preserve the register for investigation. The checker cannot establish whether the machine clock was correct.

## Reproduce the checks

`node --test test/bank-store.test.ts test/bank-db*.test.ts test/bank-decision-chronology.test.ts` uses in-memory and temporary synthetic registers. It covers competing writers, lost responses, receipt replay, clock changes, partial writes, corrupted state, schema upgrades and read-only checks. It makes no model calls.
