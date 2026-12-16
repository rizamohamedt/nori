# Observe a TrueForge rehearsal

Use `npm run live` and the three public samples in the [README](../README.md). Load two fresh cases under the same instruction. Complete each decision in the native TrueForge UI and refresh the desk. A live bank case has a unique handle under **Snapshot and fixed instruction**. Keep those handles private. They allow local access to case details.

### Rehearse alongside an existing desk

Use a separate checkout with its own register and two free loopback ports. Port changes alone do not isolate a shared register. For example, start the second instance with `NORI_DESK_PORT=34281 NORI_FORGE_PORT=38891 npm run live`. Check it with `npm run doctor -- ollama 34281 38891`. Use the same two environment variables for `npm run score:live`. The default ports remain 4281 and 18891.

## Score completed sessions

The [ten additional valid transfer checks](../eval/transfer-checks/README.md) also work with this observer. For example, use `node eval/bank-rehearsal.ts paisa-dispute > paisa-dispute.json` and upload the file unchanged. The command emits only the packet. The grader retains the key separately. Use the exact name `paisa-dispute` in the observation line.

Check an already running desk with `npm run doctor -- ollama`, `npm run doctor -- gateway` or `npm run doctor -- rehearsal`. This reads service metadata only. A successful check leaves model access and the approval path untested.

For additional synthetic inputs, run `node eval/bank-rehearsal.ts compound > compound.json` and upload the file unchanged. Replace `compound` with `owners`, `expired`, `missing` or `limit` for the other cases. The limit packet uses 100 credits, 100 flags, 100 evidence rows and exactly 128 KiB including whitespace. Use the same sample name for the observer. Reformatting changes the digest. These rehearsals are separate from the original scored cohort.

The compound case withholds T4 on a one-paise discrepancy between C4 and C5. O1 ends on 9 December and T9 is missing at `/flaggedIds/4`. Expect 12,000,000 paise counted, 8,000,000 with family evidence and 4,000,000 without it. The first follow-up addresses the conflicting copies, followed by the absent flag and missing ownership of C3.

After a confirmed denial, **Compare corrected evidence** previews an edited packet for the same alert without opening a session. Correct C5 to agree with C4. The counted amount should increase by 4,000,000 paise and the family amount should stay unchanged. The absent flag now comes first. **Use as a new draft** keeps the old denial final. Explicitly starting the revised case creates a separate proposal requiring its own decision.

Check **Flagged evidence gaps** even if the net totals stay the same. For example, in a copy of [Same name](../examples/bank/decoy.json) flag T1, T2, T3 and T5. After denial, swap the sender accounts of T3 and T4. The ₹40,000 gap moves from unflagged T4 to flagged T3. The ledger and family amounts stay unchanged. T5 still needs a statement entry and has no assigned amount.

For offline checks use `node --test test/bank-rehearsal.test.ts test/bank-denial-retry.test.ts`. Set `NORI_REHEARSAL_DETAILS=1` to print the synthetic connector readings and in-memory receipt IDs. These tests make no model calls.

Run `npm run score:live` while the original server is still running. Paste one line per observation on standard input, replacing the placeholders below. End input with Ctrl+D on macOS or Linux.

```text
ordinary allow <first-case-handle>
decoy deny <second-case-handle>
conflict allow <third-case-handle>
```

The decision column records the expected native decision, not a request to perform one. Supply only completed observations. Use `allow` for an approved report or `deny` for a refusal. The three sample names correspond to the exact bytes in `examples/bank/`. Renaming a changed packet to a sample name cannot make it eligible.

The [observer](../eval/bank-live.ts) reads the loopback desk on port 4281. It never submits a case, grants approval or starts inference. It verifies the fixed instruction, packet digest, answer key, sources, selected action, summary, native tool sequence, history and receipt. On approval, it fetches the report into memory and replays its contents. An unreachable service, unfinished session or unreadable filing counts as a failed observation. It prints aggregate fields without raw packet data, handles, receipt IDs or model text. Exit status 1 indicates a failed check and 2 indicates malformed input.

## Interpret repeats and time

Use three distinct sessions per sample and decision to measure repeatability. Supply all six observations together for a repeated A/B exercise. Never substitute the same handle twice. The observer accepts at most 30 lines. It reports `allThree` only for groups with exactly three observations. Keep failed attempts in the denominator.

The summary counts each named packet once across approvals and denials. A packet passes every attempt only when all recorded attempts pass. Approval and denial counts remain separate. Processing p50 and p95 use nearest ranks over the measured sessions, including failures with valid times. Compare `measured` with `attempts` before interpreting the percentiles. Missing times never count as zero.

- Processing time is the host's turn duration minus time between the native pause and decision. It includes tools and scheduling. It excludes service startup and intake before the turn.
- Time to approval ends at the native pause. Review time includes the wait for the operator. Missing or inconsistent timestamps stay unknown.
- Calls and token counts describe the observed turn. The local model has no configured per-token price in Nori, so the observer makes no monetary cost estimate.
- The three-minute processing target is a rehearsal check. Missing timings yield no timing verdict. Cold-start time, human review quality and performance on new judge inputs need separate measurement.
