# Embedded bank evidence ontology

Nori's bank desk reviews an existing alert against a synthetic ledger and dated supporting records. The optional Rust backend evaluates just the evidence links. Node embeds the WebAssembly module without a new listener, model, database service or host imports. TrueForge still runs the agent loop. The existing MCP tools, report schema, native approval and SQLite receipt store are shared by both backends.

```mermaid
flowchart LR
    P["Validate synthetic case"] --> J["Node ledger matching and exact totals"]
    P --> W["Case-local Rust/WASM evidence index"]
    W --> J
    J --> M["Cited bank MCP report"]
    M --> T["TrueForge investigation and preview"]
    T --> A{"Native approval"}
    A -->|Approve| S["Mock SQLite receipt"]
    A -->|Deny| D["No write"]
```

The typed links are sender account → person → recipient person. Rust indexes account IDs and person pairs, applies inclusive date windows and returns all matching row indexes, including competing links. The host resolves source IDs, keeps assertions separate from authoritative edges, and counts paise using the existing ledger engine. A display name is never an identity key. Ownership and relationship evidence do not establish the ultimate source of funds.

## Run the Rust backend

With a Rust toolchain and Node 24:

```sh
rustup target add wasm32-unknown-unknown
npm run build:ontology
NORI_BANK_ONTOLOGY=rust npm test
NORI_BANK_ONTOLOGY=rust npm run score
NORI_BANK_ONTOLOGY=rust npm run live
```

Use the existing README to set up TrueForge and its model before running live. The artifact is generated under the ignored `.live` directory. The default remains the existing TypeScript reviewer. The Rust setting requires a built module and will surface a load failure rather than silently use TypeScript. Set the backend before rehearsal and keep it fixed for judging.

## Integration decisions

| Project | Where it fits |
| --- | --- |
| [NVIDIA Auto Ontology](https://github.com/NVIDIA/auto-ontology) | Design reference for typed, deterministic graph queries. Nori implements the narrow traversal in Rust and has no NVIDIA runtime dependency. |
| [Uriel embedded graph](https://github.com/teerthsharma/uriel/blob/1518c48b13a3f533fb5004924c4bd53b6031e5de/docs/DATABASE.md) | Verified the Rust graph's embedded redb storage and documented transaction model. Evaluate it later for persisted evidence graphs. Preserve the existing SQLite receipt path until an adapter passes restart, idempotency and isolation tests. |
| [Team Pingora fork](https://github.com/teerthsharma/pingora/tree/34bda86c92b486ed09f8fc8b37719b7fdbcaff7d) | Verified this is a Cloudflare Pingora fork. A later hosted deployment could use it as ingress with TLS and bounded routes. Nori still needs its own session authorization. The local demo has no proxy dependency. |
| [Kronos](https://github.com/shiyu-coder/Kronos) | Later market context for crypto cases with real market OHLCV inputs. Keep forecasts separate from transfer evidence and ownership. Benchmark against a naïve forecast and require a verified TrueForge inference route before any contest use. |
| [Rust Messenger](https://github.com/praveenjadhav1510/rust-messenger) | The project documents a Phase 1 identity client. Use it as a reference while evaluating authenticated mock bank-to-app messaging, peer enrollment, replay handling and key rotation. Require native TrueForge approval before sending a message. |

For the finale, use synthetic bank inputs, inspect unseen normal and hard cases, cite every figure and keep consequential actions mock and gated. The hard case changes a sender ID but retains the display name and amount. Ledger totals stay fixed while the supported attribution changes. CreditMatch and LoanLens remain separate workflows.
