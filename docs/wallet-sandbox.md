# Synthetic wallet sandbox

Run `npm run review:wallet -- examples/wallet/three-wallets.json` with Node 24. The command reconciles observations across wallet exports and returns a list of cited transfers and conflicts. It cannot prove that a later transfer used funds from an earlier one. It has no model inference, network calls, blockchain writes or key material. The bank desk remains the finale track.

Supply one regular UTF-8 JSON file up to 128 KiB, including an optional leading byte order mark. Use plain decimal integer tokens for `chainId` (at least 1) and `logIndex` (at least 0), up to 9,007,199,254,740,991. Fractional and exponent forms are rejected before grouping.

The packet contains one EVM chain ID and 1–10 exports with at most 100 event observations. Each observation contains its transaction hash, log index, token contract, sender, recipient, exact decimal string amount in token base units, and UTC timestamp. An export's wallet must be one endpoint. Event identity is chain ID + transaction hash + log index. Repeated observations attach all source pointers to one transfer. Conflicting observations stay in a separate list with their original evidence. Amounts stay in base units and no mixed-token total is calculated. The wallet list includes export addresses and all observed endpoints, even those in held conflicts. Ownership remains unverified.

Transfers appear in timestamp order. At a shared timestamp the transaction hash provides a stable display order, then the numeric log index orders events within a transaction. This order cannot establish execution order across different transactions. Each source pointer identifies an observation in the supplied file. For example, `/exports/1/events/0` is the first event in the second export.

Run `node --test test/wallet*.test.ts` for the wallet checks. The [Uriel storage job](../.github/workflows/verify.yml) runs the Rust probe separately on pull requests and pushes to `main`.

## Uriel storage probe

Run `cargo test --locked --manifest-path rust/uriel-probe/Cargo.toml --target-dir .live/staging-rust`. The probe pins [Uriel 0.2.9](https://github.com/teerthsharma/uriel/blob/1518c48b13a3f533fb5004924c4bd53b6031e5de/Cargo.toml) and uses the dependencies in [Cargo.lock](../rust/uriel-probe/Cargo.lock). It writes one dated and cited evidence edge into a temporary embedded graph, and checks it after reopening and restoring a cold copy. The test checks that a second file containing the same sender account ID has no matching edge. This exercises physical file separation. Hosted authorization, snapshot parity and migration of application state still require a separate adapter.

## Private staging rollout

1. Keep the reviewer on synthetic data. Embed the approved bank ontology build in the Nori process. Bind the application, MCP, TrueForge and inference services internally. Put an authenticated ingress in front of the app only after there is an approved staging host and identity provider. The local desk has no multi-user authorization and must not be exposed directly through a reverse proxy.
2. Evaluate an embedded Uriel graph as a read-side store first. Use case-scoped graph identifiers and keep the current SQLite mock approval register. Require exact export parity, no cross-case reads, restart checks and backup restore before using Uriel for any authoritative evidence. Revert to the local snapshot source if the adapter fails.
3. Evaluate Pingora as the private ingress. Check authenticated access, per-case permissions, request bounds, logs without packet bodies, and blocked ingress to raw MCP, model and database ports. Use a synthetic mock bank endpoint until Rust Messenger can show authenticated peer enrollment, replay handling, key rotation and a verifiable receipt. Any later consequential messaging tool must invoke native TrueForge approval.
4. Benchmark Kronos separately on held-out OHLCV series against a simple last-observation forecast. Market context can be shown separately if useful and if a documented TrueForge route works. It cannot establish wallet ownership or explain why a specific transfer occurred.

The wallet prototype runs locally. Staging still requires a host, an identity provider and a transport for bank messages. Migrating to Uriel and evaluating the model remain separate tasks.
