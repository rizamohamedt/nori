# Nori code guide

This guide explains what each part of the repository does and how a bank case moves from a JSON file to a filed mock receipt. It covers the bank desk, which is the finale workflow. CreditMatch and LoanLens are summarised at the end.

## What Nori does

A bank analyst has an existing alert about incoming transfers to one account. Nori loads a synthetic case packet (the alert, the credits and dated evidence about the senders), and works out three amounts in integer paise:

- **Counted:** in-scope credits, one per transaction ID. Identical copies of a transaction count once and cite all copies. Conflicting copies are withheld and mark the total partial.
- **Documented family:** credits whose sender account has a single distinct dated owner, and that owner has a single distinct dated role (parent, sibling, child or spouse) to the recipient person. Several agreeing records are fine; distinct persons or roles are a conflict.
- **Without documented family link:** Counted minus Documented family.

Every figure cites the input rows it came from. A TrueForge agent calls the MCP tools, picks the follow-up and previews the report. TrueForge's native tool approval then pauses before the only write: filing that exact preview to a mock SQLite register. Nori reads the receipt back. It never clears the alert, moves money or treats a family link as proof of where funds came from.

## How the finale must-haves map to code

| Must-have (finale brief) | Where it is implemented |
| --- | --- |
| Runs on TrueForge | `src/runtime.js` starts a dedicated TrueForge 0.189.0 on `127.0.0.1:18891`. `src/trueforge.js` registers the model provider, MCP server and agent, then creates one session per case. |
| Tools through MCP | `src/mcp.js` (JSON-RPC over Streamable HTTP) serves the five bank tools defined in `src/bank/tools.ts` at `/bank-mcp`. |
| Human approval | `src/agent.js` sets `require_approval_for_tools: ['submit_case_report']`. `src/trueforge.js` reads the saved agent back and refuses to start if the approval rule is missing. `src/bank/routes.js` also refuses the write unless the TrueForge session's events show an `allow` for that exact proposal ID. |
| Number provenance | `src/bank/engine.ts` keeps `creditIds`, `ownerIds` and `relationshipIds` for every transfer. `reviewText` in `src/bank/tools.ts` cites them. The desk shows each cited row with its JSON pointer. |
| Unseen input | `docs/bank-rubric.md` tells judges how to build new packets and work out the answer by hand. `src/bank/parse.ts` validates any packet against the published schema. |

## A case, step by step

```
JSON file ──► parse.ts ──► engine.ts ──► store.ts (packets) ──► TrueForge session
                                                                    │
     inspect_case ─► inspect_evidence ─► preview_report ─► submit_case_report ─► read_receipt
                                              │                 │ (native approval)
                                        store.ts (proposals)   store.ts (filings)
```

1. **Load.** The desk sends the raw packet and an `Idempotency-Key` to `POST /api/bank` (`src/bank/routes.js`). `store.reserve` stores the reviewed packet and its SHA-256 digest under a random case handle. Retrying the same bytes with the same key recovers that handle. Requests without a key use `store.load` and create a new case.
2. **Launch.** In live mode the route creates a case-scoped MCP server name and a random bearer secret, registers them with TrueForge, creates a dedicated agent and session, and sends the fixed instruction as the first turn (`launchBank` in `src/trueforge.js`). Each case can read only its own handle.
3. **Inspect.** The agent calls `inspect_case`, then `inspect_evidence`. The connector enforces that order (`bankConnector` in `src/bank/tools.ts`). Customer claims, display names and alert text are never sent to the model. They appear only on the desk.
4. **Preview.** The agent calls `preview_report` with the first `actionId` from `inspect_evidence`. The store binds that action, the report digest and the input digest to a new proposal ID that expires after ten minutes.
5. **File.** The agent calls `submit_case_report`. TrueForge pauses for a human. On **Approve once**, the route checks the session events (`bankTrace` in `src/bank/trace.js`) before passing the call to the store, which inserts a filing row and a receipt. On **Deny**, nothing is filed and the proposal is marked denied.
6. **Verify.** The agent calls `read_receipt` and outputs the canonical `reviewText`. Choose **Refresh** to request `GET /api/bank/:handle/status`. The full snapshot remains available at `GET /api/bank/:handle`. The service checks the session trace against the stored state. The desk shows a verification line such as `Approved report and receipt match` or `Native denial, no filing`.

