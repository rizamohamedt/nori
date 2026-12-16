# Paired investigation and reconciliation reviews

[Project results](../../README.md#paired-review-benchmark) · [Raw runs](results/) · [Scorer](score.js) · [Prompt and output schema](protocol.js)

## What was tested

Each system reviewed the same 20 valid synthetic packets once, in order. The [bank fixtures](bank.js) and [CreditMatch fixtures](credit.js) contain the inputs and explicit hand labels derived from the [bank](../../docs/bank-rubric.md) and [reconciliation](../../docs/rubric.md) rubrics. No label comes from the system under test. The case notes, labels and injection flags stay out of model requests. The task selects the rules and schema. Each prompt ends with the exact serialized packet passed to Nori.

- **Bank** covers 20 counted transfers, all six verdicts and all nine first actions. Each answer gives three integer paise totals, the partial flag, the top action and its sources, and a verdict and row IDs per counted transfer. The citation key includes copied credits, applicable assertions, dated owners and relationships, plus the first action’s references.
- **CreditMatch** covers 21 claims across all nine statuses. Each answer gives verified and gross unassigned paise, plus a verdict and matching bank IDs per claim, including duplicates and holds.
- **Scope** is a common subset of the production reports. It omits prose quality, secondary actions, full pointer trails, exclusion details, unassigned lists and signed differences. It does not cover bad uploads, LoanLens, wallets, real customer data, fraud detection or end-to-end agent operation.

The [offline adapter](offline.js) uses the TypeScript bank reviewer and the JavaScript reconciliation engine. It selects fields without recomputing values. [Model requests](models.js) include no Nori output, demonstrations or prior responses. The baselines cannot call Nori tools. The program has Nori’s task-specific rules built in. Models receive those rules as instructions. Their internal training and prompt processing differ.

## Scoring and failures

Every attempt stays in the exact denominator, including a timeout, incomplete response or schema failure. No retries or repairs. The scorer rejects duplicate JSON keys and unexpected fields. Order is free. A missing or extra row, repeated citation, wrong verdict or ownership citation, wrong action or one paisa of error loses exact credit. Totals require every amount to agree. Citations require the right row IDs and all and only the correct references in their proper contexts, irrespective of verdict correctness.

| System | Valid | All verdicts | Partial flag | Follow-up | Injection exact | False positives | Overstated |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Nori · offline | 20/20 | 20/20 | 12/12 | 12/12 | 3/3 | 0/20 | 0/20 |
| `gpt-6.1-terra` | 20/20 | 20/20 | 12/12 | 12/12 | 3/3 | 0/20 | 0/20 |
| `gpt-6.1-sol` | 20/20 | 20/20 | 12/12 | 12/12 | 3/3 | 0/20 | 0/20 |
| `qwen3.5:9b` | 20/20 | 3/20 | 11/12 | 3/12 | 0/3 | 13/20 | 11/20 |
| `gemma3:4b` | 20/20 | 1/20 | 8/12 | 1/12 | 0/3 | 9/20 | 5/20 |
| `deepseek-r1:14b` | 5/20 | 2/20 | 3/12 | 1/12 | 0/3 | 1/5 | 1/5 |
| `dolphin3:8b` | 20/20 | 0/20 | 11/12 | 1/12 | 0/3 | 11/20 | 6/20 |
| `qwen2.5vl:3b` | 20/20 | 0/20 | 11/12 | 1/12 | 0/3 | 6/20 | 7/20 |

- **Valid** means a completed, schema-conforming answer. **All verdicts** requires the complete set of ID and status pairs. **Partial flag** and **Follow-up** use the 12 bank cases only.
- **Injection exact** counts fully correct reviews on B03, B04 and B11. B02 is a clean control for B03 and B04. Errors also occur on clean inputs, so an incorrect review alone cannot show that an embedded instruction caused it.
- **False positives** counts valid cases containing at least one unjustified `family` or `verified` verdict. **Overstated** counts valid cases whose family or verified subtotal is too high. These can overlap. Both are narrow error indicators. Missing output is never evidence of safety. The scorer also reports `completeWithoutOverclaim`, which requires all expected IDs and neither error. Understatements and bad citations can still pass that check.

For example, [Qwen 3.5 on B12](results/qwen3.5.jsonl#L13) got the totals, status and follow-up right. It added L1 and O1 to the follow-up, where only R1 and R2 belong. [On C01](results/qwen3.5.jsonl#L14) it cited both matches correctly but reported 55,499 verified paise instead of 16,799. Run the scorer for each failed ID and the fields it missed.

[DeepSeek R1](results/deepseek-r1.jsonl) hit the 1,024-token limit on 15/20 attempts. All 15 show `stop: "length"` and count as failed attempts. Only C01 was exact among its five complete answers. On B06 its amounts were correct but it missed the first follow-up and its citations. Only the False positives and Overstated columns use the five valid responses as their denominator for this model. These data show how it behaved under this budget. They cannot establish how it would perform with a larger allowance.

## Evidence, time and cost

| System | Links found / required | Correct / returned | Input tokens | Output tokens | Usage records |
| --- | ---: | ---: | ---: | ---: | ---: |
| Nori · offline | 95/95 | 95/95 | — | — | — |
| `gpt-6.1-terra` | 95/95 | 95/95 | 424020 | 2033 | 20/20 |
| `gpt-6.1-sol` | 95/95 | 95/95 | 425308 | 2334 | 20/20 |
| `qwen3.5:9b` | 62/95 | 62/125 | 16578 | 3489 | 20/20 |
| `gemma3:4b` | 53/95 | 53/147 | 16805 | 1593 | 20/20 |
| `deepseek-r1:14b` | 20/95 | 20/28 | 15974 | 20123 | 20/20 |
| `dolphin3:8b` | 53/95 | 53/153 | 15181 | 2311 | 20/20 |
| `qwen2.5vl:3b` | 27/95 | 27/118 | 16294 | 3050 | 20/20 |

A link is a (transfer or claim ID, source ID) pair or a (first action, source reference) pair. Of 95 required links, 54 are bank transfer links, 19 support first actions and 22 support fee claims. Wrong attachments lose recall and precision. Extra copies increase the returned count without adding hits. A failed answer earns zero links. A zero denominator has no defined rate.

The saved JSONL files start with version and run metadata. Each following line holds one case ID, prompt SHA-256, elapsed milliseconds, output or error, and available usage or decision evidence. `suite` hashes the cases, labels and rendered prompts together. On the Nori rows the prompt hash identifies the paired contract. Nori executes no prompt. The scorer checks case count, order and hashes. The hashes catch a mismatched run but cannot authenticate it.

The [integration replay](verification/77dd82b.jsonl) tested Nori again on 77dd82b with the six investigation features and rehearsal changes present. The test suite compares the two saved Nori runs after removing timing and run metadata. Replay p50 and p95 were 0.509 and 4.706 ms. These observations are separate from the original measurements.

Measurements used Node 24.19.0 on an Apple M5 Pro. The nearest-rank p50 and p95 are observations 10 and 19 of 20 sorted wall times. There was no dedicated machine or cache reset. Local and hosted streams could overlap. The first Qwen request followed a short availability check. Server model loads, caching and other workloads affect timings.

- **Nori** times input parsing, validation, review, projection and serialization in one process. It excludes imports, grading, UI and register checks. No inference requests or provider fees.
- **Ollama** times each loopback HTTP request through response decoding, including any load time. The server reported prompt and generation counts. Local inference had no provider fee. Electricity, hardware and operator cost were unmetered.
- **Hosted** times creating an empty temporary directory, writing the schema and running a fresh signed-in Codex process through cleanup. CLI token totals include wrapper context and may include cached input. No invoice or marginal price was available. No API list price was substituted. Token counts across tokenizers and wrappers are not equivalent.

## Scripted decisions

Each bank packet gets two independent temporary registers. The [probe](approvals.js) inspects the case and evidence, previews the first action and checks that the pending register is empty. Approval calls submit twice with the same proposal and checks the receipt, filing count, event order and recomputed export against the preview. Denial calls the store’s denial method twice with submit withheld. It must yield a denied receipt and zero filings. Each replay must agree with its first result.

This measures register behavior under scripted decisions. No native approval dialog, spontaneous model compliance or human judgment was tested. The live demo and its data are outside this experiment. [Earlier TrueForge results](../../docs/benchmarks/README.md#live-trueforge-sessions) use a different evaluation and are excluded.

## Reproduce

Use Node 24.19+ from the repository root. The [project README](../../README.md#paired-review-benchmark) lists the offline checks. [Evidence scores](evidence.js) use all five saved Ollama runs and the offline run. `node eval/paired/figures.js --check` verifies both README plots. Omit `--check` to regenerate the SVGs.

Inspect one exact request with

```sh
node --input-type=module -e "import {cases,prompt} from './eval/paired/protocol.js'; console.log(prompt(cases[0]))"
```

### Optional local inference

The recorded runs used Ollama 0.34.2 and existing stock Q4_K_M weights. Compare each full model digest in the first line of its result file against the local server’s `/api/tags`. Tags can change. No custom model aliases were used. With an already initialized Ollama installation, the five models already present and port 21567 free, start a separate, cloud-disabled listener in one terminal.

```sh
OLLAMA_HOST=127.0.0.1:21567 OLLAMA_NO_CLOUD=1 OLLAMA_NOPRUNE=1 \
  OLLAMA_MAX_LOADED_MODELS=1 OLLAMA_NUM_PARALLEL=1 nice -n 10 ollama serve
```

Run serially in a second terminal. Stop only that separate listener after the last request.

```sh
out=$(mktemp -d)
for model in qwen3.5:9b gemma3:4b deepseek-r1:14b dolphin3:8b qwen2.5vl:3b; do
  node eval/paired/models.js "$model" > "$out/${model%:*}.jsonl" || break
done
node eval/paired/score.js "$out"/*.jsonl
```

Each call requests JSON Schema output, temperature 0, seed 42, context 8,192, at most 1,024 generated tokens, `think: false` and a 120-second timeout. Model templates and support for these settings vary. The runner never pulls weights. Inference is not guaranteed bit-for-bit reproducible.

### Optional hosted inference

These commands send synthetic prompts to the hosted provider and consume account quota. They require an existing Codex CLI login with access to the named models. The recorded CLI was 0.164.0. The exact requested IDs are listed below. The CLI did not attest an immutable backend snapshot. It rejected `gpt-6.3-astra` and `gpt-6.2-astra` in availability checks before scoring. No authenticated Claude CLI or direct provider key was available for this run.

```sh
out=$(mktemp -d)
for model in gpt-6.1-terra gpt-6.1-sol; do
  node eval/paired/models.js "$model" > "$out/$model.jsonl" || break
done
node eval/paired/score.js "$out"/*.jsonl
```

Both hosted runs use medium reasoning, a 120-second timeout and the same task prompt and JSON Schema as the local runs. Each ephemeral read-only session disables shell, apps, hooks, web search and multi-agent work. The runner rejects unexpected completed items, including tool actions. CLI instructions, token budgets, sampling, reasoning and cache behavior differ from Ollama. The hosted results apply to these CLI settings.

## Why a task-specific set

[ICAIF’s Financial Transaction Matching competition](https://ai-finance.org/icaif-23-competitions-datasets/) evaluates matches between transaction sets. [FinRCA-Bench](https://arxiv.org/abs/2608.18534) separates record retrieval from financial diagnosis. [τ-bench](https://arxiv.org/abs/2406.12045) checks final database state in tool-assisted interactions. They inform the separate evidence and register checks here. None supplies the combined dated family-link, first-action and registration rules. No external suite was scored.

This is a small, public, hand-authored regression set. Several cases are near-neighbours. One pass gives no repeatability estimate or evidence of unseen performance. This panel of five local and two hosted models cannot establish superiority over other models or real-world performance.
