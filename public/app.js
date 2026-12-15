// Only templates can produce markup. All file and API fields become plain text.
class Markup {
  constructor(value) { this.value = value }
}
function escape(value) {
  if (value instanceof Markup) return value.value
  if (Array.isArray(value)) return value.map(escape).join('')
  return String(value ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;')
    .replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
}
function html(parts, ...args) {
  return new Markup(parts.reduce((out, part, i) => out + part + escape(args[i]), ''))
}

const root = document.querySelector('#workspace')
const samples = {
  ordinary: ['Ordinary', 'Two exact matches'],
  contested: ['Contested', 'Competing claims and a difference'],
  repeated: ['Repeated', 'One claim submitted twice']
}
const cases = [newCase(), newCase()]
let current = 0
function newCase() {
  return { draft:'', name:'', busy:false, error:'', view:null, editing:true, expanded:new Map() }
}

async function request(path, data) {
  const res = await fetch(path, data === undefined ? {} : {
    method:'POST', headers:{'Content-Type':'application/json'}, body:typeof data === 'string' ? data : JSON.stringify(data)
  })
  const json = await res.json()
  if (!res.ok) throw new Error(json.error || 'Request failed. Check the local server.')
  return json
}

function show(active, message = '') {
  if (active !== cases[current]) return
  modeLabel(active.view ?? mode)
  document.querySelector('#message').textContent = message
  document.querySelectorAll('[data-slot]').forEach(button =>
    button.setAttribute('aria-pressed', String(Number(button.dataset.slot) === current)))
  root.innerHTML = html`
    <div class="stack">
      ${active.error ? html`<div role="alert" class="error" tabindex="-1">${active.error}</div>` : ''}
      ${active.editing ? editor(active) : results(active)}
    </div>`.value
  root.querySelectorAll('details[data-panel]').forEach(panel => {
    const key = panel.dataset.panel
    if (active.expanded.has(key)) panel.open = active.expanded.get(key)
    panel.addEventListener('toggle', () => {
      if (panel.isConnected) active.expanded.set(key, panel.open)
    })
  })
  root.setAttribute('aria-busy', String(active.busy))
  root.querySelectorAll('button,textarea,input').forEach(el => { el.disabled = active.busy })
  if (active.error && !active.busy) root.querySelector('.error').focus()
}

async function run(active, work, pending = 'Loading…') {
  if (active.busy) return
  active.busy = true
  active.error = ''
  show(active, pending)
  try { await work() }
  catch (error) { active.error = error.message }
  finally { active.busy = false; show(active) }
}

document.querySelectorAll('[data-slot]').forEach(btn => {
  btn.addEventListener('click', () => {
    current = Number(btn.dataset.slot)
    show(cases[current])
  })
})

function editor(active) {
  return html`
    <div class="grid editor">
      <section class="card pad stack">
        <div class="between">
          <h2><label for="batch">Batch input</label></h2>
          <span class="muted filename">${active.name || 'Paste a JSON object'}</span>
        </div>
        <textarea id="batch" spellcheck="false" autocomplete="off"
          aria-describedby="schema" placeholder="Load an example or paste your synthetic JSON here.">${active.draft}</textarea>
        <div class="between">
          <span class="muted">INR · Integer paise</span>
          <div class="actions">
            ${active.view ? html`<button data-act="back">Last result</button>` : ''}
            <button class="primary" data-act="submit">${mode?.live ? 'Run in TrueForge' : 'Reconcile batch'} <span aria-hidden="true">→</span></button>
          </div>
        </div>
      </section>
      <aside class="stack">
        <section class="card pad stack">
          <h2>Load synthetic data</h2>
          <button class="drop" data-act="choose">
            <svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true" fill="none"
              stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 15V3M6 9l6-6 6 6M4 14v6h16v-6"/>
            </svg>
            Drop JSON or browse · 64 KiB max
          </button>
          <input type="file" id="file" accept=".json,application/json" hidden>
          <div class="sample-list">
          ${Object.entries(samples).map(([key,[name,help]]) => html`
            <button class="sample" data-sample="${key}">
              <span>${name}<small>${help}</small></span><span aria-hidden="true">↗</span>
            </button>`)}
          </div>
        </section>
        <section class="card pad schema">
          <h3>Input format</h3>
          <p id="schema" class="muted">One INR account, 1–30 claims and up to 30 bank rows. Use unique IDs, ISO dates and 12-digit references as text. A claim can have a null reference. Use CREDIT or REVERSAL for bank rows.</p>
        </section>
      </aside>
    </div>`
}

function loadSample(active, key) {
  run(active, async () => {
    const sample = await request('/examples/' + key + '.json')
    active.draft = JSON.stringify(sample, null, 2)
    active.name = key + '.json'
  })
}

root.addEventListener('input', e => {
  if (e.target.id !== 'batch') return
  const active = cases[current]
  active.draft = e.target.value
  active.name = 'Edited batch'
  root.querySelector('.filename').textContent = active.name
})

root.addEventListener('click', e => {
  const button = e.target.closest('button')
  if (!button) return
  const active = cases[current]
  const {sample, act} = button.dataset
  if (sample) return loadSample(active, sample)
  if (act === 'choose') return root.querySelector('#file').click()
  if (act === 'back' || act === 'edit') {
    active.error = ''
    active.editing = act === 'edit'
    show(active)
    root.focus()
  }
})



function readFile(files) {
  const active = cases[current]
  const file = files[0]
  const count = files.length
  run(active, async () => {
    if (count !== 1 || !/\.json$/i.test(file.name)) throw new Error('Choose one synthetic JSON file.')
    if (file.size > 65536) throw new Error('Choose a JSON file no larger than 64 KiB.')
    try {
      active.draft = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(await file.arrayBuffer())
    } catch { throw new Error('Upload a UTF-8 JSON file.') }
    active.name = file.name
  })
}
root.addEventListener('change', e => {
  if (e.target.id === 'file' && e.target.files.length) readFile(e.target.files)
})
window.addEventListener('dragover', e => {
  if (!e.dataTransfer.types.includes('Files')) return
  e.preventDefault()
  root.querySelector('.drop')?.classList.add('dragging')
})
window.addEventListener('dragleave', e => {
  if (!e.relatedTarget) root.querySelector('.drop')?.classList.remove('dragging')
})
window.addEventListener('drop', e => {
  if (!e.dataTransfer.files.length) return
  e.preventDefault()
  root.querySelector('.drop')?.classList.remove('dragging')
  if (cases[current].editing) readFile(e.dataTransfer.files)
})

const currency = new Intl.NumberFormat('en-IN', {style:'currency', currency:'INR'})
const money = paise => currency.format(paise / 100)
const verified = report => report.rows.filter(row => row.status === 'verified')
function totals({report}) {
  const matches = verified(report)
  const allocated = matches.flatMap(row => row.bankIds)
  const line = (ids, sum) => html`<div class="formula">Σ ${ids.length ? ids.join(' + ') : '∅'} = ${money(sum)}</div>`
  return html`<section class="summary card" aria-label="Totals in Indian rupees">
    <div><h3>Verified credits</h3><strong>${money(report.verifiedPaise)}</strong>
      ${line(allocated, report.verifiedPaise)}</div>
    <div><h3>Unassigned · gross</h3><strong>${money(report.unassignedPaise)}</strong>
      ${line(report.unassignedIds, report.unassignedPaise)}</div>
    <div><h3>Claims on hold</h3><strong>${report.rows.length - matches.length}</strong>
      <div class="formula">${report.rows.length} claims − ${matches.length} verified</div></div>
  </section>`
}

function results(active) {
  const {batch, view} = active
  return html`
    <div class="between">
      <p class="muted filename"><b>${active.loadedName}</b> · ${batch.from}${batch.from === batch.to ? '' : ' – ' + batch.to}</p>
      <div class="actions">
        <button data-act="edit">Edit input</button>
        <button data-act="refresh">Refresh register</button>
      </div>
    </div>
    ${view.live ? handoff(active) : ''}
    ${totals(view)}
    ${control(view)}
    <div class="grid">
      <div class="stack">${claims(active)}${statement(active)}</div>
      <aside class="stack">${register(active)}${view.live ? '' : handoff(active)}</aside>
    </div>`
}

root.addEventListener('click', e => {
  const act = e.target.closest('button')?.dataset.act
  const active = cases[current]
  if (act === 'submit') run(active, async () => {
    let batch
    try { batch = JSON.parse(active.draft) }
    catch { throw new Error('Invalid JSON. Check quotation marks, commas and brackets in the batch.') }
    const view = await request('/api/cases', active.draft)
    active.source = active.draft
    active.expanded.clear()
    active.batch = batch
    active.loadedName = active.name || 'Manual input'
    active.view = view
    active.editing = false
    active.denied = false
    root.focus()
  }, 'Checking references, dates and totals…')
  if (act === 'refresh') run(active, async () => {
    active.view = await request('/api/cases/' + encodeURIComponent(active.view.caseId))
  }, 'Reading the local register…')
})

const labels = {
  verified:'Verified', duplicate:'Duplicate', contested:'Contested', missing_reference:'Missing ref.',
  outside_coverage:'Outside dates', reversed:'Reversal', ambiguous:'Ambiguous',
  not_found:'Not found', conflict:'Conflict'
}

function control({report, evidence}) {
  const {verifiedPaise, unassignedPaise, unmatchedReversalIds} = report
  const balanced = verifiedPaise + unassignedPaise === evidence.grossPaise
  return html`<section class="card pad control">
    <div class="between"><h3>Credit check · ${balanced ? 'Balanced' : 'Investigate'}</h3>
    <b>${money(verifiedPaise)} + ${money(unassignedPaise)} = ${money(evidence.grossPaise)} gross</b></div>
    ${unmatchedReversalIds.length ? html`<p class="warning">Unlinked reversals · ${unmatchedReversalIds.join(', ')}. Check the earlier statement. Excluded from gross credits.</p>` : ''}
    <details><summary>Source fingerprint</summary><code>SHA-256 · ${evidence.digest}</code></details>
  </section>`
}

function evidence(row) {
  const active = cases[current]
  const loc = active.view.evidence.locations.find(item => item.id === row.id)
  const field = loc.fields.paise

  return html`
    <div class="source">
      <b>${row.id} · ${row.kind || 'Claim'}</b>
      <span>${row.date}</span><code>${row.ref ?? 'No reference'}</code>
      <b>${money(row.paise)}</b>
      <button class="jump" data-row="${row.id}">${loc.path}/paise · line ${field.line} ↗</button>
    </div>`
}

// Always read from the submitted text. Editing a draft cannot change an old citation.
root.addEventListener('click', e => {
  const hit = e.target.closest('[data-row]')
  if (!hit) return
  const active = cases[current]
  const loc = active.view.evidence.locations.find(item => item.id === hit.dataset.row)
  const dialog = document.createElement('dialog')
  dialog.className = 'source-view'
  dialog.setAttribute('aria-label','Source fields for ' + loc.id)
  dialog.innerHTML = html`<div class="between"><h2>${loc.id} · Source evidence</h2>
    <form method="dialog"><button>Close</button></form></div>
    <p class="muted">${active.loadedName} · ${loc.path}</p>
    ${Object.entries(loc.fields).map(([key, field]) => html`<div class="raw">
      <b>${key}</b><code>Line ${field.line}, col ${field.column}</code>
      <mark>${active.source.slice(field.start, field.end)}</mark>
    </div>`)}
    <p class="muted">Original JSON tokens · Amounts in paise</p>`.value
  document.body.append(dialog)
  dialog.addEventListener('close', () => { dialog.remove(); hit.focus() }, {once:true})
  dialog.showModal()
})

function claimLine(row, batch, expanded) {
  const original = batch.claims.find(claim => claim.id === row.id)
  const bank = row.bankIds.map(id => batch.bank.find(item => item.id === id))
  return html`
    <details class="claim" data-panel="row-${row.id}" ${expanded ? 'open' : ''}>
      <summary>
        <span class="identity"><b>${row.id}</b><span class="muted">${row.registration}</span></span>
        <span class="claim-amount">${money(row.paise)}</span>
        <span class="muted bank-ref">${row.bankIds.join(', ') || 'No row'}</span>
        <span class="flag ${row.status === 'verified' ? 'ok' : ''}">${labels[row.status]}</span>
      </summary>
      <div class="proof">
        <p>${row.reason}</p>
        ${evidence(original)}
        ${bank.map(evidence)}
        ${row.deltaPaise !== undefined ? html`<p class="delta">
          ${original.id} − ${bank[0].id} = ${money(original.paise)} − ${money(bank[0].paise)}
          = ${row.deltaPaise > 0 ? '+' : ''}${money(row.deltaPaise)}
        </p>` : ''}
      </div>
    </details>`
}

function claims({batch, view}) {
  const {rows} = view.report
  const first = rows.find(row => row.status !== 'verified') || rows[0]
  return html`<section class="card">
    <div class="pad"><h2>Claim review</h2>
      <p class="muted">Open a claim to compare its source rows.</p>
    </div>
    <div class="head" aria-hidden="true">
      <span>Claim / Reg.</span><span>Amount</span><span>Bank rows</span><span>Decision</span>
    </div>
    ${rows.map(row => claimLine(row, batch, row.id === first.id))}
  </section>`
}

function statement({batch, view}) {
  const {rows, unassignedIds} = view.report
  return html`
    <details class="card statement" data-panel="bank" ${unassignedIds.length || view.report.unmatchedReversalIds.length ? 'open' : ''}>
      <summary>Bank statement</summary>
      <div class="statement-body">
        <p class="muted">Gross unassigned includes every unallocated credit. Reversals appear separately and do not reduce that total.</p>
        ${!batch.bank.length ? html`<p>This statement contains no rows.</p>` : ''}
        ${batch.bank.map(item => {
          const related = rows.filter(row => row.bankIds.includes(item.id))
          const assigned = related.find(row => row.status === 'verified')
          const status = item.kind === 'REVERSAL' ? 'Reversal' : assigned ? 'Allocated to ' + assigned.id : 'Unassigned'
          return html`<div class="statement-row">
            ${evidence(item)}
            <div class="muted">${status} · ${related.length ? 'Referenced by ' + related.map(c => c.id).join(', ') : 'No linked claims'}</div>
          </div>`
        })}
      </div>
    </details>`
}

function register({view, denied}) {
  const {preview, receipt, live} = view
  const applied = receipt.applied === true
  const refused = view.progress?.decision === 'deny'
  const pending = !applied && !denied && !refused && preview.proposalId
  const changes = applied ? receipt.changes : preview.changes
  const heading = applied ? 'Register updated' : pending ? 'Proposed update' : 'No changes'
  return html`<section class="card pad stack register" aria-live="polite" tabindex="-1">
    <div>
      <p class="kicker">Mock register</p>
      <h2>${heading}</h2>
    </div>
    ${applied || pending ? html`
      <div>
        ${changes.map(change => html`
          <div class="change">
            <div><b>${change.registration}</b> <span class="muted">· ${change.id} ↔ ${change.bankIds.join(', ')}</span></div>
            <b>${money(change.paise)}</b>
          </div>`)}
      </div>` : ''}
    ${applied ? html`
      <div class="receipt">
        <p><b>Recorded</b> · ${receipt.registrationIds.join(', ')}</p>
        <p class="muted">Receipt <code>${receipt.receiptId}</code></p>
      </div>` : refused ? html`
      <p>Denied in TrueForge. The mock register contains no applied receipt.</p>` : denied ? html`
      <p>Denied locally. No registrations were updated in this rehearsal.</p>` : !pending ? html`
      <p>${preview.reason} Review the exceptions before trying a new batch.</p>` : html`
      <p class="muted">Only these registrations will be marked paid. Preview valid until
        <time datetime="${preview.expiresAt}">${new Date(preview.expiresAt).toLocaleTimeString()}</time> local time.</p>
      ${live ? html`<div>
        <p class="muted">Compare both IDs with the TrueForge request before approving.</p>
        <p>Case <code>${view.caseId}</code></p>
        <p>Proposal <code>${preview.proposalId}</code></p>
        <p>Decide in TrueForge, then refresh the register here.</p>
      </div>`
        : html`<div class="actions">
          <button data-act="approve" class="primary">Approve mock update</button>
          <button data-act="deny">Deny</button>
        </div>`}`}
  </section>`
}

root.addEventListener('click', e => {
  const decision = e.target.closest('button')?.dataset.act
  const active = cases[current]
  if (!['approve', 'deny'].includes(decision) || active.view.live) return
  run(active, async () => {
    const {caseId, preview} = active.view
    const result = await request('/api/decision', {caseId, proposalId:preview.proposalId, decision})
    active.view.receipt = result.receipt
    active.denied = result.decision === 'deny'
  }, 'Reading the mock register…').then(() => {
    if (active === cases[current] && !active.error) root.querySelector('.register')?.focus()
  })
})

function sessionSummary(info) {
  if (!info) return ''
  const {status, seconds, inputTokens, outputTokens} = info
  return html`<div class="muted">
    <b>TrueForge · ${status}</b>
    ${seconds == null ? '' : html` · ${seconds}s including review time`}
    ${inputTokens == null || outputTokens == null ? '' : html` · ${inputTokens} input + ${outputTokens} output tokens`}
    · Last refresh from session events
    ${info.verification ? html`<p><b>${info.verification}</b></p>` : ''}
    ${info.hasSummary === false ? html`<p role="alert">No final summary. Check the tool results and receipt. Do not resubmit this case.</p>` : ''}
  </div>`
}

function handoff({view}) {
  const {live, agentUrl, instruction} = view
  const link = live && typeof agentUrl === 'string' && /^https?:\/\//i.test(agentUrl)
  const prompt = html`<div id="instruction" tabindex="0">${instruction}</div>`
  return html`<section class="card pad stack handoff">
    <div class="between">
      <h2>${live ? 'TrueForge session' : 'TrueForge handoff'}</h2>
      <div class="actions">
        ${live ? '' : html`<button data-act="copy">Copy instruction</button>`}
        ${link ? html`<a href="${agentUrl}" target="_blank" rel="noopener noreferrer" class="primary">View session ↗</a>` : ''}
      </div>
    </div>
    <p class="muted">${live
      ? view.uncertain
        ? 'Turn status unknown. Check the session before doing anything else. Do not resubmit.'
        : 'This case has a dedicated TrueForge session. Review its tool calls and decide there. This page shows the rule-based report.'
      : 'Preview only. This local server is in rehearsal mode. Start the live server and reload the batch to get a connected case ID.'}</p>
    ${sessionSummary(view.progress)}
    ${live ? html`<details data-panel="handoff"><summary>Show instruction and case ID</summary>${prompt}</details>` : prompt}
    <p role="status" id="copied"></p>
  </section>`
}

root.addEventListener('click', async e => {
  if (e.target.closest('button')?.dataset.act !== 'copy') return
  const feedback = document.querySelector('#copied')
  try {
    await navigator.clipboard.writeText(cases[current].view.instruction)
    feedback.textContent = 'Instruction and case ID copied.'
  } catch {
    if (!feedback.isConnected) return
    const parent = document.querySelector('#instruction').closest('details')
    if (parent) parent.open = true
    const range = document.createRange()
    range.selectNodeContents(document.querySelector('#instruction'))
    const selection = window.getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    feedback.textContent = 'Copy the selected instruction and case ID manually.'
  }
})

let mode
function modeLabel(value) {
  document.querySelector('.mode').textContent = value ? value.live
    ? mode?.provider === 'gateway' ? 'TrueForge · Gateway' : mode?.provider === 'ollama' ? 'TrueForge · Ollama' : 'TrueForge · Live session'
    : 'Local rehearsal · No AI' : 'Checking server mode…'
}
request('/api/mode').then(value => {
  mode = value
  show(cases[current])
}).catch(() => {
  if (!cases[current].view) document.querySelector('.mode').textContent = 'Mode unavailable'
})
loadSample(cases[0], 'ordinary')
loadSample(cases[1], 'contested')