## Source files

### Bank review (`src/bank/`)

| File | Role |
| --- | --- |
| `types.ts` | Packet, evidence, transfer, report and action types. |
| `parse.ts` | Strict intake. Rejects duplicate JSON keys, unknown or missing fields, bad IDs, invalid calendar dates, reversed periods, non-integer or quoted amounts, and more than 100 credits or evidence rows. Field errors name the JSON pointer; syntax, duplicate-key and size errors are reported for the whole packet. Uses the adapted source mapper in `src/vendor/source-map.js`. |
| `engine.ts` | The deterministic reviewer. Excludes wrong-recipient and out-of-period rows, groups by transaction ID, counts identical copies once, withholds conflicting copies (and marks the total partial), lists flagged IDs absent from every credit, traces sender → owner → relationship on the booking date, sums paise and ranks follow-up actions. |
| `rust-ontology.ts` | Optional. With `NORI_BANK_ONTOLOGY=rust`, the evidence lookup is done by the WebAssembly module built from `rust/bank-ontology/src/lib.rs`. The rest of the engine is unchanged. TypeScript is the default and the rehearsed path. |
| `store.ts`, `db-schema.ts` | The SQLite register stores packets, previews and receipts in `packets`, `proposals` and `filings`. `bank_events` records the state history and `bank_reservations` maps retry key hashes to case handles. Reads verify digests. Retrying an approved submission returns the same receipt. |
| `tools.ts` | MCP tool schemas, the tool-order guard, the model-facing payloads (`inspectCase`, `inspectEvidence`) and the canonical `reviewText`. |
| `routes.js` | HTTP routes for the desk and the case-scoped `/bank-mcp` endpoint, including the server-side approval check. |
| `trace.js` | Checks the two inspections and the preview against stored evidence on the case’s MCP server. Exactly one human decision must match the submission for that proposal. A subsequent `read_receipt` confirms the outcome. Blank arguments are valid only for the three read tools. |

### TrueForge integration (`src/`)

| File | Role |
| --- | --- |
| `model-provider.js` | Chooses the model provider. The default is local Ollama `qwen3.5:9b`. With `NORI_MODEL_PROVIDER=gateway` it uses TrueFoundry Gateway (`https://gateway.truefoundry.ai`) with the model ID and key from `.env.gateway`. Only that host and loopback are allowed outbound. |
| `agent.js` | Agent manifests: instructions, fixed model, `temperature: 0`, no sandbox, web search, memory or sub-agents, iteration limit 12, and the approval rule. |
| `runtime.js` | Spawns TrueForge from `.live/runtime` with a temporary home and session database, no inherited credentials, and waits for `/healthz` to report version 0.189.0. |
| `trueforge.js` | REST calls to TrueForge: register provider and MCP servers, check tool discovery, create agents, verify the approval rule was saved, start sessions, and summarise session progress (status, decision, tokens, seconds). |
| `live.js` | `npm run live` and `npm run live:gateway`. Starts the desk on `127.0.0.1:4281`, then TrueForge, then configures all three workflows. |
| `server.js` | The HTTP app. `npm start` runs it alone on port 4280 as a rehearsal desk with simulated decisions (no TrueForge, no model). |
| `mcp.js` | Minimal MCP JSON-RPC handler: `initialize`, `ping`, `tools/list`, `tools/call`. Notifications never dispatch a tool. |
| `compact.js` | Shortens repeated evidence lists in read-only CreditMatch tool responses to save tokens. |

### Home and bank review

Both server modes serve the home page from `public/home/` at `/`. The workflows have direct links at `/bank/`, `/creditmatch/` and `/loanlens/`. The API and MCP endpoints stay at the server origin.

