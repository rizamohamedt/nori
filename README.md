<p align="center">
  <img src="docs/images/nori.svg" width="100%" alt="Nori">
</p>

**Nori helps bank analysts trace incoming transfers to the records that explain them.** Start with a flagged payment. See which account sent it, who owned that account on the transfer date and what evidence connects the owner to the recipient. A TrueForge agent proposes the next step. The analyst decides whether to file a report in a local mock register.

**Our vision is to build “Palantir for financial systems, and much more.”** We want analysts to connect records across financial systems and trace every conclusion back to its source. Today, Nori works with synthetic examples and local mock registers. The analogy describes our ambition. Nori is independent and has no affiliation with Palantir.

![Two synthetic alerts each total ₹1,60,000. The second has ₹40,000 without a documented family link because sender AC2 has no ownership record.](docs/images/alert-comparison.svg)

In the [ordinary packet](examples/bank/ordinary.json), all four credits come from AC1. In the [same-name packet](examples/bank/decoy.json), the fourth credit comes from AC2. The name and amount are unchanged. Nori keeps that ₹40,000 in the ledger and asks for dated ownership evidence before counting it as family money.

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

The [recorded Gateway sessions](docs/finale/live-results.md) used Claude Haiku 4.5 (`tfy-managed/claude-haiku-4-5-20251001`), through TrueFoundry Gateway and TrueForge 0.189.0.

For the Gateway path, use Node.js 24.19 or later in the 24.x line with npm, Python 3.11+ on PATH as `python3`, and a TrueFoundry Gateway key that can call the model. On Windows, run the commands in Git Bash because `setup:gateway` is a bash script, and check that `python3 --version` prints a version. The Microsoft Store placeholder of the same name makes the LoanLens tests and score fail. Installation requires internet access.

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

