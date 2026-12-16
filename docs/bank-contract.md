# Validate a synthetic bank export

Use one synthetic alert per UTF-8 JSON file. Start with [the ordinary packet](../examples/bank/ordinary.json), [the field guide](bank-rubric.md) and the [self-contained schema](bank-packet.schema.json). Preserve account IDs, transaction IDs and source row IDs as case-sensitive strings. An account and the person recorded as its owner have separate identifiers.

A file may start with one UTF-8 byte order mark. Its three bytes count toward the 128 KiB limit and the original digest. Keep the same bytes when retrying an upload or verifying a filing. Removing the mark preserves the amounts but changes the digest. A second mark fails validation.

## Check a file before opening a session

Run these commands from the repository root on Node 24. The checker needs no running server, model, database or external package.

```sh
node eval/bank-lint.ts examples/bank/ordinary.json examples/bank/decoy.json examples/bank/conflict.json
node eval/bank-lint.ts --strict examples/bank/ordinary.json
node eval/bank-lint.ts - < examples/bank/decoy.json
```

The [command](../eval/bank-lint.ts) prints one JSON object per file, in argument order. `input` starts at 1. Input 1 below is the ordinary packet, 2 is the same-name case and 3 is the conflicting duplicate.

```jsonl
{"input":1,"valid":true,"warnings":[]}
{"input":2,"valid":true,"warnings":[{"code":"missing_owner","pointers":["/credits/3"]},{"code":"same_display_name","pointers":["/credits/0","/credits/1","/credits/2","/credits/3"]}]}
{"input":3,"valid":true,"warnings":[{"code":"conflicting_duplicate","pointers":["/credits/3","/credits/4"]}]}
```

- Exit **0** means every packet passed intake. A packet can be valid and require investigation.
- Exit **1** means at least one file failed. With `--strict`, any warning also produces exit 1. Use this mode to check a fixture meant to have no exceptions. Keep legitimate discrepancies in hard cases for the analyst.
- Exit **2** means the arguments are invalid. Pass `-` alone for a single packet on standard input, or use `--` before literal file paths that begin with a dash.

Files must be regular files. A symlink in the final path component is refused. Unreadable files produce `unavailable`. A file that changes during reading can produce `input_changed`. Wait for the producer to finish writing and rerun. The remaining files still receive their own results.

## Connect a producer

Use [preflightBytes](../src/bank/contract.ts) for a byte array or `preflight` for an already decoded string. Both return the same diagnostics as the CLI without the one-based input number. Validate the original bytes before normalizing or reserializing JSON. Keep each case within 131,072 bytes including whitespace.

```ts
import { readFileSync } from 'node:fs';
import { preflightBytes } from './src/bank/contract.ts';

const bytes = readFileSync('examples/bank/decoy.json');
const result = preflightBytes(bytes);
if (!result.valid) console.log(result.error);
else console.log(result.warnings);
```

On a running local desk, `POST /api/bank/preflight` accepts the same raw JSON body with `Content-Type: application/json`. It returns a SHA-256 digest of the original input alongside the diagnostics, without loading a register case or asking TrueForge to start a turn. Check both the HTTP status and `valid`. A parse error inside a well-formed HTTP request can return HTTP 200 with `valid: false`. Oversized bodies, invalid encoding or unsupported media types can stop at the transport layer instead. Retain the original bytes for a later intake or [filing check](../eval/bank-verify.ts).

## Understand the schema boundary

Use the Draft 7 schema for shape checks. Every reference points inside the file. Enable calendar date validation in the chosen validator. The [runtime parser](../src/bank/parse.ts) makes the final intake decision.

| Check | Enforcement |
| --- | --- |
| Closed record shapes, allowed roles, ID alphabet and lengths, positive integer bounds, array lengths, unique flags, one target per assertion | Schema and parser |
| Real calendar days, year 0001 through 9999 | Parser. The schema also provides a date pattern and a format check for validators that enforce it. |
| UTF-8 validity, byte cap and at most one leading byte order mark | Byte preflight and HTTP loader |
| Duplicate JSON keys after decoding escapes, plain decimal paise tokens without fractions or exponents | Parser on original JSON text |
| Well-formed Unicode, nonblank text, ordered periods and distinct source IDs across both lists | Parser. Text length and nonblank checks also appear in the schema. |

For example, a generic JSON reader can turn `4e6` into the integer `4000000`. The parser rejects that spelling. It also rejects an evidence row that reuses a credit row ID, even when the two records have different shapes.

## Act on findings

An invalid packet produces a single `error`. Correct that issue and run the checker again. A valid packet produces `warnings` grouped by code with each affected pointer included once. Pointers index arrays from zero. The empty pointer identifies the entire file. Error line and column numbers start at one when available, with columns counted in UTF-16 code units. A missing property points to its intended path and the location of the enclosing object. A repeated ID cites the second occurrence followed by the first.

| Warning | Analyst check |
| --- | --- |
| `missing_flag`, `wrong_recipient`, `outside_period` | Compare the flagged list and the supplied recipient and date scope. An excluded credit can still establish that an ID was present. |
| `repeated_credit`, `conflicting_duplicate` | Distinguish identical copies counted once from conflicting groups withheld from a partial total. |
| `same_sender_date_and_amount` | Distinct transaction IDs share the same sender account, booking date and exact paise amount. Compare the cited rows with the original statement to check whether each credit posted separately. All remain counted. |
| `same_sender_and_amount_on_consecutive_days` | Distinct IDs from one account have equal amounts exactly one calendar day apart. Check both dates against the statement. Routine payments can match too. All remain counted. |
| `missing_owner`, `owner_conflict`, `missing_relationship`, `relationship_conflict` | Resolve the missing or contradictory dated link on the cited booking. |
| `other`, `unsupported_assertion`, `same_display_name` | Check the actual evidence. A name match or customer statement cannot supply a missing family link. A documented other role stays outside the family subtotal. |
| Codes beginning with `unused_` | Check why the supplied evidence did not cover a counted booking. See the [coverage guide](bank-analysis.md). |

To try the matching check, change only T4’s date in a copy of [ordinary.json](../examples/bank/ordinary.json) to `2026-12-01`. The desk’s **Check input without starting a case** and the CLI both point to `/credits/0` and `/credits/3`. Those two ₹40,000 credits could be separate transfers. The ledger stays at ₹1,60,000.

Both checks compare flagged and unflagged bookings in the same packet. They skip excluded and withheld credits. Copies of one ID count as one booking, and all their source rows appear if another ID matches. Open **Check equal credits from the same sender** in the desk to inspect each group. Groups can overlap, so use the ledger for totals. Neither warning changes the report or its proposed action.

Output excludes file paths, amounts, supplied IDs, display names and assertion text. Pointers still reveal structural information. Keep the inputs and outputs local. A clean intake result cannot establish the origin of funds or clear the alert.