The bank desk in `public/bank/` has two side-by-side case panels. Each panel loads a sample or a dropped JSON file, runs it, links to the TrueForge session, and shows totals, row status, cited source rows with JSON pointers, the proposal and the receipt. Keep the desk tab open during a review so the browser retains the case handle and retry key.

### Evaluation (`eval/`, `test/`)

| Command | What it checks |
| --- | --- |
| `npm run score` | `eval/bank-score.ts` checks intake, exact paise, verdicts, citations, follow-ups, denials and receipt replay against `eval/bank-cases.ts`. The command also runs `eval/holdout/grade.ts --with-blind` against frozen keys, followed by the CreditMatch and LoanLens scorers. The [previously blind packets](../eval/holdout/README.md) now serve as regression cases. |
| `npm test` | Node and Python tests cover parser limits, engine rules, reordering and renaming, store integrity, MCP transport, HTTP routes, trace verification, the holdout and wallet reconciliation. |
| `npm run fuzz` | `eval/bank-fuzz.ts` compares seeded synthetic packets against an independent implementation of the published rubric. |
| `npm run benchmark` | [Paired synthetic packets](bank-benchmark.md) show how the available evidence changes the review. |

None of these commands make model calls. They test the deterministic tools and the register. Live model behaviour is checked only in TrueForge sessions.

### Other folders

- `examples/bank/`: the three public sample packets (ordinary, same-name decoy, conflicting duplicate). `eval/bank-fixtures.ts` regenerates them from a fixed seed.
- `rust/bank-ontology/`: the optional Rust evidence index (compiled to `wasm32-unknown-unknown`).
- `rust/uriel-probe/` checks graph storage in a separate [GitHub Actions job](../.github/workflows/verify.yml). It runs independently of the bank index and `npm test`.
- `src/wallet/` reconciles synthetic wallet exports. See the [CLI and input limits](wallet-sandbox.md).
- `scripts/setup-gateway.sh`: asks for the Gateway URL, model ID and key with hidden input, and writes the git-ignored `.env.gateway` with owner-only permissions.
- `docs/finale/`: one-page brief, slides and runbook.
- `loanlens/`, `src/register.js`, `src/engine.js`, `src/loan.js`: the separate CreditMatch and LoanLens workflows.

## Safety properties and where they are enforced

| Property | Enforced in |
| --- | --- |
| Numbers come from code, not the model | `engine.ts` computes them. `reviewText` formats them. The agent is told to output `reviewText` unchanged, and the desk flags any mismatch (`textMatches`). |
| Only one write, and only after approval | `require_approval_for_tools` in `agent.js`, a check that it was saved in `trueforge.js`, the server-side event check in `routes.js`, and the proposal and digest checks in `store.ts`. |
| One case cannot read another | Random bearer secret per case, mapped to a single handle in `routes.js`. |
| Identity is never inferred from names or claims | `engine.ts` matches exact account and person IDs only. Assertions are cited but never establish a link. |
| Malformed input never reaches a proposal | `parse.ts` rejects the packet before any handle exists. |
| Nothing is silently retried | `launchSession` never replays a turn. The agent instructions forbid retrying a write. |

## Other workflows

- **CreditMatch** (`/creditmatch/`): reconciles registration fee claims against bank credits. Rules: `docs/rubric.md`. Tools: `docs/tools.md`.
- **LoanLens** (`/loanlens/`): checks six synthetic document extracts and records an evidence note. It never grants or denies credit. Adapted from an MIT-licensed project; see `loanlens/ORIGIN.md`.

Both use the same TrueForge runtime and native approval, with their own schemas and agents. The finale demo uses the bank desk.

## Known limits

- Nori checks consistency inside one packet. It cannot authenticate the packet or establish the ultimate source of funds.
- The model's role is narrow: it calls the tools in a fixed order, picks the first supported follow-up and returns the canonical text. All amounts and verdicts are deterministic.
- Live sessions are held in memory. Restarting `npm run live` loses the link between desk cases and sessions; treat any interrupted case as unconfirmed.
- Live rehearsals used the TypeScript engine with TrueFoundry Gateway or local Ollama. The optional Rust engine has offline test coverage.
