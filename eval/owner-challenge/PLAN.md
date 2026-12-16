# Cross-account review protocol

Freeze the engine, generator, rules, adapters, reference calculation and grading before drawing one random 128-bit seed. Use all ten profiles in generator order, once, without filtering. Commit the seed and reference answers before running any candidate. The exact packets are new at test time. The task, rules and types of difficulty are known. This is an internal synthetic challenge.

## Systems and access

- Nori uses its offline bank engine and desk analysis on the original packet. The adapter selects fields and formats lists. No reference calculation runs in the adapter.
- Request `gpt-6.1-terra` and `gpt-6.1-sol` through the existing Codex CLI, medium reasoning effort, fresh ephemeral session per packet, shared schema and full task rules in `protocol.js`. Give each model the same packet as Nori. No answers, examples, Nori tools, shell, web or prior conversation. Allow 120 seconds per call. Record every attempt including errors. Do not retry or repair.
- One pass per system. Run the two model streams concurrently, in order within each stream. A CLI identifier is not a pinned backend snapshot. This comparison measures exact structured outputs. It excludes latency, billing, live-agent reliability, approvals and general model ability.

## Primary measure

Count exact cases out of ten. Require all 19 fields, integer paise with no tolerance, distinct string sets for references and identifiers, and exact values elsewhere. Order within a set is immaterial. Missing fields, extra fields, duplicate keys, duplicate list items and failed or incomplete responses fail the entire case.

Also report exact agreement on the original 11 fields and the 8 new owner fields separately, from those same responses. Invalid outputs fail both groups. Report individual case errors and any failed calls. Do not interpret service failures as evidence of worse reasoning.

The reference function uses the bank rules and the stated person ranking independently of production code. Check it against development examples, then verify the fixed key, hashes and every result offline. If the key is wrong or the run is compromised, report that failure rather than silently replacing cases or scores.
