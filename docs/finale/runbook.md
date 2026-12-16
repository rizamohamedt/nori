# Finale release and rehearsal

Use one pinned commit, one configured model and one bank ontology backend on the presenting laptop. The TypeScript backend has completed the Gateway approval and denial rehearsal. The optional Rust backend requires its own live rehearsal before release selection. Do not change the selected configuration after freeze.

## Prepare

1. Follow the [live setup](../../README.md#run-the-live-demo). For Gateway, run `npm run setup:gateway` in a local terminal, then `npm run live:gateway` for the rehearsed TypeScript backend. Check the chosen model and Gateway access; TrueForge starts on loopback. To rehearse Rust, add the wasm32-unknown-unknown Rust target, run `npm run build:ontology`, and prefix the live command with `NORI_BANK_ONTOLOGY=rust`.
2. Run `npm test`, `npm run score` and `npm run score:transfers` in the selected configuration. Record the commit, Node/TrueForge versions, model ID and selected backend. Check the [public fixtures and judge rubric](../bank-rubric.md) on the same commit.
3. Have a teammate create two new synthetic files from the rubric. Open independent sessions with the fixed instruction. Verify ordinary totals and citations, then verify that a hard case holds its unsupported attribution or flags its contradictory ledger rows.
4. Use TrueForge **Approve once** for the ordinary report and **Deny** for the second. Capture each terminal session state, exact proposal ID, the approved receipt ID or absence of one, and elapsed time. A model message alone is insufficient evidence of filing.
5. Keep the registry, desk and TrueForge ports on loopback. Keep a backup recording and local copies of the [brief](brief.pdf), [slides](slides.pdf) and rubric. A recording has a lower live score under the brief. Restarting Nori loses in-memory session and connector links; an interrupted case must be treated as unconfirmed, not recovered by assuming it filed.

## Release and present

- The team lead confirms which tested commit and backend to submit, tags that commit `finale`, and submits the public GitHub URL and PDFs through Techfest before 11:00 a.m. IST, 16 December 2026. Record the submission receipt. Keep the public repo free of real financial records and credentials.
- Start both new cases as soon as the judges hand over the files. Use the same instruction, model and runtime configuration from rehearsal. Show session turns and MCP calls, a native decision, and the register read-back. Present for six minutes; both cases must finish by the end of the five-minute Q&A.
- Use [the one-page brief](brief.pdf) and [the six slides](slides.pdf) from the same commit. Use `npm run audit:local` to check the [18 saved local runs](../benchmarks/local-18/README.md) from `b7218d5`. The Gateway results belong to an earlier build. The [live observer](../bank-live.md) scores completed sample runs without starting inference. Keep each model, version and decision policy separate.

## Six-minute demonstration

| Time | What to show |
| --- | --- |
| 0:00–0:45 | Start the two supplied inputs in separate sessions immediately. Explain why a sender name cannot establish account ownership on the booking date. |
| 0:45–2:00 | Open the first counted transfer. Trace the credit to the dated owner and relationship. Show exactly which rows contribute to the subtotal. |
| 2:00–3:15 | On the difficult input, open the first unresolved follow-up and its sources. If copies disagree, point out which fields differ and why the total is partial. If the input is invalid, show the rejected field and absence of a filing. |
| 3:15–4:45 | Show the actual TrueForge tool calls. Match the proposed action, input digest and proposal ID to the desk. Use native approval once on a supported proposal. Refresh and compare the receipt. If declining a second proposal, show the denial and empty filing state. |
| 4:45–5:30 | Explain what the rules establish and what the agent does. The agent picks the first supported follow-up, gets consent and checks the result. Deterministic tools supply the amounts and report wording. |
| 5:30–6:00 | Give the distinct case count alongside the run count. Close with the next piece of evidence the analyst needs. Filing leaves the alert open. |

Keep the judges’ packets unchanged. A safe warning is an appropriate outcome when the sources do not support a conclusion. If a session is still running, show its actual state and return to it during questions. A browser simulation or a scripted decision cannot demonstrate native human approval.

## Gateway credit budget

Use the offline scorer for routine testing. Run one ordinary TrueForge case, inspect actual Gateway usage, then run one hard case if the first succeeds. Leave funds for the live event. Confirm the model ID in the brief matches the release configuration.
