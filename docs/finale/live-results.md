# Live TrueForge results

This page records the first ten live sessions. A later, larger run of 24 sessions (8 cases, 3 runs each, including two prompt-injection packets) is in [Benchmarks](../benchmarks/README.md#live-trueforge-sessions).

**Run:** 16 December 2026, about 04:40 IST, on a Windows 11 laptop.

**Configuration:**

| Setting | Value |
| --- | --- |
| Commit | `a5e2cc8` |
| Runtime | TrueForge 0.189.0, started by `npm run live:gateway` |
| Model | Claude Haiku 4.5 (`tfy-managed/claude-haiku-4-5-20251001`) through TrueFoundry Gateway |
| Evidence backend | TypeScript |

Each case was loaded into the desk with the fixed instruction and ran in its own TrueForge session. The approve or deny decision was given through TrueForge's native tool approval on `submit_case_report`. The result was then read back from the mock register.

| Case | Decision | Desk verification | Counted / Documented family / Without link (paise) | Partial | Follow-up | Register | Tokens in / out |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [Ordinary](../../examples/bank/ordinary.json) | Approve | Approved report and receipt match | 16,000,000 / 16,000,000 / 0 | No | `review` | documented | 11,497 / 388 |
| [Same name](../../examples/bank/decoy.json) | Deny | Native denial, no filing | 16,000,000 / 12,000,000 / 4,000,000 | No | `missing_owner` | denied | 11,001 / 366 |
| [Conflicting copy](../../examples/bank/conflict.json) | Approve | Approved report and receipt match | 12,000,000 / 12,000,000 / 0 | Yes | `conflicting_duplicate` | unresolved | 11,546 / 400 |
| New normal: three amounts and one date changed | Approve | Approved report and receipt match | 11,500,050 / 11,500,050 / 0 | No | `review` | documented | 11,507 / 390 |
| New hard: ownership `O1` ends on 2026-12-09 | Approve | Approved report and receipt match | 16,000,000 / 8,000,000 / 8,000,000 | No | `missing_owner` | unresolved | 11,572 / 386 |
| New hard: `T9` flagged but absent from the credits | Deny | Native denial, no filing | 16,000,000 / 16,000,000 / 0 | No | `missing_flag` | denied | 11,027 / 373 |
| Ordinary, repeat | Approve | Approved report and receipt match | 16,000,000 / 16,000,000 / 0 | No | `review` | documented | 11,488 / 385 |
| Same name, repeat | Deny | Native denial, no filing | 16,000,000 / 12,000,000 / 4,000,000 | No | `missing_owner` | denied | 11,016 / 363 |

**Outcome:** 8/8 correct against answers worked out by hand from the [judge's guide](../bank-rubric.md).

- In every run the model's final text matched the canonical report exactly.
- Every approval filed exactly one report, and its receipt was read back.
- Every denial left the register without a filing.

**Cost and time:**

- Tokens: 90,654 input and 3,051 output in total, about 11,300 input and 380 output per case.
- Estimated cost at Claude Haiku 4.5 list price ($1 per million input tokens, $5 per million output): about $0.013 per case, $0.11 for all eight. This is an estimate; the actual charge was not read from the Gateway dashboard.
- Time: 7–8 seconds of agent time per case, not counting how long the human takes to decide.

**Limits:** this is a small sample from one session. The three new inputs were written by the team, not by independent judges.

## Release-branch check

Two more sessions were run on the `release/finale-prep` branch, which adds the BOM fix, with the same configuration.

| Case | Decision | Desk verification | Counted / Documented family / Without link (paise) | Follow-up | Tokens in / out |
| --- | --- | --- | --- | --- | --- |
| [Ordinary](../../examples/bank/ordinary.json) | Approve | Approved report and receipt match | 16,000,000 / 16,000,000 / 0 | `review` | 11,479 / 388 |
| Same name, saved with a UTF-8 byte-order mark | Deny | Native denial, no filing | 16,000,000 / 12,000,000 / 4,000,000 | `missing_owner` | 11,034 / 366 |

The first attempt at the byte-order-mark case failed with HTTP 500 before any model call. The register was re-reading the stored text without stripping the mark. The fix and its regression test are in commit `fix(bank): read stored packets that begin with a UTF-8 BOM`, and the case above passed after it.

**All ten sessions:** 10 of 10 correct. Tokens: 113,167 input and 3,805 output, about $0.13 at list price.
