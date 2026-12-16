# Which transfers still need evidence?

On 16 December 2026, Nori and two hosted baselines tied on eight synthetic bank reviews. The [frozen inputs and answers](heldout.json) include records that disagree by one paisa, overlapping evidence, matching names, assertions, ties between senders, flags outside the ledger and copies that share an ID across scope boundaries.

In H02 the counted balance is 2,001 paise. Of that, 1,200 has a documented non-family relationship and 801 lacks evidence. Sender C has the largest gap. The first follow-up still concerns conflicting copies. Assigning a value to those copies would overstate what the ledger establishes.

## What changed for the reviewer

The [earlier Nori reviewer](https://github.com/rizamohamedt/nori/tree/77dd82bdb952ff642009727d9687df6b8915916c) and its separate sender command already contained the information to answer all eight. The new [desk](../../docs/bank-analysis.md#follow-an-amount) shows the split, flags and ranked gaps together. The agent receives the largest gap alongside the ordered actions. An independent check now blocks a preview or filing if the reviewer drops an action, changes its priority or misattributes its citations. See the [regressions](../../test/bank-reconcile.test.ts).

| System | Exact reviews | Saved responses |
| --- | ---: | --- |
| Earlier Nori reviewer plus sender command | 8/8 | [Previous](results/previous.jsonl) |
| Integrated Nori desk | 8/8 | [Desk](results/nori.jsonl) |
| gpt-6.1-terra | 8/8 | [Terra](results/gpt-6.1-terra.jsonl) |
| gpt-6.1-sol | 8/8 | [Sol](results/gpt-6.1-sol.jsonl) |
| qwen3.5:9b without Nori tools | 0/8 | [Qwen](results/qwen3.5.jsonl) |

The [answer key](https://github.com/rizamohamedt/nori/commit/c5f482fef4df94f81e62c4b64bd4444f41e048a3) was hand-labelled independently of the implementation and committed before the changes and comparisons. The [protocol and scoring rules](https://github.com/rizamohamedt/nori/commit/314ff0a759a4399102aeb43defbd5e307526ca67) were fixed before model inference. These cases are now public regression tests. A single pass on eight related cases cannot establish general superiority, repeatability or performance on real records.

Every baseline received the same synthetic packet, [rules and schema](protocol.js) once, without labels or Nori tools. Hosted requests used Codex CLI 0.164.0 at medium reasoning effort. The local request used the installed Q4_K_M model, Ollama 0.34.2, temperature 0, seed 42, context 8,192, generation limit 1,024 and thinking disabled. The run used the existing local listener. The optional runner uses the isolated listener described in the [paired benchmark](../paired/README.md#optional-local-inference). Provider costs were unmeasured.

Nori uses purpose-built rules. Its offline adapter projects structured results from the same packet. The earlier adapter joined the reviewer’s totals and first action with the sender command’s gap amounts, top sender and unpriced task IDs. No model generated either Nori answer. This comparison measures observable outputs across different systems, including all attempts. It does not measure a speedup or an increase in Nori accuracy.

[Scoring](score.js) requires exact counted, family, documented other, gap and flagged gap amounts in paise, the partial flag, first action and citations, largest gap sender and amount, and the distinct IDs with unpriced tasks. A scope exclusion can share an ID with a counted booking. The two ID arrays are graded as sets, ignoring presentation order and rejecting duplicates. A malformed, incomplete or extra field fails the case. The [report](run.js) checks the suite fingerprint, prompt hashes, case count and order.

## Live TrueForge check

[Eight separate sessions](verification/runs.jsonl) used TrueForge 0.189.0 with local qwen3.5:9b and the [integrated bank code](https://github.com/rizamohamedt/nori/tree/af135d038211697ac6c005be1f4b5ea2add87390). Each session received the standard bank instruction. The five calls inspected the ledger, inspected evidence, previewed the priority action, requested approval once and read the receipt. The test scripted native approval for odd-numbered cases and denial for even-numbered cases in a disposable local register.

All eight traces met the sequence and final-text checks. The four approvals produced [verifiable synthetic exports](verification/). Four denials produced no filing. Processing took 8.903–14.446 seconds excluding approval pauses. Across 48 model calls, the runtime reported 84,819 input and 2,260 output tokens. Host load varied.

The saved answer fields come from the ledger and evidence tool responses. The agent had access to Nori’s deterministic tools and returned the canonical review text. Its final text was compared after whitespace normalization. These checks measure orchestration and consistency. They are separate from the standalone model scores. The prompt hash pairs the input with the challenge contract. It does not represent the live agent’s instruction. The records contain summaries, not full session transcripts or evidence of human approval.

## Reproduce offline

From the repository root with Node 24.19 or later, the following commands run without external inference.

```sh
node eval/review-challenge/run.js
node eval/review-challenge/run.js eval/review-challenge/results/*.jsonl
node --test eval/review-challenge/compare.test.js
```

The tests rerun the reviewer, check the saved projections and decisions and verify all four exports against the exact input bytes and recorded digests. They do not rerun historical agent sessions. To make a separate optional model run, follow the [provider setup and usage caveats](../paired/README.md#reproduce). Pass the model name followed by `--review-challenge` to `node eval/paired/models.js` and keep new results separate from the frozen evidence.
