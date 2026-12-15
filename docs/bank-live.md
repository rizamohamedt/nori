# Observe a TrueForge rehearsal

Use `npm run live` and the three public samples in the [README](../README.md). Load two fresh cases under the same instruction. Complete each decision in the native TrueForge UI and refresh the desk. A live bank case has a unique handle under **Snapshot and fixed instruction**. Keep those handles private. They allow local access to case details.

## Score completed sessions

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

- Processing time is the host's turn duration minus time between the native pause and decision. It includes tools and scheduling. It excludes service startup and intake before the turn.
- Time to approval ends at the native pause. Review time includes the wait for the operator. Missing or inconsistent timestamps stay unknown.
- Calls and token counts describe the observed turn. The local model has no configured per-token price in Nori, so the observer makes no monetary cost estimate.
- The three-minute processing target is a rehearsal check. Missing timings yield no timing verdict. Cold-start time, human review quality and performance on new judge inputs need separate measurement.
