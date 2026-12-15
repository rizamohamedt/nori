# Dependencies and reuse

The primary [bank review desk](../README.md) and the separate [CreditMatch](tools.md) and [LoanLens](dossiers.md) workflows use synthetic examples and tests. No third-party applicant data or bank exports are included.

| Component | Use | License and upstream |
| --- | --- | --- |
| Node.js 24.19.0 | Server, TypeScript execution, review logic, SQLite register, MCP transport and tests | [MIT with bundled third-party notices](https://github.com/nodejs/node/blob/v24.19.0/LICENSE) |
| TrueForge 0.189.0 | External agent runtime, REST session API, MCP client, native approval and session UI | [TrueFoundry, MIT](https://github.com/truefoundry/trueforge/blob/v0.189.0/LICENSE) · [notice](../notices/TrueForge-MIT.txt) · [npm release](https://www.npmjs.com/package/@truefoundry/trueforge/v/0.189.0) |
| Ollama 0.34.2 | Local OpenAI-compatible provider for TrueForge | [MIT](https://github.com/ollama/ollama/blob/v0.34.2/LICENSE) · [API](https://docs.ollama.com/api/openai-compatibility) |
| Claude Haiku 4.5 | Selected hosted model through TrueFoundry Gateway; no weights redistributed | [Model information](https://www.anthropic.com/claude/haiku) |
| Qwen3.5 9B, Q4_K_M | Local model for tool selection and explanations | [Apache 2.0 model card](https://huggingface.co/Qwen/Qwen3.5-9B) · [Ollama distribution](https://ollama.com/library/qwen3.5:9b) |

## Bank review

Node runs the [TypeScript parser](../src/bank/parse.ts) and [review engine](../src/bank/engine.ts) directly. The parser uses the adapted JSON source mapper below to reject duplicate keys and check amount tokens before accepting a packet. The [bank desk](../public/bank/app.js) uses browser APIs. The React build and Python interpreter serve the separate LoanLens workflow.

The [mock register](../src/bank/store.ts) uses Node’s built-in `node:sqlite` module. Live data stays in a SQLite file under the ignored `.live/` directory. The [bank scorer](../eval/bank-score.ts) uses in-memory databases. Neither mode requires a separate database service.

Each live bank case uses a dedicated TrueForge session and a case-specific MCP bearer credential. TrueForge handles model calls and the native approval gate for `submit_case_report`. The agent chooses a follow-up from the actions returned by the service. Amounts, relationship checks and source IDs come from the deterministic reviewer.

## Wallet sandbox

The [wallet CLI](wallet-sandbox.md) uses Node and the same adapted JSON source mapper as the bank desk. Only the [storage test](../rust/uriel-probe/Cargo.toml) uses [uriel-core 0.2.9](https://github.com/teerthsharma/uriel/blob/1518c48b13a3f533fb5004924c4bd53b6031e5de/Cargo.toml) and [tempfile 3.27.0](https://crates.io/crates/tempfile/3.27.0). Both declare MIT or Apache-2.0. The [lockfile](../rust/uriel-probe/Cargo.lock) pins the Git revision and registry packages. The bank desk and wallet CLI run without either crate.

## LoanLens application

[LoanLens](../loanlens/ORIGIN.md), copyright 2025 LoanLens, is used under its [MIT license](../loanlens/LICENSE). The [Python services](../loanlens/backend/PORT.md) run with the standard library on [Python 3](https://docs.python.org/3/license.html), tested with 3.14.7. The interpreter is external.

[React and React DOM 19.2.3](https://github.com/facebook/react/blob/v19.2.3/LICENSE) and Scheduler use the [same MIT notice](../notices/React-MIT.txt). [esbuild 0.27.2](https://github.com/evanw/esbuild/blob/v0.27.2/LICENSE.md) and its platform package are MIT licensed, with [notice here](../notices/esbuild-MIT.txt). The [lockfile](../loanlens/frontend/package-lock.json) pins the UI build inputs. The compiled assets and installed modules are local build products.

## Source locations

[json-source-map 0.6.1](https://github.com/epoberezkin/json-source-map/tree/3e5886187624d662370a52a7e5e5e0d8d4aa4c05) by Evgeny Poberezkin, MIT. The [included notice](../notices/json-source-map-MIT.txt) is the original license. [Nori’s adapted walker](../src/vendor/source-map.js) uses the object, array, pointer escaping and position tracking logic from the cloned [index.js](https://github.com/epoberezkin/json-source-map/blob/3e5886187624d662370a52a7e5e5e0d8d4aa4c05/index.js). It uses native JSON.parse for values, checks duplicate decoded keys, bounds nesting, counts paired line endings once, and exports an ES module. Only the required parsing logic is included. No upstream serializer, dev packages or data are shipped.

## Runtime boundary

TrueForge provides the agent platform. The integration uses [its public APIs](https://trueforge.dev/api/use-agent) and [MCP support](https://trueforge.dev/mcp-servers). The runtime, its dependency tree, the model and inference service are installed separately. Their sources and weights are not redistributed here. The TrueForge notice is retained above. This notice applies to that component.

The setup command pins the direct TrueForge version and disables install scripts. Its transitive package versions may change on a new install. The model tag can change too. Check `ollama show qwen3.5:9b --license` and `ollama list` against the distribution before using a different release. Tested model ID prefix `56671c2ab938`.

Keep runtime and model notices with any separately redistributed copies. Review the [Apache 2.0 redistribution conditions](https://www.apache.org/licenses/LICENSE-2.0#redistribution) before packaging weights.
