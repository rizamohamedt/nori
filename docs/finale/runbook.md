# Finale release and rehearsal

Use one pinned commit, one configured model and one bank ontology backend on the presenting laptop. The TypeScript backend has completed the Gateway approval and denial rehearsal. The optional Rust backend requires its own live rehearsal before release selection. Do not change the selected configuration after freeze.

## Prepare

1. Follow the [live setup](../../README.md#run-the-live-demo). For Gateway, run `npm run setup:gateway` in a local terminal, then `npm run live:gateway` for the rehearsed TypeScript backend. Check the chosen model and Gateway access; TrueForge starts on loopback. To rehearse Rust, add the wasm32-unknown-unknown Rust target, run `npm run build:ontology`, and prefix the live command with `NORI_BANK_ONTOLOGY=rust`.
2. Run `npm test` and `npm run score` in the selected configuration. Record the commit, Node/TrueForge versions, Gateway model ID and selected backend. Check the [public fixtures and judge rubric](../bank-rubric.md) on the same commit.
3. Have a teammate create two new synthetic files from the rubric. Open independent sessions with the fixed instruction. Verify ordinary totals and citations, then verify that a hard case holds its unsupported attribution or flags its contradictory ledger rows.
4. Use TrueForge **Approve once** for the ordinary report and **Deny** for the second. Capture each terminal session state, exact proposal ID, the approved receipt ID or absence of one, and elapsed time. A model message alone is insufficient evidence of filing.
5. Keep the registry, desk and TrueForge ports on loopback. Keep a backup recording and local copies of the [brief](brief.pdf), [slides](slides.pdf) and rubric. A recording has a lower live score under the brief. Restarting Nori loses in-memory session and connector links; an interrupted case must be treated as unconfirmed, not recovered by assuming it filed.

## Release and present

- The team lead confirms which tested commit and backend to submit, tags that commit `finale`, and submits the public GitHub URL and PDFs through Techfest before 11:00 a.m. IST, 16 December 2026. Record the submission receipt. Keep the public repo free of real financial records and credentials.
- Start both new cases as soon as the judges hand over the files. Use the same instruction, model and runtime configuration from rehearsal. Show session turns and MCP calls, a native decision, and the register read-back. Present for six minutes; both cases must finish by the end of the five-minute Q&A.
- The PDF test figures are deterministic results. Add live timing or accuracy figures only after a successful rehearsal. The PDFs name the configured model and the current limits rather than promising production performance.

No separate admin-assigned issue was visible in Nori during preparation. Record any task supplied by the team lead with an owner, acceptance check and target PR before release selection.

## Gateway credit budget

Use the offline scorer for routine testing. Run one ordinary TrueForge case, inspect actual Gateway usage, then run one hard case if the first succeeds. Leave funds for the live event. Confirm the model ID in the brief matches the release configuration.
