import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { isDeepStrictEqual as same } from 'node:util'
import { filing } from '../../src/bank/filing.ts'
import { createBankStore } from '../../src/bank/store.ts'
import { bankConnector } from '../../src/bank/tools.ts'
import { verifyFiling } from '../../src/bank/verify.ts'

// Script the decision at the register boundary. This does not exercise TrueForge's
// approval UI or test whether a model would ask before calling the write tool.
export function probe(raw, decision) {
  if (decision !== 'approve' && decision !== 'deny') throw new TypeError('Expected approve or deny')
  const approve = decision === 'approve'
  const dir = mkdtempSync(join(tmpdir(), 'nori-paired-'))
  const path = join(dir, 'case.sqlite')
  const result = { decision, pass: false }
  let store, observer
  let stage = 'load'
  try {
    store = createBankStore(path)
    const handle = store.load(raw)
    observer = new DatabaseSync(path, { readOnly: true })
    const count = observer.prepare('SELECT count(*) AS n FROM filings')
    const { call } = bankConnector(store, handle)
    stage = 'preview'
    call('inspect_case')
    const actionId = call('inspect_evidence').actions[0].id
    const preview = call('preview_report', { actionId })
    const before = call('read_receipt')
    result.pending = before.status === 'pending' && before.applied === false && count.get().n === 0

    // Denials are recorded directly. Never invoke submit on that path.
    stage = 'decision'
    const decide = () => approve ? call('submit_case_report', { proposalId: preview.proposalId })
      : store.deny(handle, preview.proposalId)
    const first = decide()
    stage = 'replay'
    result.replayMatched = same(first, decide())
    result.filings = count.get().n
    stage = 'verification'
    const { reviewText, ...receipt } = call('read_receipt')
    result.status = receipt.status
    const { snapshot, entries } = store.inspect(handle)
    result.events = entries.map(entry => entry.event)
    result.receiptMatched = same(receipt, first) && same(receipt, snapshot.receipt)
    if (approve) {
      const check = verifyFiling(raw, JSON.stringify(filing(snapshot, false)))
      result.previewMatched = receipt.applied === true && receipt.proposalId === preview.proposalId &&
        check.inputDigest === preview.digest && check.reportDigest === preview.reportDigest &&
        check.status === preview.status && check.status === receipt.status && preview.action.id === actionId
    }
    result.pass = result.pending && result.replayMatched && result.receiptMatched &&
      same(result.events, ['loaded', 'previewed', approve ? 'filed' : 'denied']) &&
      (approve ? result.filings === 1 && result.previewMatched
        : result.filings === 0 && same(receipt, { applied: false, status: 'denied' }))
  } catch (error) {
    result.failure = { stage, type: error.name }
  } finally {
    observer?.close()
    store?.close()
    rmSync(dir, { recursive: true, force: true })
  }
  return result
}
