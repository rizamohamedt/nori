# Connect a synthetic case intake service

The [Node client](../src/bank/client.ts) can submit a synthetic alert, resume a known case and check an exported filing. It has no approval method. Keep the input, retry key, case handle, receipt and any saved export private. Use the same trusted machine and register throughout a run.

## Try the local integration

From the repository root, run `node eval/bank-client-demo.ts`. The [rehearsal](../eval/bank-client-demo.ts) starts Nori on a temporary loopback port with an in-memory register. It submits the [ordinary](../examples/bank/ordinary.json) and [same-name](../examples/bank/decoy.json) packets in parallel. Both count 16,000,000 paise. Changing the fourth sender account reduces the documented amount by 4,000,000 paise. A retry recovers the original handle. Both reports stay pending and the process closes the register.

## Submit once and recover safely

For a persistent rehearsal, start `npm start`. The example below assumes a module in the repository root and a local synthetic packet. Preserve the original bytes, including whitespace. Decoding with `fatal` rejects invalid UTF-8 and `ignoreBOM` keeps any leading byte order mark visible to validation.

```js
import { readFileSync } from 'node:fs';
import { createBankClient } from './src/bank/client.ts';

const bytes = readFileSync('examples/bank/decoy.json');
const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
const client = createBankClient({ timeoutMs: 30000 });
const intent = client.prepare(source);
const first = await intent.send();
const current = await client.resume(first.handle, source);
```

In an application, retain `intent.key` and `intent.digest` **before** calling `send()`. Keep the original file and the key together in private local state. Store the handle as soon as a response succeeds.

| Situation | Next step |
| --- | --- |
| A response was lost before the handle arrived | Reuse the same intent. After a process restart, use `client.prepare(source, savedKey).send()` against the same register. |
| You have the handle | Use `client.resume(handle, source)` for a passive read. Calling `send()` on an already acknowledged intent also uses a read. The intent remembers the last proposal and terminal decision. |
| The server returned HTTP 409 | Stop. The key was already bound to different bytes. Check the original file and request record. |
| `sessionUncertain` is true | Check the existing session and register. Do not create another case to resolve an uncertain launch. |
| The receipt says pending or denied | There is no confirmed filing to export. Pending may include an expired preview. Denial is final. |

A new `prepare(source)` creates a new random key even for identical input. Reuse cannot prevent duplicates across independent registers or after losing the original register. The client does not retry automatically.

If live setup fails before Nori requests a TrueForge session, retry the same intent with the original bytes and key. The running desk can recover the same case for up to one hour from the first attempt. It keeps at most 128 failed setups in memory. Concurrent retries share one attempt.

An uncertain session request or turn, an existing preview or a decision blocks relaunch. Restarting the desk also discards recovery information. A retry can then return the saved case without a session. Check the register before taking further action.

## Check a filing

A live session requires the running desk and `createBankClient({ live: true })`. Default ports are 4280 for rehearsal and 4281 for live. A live submission starts a TrueForge turn. A human must inspect the matching proposal and decide in TrueForge. The client reads the passive observation endpoint. It cannot reconcile a decision, grant permission or reissue a filing.

After an operator has acted, use a fresh view from the same intent. If `current.receipt.applied` is true, call `await client.readFiling(current, source)`. This returns the exact JSON text after [offline replay](../src/bank/verify.ts) and checks against the receipt and export digest. Pass `{ expectedDigest: savedExportHash }` as the third argument to check a separately retained whole-file hash too. An unresolved report can be filed. Filing leaves the alert open. The hash verifies consistency and does not identify an approver.

## Operational limits

All network requests use IPv4 loopback with no redirects or credentials. Verify that the expected Nori server owns the port. The mode check guards against selecting the wrong desk. It cannot authenticate a service. Only use synthetic inputs that satisfy the [bank input contract](bank-rubric.md).

Pass `{ signal }` to `send`, as a third argument to `resume`, or in the options for `readFiling` to cancel waiting. The timeout covers the handshake and response, including the body. Cancellation cannot undo a server action. Responses are bounded at 8 MiB and must use Nori's compact UTF-8 JSON.

Transport errors expose a `BankClientError` with a code and, when available, an HTTP status. Codes are `cancelled`, `timeout`, `unavailable`, `invalid` and `rejected`. A rejected local validation or a mismatched observation also throws. Treat discrepancies as reasons to inspect the source and the existing register. Never record error bodies, keys or local case paths in public logs.
