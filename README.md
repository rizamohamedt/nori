# Nori

Nori helps a bank analyst review an existing alert about incoming transfers. It counts the credits in scope, traces each sender account to its documented owner and checks the owner’s relationship to the recipient on the transfer date. A TrueForge agent chooses a follow-up from the evidence and asks the analyst to approve a report in a local mock register.

**Use synthetic data only.** A documented family link cannot establish the ultimate source of funds. Filing a report leaves the alert open. Nori cannot move money, contact customers, clear alerts or file regulatory reports.

[Run the live demo](#run-the-live-demo) · [Code guide](docs/code-guide.md) · [Bank input and judging guide](docs/bank-rubric.md) · [Data and scoring](docs/bank-data.md) · [Benchmarks](docs/benchmarks/README.md) · [Live results](docs/finale/live-results.md) · [Worked examples](#check-the-bank-examples) · [Other workflows](#other-workflows) · [Dependencies and licenses](docs/dependencies.md)

## Check the bank examples

| Sample | Counted | Documented family | Without documented family link | Expected finding |
| --- | ---: | ---: | ---: | --- |
| [Ordinary](examples/bank/ordinary.json) | ₹1,60,000 | ₹1,60,000 | ₹0 | All four transfers link to O1 and R1. Review the documented links. |
| [Same name](examples/bank/decoy.json) | ₹1,60,000 | ₹1,20,000 | ₹40,000 | Request dated proof of ownership for AC2 on T4. |
| [Conflicting rows](examples/bank/conflict.json) | ₹1,20,000 | ₹1,20,000 | ₹0 | C4 and C5 differ by one paise. Withhold both, mark the total partial and request corrected entries. |

**Input card.** Each packet is one UTF-8 JSON object up to 128 KiB (a leading byte-order mark is accepted) with a recipient account, recipient person, inclusive dates, alert reason, 1–100 distinct flagged IDs, up to 100 credits and up to 100 evidence rows. Use integer INR paise. The desk displays rupees. The [judge’s guide](docs/bank-rubric.md) includes the exact fields, date rules, limits and manual answer key.

The [review engine](src/bank/engine.ts) excludes other recipients and dates before grouping by transaction ID. Identical financial records count once. Only conflicting in-scope copies make the counted sum partial. A flagged ID absent from every supplied credit is reported separately. A row outside the review period still proves the ID was present in the file.

The family subtotal requires one owner and one qualifying relationship on the booking date. Names and customer claims cannot establish either link. Nori checks consistency within the supplied packet and cannot authenticate its contents.

| Transfer status | What the evidence supports |
| --- | --- |
| `family` | A dated ownership record and a parent, sibling, child or spouse link support inclusion in the family subtotal. |
| `other` | The documented relationship falls outside those four roles. The credit stays in the remainder. |
| `missing_owner` or `owner_conflict` | No current owner or more than one distinct owner. Stop before checking relationships. |
| `missing_relationship` or `relationship_conflict` | The owner is known, but evidence for the recipient is missing or the roles disagree. |

## Run the live demo

[Finale runbook, brief and slides](docs/finale/runbook.md)

The live demo uses the selected model, Claude Haiku 4.5 (`tfy-managed/claude-haiku-4-5-20251001`), through TrueFoundry Gateway and TrueForge 0.189.0.

Prerequisites: Node.js 24.19 or later in the 24.x line with npm, Python 3.11+ on PATH as `python3`, and a TrueFoundry Gateway key that can call the model. On Windows, run the commands in Git Bash because `setup:gateway` is a bash script, and check that `python3 --version` prints a version: the Microsoft Store placeholder of the same name makes the LoanLens tests and score fail. Installation requires internet access.

```sh
git clone https://github.com/rizamohamedt/nori.git
cd nori
npm run setup:desk
npm run setup:forge
npm run setup:gateway
npm test
npm run score
npm run live:gateway
```

`npm run setup:gateway` asks for the Gateway base URL (Enter accepts `https://gateway.truefoundry.ai`), the exact model ID from TrueFoundry Playground's code snippet and the key. It hides the key as you type and writes the config to the ignored, owner-readable `.env.gateway`. Keep that file local. [.env.example](.env.example) contains no keys. `npm test` and `npm run score` make no model calls.

Use a trusted local machine with ports 4281 and 18891 free. Keep the terminal open and wait for the native approval configuration to finish before opening [Inbound transfer review](http://127.0.0.1:4281/). Stop with Ctrl+C. TrueForge reads the credential when the app registers its provider, and its dedicated session database is temporary. The Gateway receives model requests for the selected synthetic cases. Keep the local service and its data private.

### Optional: local Ollama instead of Gateway

Nori can also run with local Qwen3.5 9B through a running [Ollama](https://ollama.com/) service. This path was not used in the finale demo. The tested setup used Ollama 0.34.2 on Apple silicon. Allow space and memory for the 9B model. Ollama listens on 11434 and needs no API key. After `setup:desk` and `setup:forge`, run:

```sh
ollama pull qwen3.5:9b
npm run live
```

For a rehearsal without a model or TrueForge, run `npm start` and open [port 4280](http://127.0.0.1:4280/). **Approve mock filing** and **Deny** simulate the decision locally. Only a live session demonstrates TrueForge approval.

## Review two cases

1. Select **Ordinary** in Case A and **Same name** in Case B. Alternatively, drop one synthetic JSON file into each panel or use **Edit JSON** and **Save draft**. Click **Run case A** and **Run case B**. The same fixed instruction runs in separate sessions.
2. Open **T4** in the comparison. Both samples show the same sender name, but the account changes from AC1 to AC2. Only AC1 has ownership evidence. Select a transfer or a source ID to inspect the original fields and their JSON paths. **Flagged only** filters the display. **View calculation** still covers every counted transfer.
3. In each panel choose **Open TrueForge session**. Inspect the tool results and click **Refresh** on the desk to see the preview. Check the totals, proposed follow-up, sources, input digest and proposal ID against that session. Each preview lasts ten minutes.
4. In TrueForge, choose **Approve once** for the exact filing or choose **Deny** followed by **Submit**. Keep automatic approval disabled. Try approving A and denying B. A denial must leave that report unfiled.
5. Use **Refresh** again. For an approved filing, verify the report ID, receipt ID, proposal ID, digest and status. Compare the agent’s summary against the cited records. Elapsed time includes human review. Token counts appear when the host supplies them.

If the initial upload returns no handle, use **Retry case** in the same tab with the unchanged draft and register. Once a handle exists, inspect the original session and refresh its receipt. Never repeat a decision or upload a fresh copy to recover that case. A preview, approval or model message alone cannot confirm a filing. If the summary is missing or disagrees with the checked report, use the original rows and tool trace to investigate.

## What the bank agent can do

Check the header before loading a packet. **TrueForge · Ollama** uses the local model. **TrueForge · Gateway** routes model requests through the configured hosted provider. The final label on the bank desk identifies the evidence engine. **Local rehearsal · No AI** simulates review without a model.

Each live case has its own TrueForge session and MCP connection with a random bearer credential. The local desk displays the source packet. The model receives structured evidence without raw customer assertion text.

| MCP tool | Reviewer check |
| --- | --- |
| `inspect_case` | Check the loaded case and its review scope. |
| `inspect_evidence` | Check the evidence and the available follow-ups against the source rows. |
| `preview_report` | The agent selects an allowed `actionId`. The service prepares the report from the stored evidence. Compare the proposal ID and input digest. |
| `submit_case_report` | TrueForge pauses for a human decision before the only tool that files a report. Approval covers the specific preview. |
| `read_receipt` | Confirm whether that report was filed and compare its identifiers and status with the preview. |

The preview says **documented** when only a review of documented links remains. Any exception leads to **unresolved**. An analyst may approve either status. A **pending** receipt means the register has no recorded decision. **Denied** leaves the report unfiled. Invalid input stops before a proposal is created.

The [register](src/bank/store.ts) stores the packet and preview separately from filings. It binds the selected action and report to the original input digest. Repeating a successful submission with the same proposal returns the existing receipt. An intentional new upload gets its own handle. A retry after a lost upload response reuses the saved request key to recover the original case. Editing or replacing the draft starts a new submission.

The live register persists in local SQLite under `.live/`. Treat that directory as private. The desk checks TrueForge’s native approval against the specific proposal before filing. Connector access ends after one hour or a server restart. Use this demo only on a trusted machine on loopback.

### Investigate and verify

| Question | How to check |
| --- | --- |
| Will this packet load? | Use **Check input without starting a case** or the [offline validator](docs/bank-contract.md). |
| What changed between packets? | Run A and B, then choose **Reconcile revisions** or use the [offline comparison](docs/bank-diff.md). Compare the ledger and attributed amounts separately. |
| How can another tool check a receipt? | Use the [local bank client](docs/bank-client.md) with the original input bytes. |
| What did the alert cover? | [Reconcile flagged and other credits](docs/bank-analysis.md). Inspect daily activity, sender shares and dated evidence gaps. |
| Which link changes the finding? | [Test an evidence omission](docs/bank-sensitivity.md). This read-only comparison leaves the approved record intact. |
| Is the saved file the one I approved? | [Verify an export](docs/bank-verification.md) with the original packet and a separately retained digest. |
| Did the register survive a restart? | [Check the SQLite history](docs/bank-storage.md) and [reconcile workload totals](docs/bank-register.md). |

## Check the results

[Embedded Rust evidence backend and component roadmap](docs/bank-ontology.md)

The following checks run offline on synthetic data. [Benchmarks](docs/benchmarks/README.md) has the full results, the industry-standard checks (JSONTestSuite, mutation testing, pass^3 live reliability, prompt injection) and charts.

| Command | What it checks | Result on 16 Dec 2026 |
| --- | --- | --- |
| `npm test` | Parser, engine, register, trace and desk tests, plus the [independent holdout](eval/holdout/README.md) and the LoanLens Python tests | 292 Node + 15 Python tests pass on Node 24 (GitHub Actions) |
| `npm run score` | [29 bank cases](eval/bank-cases.ts) (24 valid, 5 expected intake failures), [25 CreditMatch cases](eval/cases.js) and [15 LoanLens cases](eval/dossiers.js) | 29/29, 25/25, 15/15 |
| `npm run fuzz` | [Random packets](eval/bank-fuzz.ts) against an answer key written only from the [judge's guide](docs/bank-rubric.md), not from the engine | 9,000 packets, 0 mismatches, about 2 ms each |
| `npm run benchmark` | [Context benchmark](docs/bank-benchmark.md): 120 generated cases reviewed with flagged credits only, the full ledger, or the ledger plus dated evidence | 120/120 exact with dated evidence |

The [bank scorer](eval/bank-score.ts) compares evidence links, follow-up actions and sources, exact paise, unsupported attributions, unexpected writes and receipt consistency on retry: 24/24 exact citation sets (275 links, none extra) and zero paise error. [Mutation testing](docs/benchmarks/README.md#test-strength-mutation-testing) injected 14 rule bugs; the offline checks caught 13.

Native approval, model explanations and session timing need live TrueForge sessions. The [live benchmark](docs/benchmarks/README.md#live-trueforge-sessions) ran 24 sessions with Claude Haiku 4.5 through TrueFoundry Gateway: 8 cases, including two prompt-injection packets, three times each. All 24 were correct (pass^3 8/8), at about 11,300 input and 380 output tokens, ≈ $0.013 and 7 to 8 seconds per case, not counting the human decision. That is a small sample.

The current `npm run score` also checks [eight frozen cases](eval/holdout/README.md). They include seven valid packets and one invalid amount. H1 and H7 have published keys and now serve as regression tests. To regrade the saved two-case rehearsal separately, run the command below. It reads earlier answers without starting an agent.

```sh
node eval/holdout/grade.ts --keys blind/keys/ --results eval/holdout/blind/first-attempt/results.json
```

`npm test` runs local Node and Python tests. These checks use no model inference. `npm run benchmark` compares [three information conditions on paired synthetic packets](docs/bank-benchmark.md). To grade completed TrueForge turns, use the [read-only live scorer](docs/bank-live.md) with native decisions and distinct handles. The observer includes failed attempts and reports processing and review time separately.
## Repository map

| Path | Contents |
| --- | --- |
| `src/bank/` | Packet parser, deterministic review engine, SQLite register, MCP tools, trace check and desk routes |
| `src/` | Server, TrueForge launcher, agent definitions, MCP transport and model provider setup |
| `public/bank/` | Inbound transfer review desk |
| `eval/` | Scorers, fuzz benchmark and the independent holdout |
| `test/` | Node tests |
| `examples/bank/` | The three bank samples |
| `rust/` | Optional Rust evidence backend (offline tests only; not used in the demo) |
| `loanlens/`, `examples/*.json` | The LoanLens and CreditMatch workflows |
| `docs/` | [Code guide](docs/code-guide.md), judge's guide, data card, tool contracts and [finale brief, slides and runbook](docs/finale/runbook.md) |
| `notices/` | Licences of bundled third-party code |

## Other workflows

Use the same workflow for both judge files. Each desk has its own input schema, tools and approval policy.

### CreditMatch

[Open CreditMatch](http://127.0.0.1:4281/creditmatch/) to reconcile registration claims against direct credits for one synthetic INR account. Upload one UTF-8 JSON file up to 64 KiB with inclusive dates, 1–30 claims and 0–30 bank rows. See the [input rules and answer key](docs/rubric.md) and [six-tool contract](docs/tools.md).

Choose **Run in TrueForge**, then **View session**. Verify the registration IDs, bank rows and proposal before approving once or denying. Only verified registrations can enter the in-memory register. A fully held batch should have no approval prompt. Use **Refresh register** to check the receipt. Gross unassigned credits include reversed credits and do not represent a balance.

| Sample | Expected result |
| --- | --- |
| [Ordinary](examples/ordinary.json) | R1 and R2 verified for ₹800.00. Await approval. |
| [Contested](examples/contested.json) | Two competing claims and a ₹50.00 mismatch. Hold all three. ₹800.00 unassigned. |
| [Repeated](examples/repeated.json) | Count C1 once and flag C3. Propose R1 and R2 for ₹800.00. |

### LoanLens

[Open LoanLens](http://127.0.0.1:4281/loanlens/) to check six synthetic document extracts and prepare a review note. Use **Review documents**, inspect the proposal in TrueForge, then use **Refresh note** after the decision. The workflow never grants or denies credit. See the [input rules and worked examples](docs/dossiers.md) and [upstream application and adaptation notes](loanlens/ORIGIN.md).
