# Synthetic wallet sandbox

Run `npm run review:wallet -- examples/wallet/three-wallets.json` with Node 24. The command reads one synthetic case, traces paths across wallet exports, and returns cited observations and conflicts. It has no model inference, network calls, blockchain writes or key material. The bank desk remains the finale track.

The packet contains one EVM chain ID and 1–10 exports with at most 100 event observations. Each observation contains its transaction hash, log index, token contract, sender, recipient, exact decimal string amount in token base units, and UTC timestamp. An export's wallet must be one endpoint. Event identity is chain ID + transaction hash + log index. Repeated observations attach all source pointers to one transfer; conflicting observations are held with their original evidence. Amounts stay in base units and no mixed-token total is calculated. Wallet addresses do not establish person ownership.

## Uriel storage probe

Run `cargo test --locked --manifest-path rust/uriel-probe/Cargo.toml --target-dir .live/staging-rust`. The probe pins the upstream Uriel revision, writes one dated and cited evidence edge into a temporary embedded graph, and checks it after reopening and restoring a cold copy. A second case file with the same sender account ID has no access to that edge. This exercises physical file separation. Hosted authorization, snapshot parity and migration of application state still require a separate adapter.

## Private staging rollout

1. Keep the reviewer on synthetic data. Embed the approved bank ontology build in the Nori process. Bind the application, MCP, TrueForge and inference services internally. Put an authenticated ingress in front of the app only after there is an approved staging host and identity provider. The local desk has no multi-user authorization and must not be exposed directly through a reverse proxy.
2. Evaluate an embedded Uriel graph as a read-side store first. Use case-scoped graph identifiers and keep the current SQLite mock approval register. Require exact export parity, no cross-case reads, restart checks and backup restore before using Uriel for any authoritative evidence. Revert to the local snapshot source if the adapter fails.
3. Evaluate Pingora as the private ingress. Check authenticated access, per-case permissions, request bounds, logs without packet bodies, and blocked ingress to raw MCP, model and database ports. Use a synthetic mock bank endpoint until Rust Messenger can show authenticated peer enrollment, replay handling, key rotation and a verifiable receipt. Any later consequential messaging tool must invoke native TrueForge approval.
4. Benchmark Kronos separately on held-out OHLCV series against a simple last-observation forecast. Market context can be shown separately if useful and if a documented TrueForge route works. It cannot establish wallet ownership or explain why a specific transfer occurred.

This branch provides the local wallet prototype. The staging host, identity provider, production bank transport, Uriel migration and model evaluation are separate deployment gates.
