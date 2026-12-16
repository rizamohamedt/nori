[![Nori](docs/images/nori-banner.jpg)](docs/images/nori.svg)

**We’re building “Palantir for financial systems, and much more.”**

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

Run [Ordinary](examples/bank/ordinary.json) in A and [Same name](examples/bank/decoy.json) in B. Compare **T4**. The sender’s name matches, but the new account has no ownership record. That leaves ₹40,000 without a documented family link.

In [Conflicting rows](examples/bank/conflict.json), two amounts differ by one paisa. Nori excludes both copies of T4 and marks the total as partial.

<details>
<summary>Compare the evidence</summary>

![Both ledgers total ₹1,60,000. The second has ₹1,20,000 in documented family transfers because AC2 lacks an ownership record.](docs/images/alert-comparison.svg)

</details>

### Input card

- One UTF-8 JSON file per case, up to 128 KiB. Amounts in integer INR paise.
- Recipient account and person, date range, alert reason and 1–100 distinct flagged IDs.
- Up to 100 credits and 100 evidence rows. [Schema and answer key](docs/bank-rubric.md)

## Run the live demo

Run `npm run setup:forge` once. Keep ports 4281 and 18891 free. Choose one provider.

| Provider | Setup | Start |
| --- | --- | --- |
| TrueFoundry Gateway | Run `npm run setup:gateway` in Bash. Enter the Gateway URL, exact model ID and key. | `npm run live:gateway` |
| Local Ollama | Start Ollama on port 11434 and run `ollama pull qwen3.5:9b`. | `npm run live` |

1. When Nori is ready, open the [live desk](http://127.0.0.1:4281/bank/) and run both cases.
2. In each TrueForge session, check the cited rows, totals and proposal ID. Previews expire after 10 minutes.
3. Keep automatic approval off. Choose **Approve once** or **Deny**, then **Refresh** the desk to verify the receipt.

[Finale runbook, brief and slides](docs/finale/runbook.md) · [Recorded sessions](docs/finale/live-results.md)

## Limits

- Run Nori locally. Keep `.env.gateway` and `.live/` private. Gateway sends model requests to a hosted provider.
- Nori cannot authenticate records or prove the source of funds.
- Mock filings leave alerts open. Nori cannot move money, contact customers or file regulatory reports.

## Other workflows

### CreditMatch

[Reconcile registration fees](http://127.0.0.1:4281/creditmatch/) against direct credits. [Examples](docs/rubric.md)

### LoanLens

Run `npm run setup:desk` to build the [document review desk](http://127.0.0.1:4281/loanlens/). It never grants or denies credit. [Upstream and changes](loanlens/ORIGIN.md)

### Wallet sandbox

Compare synthetic transfers with `npm run review:wallet -- examples/wallet/three-wallets.json`. [Input rules and storage test](docs/wallet-sandbox.md)

## Tests

LoanLens and the full test suite require Python 3.11+ as `python3`. These checks run without model calls.

```sh
npm test
npm run score
npm run fuzz
npm run benchmark
```

[Benchmarks](docs/benchmarks/README.md) · [Code guide](docs/code-guide.md) · [Dependencies and licenses](docs/dependencies.md)
