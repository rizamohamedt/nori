https://github.com/user-attachments/assets/4388e62d-a629-45f2-8ca1-ff8e1d7e941e

[![Nori](docs/images/nori-banner.jpg)](https://rizamohamedt.github.io/nori/)

<p align="center">
  <a href="https://github.com/rizamohamedt/nori/actions/workflows/verify.yml"><img alt="CI" src="https://github.com/rizamohamedt/nori/actions/workflows/verify.yml/badge.svg"></a>
  <a href="docs/benchmarks/README.md"><img alt="labelled bank cases 29/29" src="https://img.shields.io/badge/labelled%20bank%20cases-29%2F29-2ea043"></a>
  <a href="docs/bank-benchmark.md"><img alt="generated cases 120/120" src="https://img.shields.io/badge/generated%20cases-120%2F120-2ea043"></a>
  <a href="docs/benchmarks/README.md"><img alt="fuzzed packets 9000, 0 mismatches" src="https://img.shields.io/badge/fuzzed%20packets-9000%2C%200%20mismatches-2ea043"></a>
  <a href="docs/benchmarks/README.md"><img alt="planted bugs caught 13/14" src="https://img.shields.io/badge/planted%20bugs%20caught-13%2F14-97ca00"></a>
  <a href="docs/benchmarks/README.md"><img alt="hostile JSON rejected 188/188" src="https://img.shields.io/badge/hostile%20JSON%20rejected-188%2F188-2ea043"></a>
  <a href="docs/benchmarks/README.md#live-trueforge-sessions"><img alt="prompt injection 6/6" src="https://img.shields.io/badge/prompt%20injection-6%2F6%20held-2ea043"></a>
  <a href="docs/benchmarks/README.md#live-trueforge-sessions"><img alt="live agent in TrueForge 24/24" src="https://img.shields.io/badge/live%20agent%20in%20TrueForge-24%2F24-1f6feb"></a>
  <a href="docs/finale/live-results.md"><img alt="model Claude Haiku 4.5 via TrueFoundry" src="https://img.shields.io/badge/model-Claude%20Haiku%204.5%20via%20TrueFoundry-1f3a93"></a>
  <a href="LICENSE"><img alt="license MIT" src="https://img.shields.io/badge/license-MIT-555"></a>
</p>

**We’re building Palantir for financial systems, starting with bank investigations.**

**[Try the interactive Nori demo](https://rizamohamedt.github.io/nori/review/)** · [Website](https://rizamohamedt.github.io/nori/) · [Run TrueForge locally](#run-the-live-demo)

<picture>
  <source media="(max-width: 700px)" srcset="docs/images/paired-benchmark-mobile.svg">
  <img width="100%" src="docs/images/paired-benchmark.svg" alt="Evidence scores on 20 synthetic reviews. Pooled link F1 was 1.000 for Nori offline, 0.564 for Qwen3.5 9B, 0.438 for Gemma 3 4B, 0.427 for Dolphin 3 8B, 0.325 for DeepSeek R1 14B and 0.254 for Qwen2.5-VL 3B. Selecting the highest local model score per case in hindsight yielded mean F1 of 0.713 versus Nori’s 1.000.">
</picture>

Nori’s offline rules matched **20/20** synthetic reviews exactly. DeepSeek R1 matched **1/20** and hit the token limit on 15 attempts. The other four local models matched **0/20**. Even picking the best local response per case with the answer key gave a mean evidence F₁ of **0.713** against Nori’s **1.000**.

[Scoring functions](#evidence-scoring-functions) · [All eight systems, including hosted runs](#paired-review-benchmark) · [All 160 attempts](eval/paired/results/)

**[Harder cross-account test](eval/owner-challenge/README.md)** · Nori matched all 19 fields on **10/10** new synthetic reviews. The two hosted models scored **10/10** and **6/10**. One of the four misses was an unusable call.

On those same ten packets, the local desk grouped **29 account entries into 20 relationship requests**. Expand a request to see each account’s dates, amounts and citations. Analyst time was not measured. [Reproduce the offline check](eval/owner-challenge/README.md#follow-up-work-on-the-same-ten-packets).

**[Replay the latest local TrueForge run](docs/benchmarks/local-18/README.md)** · 18/18 distinct synthetic inputs passed once each with Qwen3.5 9B. A script answered native prompts. All 11 approvals have verifiable mock exports. All 7 denials left the register unfiled. Run `npm run audit:local` to check the saved evidence offline.

In the [browser demo](https://rizamohamedt.github.io/nori/review/), start with **Same name**. Compare T3 and T4, open **Review report** and choose **Deny**. Go back to the case, select **Add proof**, then review the new proposal, approve it and verify its receipt.

The demo runs on synthetic records in your browser. Decisions and receipts are simulated. There is no live agent, payment or external filing.

Nori models financial context as an ontology: **objects** (accounts, people, credits, cases), dated **links** (who owns an account, how people are related) and **actions** that run only after a human approves. Numbers come from deterministic rules over that ontology, never from the model.

Our first workflow reviews flagged bank transfers. Nori shows which records support a family link and flags missing or conflicting evidence. An analyst decides whether to file a mock report.

Nori is independent and unaffiliated with Palantir.

## Try it locally

**Synthetic data only.** Use Node.js 24.x (24.19 or later) and npm.

```sh
git clone https://github.com/rizamohamedt/nori.git
cd nori
npm start
```

Open [Nori](http://127.0.0.1:4280/) or the [bank desk](http://127.0.0.1:4280/bank/). Approval is simulated. No model or API key required.

## Check the bank examples

**Check the bank workflow offline** with `npm run score:bank` on Node.js 24.19 or later. It prints separate results for labelled inputs, held-out packets, transfer checks, cross-account follow-ups and the effect of adding dated evidence. It uses temporary registers and makes no model requests.

Run [Ordinary](examples/bank/ordinary.json) in A and [Same name](examples/bank/decoy.json) in B. Compare **T4**. The sender’s name matches, but the new account has no ownership record. That leaves ₹40,000 without a documented family link.

In [Conflicting rows](examples/bank/conflict.json), C4 says ₹40,000.00 and C5 says ₹40,000.01. Open **Outside the total** to compare the source rows. Nori withholds both copies of T4 and labels the total partial. Correcting the ledger requires a fresh review.

For a harder example, [try a disputed transfer with a missing flag and a different recipient](eval/transfer-checks/README.md#try-a-difficult-case). Run `npm run score:transfers` offline to check ten valid reviews, two intake stops and both scripted decisions on every valid input.

For a closer look, [rank missing evidence by sender](docs/bank-sender-triage.md), [check how totals are reconciled](docs/bank-reconciliation.md) or [verify a saved filing and print the analyst handoff](docs/bank-verification.md#prepare-an-analyst-handoff). These tools run locally.

Run [Across accounts](http://127.0.0.1:4280/bank/?sample=X01) on the local desk. Under **Follow-ups**, expand `Pa900c` to see ₹75,15,966.14 across two accounts. [Correct the owner on two records](docs/bank-sender-triage.md#work-through-a-cross-account-correction) to see why the leading person changes even when every ledger total stays fixed.

<details>
<summary>Compare the evidence</summary>

![Both ledgers total ₹1,60,000. The second has ₹1,20,000 in documented family transfers because AC2 lacks an ownership record.](docs/images/alert-comparison.svg)

</details>

### Input card

- One UTF-8 JSON file per case, up to 128 KiB. Amounts in integer INR paise.
- Recipient account and person, date range, alert reason and 1–100 distinct flagged IDs.
- Up to 100 credits and 100 evidence rows. [Schema and answer key](docs/bank-rubric.md)

## Run the live demo

Run `npm run setup:forge` once. Use ports 4281 and 18891 or [choose two free ports for an isolated rehearsal](docs/bank-live.md#rehearse-alongside-an-existing-desk). Choose one provider.

| Provider | Setup | Start |
| --- | --- | --- |
| TrueFoundry Gateway | Run `npm run setup:gateway` in Bash. Enter the Gateway URL, exact model ID and key. | `npm run live:gateway` |
| Local Ollama | Start Ollama on port 11434 and run `ollama pull qwen3.5:9b`. | `npm run live` |

1. When Nori is ready, open the [live desk](http://127.0.0.1:4281/bank/) and run both cases.
2. In each TrueForge session, check the cited rows, totals and proposal ID. Previews expire after 10 minutes.
3. Keep automatic approval off. Choose **Approve once** or **Deny**, then **Refresh** the desk. Approval records a mock filing and receipt. Denial leaves the proposal unfiled. A correction needs a fresh preview and decision.

[Finale runbook, brief and slides](docs/finale/runbook.md) · [24 recorded Gateway sessions](docs/benchmarks/README.md#live-trueforge-sessions) · [18 different local inputs](docs/benchmarks/local-18/README.md) · [Earlier local repeats](docs/benchmarks/rehearsal/README.md)

## Limits

- Run the full desk and agent locally. Keep `.env.gateway` and `.live/` private. Gateway sends model requests to a hosted provider.
- Nori cannot authenticate records or prove the source of funds.
- Mock filings leave alerts open. Nori cannot move money, contact customers or file regulatory reports.

## Other workflows

### CreditMatch

[Reconcile registration fees](http://127.0.0.1:4281/creditmatch/) against direct credits. [Examples](docs/rubric.md)

### LoanLens

Run `npm run setup:desk` to build the [document review desk](http://127.0.0.1:4281/loanlens/). It never grants or denies credit. [Upstream and changes](loanlens/ORIGIN.md)

### Wallet sandbox

Compare synthetic transfers with `npm run review:wallet -- examples/wallet/three-wallets.json`. [Input rules and storage test](docs/wallet-sandbox.md)

## Paired review benchmark

The plots compare Nori’s offline rules with all five local model runs. Each model received the rules and packet in a prompt with no access to Nori tools. The [full benchmark](eval/paired/README.md) also includes two hosted runs that matched Nori’s exact score.

<details>
<summary>Full results for all eight systems, including hosted runs</summary>

The table compares local rule execution with full model requests. Nori’s live agent, approval and filing time are excluded. A [separate eight-case challenge](eval/review-challenge/README.md) tests evidence gaps and reports live TrueForge checks separately.

| System | Exact | Bank | CreditMatch | Totals | Citations | p50 / p95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Nori · offline | 20/20 | 12/12 | 8/8 | 20/20 | 20/20 | 0.27 / 1.386 |
| `gpt-6.1-terra` | 20/20 | 12/12 | 8/8 | 20/20 | 20/20 | 9112.372 / 11470.306 |
| `gpt-6.1-sol` | 20/20 | 12/12 | 8/8 | 20/20 | 20/20 | 9840.931 / 11825.821 |
| `qwen3.5:9b` | 0/20 | 0/12 | 0/8 | 3/20 | 1/20 | 9128.85 / 13059.354 |
| `gemma3:4b` | 0/20 | 0/12 | 0/8 | 2/20 | 1/20 | 2541.743 / 4241.367 |
| `deepseek-r1:14b` | 1/20 | 0/12 | 1/8 | 2/20 | 2/20 | 44704.427 / 60308.006 |
| `dolphin3:8b` | 0/20 | 0/12 | 0/8 | 1/20 | 1/20 | 2788.224 / 5878.431 |
| `qwen2.5vl:3b` | 0/20 | 0/12 | 0/8 | 2/20 | 0/20 | 2022.309 / 3414.294 |

</details>

The [12 bank investigations](eval/paired/bank.js) cover dated evidence, conflicting copies, missing flags and instructions hidden in data. The [8 CreditMatch reviews](eval/paired/credit.js) cover competing claims, reversals, duplicate submissions and one-paisa differences.

**Exact** requires every requested amount, row verdict and citation, plus the bank partial flag and first follow-up. Each system had one attempt per packet. Incomplete answers count as failures. DeepSeek R1 hit the 1,024-token limit on **15/20** attempts.

Nori returned **95/95** required links with zero extras and matched **3/3** packets containing embedded instructions. These cases alone cannot establish general safety.

**Scripted bank decisions** passed on 12/12 approvals and 12/12 denials. Each approval produced one matching mock filing after replay. Denials produced none. These checks used temporary SQLite registers. Model-only runs had no write tools or approval score.

### Evidence scoring functions

For each system, $m$ counts links in valid answers across all 20 cases. Of those, $h$ match the 95 required links. The [scorer](eval/paired/score.js) counts a match only once and only on the correct row or action. Truncated answers contribute no links, but their required links still count toward recall.

$$
P(h,m)=\frac{h}{m}, \qquad R(h)=\frac{h}{95}
$$

**Pooled evidence.** The six lettered points and scores combine all links for each system.

$$
F_1=\frac{2PR}{P+R}=\frac{2h}{95+m}
$$

Each curve shows the precision and recall pairs that produce the same F₁ score $f$, from 0.02 to 0.98 in steps of 0.02.

$$
P_f(R)=\frac{fR}{2R-f}, \qquad \frac{f}{2-f}\le R\le 1.
$$

**Case coverage.** Give each case equal weight. For system $s$ and case $i$, let $g_i$ count required links. Use the best score among the five local models $\mathcal L$ separately for each case.

$$
F_{si}=\frac{2h_{si}}{g_i+m_{si}}, \qquad F_{*i}=\max_{s\in\mathcal L}F_{si}
$$

The step function gives the share of cases reaching threshold $t$. At $t=0.8$, Nori reached **20/20**, Qwen3.5 9B reached **4/20**, and the best of five in hindsight reached **6/20**.

$$
S_s(t)=\frac{1}{20}\sum_{i=1}^{20}\mathbf{1}\left[F_{si}\ge t\right]
$$

The hatched area equals the difference in mean case F₁. The best-of-five curve uses the answer key to select one saved response per case. It shows the upper bound for that selection, with no mixing of answers.

$$
\begin{aligned}
\Delta &= \int_0^1 [S_N(t)-S_*(t)]\mathrm{d}t \\
&= \frac{1}{20}\sum_{i=1}^{20}(F_{Ni}-F_{*i}) \\
&\approx 1.000-0.713=0.287
\end{aligned}
$$

A response can cite every source correctly and still get a verdict or amount wrong. Only an exact review passes every check.

<details>
<summary>Reproduce the results and interpret the comparison</summary>

From the repo root with Node 24.19+, these commands run offline. The first reruns Nori. The others rescore saved responses, check the tables and test the benchmark.

```sh
node eval/paired/offline.js | node eval/paired/score.js
node eval/paired/score.js eval/paired/results/*.jsonl
node eval/paired/evidence.js
node eval/paired/figures.js --check
node eval/paired/report.js --check
node --test eval/paired/*.test.js
```

Measured on 16 Dec 2026 against [`b0c1d24`](https://github.com/rizamohamedt/nori/commit/b0c1d2479a31df422e977ec1830f719e9d21fa72). An [offline replay on `77dd82b`](eval/paired/verification/77dd82b.jsonl) reproduced every answer and register outcome. The replay is excluded from the table.

Nori ran deterministic code. The models received the common [prompt, schema and original input](eval/paired/protocol.js) without the answers. Hosted runs used Codex CLI 0.164.0 with an existing login and medium reasoning. Local runs used installed Q4_K_M weights on an isolated Ollama 0.34.2 server. [Exact versions, token counts, safety checks and optional inference commands](eval/paired/README.md).

Latency measures local parsing and review for Nori, and full requests for models, including CLI or server overhead. Local runs incurred no provider fees. Hardware costs and hosted charges were unmeasured. The small public set includes related variants. It cannot establish superiority over current frontier models. [Historical live TrueForge sessions](docs/benchmarks/README.md#live-trueforge-sessions) used different inputs and are excluded here.

</details>

## Tech stack

Nori has no npm runtime dependencies. The server, review rules, register and tests use Node built-ins only.

### Languages

| Language | Where |
| --- | --- |
| TypeScript and JavaScript on Node.js 24 | Server, bank review rules, MCP server, benchmarks and tests. TypeScript runs through Node's built-in type stripping, with no compile step. |
| Rust 2021, compiled to WebAssembly | Optional bank evidence index in [`rust/bank-ontology`](rust/bank-ontology), and the Uriel storage probe in [`rust/uriel-probe`](rust/uriel-probe) |
| Python 3.11+, standard library only | LoanLens document checks in [`loanlens/backend`](loanlens/backend) |
| HTML, CSS and JavaScript | Website and the bank and CreditMatch desks, with no framework |
| JSX with React | LoanLens review desk |

### Runtime, agent and models

| Part | Use |
| --- | --- |
| [TrueForge](https://github.com/truefoundry/trueforge) 0.189.0 | Agent loop, MCP client, native human approval and the session view |
| [TrueFoundry Gateway](https://www.truefoundry.com/) | Hosted model route for the live demo |
| Claude Haiku 4.5 | Model in every recorded live session |
| [Ollama](https://github.com/ollama/ollama) 0.34.2 with Qwen3.5 9B | Optional local model for TrueForge |
| Nori MCP server ([`src/mcp.js`](src/mcp.js)) | JSON-RPC tools for each desk, written without an SDK. Write tools need approval in TrueForge. |
| `node:http`, `node:sqlite`, `node:crypto` | Local server, mock filing register with receipts, and IDs and hashes |
| [React](https://github.com/facebook/react) 19.2.3 and [esbuild](https://github.com/evanw/esbuild) 0.27.2 | LoanLens front end and its build |

### Ontology and graph

| Project | How Nori uses it |
| --- | --- |
| Nori bank ontology | Objects (accounts, people, credits, cases), dated links (ownership, relationship) and approval-gated actions. The TypeScript reviewer is the default. [How it works](docs/bank-ontology.md) |
| [NVIDIA Auto Ontology](https://github.com/NVIDIA/auto-ontology) | Design reference for typed, deterministic graph queries. Nori writes its own traversal in Rust and has no NVIDIA runtime dependency. |
| [Uriel](https://github.com/teerthsharma/uriel) (`uriel-core`, pinned commit) | Embedded graph store. The CI probe writes a dated, cited evidence edge, then checks it after a reopen and a cold restore. Candidate store for persisted evidence graphs. |
| [Pingora fork](https://github.com/teerthsharma/pingora), [Kronos](https://github.com/shiyu-coder/Kronos), [Rust Messenger](https://github.com/praveenjadhav1510/rust-messenger) | Reviewed for later hosting, market context and bank messaging. Not used in the code. |

### Other open source

| Project | Use |
| --- | --- |
| [LoanLens](loanlens/ORIGIN.md) | Upstream document review app, adapted under its MIT license |
| [json-source-map](https://github.com/epoberezkin/json-source-map) 0.6.1 | Adapted walker that maps cited values to their positions in the input file |
| [JSONTestSuite](https://github.com/nst/JSONTestSuite) | Hostile and malformed JSON corpus for the intake benchmark |

### Testing, CI and hosting

| Tool | Use |
| --- | --- |
| `node:test` and Python `unittest` | Unit and integration tests (`npm test`) |
| Deterministic scorers, fuzzing, mutation testing and latency runs | [`eval/`](eval), described in [Benchmarks](docs/benchmarks/README.md) |
| Codex CLI 0.164.0, Ollama with `qwen3.5:9b` and `gemma3:4b` | Model baselines in the [paired review benchmark](eval/paired/README.md) |
| GitHub Actions | [Verify](.github/workflows/verify.yml) (tests, scores, Rust build and the Uriel probe) and [Benchmark](.github/workflows/benchmark.yml) |
| GitHub Pages | Public website with synthetic examples |
| Claude Code | Helped write and review code and docs |

Versions and license notices for every component are in [Dependencies and licenses](docs/dependencies.md).

## Tests

LoanLens and the full test suite require Python 3.11+ as `python3`. These checks run without model calls.

```sh
npm test
npm run score
npm run score:transfers
npm run fuzz
npm run benchmark
```

[Benchmarks](docs/benchmarks/README.md) · [Code guide](docs/code-guide.md) · [Dependencies and licenses](docs/dependencies.md)