Use a trusted local machine with ports 4281 and 18891 free. Keep the terminal open and wait for the native approval configuration to finish. Open [Nori](http://127.0.0.1:4281/) or go directly to [Inbound transfer review](http://127.0.0.1:4281/bank/) for the finale demo. Keep the review tab open while a decision is pending. Stop with Ctrl+C when finished.

TrueForge reads the credential when the app registers its provider, and its dedicated session database is temporary. The Gateway receives model requests for the selected synthetic cases. Keep the local service and its data private.

### Local Ollama setup

By default, `npm run live` uses Qwen3.5 9B through a running [Ollama](https://ollama.com/) service. The tested setup used Ollama 0.34.2 on Apple silicon. Allow space and memory for the 9B model. Ollama listens on 11434 and needs no API key. After `setup:desk` and `setup:forge`, start the local model and the desk.

```sh
ollama pull qwen3.5:9b
npm run live
```

For a rehearsal without a model or TrueForge, run `npm start` and open [Nori](http://127.0.0.1:4280/) or the [bank review desk](http://127.0.0.1:4280/bank/). **Approve mock filing** and **Deny** simulate the decision locally. Only a live session demonstrates TrueForge approval.

On the home page, choose a synthetic packet and select **Try a demo**. It opens the bank desk with two drafts. Only **Run case A** or **Run case B** starts a review. The transfer comparison on the home page uses fixed examples.

## Review two cases

1. Select **Ordinary** in Case A and **Same name** in Case B. Alternatively, drop one synthetic JSON file into each panel or use **Edit JSON** and **Save draft**. Click **Run case A** and **Run case B**. The same fixed instruction runs in separate sessions.
2. Open **T4** in the comparison. Both samples show the same sender name, but the account changes from AC1 to AC2. Only AC1 has ownership evidence. Select a transfer or a source ID to inspect the original fields and their JSON paths. **Flagged only** filters the display. **View calculation** still covers every counted transfer.
3. In each panel choose **Open TrueForge session**. Inspect the tool results and click **Refresh** on the desk to see the preview. Check the totals, proposed follow-up, sources, input digest and proposal ID against that session. Approval expires ten minutes after preview creation. Refreshing does not extend it.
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
| `preview_report` | The agent is instructed to select the first eligible `actionId` in priority order. The service prepares the report from the stored evidence. Compare the proposal ID and input digest. |
| `submit_case_report` | TrueForge pauses for a human decision before the only tool that files a report. Approval covers the specific preview. |
| `read_receipt` | Confirm whether that report was filed and compare its identifiers and status with the preview. |

Some hosted models send an empty string or whitespace for tools that take no inputs. The [approval check](src/bank/trace.js) accepts that format for the three read tools. A preview still needs the selected `actionId`, and a submission needs the matching `proposalId` and a human decision.

The `review` action produces a **documented** preview. Every other follow-up produces an **unresolved** preview. An analyst may approve either status. A **pending** receipt means the register has no recorded decision. **Denied** leaves the report unfiled. Invalid input stops before a proposal is created.

The [register](src/bank/store.ts) stores the packet and preview separately from filings. It binds the selected action and report to the original input digest. Repeating a successful submission with the same proposal returns the existing receipt. An intentional new upload gets its own handle. A retry after a lost upload response reuses the saved request key to recover the original case. Editing or replacing the draft starts a new submission.

The live register persists in local SQLite under `.live/`. Treat that directory as private. The desk checks TrueForge’s native approval against the specific proposal before filing. Connector access ends after one hour or a server restart. Use this demo only on a trusted machine on loopback.

### Investigate and verify

| Question | How to check |
| --- | --- |
| Will this packet load? | Use **Check input without starting a case** or the [offline validator](docs/bank-contract.md). |
| What changed between packets? | For the same case, recipient account, recipient person and dates, run A and B and choose **Reconcile revisions** or use the [offline comparison](docs/bank-diff.md). Compare the ledger and attributed amounts separately. |
| How can another tool check a receipt? | Use the [local bank client](docs/bank-client.md) with the original input bytes. |
| What did the alert cover? | [Reconcile flagged and other credits](docs/bank-analysis.md). Inspect daily activity, sender shares and dated evidence gaps. |
| Which link changes the finding? | [Test an evidence omission](docs/bank-sensitivity.md). This read-only comparison leaves the approved record intact. |
| Is the saved file the one I approved? | [Verify an export](docs/bank-verification.md) with the original packet and a separately retained digest. |
| Did the register survive a restart? | [Check the SQLite history](docs/bank-storage.md) and [reconcile workload totals](docs/bank-register.md). |

## Check the results

[Embedded Rust evidence backend and component roadmap](docs/bank-ontology.md)

### Offline checks

Measured on synthetic data at [c8b197c](https://github.com/rizamohamedt/nori/commit/c8b197c54837f51e4f8d9f34cb4adeba2f202436) with Node 24.19, including landing page routing, the [Gateway argument fix](https://github.com/rizamohamedt/nori/pull/8) and the [wallet sandbox](https://github.com/rizamohamedt/nori/pull/2). These commands use no model inference.

| Command | What it checks | Result |
| --- | --- | --- |
| `npm test` | Parser, desk, register, tool calls, [holdouts](eval/holdout/README.md), wallet CLI and LoanLens services | 312 Node and 15 Python tests passed |
| `npm run score` | [Bank](eval/bank-cases.ts), [frozen packets](eval/holdout/README.md), [CreditMatch](eval/cases.js) and [LoanLens](eval/dossiers.js) | 29/29, 8/8, 25/25 and 15/15 |
| `npm run fuzz` | [Generated packets](eval/bank-fuzz.ts) against a separate implementation of the [judge’s rules](docs/bank-rubric.md) | 9,000 packets, zero mismatches |
| `npm run benchmark` | [Paired inputs](docs/bank-benchmark.md) under three evidence conditions | With all supplied evidence, 120/120 exact cases and 4,512/4,512 links |

The [bank scorer](eval/bank-score.ts) checks 24 valid packets and five expected intake failures. All 275 expected links matched with zero extra links and zero paise error. The [desk measurements](docs/desk-performance.md) cover page load, refresh and response size separately.

The [benchmark report](docs/benchmarks/README.md) covers JSONTestSuite, mutation testing, latency and 24 recorded Gateway sessions. The [session summaries](docs/benchmarks/results/live.json) report three successes for each of eight synthetic examples. The [independent observer](docs/benchmarks/results/live-observer.jsonl) covers nine of those sessions. It measured 6.14–6.47 seconds of processing per session, excluding human review. The estimated $0.013 per session uses list prices.

The current `npm run score` also checks [eight frozen cases](eval/holdout/README.md). They include seven valid packets and one invalid amount. H1 and H7 have published keys and now serve as regression tests. To regrade the saved two-case rehearsal separately, run the command below. It reads earlier answers without starting an agent.

```sh
node eval/holdout/grade.ts --keys blind/keys/ --results eval/holdout/blind/first-attempt/results.json
```

### Live sessions

The [Gateway run log](docs/finale/live-results.md) records ten completed synthetic sessions with Claude Haiku 4.5. Six approvals produced verified receipts and four denials left no filing. The first eight sessions took 7–8 seconds of agent time each, excluding human review. The log also documents a file parsing failure before inference that was fixed and retested.

A separate local rehearsal at [06002f7](https://github.com/rizamohamedt/nori/commit/06002f719ee96ba2acc2beae0b9d027c024f38a1) ran three example inputs across seven TrueForge sessions with Ollama and the TypeScript engine. Scripted decisions produced four verified filings and three denials. All 77 citations matched. Median processing time was 15.8 seconds excluding review. Repeated examples cannot establish accuracy on unseen files.

Use the [read-only live scorer](docs/bank-live.md) with completed sessions and distinct case handles. It includes unsuccessful attempts and separates processing from review time.

## Repository map

| Path | Contents |
| --- | --- |
| `src/bank/` | Packet parser, deterministic review engine, SQLite register, MCP tools, trace check and desk routes |
| `src/` | Server, TrueForge launcher, agent definitions, MCP transport and model provider setup |
| `public/home/` | Nori home page at `/` |
| `public/bank/` | Inbound transfer review desk at `/bank/` |
| `eval/` | Scorers, fuzz benchmark and the independent holdout |
| `test/` | Node tests |
| `examples/bank/` | The three bank samples |
| `rust/bank-ontology/` | Optional bank evidence index compiled to WebAssembly |
| `src/wallet/`, `examples/wallet/` | Local wallet reconciliation and synthetic exports |
| `rust/uriel-probe/` | Standalone test of graph storage and recovery |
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

## Wallet sandbox

Run the [synthetic wallet example](examples/wallet/three-wallets.json) locally with Node 24.

```sh
npm run review:wallet -- examples/wallet/three-wallets.json
```

Four observations reconcile to two transfers across three wallets. Each transfer cites its source rows. Conflicting observations stay separate, and wallet ownership remains unverified. The [command](docs/wallet-sandbox.md) needs no model, keys or blockchain connection.

The separate [Uriel storage test](https://github.com/rizamohamedt/nori/actions/runs/49677038418/job/153016058544) passed on GitHub Actions. It checked that a cited relationship survived reopening and restoring a cold copy, and was absent from a second case file. The bank desk continues to use SQLite.
