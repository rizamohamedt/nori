// Every interpolation except our own templates is escaped as plain text.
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

const $ = selector => globalThis.document?.querySelector(selector)
const inspector = $('#inspector')
const choices = { ordinary:'Ordinary', decoy:'Same name', conflict:'Conflicting rows', X01:'Across accounts' }
const verdicts = {
  family:'Family link', other:'Documented other relationship', missing_owner:'Owner missing',
  owner_conflict:'Ownership conflict', missing_relationship:'Relationship missing',
  relationship_conflict:'Relationship conflict'
}
const exclusionLabels = {
  wrong_recipient:'Different recipient', outside_period:'Outside period',
  conflicting_duplicate:'Conflicting duplicates · withheld'
}
// Landing links select public examples only. No external URL or case handle is accepted.
export function initialSamples(search) {
  const selected = new URLSearchParams(search).get('sample')
  if (selected === 'decoy' || selected === 'conflict' || selected === 'X01') return [selected, 'ordinary']
  return ['ordinary', 'decoy']
}
const initial = initialSamples(globalThis.location?.search)
const cases = ['a','b'].map((key,i) => ({
  key, slot:key.toUpperCase(), el:$('#case-'+key), sample:initial[i],
  name:'', draft:'', data:null, busy:false, error:'', unknown:false
}))

const format = new Intl.NumberFormat('en-IN', {style:'currency',currency:'INR'})
const money = value => format.format(value / 100)
const delta = amount => (amount > 0 ? '+' : '') + money(amount)
const unique = ids => [...new Set(ids)]
const linked = t => t.verdict === 'family'
const hasGap = t => !linked(t) && t.verdict !== 'other'
const rowsFor = t => [...t.creditIds, ...t.ownerIds, ...t.relationshipIds, ...t.assertionIds]
const parse = raw => { try { return JSON.parse(raw.replace(/^\uFEFF/, '')) } catch { return null } }
const limit = 128 * 1024

async function request(url, body, text = false, requestKey) {
  const response = await fetch(url, {
    signal:AbortSignal.timeout(requestKey ? 150000 : 30000),
    ...(body === undefined ? {} : {
      method:'POST', body,
      headers:{'Content-Type':'application/json', ...(requestKey ? {'Idempotency-Key':requestKey} : {})}
    })
  })
  if (!response.ok) {
    const detail = await response.json().catch(() => null)
    const error = new Error(detail?.error || 'The local service could not complete this request.')
    error.status = response.status
    throw error
  }
  if (text) return response.text()
  const data = await response.json()
  if (requestKey && response.headers.get('idempotency-replayed')==='true') data.replayed = true
  return data
}

let runtimeMode
function modeLabel(live) {
  const provider = runtimeMode?.provider
  const model = provider === 'gateway' ? 'Gateway' : provider === 'ollama' ? 'Ollama' : 'Live session'
  const evidence = runtimeMode?.ontology === 'rust' ? 'Rust' : 'TypeScript'
  const label = live ? 'TrueForge · ' + model : 'Local rehearsal · No AI'
  $('#mode').textContent = runtimeMode?.ontology ? label + ' · ' + evidence : label
}

export function setDraft(c, text, name) {
  c.requestKey = null
  c.preflight = null
  c.draft = text
  c.name = name
  c.data = null
  c.flagOnly = false
  c.filter = c.query = ''
  c.unknown = false
  c.error = ''
}

async function perform(c, message, work, paint = render) {
  if (c.busy) return
  const focused = document.activeElement
  const owned = c.el.contains(focused)
  const inReview = focused.closest('.review')
  const oldAction = focused.dataset.act
  c.busy = message
  c.error = ''
  paint(c)
  try { await work() }
  catch (error) { c.error = error.message }
  finally {
    c.busy = false
    paint(c)
    // Do not pull focus away from a different panel while its analyst works.
    if (owned && document.activeElement===document.body) {
      const target = c.error ? '.failure' : inReview ? '.review' :
        oldAction==='run' ? '.alert' : '[data-act=run]'
      c.el.querySelector(target)?.focus({preventScroll:true})
    }
  }
}

function sample(c, key) {
  return perform(c,'Loading sample…',async () => {
    const text = await request('/examples/bank/'+key+'.json',undefined,true)
    setDraft(c,text,key+'.json')
  })
}

function readFile(c, file) {
  return perform(c,'Reading file…', async () => {
    if (!file || !/\.json$/i.test(file.name)) throw new Error('Choose one synthetic JSON file.')
    if (file.size > limit) throw new Error('The file exceeds 128 KiB.')
    const raw = new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer())
    setDraft(c,raw,file.name)
  })
}

// An ambiguous submission may already have a native session. Preserve its
// client key in this tab until acknowledgement or an explicit draft replacement.
export async function submitDraft(c) {
  c.requestKey ??= crypto.randomUUID()
  try {
    const data = await request('/api/bank',c.draft,false,c.requestKey)
    const bytes = new TextEncoder().encode(c.draft)
    if (await sha256(bytes) !== data.digest) throw new Error('Input digest mismatch. Check the original packet.')
    c.requestKey = null
    return data
  } catch (error) {
    if ([400,413,415,422].includes(error.status)) c.requestKey = null
    throw error
  }
}

function run(c) {
  perform(c,'Reviewing packet…',async () => {
    if (!c.draft.trim() || new TextEncoder().encode(c.draft).length > limit)
      throw new Error('Provide a UTF-8 JSON packet of up to 128 KiB.')
    c.data = await submitDraft(c)
    c.previous = null
    modeLabel(c.data.live)
  })
}

// Keep the last confirmed snapshot on a failed refresh. A changed proposal
// or receipt cannot be presented as a continuation of the original decision.
export function samePacket(current, next) {
  return Boolean(next && next.handle === current.handle && next.digest === current.digest && next.live === current.live)
}

export function consistentUpdate(current, next) {
  if (!samePacket(current,next)) return false
  const {receipt,preview} = next
  if (typeof receipt?.applied !== 'boolean') return false
  if (!receipt.applied && (!['pending','denied'].includes(receipt.status) ||
      receipt.reportId != null || receipt.receiptId != null || next.exportDigest != null)) return false
  if (receipt.status==='denied' && !preview) return false
  if (current.preview && (!preview || ['proposalId','status','expiresAt','reportDigest'].some(
    key => current.preview[key] !== preview[key]))) return false
  if (preview) {
    if (preview.digest !== current.digest || !preview.proposalId || !preview.reportDigest) return false
    // The live preview can first arrive on refresh. Match the displayed
    // follow-up and its source rows to this case before replacing the panel.
    const target = current.report?.actions?.[0] ?? current.preview?.action
    if (target && (preview.action?.id !== target.id || preview.action?.text !== target.text ||
        JSON.stringify(preview.action?.sources) !== JSON.stringify(target.sources) ||
        preview.status !== (target.id==='review'?'documented':'unresolved'))) return false
  }
  if (current.receipt.status === 'denied' && receipt.status !== 'denied') return false
  if (current.receipt.applied && (!receipt.applied || receipt.receiptId !== current.receipt.receiptId ||
      receipt.reportId !== current.receipt.reportId)) return false
  if (!receipt.applied) return true
  return Boolean(preview && receipt.reportId && receipt.receiptId &&
    new Set([receipt.reportId,receipt.receiptId,receipt.proposalId]).size===3 && receipt.digest === current.digest &&
    receipt.status === preview.status && receipt.proposalId === preview.proposalId &&
    receipt.reportDigest === preview.reportDigest)
}

export function previewExpired(data, now = Date.now()) {
  if (!data?.preview || data.receipt.status !== 'pending') return false
  const end = Date.parse(data.preview.expiresAt)
  return !Number.isFinite(end) || now >= end
}

// The server is authoritative. Check again at the click boundary in case
// the tab slept across the deadline and its wake-up timer fired late.
function watchDeadline(c) {
  clearTimeout(c.timer)
  if (!c.data?.preview || c.data.receipt.status !== 'pending' || c.busy) return
  const check = () => {
    if (previewExpired(c.data)) {
      const alert = c.el.querySelector('[data-expiry]')
      if (alert) alert.hidden = false
      const approve = c.el.querySelector('[data-act=approve]')
      if (approve) approve.disabled = true
    } else {
      c.timer = setTimeout(check, Math.min(600000, Date.parse(c.data.preview.expiresAt) - Date.now()))
    }
  }
  check()
}

// The user can reload this page while an older live process still owns the
// session. Only fall back on a missing status route, never retry a decision.
async function readStatus(url) {
  try { return await request(url+'/status') }
  catch (error) {
    if (error.status !== 404) throw error
    return request(url)
  }
}

export function mergeStatus(current, next) {
  if (!next?.receipt || !consistentUpdate(current,next)) {
    throw new Error('Snapshot or receipt mismatch. Showing the last confirmed state. Inspect the original session.')
  }
  // Never replace a loaded packet, its evidence or the comparison in a status
  // update. Missing session fields must clear old links and progress.
  const {receipt, preview, history, exportDigest, agentUrl, uncertain, progress} = next
  return {...current, receipt, preview, history, exportDigest, agentUrl, uncertain, progress}
}

function update(c, decision) {
  const {handle,live,preview,receipt} = c.data
  if (decision === 'approve' && previewExpired(c.data)) return watchDeadline(c)
  if (decision && (live || !preview || receipt.status !== 'pending' || c.unknown)) return
  perform(c, decision ? 'Checking decision…' : 'Reading receipt…', async () => {
    if (decision) c.unknown = true
    const url = '/api/bank/'+encodeURIComponent(handle)
    const next = decision ? await request(url+'/decision',JSON.stringify({
      proposalId:preview.proposalId, decision
    })) : await readStatus(url)
    try { c.data = mergeStatus(c.data,next) }
    catch (error) { c.unknown = true; throw error }
    c.unknown = Boolean(decision && c.data.receipt.status === 'pending')
  }, renderRegister)
}

function action(act, text, css='') {
  return html`<button type="button" class="${css}" data-act="${act}">${text}</button>`
}

function ribbon(c) {
  const {data,slot,name} = c
  return html`<div class="bar ribbon">
    <div class="identity">
      <b class="letter">${slot}</b>
      <div>
        <small class="kicker">Case ${slot}</small>
        <h2>${data?.packet.caseId || name || 'Choose input'}</h2>
      </div>
    </div>
    <div class="tools">
      ${data ? action('register',data.receipt.applied?'Receipt ↓':data.live?'Session ↓':'Filing ↓','quiet jump'):''}
      ${data ? action('input','Packet','quiet') : action('edit','Edit JSON','quiet')}
      ${data ? action('new','Change file','quiet') : action('reset','Reset','quiet')}
    </div>
  </div>`
}

export function validationPanel(result) {
  if (!result) return ''
  const findings = result.valid ? result.warnings : [result.error]
  const title = !result.valid ? 'Correct this draft before review'
    : findings.length ? 'Valid input with review items' : 'Input checks passed'
  return html`<div class="validation" role="status">
    <b>${title}</b>
    ${findings.map(f=>html`<details ${!result.valid?'open':''}>
      <summary>${f.code.replaceAll('_',' ')} ${f.line ? '· line '+f.line+(f.column?' column '+f.column:''):''}</summary>
      ${['same_sender_date_and_amount','same_sender_and_amount_on_consecutive_days'].includes(f.code)
        ? html`<p>Compare the transaction IDs on the statement. Each distinct booking still counts.</p>` : ''}
      <code>${f.pointers.filter(Boolean).join(' · ') || 'Packet'}</code>
    </details>`)}
    <small>No case started. No data filed.</small>
  </div>`
}

async function checkDraft(c) {
  return perform(c,'Checking input…',async () => {
    const bytes = new TextEncoder().encode(c.draft)
    if (!bytes.length || bytes.length > limit) throw new Error('Choose a packet up to 128 KiB.')
    const result = await request('/api/bank/preflight',c.draft)
    if (result.digest !== await sha256(bytes)) throw new Error('The input check did not match this draft.')
    c.preflight = result
  })
}

function intake(c) {
  const draft = parse(c.draft)
  const ready = draft && ['caseId','alertReason','from','to'].every(key=>typeof draft[key] === 'string')
    && Array.isArray(draft.credits)
    && Array.isArray(draft.evidence) && Array.isArray(draft.flaggedIds)
  return html`
    <div class="intake">
      <div class="samples" role="group" aria-label="Examples for case ${c.slot}">
        ${Object.entries(choices).map(([key,label])=>html`
          <button data-example="${key}" aria-pressed="${c.name === key+'.json'}">${label}</button>`)}
      </div>
      <div class="snapshot">
        ${ready ? html`
          <div class="bar">
            <b>${draft.caseId}</b><span>${draft.from} to ${draft.to}</span>
          </div>
          <p>${draft.alertReason}</p>
          <div class="counts">
            <span><b>${draft.credits.length}</b> Credit rows</span>
            <span><b>${draft.evidence.length}</b> Evidence rows</span>
            <span><b>${draft.flaggedIds.length}</b> Flagged IDs</span>
          </div>` : html`<p>Upload a synthetic packet, choose an example or edit the JSON. The local server validates the file when you run the case.</p>`}
      </div>
      <button class="drop" data-act="upload">
        <svg width="26" height="26" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.6" aria-hidden="true">
          <path d="M12 16V3M6 9l6-6 6 6M4 15v5h16v-5"/>
        </svg>
        <span>Drop a JSON file or browse<small>Synthetic input only · 128 KiB max</small></span>
      </button>
      <input type="file" accept=".json,application/json" hidden>
      ${c.draft ? action('preflight','Check input without starting a case','text') : ''}
      ${validationPanel(c.preflight)}
      ${c.previous ? action('previous','Return to previous report','text') : ''}
      ${c.requestKey ? html`<small class="warn">Review unconfirmed. Retrying this draft keeps the same request key. Replacing the draft starts a separate case.</small>` : ''}
      ${action('run',c.requestKey?'Retry case '+c.slot:'Run case '+c.slot+'  →','primary run')}
    </div>`
}

function refs(ids) {
  return html`<div class="refs">${unique(ids).map(id=>
    html`<button class="ref" data-source="${id}" title="Inspect input fields">${id}</button>`)}</div>`
}
function namesFor(data,transfer) {
  return unique(data.packet.credits.filter(row=>transfer.creditIds.includes(row.rowId)).map(row=>row.displayName).filter(Boolean))
}
export function totals(report,triage) {
  const {ledgerPaise,familyPaise,unattributedPaise,partial} = report
  const ratio = ledgerPaise ? 100 * familyPaise / ledgerPaise : 0
  return html`<div class="totals">
    <div class="bar">
      <span>Counted credits ${partial?'· Partial':''}</span>
      ${action('math','View calculation','text')}
    </div>
    <strong>${money(ledgerPaise)}</strong>
    <svg width="100%" height="9" viewBox="0 0 100 9" preserveAspectRatio="none" aria-hidden="true">
      <rect width="100" height="9" fill="${ledgerPaise?'#f1b668':'#dde7df'}"/>
      <rect width="${ratio}" height="9" fill="#157458"/>
    </svg>
    <div class="key">
      <span>Documented family<b>${money(familyPaise)}</b></span>
      <span>Other or unverified<b>${money(unattributedPaise)}</b>
        ${triage && unattributedPaise ? html`
          <small>Documented other · ${money(triage.otherPaise)}</small>
          <small>Evidence gaps · ${money(triage.gapPaise)}</small>
          ${triage.gapPaise ? html`<small>Flagged within gaps · ${money(triage.flaggedGapPaise)}</small>` : ''}` : ''}
      </span>
    </div>
  </div>`
}

function recordGrid(row, path) {
  return html`<dl>${Object.entries(row).map(([key,val])=>html`<div>
    <dt>${path}/${key}</dt><dd>${JSON.stringify(val)}</dd></div>`)}</dl>`
}
function sourceRecord(data, id) {
  const {packet} = data
  for (const table of ['credits','evidence']) {
    const index = packet[table].findIndex(item=>item.rowId===id)
    if (index < 0) continue
    const row = packet[table][index]
    return html`<section class="record">
      <h3>${row.rowId} · ${row.type === 'assertion' ? 'Customer assertion · unverified' : row.type || 'Ledger credit'}</h3>
      ${row.from ? html`<p>Effective ${row.from} to ${row.to}</p>` : ''}
      ${recordGrid(row,'/'+table+'/'+index)}
      ${table==='evidence'?html`<button class="text" data-impact="${id}" data-snapshot="${data.handle}" aria-expanded="false">What depends on this evidence?</button>
        <div class="impact" aria-live="polite" hidden></div>`:''}
    </section>`
  }
  const segments = id.split('/').slice(1)
  let value = packet
  for (const key of segments) value = Object.hasOwn(value || {},key) ? value[key] : undefined
  return html`<section class="record"><h3>${id}</h3><pre>${JSON.stringify(value,null,2)}</pre></section>`
}

const impacts = new WeakMap()

export function impactDetail(data,result,id) {
  const row = result.rows.find(item=>item.rowId===id)
  if (!row || !result.digest || !result.handle || result.digest!==data.digest || result.handle!==data.handle ||
      result.ledgerPaise!==data.report.ledgerPaise || result.familyPaise!==data.report.familyPaise ||
      result.partial!==data.report.partial) throw new Error('Sensitivity snapshot mismatch.')
  const explanation = {
    verdict_change:'Transfer classifications would change.',
    redundant_support:'The remaining evidence supports the same classifications.',
    assertion_only:'This statement supplies context only and cannot prove a relationship.',
    unused:'No counted transfer relies on this row.'
  }
  return html`
    <h3>Hypothetical review without ${row.rowId}</h3>
    <p>${explanation[row.effect]} Original transfers citing this row · ${row.supportCount}.</p>
    <p>Documented family · ${money(result.familyPaise)} → ${money(result.familyPaise+row.deltaFamilyPaise)} (${delta(row.deltaFamilyPaise)})</p>
    ${row.gainedFamilyPaise && row.lostFamilyPaise ? html`
      <p class="warn">Changes in both directions. Newly linked · ${money(row.gainedFamilyPaise)}. No longer linked · ${money(row.lostFamilyPaise)}.</p>`:''}
    <p>Counted amount stays ${money(result.ledgerPaise)}${result.partial?' (partial)':''}.</p>
    ${row.conflictsRemoved.length?html`<p class="warn">Removing a record would hide a conflict on ${row.conflictsRemoved.join(', ')}. Reconcile all originals before drawing a conclusion.</p>`:''}
    ${row.affected.map(t=>html`<p><b>${t.transactionId} · ${money(t.paise)}</b> [${t.creditIds.join(', ')}]<br>
      ${verdicts[t.from]} → ${verdicts[t.to]}</p>`)}
    <small>Single-row simulation. Effects can overlap. Do not add them. The original evidence, report and register are unchanged.</small>`
}

async function showImpact(button) {
  const detail = button.nextElementSibling
  const data = cases.find(c=>c.data?.handle===button.dataset.snapshot)?.data
  if (!data) return
  if (!detail.hidden) {
    detail.hidden = true
    button.setAttribute('aria-expanded','false')
    return
  }
  detail.hidden = false
  detail.textContent = 'Replaying the evidence check…'
  button.setAttribute('aria-expanded','true')
  button.disabled = true
  try {
    if (!impacts.has(data)) impacts.set(data,request('/api/bank/'+encodeURIComponent(data.handle)+'/sensitivity'))
    const result = await impacts.get(data)
    if (button.isConnected) detail.innerHTML = impactDetail(data,result,button.dataset.impact).value
  } catch {
    impacts.delete(data)
    detail.textContent = 'Cannot verify the simulation for this packet. Use the original report.'
  } finally {
    button.disabled = false
  }
}

// A record used on another booking won't appear under unused evidence.
// Keep out-of-date rows separate from this transfer's supporting citations.
function evidenceGap(packet,t) {
  const ownership = t.verdict === 'missing_owner'
  if (!ownership && t.verdict !== 'missing_relationship') return ''
  const target = ownership ? 'Ownership evidence · '+t.senderId
    : 'Relationship evidence · '+t.personId+' and '+packet.recipientPersonId
  const before = [], after = []
  packet.evidence.forEach((row,index)=>{
    const matches = ownership ? row.type==='ownership' && row.senderId===t.senderId
      : row.type==='relationship' && row.personId===t.personId && row.recipientPersonId===packet.recipientPersonId
    if (!matches) return
    if (row.to < t.date) before.push({row,index})
    if (row.from > t.date) after.push({row,index})
  })
  // Show the closest boundary on each side first, even with a long history.
  before.sort((a,b)=>b.row.to.localeCompare(a.row.to))
  after.sort((a,b)=>a.row.from.localeCompare(b.row.from))
  const nearest = [before.shift(),after.shift()].filter(Boolean)
  const rest = [...before,...after]
  const detail = ({row,index})=>html`<details>
    <summary>${row.rowId} · Coverage ${row.to < t.date ? 'ended '+row.to : 'starts '+row.from}</summary>
    ${recordGrid(row,'/evidence/'+index)}
  </details>`
  return html`<section class="record">
    <h3 class="warn">${target}</h3>
    <p>${nearest.length ? html`No record covers ${t.date}.` : 'This packet contains no matching record.'}</p>
    ${nearest.map(detail)}
    ${rest.length?html`<details><summary>More records outside this date · ${rest.length}</summary>${rest.map(detail)}</details>`:''}
  </section>`
}

export function trace(data,t) {
  const {packet} = data
  const ids = rowsFor(t)
  const flagSlot = packet.flaggedIds.indexOf(t.transactionId)
  return html`
    <div class="trace">
      <h3>${packet.caseId} · ${t.transactionId} · ${money(t.paise)}</h3>
      <p>${t.date} · ${t.senderId} → ${t.personId || 'Owner unresolved'} → ${t.role || 'Relationship unresolved'} · Recipient ${packet.recipientPersonId}</p>
      <p>${verdicts[t.verdict]}. Display names and customer assertions cannot verify a link.</p>
      ${t.creditIds.length>1 ? html`<p>These credit rows share the same transaction ID and matching financial fields. The amount counts once.</p>` : ''}
    </div>
    ${evidenceGap(packet,t)}
    ${ids.map(id=>sourceRecord(data,id))}
    ${flagSlot >= 0 ? sourceRecord(data,'/flaggedIds/'+flagSlot) : ''}
    ${sourceRecord(data,'/recipientPersonId')}`
}

export function transferSelection(report,{flagOnly,filter,query}) {
  const term = query?.trim()
  const indexes = new Set()
  let paise = 0
  report.transfers.forEach((t,index)=>{
    if (flagOnly && !t.flagged) return
    if (filter==='gap') {
      if (!hasGap(t)) return
    } else if (filter && (filter==='remainder' ? linked(t) : filter!==t.verdict)) return
    if (term && ![t.transactionId,t.senderId,t.personId,t.date,...rowsFor(t)].some(v=>v?.includes(term))) return
    indexes.add(index)
    paise += t.paise
  })
  return {indexes,paise}
}

function filterLedger(c) {
  const {report} = c.data
  const {indexes,paise} = transferSelection(report,c)
  for (const row of c.el.querySelectorAll('.transfer')) row.hidden = !indexes.has(Number(row.dataset.trace))
  c.el.querySelector('[data-subtotal]').textContent = indexes.size
    ? indexes.size+' of '+report.transfers.length+' shown · '+money(paise)+' in view'
    : 'No counted transfers in this view.'
}

function ledger(c) {
  const {report} = c.data
  const options = {'':'All results',gap:'Evidence gaps only',remainder:'Other or unverified', ...verdicts}
  return html`<section class="block timeline">
    <div class="bar"><h3>Counted transfers</h3>
      <label><input type="checkbox" data-flag ${c.flagOnly?'checked':''}> Flagged only</label></div>
    <div class="filters">
      <input type="search" aria-label="Find ID or booking date, case sensitive" placeholder="ID or YYYY-MM-DD" value="${c.query}" data-query autocomplete="off" spellcheck="false">
      <select data-filter aria-label="Filter by evidence result">
        ${Object.entries(options).map(([value,label])=>html`<option value="${value}" ${c.filter===value?'selected':''}>${label}</option>`)}
      </select>
    </div>
    <small data-subtotal aria-live="polite"></small>
    ${report.transfers.map((t,i)=>html`
      <button class="transfer" data-trace="${i}">
        <span class="date"><b>${t.flagged?'⚑ ':''}${t.transactionId}</b><small>${t.date}</small></span>
        <span><b>${t.senderId}</b><small>${namesFor(c.data,t).join(', ') || 'No display name'}</small></span>
        <span class="amount"><b>${money(t.paise)}</b>
          <small class="${linked(t)?'ok':hasGap(t)?'warn':''}">${t.role && linked(t) ? t.role : verdicts[t.verdict]}</small>
        </span><span aria-hidden="true">›</span>
        <small class="lineage">${t.creditIds.join(', ')} → ${t.ownerIds.join(', ') || 'No owner'} → ${t.relationshipIds.join(', ') || 'No link'}${t.assertionIds.length?' · Assertion '+t.assertionIds.join(', '):''}</small>
      </button>`)}
  </section>`
}

// Compare only the in-scope copies withheld by the reviewer. A wider spread
// describes disagreement between observations, never an amount owed or at risk.
export function conflictPanel({fields,copies}) {
  const labels = {senderId:'Sender account',date:'Booking date',paise:'Amount'}
  const show = (key,row) => key === 'paise' ? money(row.paise) : row[key]
  // Matching copies can be adjacent. Always show a witness for each difference,
  // plus the two price extremes when amounts vary.
  const amounts = copies.map(row=>row.paise)
  const spread = fields.includes('paise') ? Math.max(...amounts)-Math.min(...amounts) : 0
  const visible = new Set([copies[0]])
  for (const key of fields) {
    if (key==='paise') {
      visible.add(copies[amounts.indexOf(Math.min(...amounts))])
      visible.add(copies[amounts.indexOf(Math.max(...amounts))])
    } else visible.add(copies.find(item=>item[key]!==copies[0][key]))
  }
  const rest = copies.filter(item=>!visible.has(item))
  const row = item=>html`<li>
    <div><button class="ref" data-source="${item.rowId}" title="Inspect credit row">${item.rowId}</button>
      <small>${item.source}</small></div>
    <div>${fields.map(key=>html`<div><span>${labels[key]}</span> <b>${show(key,item)}</b></div>`)}</div>
  </li>`
  return html`<div class="conflict-review">
    <b>${spread ? 'Amounts differ by '+(spread===1?'1 paisa':money(spread))+(copies.length>2?' from lowest to highest':'') : 'Booking details disagree'}</b>
    <ul>${copies.filter(item=>visible.has(item)).map(row)}</ul>
    ${rest.length ? html`<details><summary>Show ${rest.length} more ${rest.length===1?'copy':'copies'}</summary><ul>${rest.map(row)}</ul></details>` : ''}
    <p>All copies stay outside the total until the ledger is corrected.</p>
  </div>`
}

function extras({packet,report,analysis,conflicts=[]}) {
  const {exclusions,missingFlags,unusedEvidenceIds} = report
  const withheld = new Map(conflicts.map(group=>[group.transactionId,group]))
  return html`<section class="block extras">
    <h3>Outside the total</h3>
    ${!missingFlags.length && !exclusions.length ? html`<p>No exclusions or missing flagged IDs.</p>` : ''}
    ${missingFlags.map(id=>html`<div><b>${id}</b> · Flagged ID absent from the supplied credits
      ${refs(['/flaggedIds/'+packet.flaggedIds.indexOf(id)])}</div>`)}
    ${exclusions.map(issue=>html`<div><b>${issue.transactionId}</b>
      ${packet.flaggedIds.includes(issue.transactionId)?' · Flagged':''} · ${exclusionLabels[issue.reason]}
      ${issue.reason==='conflicting_duplicate' && withheld.has(issue.transactionId)
        ? conflictPanel(withheld.get(issue.transactionId)) : refs(issue.creditIds)}</div>`)}
    ${unusedEvidenceIds.length?html`<div class="bar">
      <h3>Unused evidence</h3>
      ${analysis?.coverage?.length?html`<button class="text" data-panel="coverage" aria-haspopup="dialog">Why unused? ↗</button>`:''}
    </div>${refs(unusedEvidenceIds)}`:''}
  </section>`
}

function timeline(entries) {
  if (!entries?.length) return ''
  const labels = {loaded:'Packet loaded',previewed:'Report previewed',denied:'Filing denied',
    filed:'Report filed',imported:'Earlier snapshot imported'}
  return html`<details class="events"><summary>Register history · ${entries.length} · Local chain checked</summary>
    <p>The last successful read checked event order, timestamps and linked digests against this snapshot.</p>
    <p>Local events in UTC. An import records migration time. Earlier actions may predate this history.</p>
    <ol>${entries.map(e=>html`<li>
      <b>${labels[e.event] || e.event}</b>
      <time datetime="${e.at}">${e.at}</time>
      <details><summary>Event ${e.sequence} digests</summary>
        <small>SHA-256 <code>${e.hash}</code></small>
        <small>Previous <code>${e.previousHash ?? 'First recorded event'}</code></small>
      </details>
    </li>`)}</ol>
  </details>`
}

function metrics(progress) {
  const measured = [
    ['Processing',progress.processingSeconds,'s'],
    ['Approval wait',progress.reviewSeconds,'s'],
    ['Tool calls',progress.toolCalls,''],
    ['Model calls',progress.modelCalls,'']
  ].filter(([,value])=>Number.isFinite(value))
  return measured.length ? html`<dl class="timing">${measured.map(([label,value,unit])=>html`
    <div><dt>${label}</dt><dd>${value}${unit}</dd></div>`)}</dl>` : ''
}

function fileCheck(digest) {
  if (!digest) return ''
  return html`<div class="file-check">
    <small>Export file · SHA-256 <code>${digest}</code></small>
    <p>Check a saved copy against this digest on this device. The file stays in this tab.</p>
    ${action('verify','Check saved report','quiet')}
    <input type="file" data-verify accept=".json,application/json" hidden>
    <output aria-live="polite"></output>
  </div>`
}

async function sha256(bytes) {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))
  return [...hash].map(byte=>byte.toString(16).padStart(2,'0')).join('')
}

export async function fileMatches(file,digest) {
  if (file.size > 2*1024*1024) throw new Error('Select a Nori filing up to 2 MiB.')
  return await sha256(await file.arrayBuffer())===digest
}

async function verifyFile(c,input) {
  const panel = input.closest('.file-check')
  const button = panel.querySelector('button')
  const result = panel.querySelector('output')
  const file = input.files[0]
  input.value = ''
  button.disabled = true
  result.textContent = 'Checking file…'
  try {
    const match = await fileMatches(file,c.data.exportDigest)
    result.textContent = match ? 'Exact byte match for this export.' : 'Digest mismatch. Do not rely on this copy.'
    result.className = match?'ok':'warn'
  } catch (error) {
    result.textContent = 'File check unavailable. '+error.message
    result.className = 'warn'
  } finally {
    button.disabled = false
  }
}

// Tool counts cannot establish order, argument matching or a successful readback.
// Keep the reference sequence separate from the server's check of session events.
function workflow(live,progress) {
  return html`<details class="sequence" ${live?'open':''}>
    <summary>Expected TrueForge sequence</summary>
    <ol>
      <li><code>inspect_case</code> Check scope and amounts</li>
      <li><code>inspect_evidence</code> Trace dated ownership and relationships</li>
      <li><code>preview_report</code> Review the proposed follow-up</li>
      <li><code>submit_case_report</code> Ask once for approval to file</li>
      <li><code>read_receipt</code> Check the register after either decision</li>
    </ol>
  </details>
  ${live ? html`<p><b>TrueForge trace · ${progress?.verification || 'Unverified'}</b></p>` : ''}`
}

export function controls(c) {
  const {live,agentUrl,preview,receipt,progress:p,uncertain,handle,digest,instruction} = c.data
  const vote = p?.decision === 'allow' ? 'Approval' : p?.decision === 'deny' ? 'Denial' : null
  const unconfirmed = c.unknown || uncertain || vote || p?.verification || ['unavailable','done','unknown'].includes(p?.status)
  return html`<section class="block review" tabindex="-1">
    <div class="bar"><h3>Mock register${live?'':' · Local rehearsal'}</h3>${action('refresh','Refresh','quiet')}</div>
    ${live && agentUrl && /^https?:\/\//i.test(agentUrl) ? html`
      <a href="${agentUrl}" target="_blank" rel="noopener noreferrer">Open TrueForge session ↗</a>` : ''}
    ${workflow(live,p)}
    ${c.data.replayed?html`<p role="status">Recovered the existing case after a retry.${receipt.status==='pending'?' Refresh its receipt before deciding.':''}</p>`:''}
    ${uncertain?html`<p role="alert">Session link unconfirmed or expired. Review the register before continuing. Do not resubmit.</p>`:''}
    ${receipt.applied ? html`
      <div class="receipt" role="status">
        <b>Filed · Receipt confirmed</b>
        <small>Report status · ${receipt.status}</small>
        <dl>${['reportId','receiptId','proposalId','digest','reportDigest'].map(key=>html`<div>
          <dt>${key}</dt><dd>${receipt[key] || 'Unavailable'}</dd></div>`)}</dl>
      </div>
      <a class="export" href="/api/bank/${encodeURIComponent(handle)}/filing.json" download>Export filed report ↓</a>
      <small>Keep the local evidence file private. Match its input and report digests to the receipt above.</small>
      ${fileCheck(c.data.exportDigest)}` : receipt.status === 'denied' ? html`
        <div role="status"><b>Denied.</b> No report filed.
          ${preview ? html`<small>Proposal ID · <code>${preview.proposalId}</code></small>` : ''}
        </div>
        ${preview && !uncertain && !c.unknown ? action('revise','Compare corrected evidence','quiet') : ''}` :
      unconfirmed ? html`<p role="alert">${vote ? vote+' recorded in TrueForge. ' : ''}Register outcome unconfirmed. Refresh before taking further action.</p>` :
      html`
        ${preview ? html`<p>Proposed status · <b>${preview.status}</b></p>
          <small>Proposal ID · <code>${preview.proposalId}</code></small>
          <small>Expires ${new Date(preview.expiresAt).toLocaleString()}</small>
          <p role="alert" hidden data-expiry>Preview expired or deadline unavailable. Do not approve. Refresh the receipt and check for an existing filing before starting a new review.</p>` : ''}
        ${live ? html`<p>${preview ? 'Compare the proposal ID and input digest with the TrueForge preview. Choose Approve once or deny there, then refresh here to check the receipt.' : 'Refresh this panel after the agent previews its report. Compare the proposal ID and input digest before choosing Approve once or denying in TrueForge. Refresh again to check the receipt.'}</p>
          <small>Input digest · SHA-256 <code>${digest}</code></small>` :
          preview ? html`<div class="tools">
            ${action('approve','Approve mock filing','primary')}${action('deny','Deny')}
          </div>` : html`<p>No proposal available.</p>`}`}
    ${p ? html`<p>TrueForge · ${p.status}
      ${p.seconds == null ? '' : ' · '+p.seconds+'s including review'}
      ${p.inputTokens==null || p.outputTokens==null?'':' · '+p.inputTokens+' input / '+p.outputTokens+' output tokens'}</p>
      ${metrics(p)}
      ${p.status==='unavailable' ? html`<p class="warn">Session status unavailable. Check the register and the original TrueForge tab. Do not resubmit.</p>` : ''}
      ${p.hasSummary===false?html`<p class="warn">Final summary unavailable. Check the tool trace.</p>`:''}
      ${p.textMatches===false?html`<p class="warn">Model summary differs from the report. Use the source rows above.</p>`:''}` : ''}
    ${timeline(c.data.history)}
    <details><summary>Snapshot and fixed instruction</summary>
      <small>Local snapshot · ${handle}</small>
      <small>SHA-256 · ${digest}</small>
      <pre>${instruction}</pre>
    </details>
  </section>`
}

const panels = {
  scope: { label:'Flag scope', draw:scopePanel },
  senders: { label:'Senders', draw:senderPanel },
  days: { label:'By day', draw:dayPanel },
  requests: { label:'Follow-ups', draw:requestsPanel },
}

function bookingAdvisory({matches,report}) {
  if (!matches?.length) return ''
  const transfers = new Map(report.transfers.map(t=>[t.transactionId,t]))
  return html`<details>
    <summary class="warn">Check equal credits from the same sender</summary>
    <p>Compare these IDs with the statement. Same-day or consecutive-day payments can be legitimate. Each distinct booking still counts. Groups can overlap.</p>
    ${matches.map(ids=>{
      const rows = ids.map(id=>transfers.get(id))
      return html`<section class="record">
        <b>${rows[0].senderId} · ${money(rows[0].paise)} each</b>
        ${rows.map(t=>html`<small>${t.date} · ${t.transactionId}${t.flagged?' · Flagged':''}</small>${refs(t.creditIds)}`)}
      </section>`
    })}
  </details>`
}

export function analysisMenu(data) {
  if (!data.analysis) return ''
  return html`<section class="block analysis">
    <div class="bar"><h3>Evidence breakdown</h3>
      <small>${data.analysis.checks.rawRows} rows · ${data.analysis.checks.counted} counted transfers</small>
    </div>
    ${bookingAdvisory(data)}
    <div class="panels">${Object.entries(panels).map(([name,panel])=>
      html`<button class="quiet" data-panel="${name}" aria-haspopup="dialog">${panel.label} ↗</button>`)}</div>
    ${data.triageCsv && data.handle ? html`<div>
      <a href="/api/bank/${encodeURIComponent(data.handle)}/triage.csv" download>Download follow-ups (CSV) ↓</a>
      <small>Private list with amounts, sources and local register status at download. No sender is contacted.</small>
    </div>` : ''}
  </section>`
}

function attribution(t) {
  return html`<p>${t.count} counted · Family ${money(t.familyPaise)} · Other or unverified ${money(t.unattributedPaise)}</p>`
}

export function scopePanel({analysis:a}) {
  const {checks:x} = a
  return html`<div class="trace">
    <b>${x.rawRows} credit rows accounted for</b>
    <p>${x.counted} counted once + ${x.duplicateRows} repeat copies + ${x.withheldRows} withheld for conflict + ${x.excludedRows} outside scope.</p>
  </div>
  ${[a.flagged,a.unflagged].map((t,i)=>html`<section class="record">
    <h3>${i?'Unflagged':'Flagged'} · ${money(t.ledgerPaise)}</h3>
    ${attribution(t)}${refs(t.sources)}
  </section>`)}
  <h3>Supplied flags</h3>
  ${a.flags.map(f=>html`<section class="record">
    <b>${f.transactionId} · ${f.status}</b>${refs(f.sources)}
  </section>`)}`
}

export function senderPanel({analysis:{senders,collisions,triage,requests=[]},report}) {
  if (!senders.length) return html`<p>No sender accounts with counted credits.</p>`
  const actions = new Map(report?.actions.map(a=>[a.id,a.text]))
  const gaps = requests.filter(r=>r.reason!=='other')
  return html`
    ${triage?.senders.length ? html`<section class="record">
      <h3>Evidence gaps by sender · ${money(triage.gapPaise)}</h3>
      <p>Largest gaps first. Only counted transfers with missing or conflicting ownership or relationship records appear here.</p>
      ${triage.ownerGapPaise ? html`<small>Ownership gaps · ${money(triage.ownerGapPaise)} remains unassigned to a person.</small>` : ''}
      ${triage.senders.map(s=>html`<details>
        <summary>${s.senderId} · ${money(s.gapPaise)} · Flagged ${money(s.flaggedGapPaise)}</summary>
        <small>Transfers · ${s.transactionIds.join(', ')}</small>
        ${gaps.filter(r=>r.senderId===s.senderId).map(r=>html`
          <p><b>${verdicts[r.reason]} · ${money(r.paise)}</b></p>
          <small>${r.personId ? r.personId+' · ':''}${r.dates.join(', ')}</small>
          <p>${actions.get(r.reason)}</p>${refs(r.sources)}`)}
        ${gaps.length ? '' : refs(s.creditIds)}
      </details>`)}
    </section>
    ${triage.people?.length ? html`<section class="record">
      <div class="bar">
        <h3>Relationship gaps by person · ${money(triage.relationshipGapPaise)}</h3>
        <small>${triage.people.length} ${triage.people.length===1?'person':'people'}</small>
      </div>
      <p>The sender gaps above already include these transfers. Each had one documented owner on the booking date but missing or conflicting relationship records.</p>
      ${triage.people.map(person=>html`<details>
        <summary>${person.personId} · ${money(person.gapPaise)} · Flagged ${money(person.flaggedGapPaise)}</summary>
        <small>Sender accounts · ${person.senderIds.join(', ')}</small>
        <small>Transfers · ${person.transactionIds.join(', ')}</small>
        ${refs(person.sources)}
      </details>`)}
    </section>` : ''}
    <h3>All counted senders</h3>` : ''}
    <p>Shares use the counted total. Percentages are rounded to two decimals and can hide very small credits. Verify amounts against the cited rows.</p>
    ${collisions.map(c=>html`<section class="record">
      <h3 class="warn">Shared display name · <bdi>${c.displayName}</bdi></h3>
      <p>${c.senderIds.join(', ')} remain separate accounts. The name cannot verify an owner.</p>
      ${refs(c.sources)}
    </section>`)}
    ${senders.map(t=>html`<section class="record">
      <div class="bar"><h3>${t.senderId} · ${money(t.ledgerPaise)}</h3><b>${(t.shareBps/100).toFixed(2)}%</b></div>
      <svg class="distribution" width="100%" height="9" viewBox="0 0 100 9" preserveAspectRatio="none" aria-hidden="true">
        <rect width="${t.shareBps/100}" height="9" fill="#345872"/>
      </svg>
      ${attribution(t)}
      <p>Documented owners on one or more dates · ${t.personIds.join(', ') || 'None'}</p>
      ${refs(t.sources)}
      ${t.owners?.length ? html`<details>
        <summary>Ownership by booking date</summary>
        <small>Only bookings with one documented owner appear below. Other dates remain unverified.</small>
        ${t.owners.map(owner=>html`<p><b>${owner.personId} · ${money(owner.paise)}</b></p>
          <small>${owner.dates.join(', ')}</small>${refs(owner.sources)}`)}
      </details>`:''}
    </section>`)}`
}

function unpricedTasks(action,triage) {
  const tasks = triage?.unpriced.filter(t=>action.id==='scope'
    ? t.reason==='wrong_recipient' || t.reason==='outside_period'
    : t.reason===action.id)
  if (!tasks?.length) return refs(action.sources)
  return html`<small>Outside the counted total · No amount assigned</small>
    ${action.id==='scope' ? html`<small>Only the cited credit rows are excluded. Other rows can share the same transfer ID.</small>` : ''}
    ${tasks.map(t=>html`<p><b>${t.transactionId} · ${t.reason==='missing_flag'?'Missing flagged ID':exclusionLabels[t.reason]}</b></p>
      ${refs(t.flagPointer ? [...t.creditIds,t.flagPointer] : t.creditIds)}`)}`
}

// Work on one case at a time. Missing evidence and disputed evidence call for
// different follow-ups, even if they concern the same documented person.
export function followUpGroups(requests) {
  const byPerson = new Map()
  const groups = []
  for (const row of requests) {
    const relationship = row.reason==='missing_relationship' || row.reason==='relationship_conflict'
    const key = relationship && row.personId ? JSON.stringify([row.reason,row.personId]) : null
    let group = key && byPerson.get(key)
    if (!group) {
      group = {reason:row.reason,personId:row.personId,paise:0,accounts:[]}
      if (key) byPerson.set(key,group)
      groups.push(group)
    }
    group.accounts.push(row)
    group.paise += row.paise
  }
  return groups
}

function accountRequest(row) {
  return html`<p><b>${row.senderId}${row.personId ? ' · '+row.personId:''} · ${money(row.paise)}</b></p>
    <small>${verdicts[row.reason]} · ${row.dates.join(', ')}</small>
    ${refs(row.sources)}`
}

export function requestsPanel({analysis:{requests,triage},report}) {
  const groups = followUpGroups(requests)
  return html`<p>The first action follows the review rules, regardless of amount. Nothing is sent to the customer.</p>
    ${report.actions.map((action,index)=>{
      const rows = groups.filter(item=>item.reason===action.id).sort((a,b)=>b.paise-a.paise)
      const count = rows.reduce((n,g)=>n+g.accounts.length,0)
      return html`<section class="record">
        <div class="kicker">${index?'Follow-up '+(index+1):'First priority'}</div>
        <h3>${action.text}</h3>
        ${count>rows.length ? html`<small>${count} account entries grouped into ${rows.length} ${rows.length===1?'request':'requests'} by documented owner.</small>` : ''}
        ${rows.length ? rows.map(group=>group.accounts.length===1 ? accountRequest(group.accounts[0]) : html`
          <details>
            <summary>${group.personId} · ${money(group.paise)} across ${group.accounts.length} accounts</summary>
            ${group.accounts.map(accountRequest)}
          </details>`) : unpricedTasks(action,triage)}
      </section>`
    })}`
}

export function dayPanel({analysis:{days}}) {
  if (!days.length) return html`<p>No dates with counted credits.</p>`
  const peak = Math.max(...days.map(day=>day.ledgerPaise))
  return html`
    <p>Only dates with counted credits appear. Each bar is relative to the largest day. The running sum excludes withheld rows.</p>
    <div class="key"><span>Family link</span><span>Other or unverified</span></div>
    ${days.map(day=>html`<section class="record">
      <div class="bar"><h3>${day.date}</h3><b>${money(day.ledgerPaise)}</b></div>
      <svg class="distribution" width="100%" height="9" viewBox="0 0 100 9" preserveAspectRatio="none" aria-hidden="true">
        <rect width="${100*day.ledgerPaise/peak}" height="9" fill="#f1b668"/>
        <rect width="${100*day.familyPaise/peak}" height="9" fill="#157458"/>
      </svg>
      ${attribution(day)}
      <p>Flagged · ${money(day.flaggedPaise)} · Running sum ${money(day.cumulativePaise)}</p>
      ${refs(day.sources)}
    </section>`)}`
}

const coverageReasons = {
  other_recipient:'Relationship points to a different recipient',
  no_sender:'No counted credit from this sender account',
  no_transaction:'No counted transfer with this transaction ID',
  no_owner:'No counted booking with this documented owner',
  expired:'Evidence ended before the candidate bookings',
  future:'Evidence starts after the candidate bookings',
  between_dates:'Evidence misses all candidate dates between bookings'
}

export function coveragePanel({analysis:{coverage}}) {
  return html`<p>Evidence periods are inclusive. These records could not contribute to a counted transfer.</p>
    ${coverage.map(row=>html`<section class="record">
      <h3>${row.rowId} · ${coverageReasons[row.reason]}</h3>
      <p>Effective ${row.from} to ${row.to}</p>
      ${row.dates.length?html`<p>Candidate dates · ${row.dates.join(', ')}</p>`:''}
      ${refs(row.sources)}
    </section>`)}`
}

function inspectPanel(c, name) {
  const {data} = c
  const panel = name==='coverage' ? {label:'Unused evidence',draw:coveragePanel} : panels[name]
  const {from,to,caseId} = data.packet
  open('Case '+c.slot+' · '+panel.label,html`
    <small>${caseId} · ${from} to ${to}</small>
    ${data.report.partial?html`<p role="alert">Partial total. Conflicting duplicates are withheld.</p>`:''}
    ${panel.draw(data)}`)
  // References inside a drilldown always belong to that panel's own snapshot.
  for (const group of inspector.querySelectorAll('.refs')) {
    const detail = document.createElement('div')
    group.after(detail)
    detail.setAttribute('aria-live','polite')
    for (const source of group.children) source.setAttribute('aria-expanded','false')
    group.onclick = event => {
      const button = event.target.closest('button[data-source]')
      if (!button) return
      const expanded = button.getAttribute('aria-expanded')==='true'
      for (const sibling of group.children) sibling.setAttribute('aria-expanded','false')
      button.setAttribute('aria-expanded',String(!expanded))
      detail.innerHTML = expanded ? '' : sourceRecord(data,button.dataset.source).value
    }
  }
}

function followUp({report,preview}) {
  const top = preview?.action || report.actions[0]
  const rest = report.actions.filter(item=>item.id!==top?.id)
  return top ? html`<div class="next">
      <div class="kicker">${preview?'Proposed follow-up':'Suggested follow-up'}${rest.length && top.id===report.actions[0].id ? ' · First priority' : ''}</div>
      <p>${top.text}</p>${refs(top.sources)}
      ${rest.length?html`<details><summary>More actions · ${rest.length}</summary>${rest.map(item=>html`<p>${item.text}</p>${refs(item.sources)}`)}</details>`:''}
    </div>`:''
}

function alertDisposition(receipt) {
  if (receipt.applied) return 'Filed · alert open'
  return receipt.status === 'denied' ? 'Denied · no filing · alert open' : 'Alert open'
}

function outcome(c) {
  const {packet,report} = c.data
  return html`
    <div class="alert" tabindex="-1">
      <div class="bar">
        <button class="text" data-act="header">Original alert ↗</button>
        <small>${alertDisposition(c.data.receipt)}</small>
      </div>
      <p>${packet.alertReason}</p>
      <p>${packet.from} to ${packet.to} · ${packet.recipientId} / ${packet.recipientPersonId}</p>
      <small>Flagged · ${packet.flaggedIds.join(', ')}</small>
    </div>
    ${totals(report,c.data.analysis?.triage)}
    ${followUp(c.data)}
    ${report.partial || report.missingFlags.length ? extras(c.data):''}
    ${analysisMenu(c.data)}
    ${ledger(c)}
    ${report.partial || report.missingFlags.length ? '':extras(c.data)}
    ${controls(c)}
    <nav class="case-jump" aria-label="Case ${c.slot} shortcuts">
      <a href="#case-${c.key}">Back to case ${c.slot} ↑</a>
      <a href="#case-${c.key==='a'?'b':'a'}">Go to case ${c.slot==='A'?'B':'A'}</a>
    </nav>`
}

// Compare the effective source fields, independently of array and JSON key order.
// Only rows attached to this transaction participate in its change indicator.
const recordKey = row => JSON.stringify(Object.keys(row).sort().map(k => [k,row[k]]))

export function lines({packet,report}) {
  const evidence = new Map(packet.evidence.map(row=>[row.rowId, recordKey(row)]))
  const groups = new Map()
  for(const row of packet.credits) {
    if (!groups.has(row.transactionId)) groups.set(row.transactionId,[])
    groups.get(row.transactionId).push(row)
  }
  for (const id of packet.flaggedIds) if (!groups.has(id)) groups.set(id,[])
  return new Map([...groups].map(([id,rows])=>{
    const t = report.transfers.find(t=>t.transactionId===id)
    const senders = unique(rows.map(r=>r.senderId)).sort()
    const names = unique(rows.map(r=>r.displayName).filter(Boolean)).sort()
    const issues = report.exclusions.filter(e=>e.transactionId===id)
    const state = t ? verdicts[t.verdict] : issues.some(e=>e.reason==='conflicting_duplicate')
      ? 'Withheld' : rows.length ? 'Excluded' : 'Absent'
    const flag = packet.flaggedIds.indexOf(id)
    const keys = rows.map(recordKey).sort()
    const links = t ? [...t.ownerIds,...t.relationshipIds,...t.assertionIds].map(key=>evidence.get(key)).sort() : []
    const sig = JSON.stringify([keys,links,state,t?.role,t?.personId,flag >= 0, issues.map(e=>e.reason).sort()])
    return [id,{rows,t,senders,names,state,sig,issues,flag}]
  }))
}

export function lineSummary(line) {
  if (!line) return 'No record'
  const parts = [line.state]
  if (line.t) parts.push(money(line.t.paise))
  if (line.flag >= 0) parts.push('Flagged')
  return parts.join(' · ')
}

export function matchingScope(left, right) {
  return ['caseId','recipientId','recipientPersonId','from','to'].every(k=>left[k]===right[k])
}

export function revisionDetails(result) {
  const {change,turnover,exposureChange,before,after,followUps} = result
  const rows = [['Counted','ledgerPaise'],['Family','familyPaise'],['Remainder','unattributedPaise']]
  return html`<p>Case A is the baseline. Case B is the revision. Increases and decreases show changes in counted amounts, never cash movements.</p>
    ${before.partial||after.partial?html`<p class="warn">At least one ledger is partial. Withheld entries have no assigned value.</p>`:''}
    ${rows.map(([title,field])=>html`<section class="block">
      <h3>${title} · ${delta(change[field])}</h3>
      <p>Increases ${money(turnover.added[field])} · Decreases ${money(turnover.removed[field])}</p>
      <p>Flagged ${delta(exposureChange.flagged[field])} · Other credits ${delta(exposureChange.unflagged[field])}</p>
    </section>`)}
    <h3>Priority change</h3>
    <p>${followUps.before[0].id.replaceAll('_',' ')} → ${followUps.after[0].id.replaceAll('_',' ')}</p>
    <p>${followUps.targetsChanged?'The requested records changed.':'The same supporting records are requested.'}</p>`
}

async function reconcilePair(button) {
  const [a,b] = cases.map(c=>c.data)
  button.disabled = true
  button.textContent = 'Reconciling…'
  try {
    const result = await request('/api/bank/compare',JSON.stringify({original:a.handle,revised:b.handle}))
    // A receipt refresh replaces the view, but leaves these inputs intact.
    if (!button.isConnected || !samePacket(a,cases[0].data) || !samePacket(b,cases[1].data)) return
    if (result.inputDigest?.before!==a.digest || result.inputDigest?.after!==b.digest) {
      throw new Error('Source digests changed. Refresh both cases.')
    }
    open('Reconcile revisions · B − A',revisionDetails(result))
  } catch (error) {
    if (button.isConnected) open('Reconciliation unavailable',html`<p role="alert">${error.message}</p>`)
  } finally {
    button.disabled = false
    button.textContent = 'Reconcile revisions'
  }
}

function compare() {
  const box = $('#comparison')
  if (!cases.every(c=>c.data)) { box.replaceChildren(); return }
  const [a,b] = cases.map(c=>c.data.report)
  const [A,B] = cases.map(c=>lines(c.data))
  const different = unique([...A.keys(),...B.keys()]).filter(id=>A.get(id)?.sig!==B.get(id)?.sig)
  const list = different.map(id=>{
    const left = A.get(id), right = B.get(id)
    const sameName = left && right && left.names.length===1 && right.names.length===1 &&
      left.names[0]===right.names[0] && left.rows.every(r=>r.displayName) && right.rows.every(r=>r.displayName)
    const nameDiff = sameName && left.senders.join()!==right.senders.join()
    return html`<button class="difference" data-pair="${id}">
      <b>${id} ${nameDiff?'· Same name, different sender ID':'· Inspect difference ↗'}${nameDiff ? html`<small>${left.names[0]}</small>` : ''}</b>
      ${[left,right].map((line,i)=>html`<span>${i?'B':'A'} · ${line?.rows.map(r=>r.rowId).join(', ')||'—'} · ${line?.senders.join(', ')||'—'} · ${lineSummary(line)}</span>`)}
    </button>`
  })
  box.innerHTML = html`
    <section class="comparison">
      <div class="bar">
        <h2>Difference · B − A</h2>
        <div class="deltas">
          <span>Ledger ${delta(b.ledgerPaise-a.ledgerPaise)}</span>
          <span>Family ${delta(b.familyPaise-a.familyPaise)}</span>
          <span>Other or unverified ${delta(b.unattributedPaise-a.unattributedPaise)}</span>
        </div>
      </div>
      <table class="compact-totals">
        <caption>Counted totals and relationship attribution</caption>
        <thead><tr><th>INR</th><th>Case A</th><th>Case B</th></tr></thead>
        <tbody>${[['Counted','ledgerPaise'],['Family','familyPaise'],['Other or unverified','unattributedPaise']].map(([label,key])=>html`
          <tr><th>${label}</th><td>${money(a[key])}</td><td>${money(b[key])}</td></tr>`)}</tbody>
      </table>
      <p>Compared by transaction ID only. Shared IDs do not establish that two cases describe the same payment.${a.partial||b.partial?' At least one counted total is partial.':''}</p>
      ${matchingScope(cases[0].data.packet,cases[1].data.packet)
        ? html`<button data-revision class="quiet">Reconcile revisions</button>`
        : html`<p class="warn">These packets have different scopes. Treat them as separate alerts.</p>`}
      ${list.length?list.slice(0,2):html`<p>No differences in credit rows, flags or linked evidence.</p>`}
      ${list.length>2?html`<details><summary>Other differences</summary>${list.slice(2)}</details>`:''}
    </section>`.value
}

// Keep the ledger, comparison and active filters mounted across receipt reads.
// The preview can change the recommended action while the evidence stays fixed.
function renderRegister(c) {
  const panel = c.el.querySelector('.review')
  const busy = Boolean(c.busy)
  c.el.setAttribute('aria-busy',String(busy))
  c.el.querySelector('.failure')?.remove()
  const swap = c.el.querySelector('[data-act=new]')
  swap.disabled = busy
  if (busy) {
    clearTimeout(c.timer)
    panel.querySelector('[data-act=refresh]').textContent = c.busy
    panel.querySelectorAll('button').forEach(el=>el.disabled=true)
    return
  }
  if (c.error) panel.insertAdjacentHTML('beforebegin',
    html`<p class="failure" role="alert" tabindex="-1">${c.error}</p>`.value)
  c.el.querySelector('.alert .bar small').textContent = alertDisposition(c.data.receipt)
  if (c.data.receipt.applied) c.el.querySelector('[data-act=register]').textContent = 'Receipt ↓'
  const next = c.el.querySelector('.next')
  if (next && c.data.preview) next.outerHTML = followUp(c.data).value
  panel.outerHTML = controls(c).value
  watchDeadline(c)
}

function render(c) {
  const focus = c.el.contains(document.activeElement)
  c.el.innerHTML = html`
    ${ribbon(c)}
    ${c.error?html`<p class="failure" role="alert" tabindex="-1">${c.error}</p>`:''}
    <div role="status">${c.busy||''}</div>
    ${c.data ? outcome(c) : intake(c)}`.value
  c.el.setAttribute('aria-busy',String(Boolean(c.busy)))
  if (c.data) filterLedger(c)
  if (c.busy) c.el.querySelectorAll('button,input,select').forEach(el=>el.disabled=true)
  watchDeadline(c)
  if (focus && !c.busy) c.el.focus({preventScroll:true})
  compare()
}

function open(title, content) {
  $('#dialog-title').textContent = title
  $('#content').innerHTML = content.value
  inspector.showModal()
  inspector.scrollTop = 0
}

function inspectMath(c) {
  const report = c.data.report
  open('Case '+c.slot+' · Calculation',html`
    ${totals(report,c.data.analysis?.triage)}
    <p>Sum one amount per counted transaction ID. The family subtotal requires both dated links. Subtract it from the ledger for the remainder. Conflicting duplicates are withheld.</p>
    <div class="trace">
      <p>Credited · ${report.transfers.map(t=>t.transactionId).join(' + ')||'∅'} = ${money(report.ledgerPaise)}</p>
      <p>Family · ${report.transfers.filter(linked).map(t=>t.transactionId).join(' + ')||'∅'} = ${money(report.familyPaise)}</p>
      <p>Other or unverified · ${money(report.ledgerPaise)} − ${money(report.familyPaise)} = ${money(report.unattributedPaise)}</p>
    </div>
    ${report.transfers.map(t=>html`
      <div class="record">
        <h3>${t.transactionId} · ${money(t.paise)} · ${verdicts[t.verdict]}</h3>
        <p>Credit rows · ${t.creditIds.join(', ')} · counted once</p>
        <p>Evidence · ${[...t.ownerIds,...t.relationshipIds].join(', ')||'No matching records'}</p>
      </div>`)}`)
  $('#content button[data-act=math]').remove()
}

function replaceDraft(c, text, label) {
  const {data,draft,name,unknown,flagOnly,filter,query} = c
  c.previous = {data,draft,name,unknown,flagOnly,filter,query}
  setDraft(c,text,label)
  render(c)
}

export async function checkCorrection(original, source) {
  const bytes = new TextEncoder().encode(source)
  if (original.receipt.status !== 'denied' || original.receipt.applied) throw new Error('Check the original denial.')
  if (!bytes.length || bytes.length > limit) throw new Error('Choose a packet up to 128 KiB.')
  const result = await request('/api/bank/'+encodeURIComponent(original.handle)+'/revision',source)
  if (result.inputDigest?.before !== original.digest || result.inputDigest?.after !== await sha256(bytes)) {
    throw new Error('Input changed. Check the correction again.')
  }
  return result
}

function correctionPosition(row,paths) {
  const states = {missing:'Missing flagged ID',withheld:'Withheld',excluded:'Excluded',unlisted:'Not in packet'}
  const flag = row.flagPointer ? 'Flagged '+row.flagPointer : 'Unflagged'
  const links = paths[row.evidence]
  return html`${verdicts[row.verdict] || states[row.state]} · ${row.paise == null ? 'Amount unknown' : money(row.paise)}
    ${row.state==='unlisted' ? '' : html`· ${flag}`}
    ${row.personId ? html`<small>Documented owner · ${row.personId}</small>` : ''}
    ${row.creditIds.length ? html`<small>Credits · ${row.creditIds.join(', ')}
      ${links ? html`· Dated records · ${links.join(', ')}` : ''}</small>` : ''}
    ${row.excluded.map(e=>html`<small>${exclusionLabels[e.reason]} · ${e.creditIds.join(', ')} · No amount assigned</small>`)}`
}

function leadingGap(change) {
  if (!change || (!change.before && !change.after)) return ''
  const person = (label,p) => p
    ? html`<p><b>${label} · ${p.personId} · ${money(p.gapPaise)}</b></p>
        <small>Flagged ${money(p.flaggedGapPaise)} · Accounts ${p.senderIds.join(', ')}</small>
        <small>Transfers · ${p.transactionIds.join(', ')}</small>`
    : html`<p>${label} · No relationship gap assigned to a documented owner.</p>`
  return html`<section class="record">
    <h3>Leading relationship gap</h3>
    ${person('Before',change.before)}${person('After',change.after)}
    <small>These amounts are already included in the ledger. Bookings without a clear owner stay separate.</small>
  </section>`
}

function sourceEditDetails(edits) {
  if (!edits?.length) return ''
  return html`<details>
    <summary>Changed source rows · ${edits.length}</summary>
    ${edits.map(e=>html`<small>${e.rowId} · ${e.status} ${e.fields.join(', ')}</small>`)}
  </details>`
}

function correctionShifts({flaggedChange:f,shifts,evidencePaths,sourceEdits,leadingPerson}) {
  return html`<p><b>Change in counted flagged credits · ${delta(f.ledgerPaise)}</b></p>
    <small>Family · ${delta(f.familyPaise)} · Other or unverified · ${delta(f.unattributedPaise)}</small>
    <small>Documented other · ${delta(f.unattributedPaise-f.gapPaise)}</small>
    <small class="${f.gapPaise>0?'warn':''}">Flagged evidence gaps · ${delta(f.gapPaise)}</small>
    ${leadingGap(leadingPerson)}
    ${sourceEditDetails(sourceEdits)}
    ${shifts.length ? html`<details ${shifts.length<=3?'open':''}>
      <summary>Affected transfers · ${shifts.length}</summary>
      ${shifts.map(row=>html`<section class="record">
        <h3>${row.transactionId}</h3>
        <p><b>Before</b> · ${correctionPosition(row.before,evidencePaths)}</p>
        <p><b>After</b> · ${correctionPosition(row.after,evidencePaths)}</p>
      </section>`)}
    </details>`:''}`
}

export function correctionDetails(result) {
  if (!result.changed) return html`<p>No change to the review. The original denial stands.</p>
    ${sourceEditDetails(result.sourceEdits)}
    ${result.affected?.length ? html`<p>Affected transfers · ${result.affected.join(', ')}</p>` : ''}`
  const {before,after,change,prior,next,affected,turnover} = result
  return html`<div class="trace">
    <h3>What would change</h3>
    ${[['Counted','ledgerPaise'],['Family','familyPaise'],['Other or unverified','unattributedPaise']].map(
      ([label,key])=>html`<p>${label} · ${money(before[key])} → ${money(after[key])} (${delta(change[key])})</p>
        ${turnover?.added[key] && turnover.removed[key] ? html`<small>Increases ${money(turnover.added[key])} · Decreases ${money(turnover.removed[key])}</small>` : ''}`)}
    ${before.partial || after.partial ? html`<p class="warn">Ledger · ${before.partial?'Partial':'Complete'} → ${after.partial?'Partial':'Complete'}. Withheld amounts are excluded.</p>` : ''}
    ${prior.text===next.text && prior.sources.join(',')===next.sources.join(',')
      ? html`<p><b>Both reviews</b> · ${next.text} [${next.sources.join(', ')}]</p>`
      : html`<p>Previously · ${prior.text} [${prior.sources.join(', ')}]</p>
        <p><b>Next · ${next.text}</b> [${next.sources.join(', ')}]</p>`}
    ${result.shifts ? correctionShifts(result) : html`<p>Affected transfers · ${affected.join(', ') || 'None'}</p>`}
    <p>The original denial stands. A new report requires a fresh decision.</p>
  </div>`
}

function revise(c) {
  const original = c.data
  open('Case '+c.slot+' · Corrected evidence',html`
    <p>Edit the synthetic packet or paste a revision for the same alert. Comparing starts no session and files nothing.</p>
    <textarea id="correction" spellcheck="false" aria-label="Corrected JSON">${c.draft}</textarea>
    <button id="compare-draft">Compare with denied report</button>
    <div role="status" id="correction-result"></div>
    <button class="primary" id="use-draft" hidden>Use as a new draft</button>`)
  const field = $('#correction'), compare = $('#compare-draft'), use = $('#use-draft'), output = $('#correction-result')
  field.oninput = () => { output.textContent = ''; use.hidden = true }
  compare.onclick = async () => {
    const source = field.value
    use.hidden = true
    compare.disabled = true
    output.textContent = 'Checking the revision…'
    try {
      const result = await checkCorrection(original, source)
      if (!field.isConnected || field.value !== source || c.data !== original) return
      output.innerHTML = correctionDetails(result).value
      use.hidden = !result.changed
      use.onclick = () => {
        if (field.value !== source || c.data !== original || !result.changed) return
        inspector.close()
        replaceDraft(c,source,'Corrected packet')
      }
    } catch (error) { if (field.value === source) output.textContent = error.message }
    finally { compare.disabled = false }
  }
}

function edit(c) {
  open('Case '+c.slot+' · Edit input',html`
    <p>Use one synthetic packet. Save the draft, then run a new case.</p>
    <textarea id="draft" spellcheck="false" aria-label="Input JSON">${c.draft}</textarea>
    <button class="primary" id="save">Save draft</button>`)
  $('#save').onclick = () => {
    setDraft(c,$('#draft').value,'Edited input')
    inspector.close()
    render(c)
  }
}

function comparePair(e) {
  const revision = e.target.closest('[data-revision]')
  if (revision) return reconcilePair(revision)
  const target = e.target.closest('[data-pair]')
  if (!target) return
  const id = target.dataset.pair
  open('Compare · '+id,html`<div class="paired">${cases.map(c=>{
    const {data} = c, line = lines(data).get(id)
    return html`<div><h2>Case ${c.slot}</h2>
      ${line?.t ? trace(data,line.t):html`<p>${lineSummary(line)}</p>`}
      ${line && line.flag >= 0 && !line.t ? sourceRecord(data,'/flaggedIds/'+line.flag) : ''}
      ${line?.issues.map(issue=>html`<p>${issue.creditIds.join(', ')} · ${exclusionLabels[issue.reason]}</p>`)}
      ${line?.rows.filter(r=>!line.t?.creditIds.includes(r.rowId)).map(row=>sourceRecord(data,row.rowId))}</div>`
  })}</div>`)
}

function setup(c) {
  c.el.tabIndex = -1
  c.el.addEventListener('change', e=>{
    if (e.target.files?.length && e.target.hasAttribute('data-verify')) return verifyFile(c,e.target)
    if (e.target.files?.length) readFile(c,e.target.files[0])
    if (e.target.hasAttribute('data-flag')) {
      c.flagOnly = e.target.checked
      filterLedger(c)
    }
    if (e.target.hasAttribute('data-filter')) {
      c.filter = e.target.value
      filterLedger(c)
    }
  })
  c.el.addEventListener('input',e=>{
    if (!e.target.hasAttribute('data-query')) return
    c.query = e.target.value
    filterLedger(c)
  })
  c.el.addEventListener('dragover',e=>{e.preventDefault(); c.el.classList.add('over')})
  c.el.addEventListener('dragleave',e=>{if(!c.el.contains(e.relatedTarget)) c.el.classList.remove('over')})
  c.el.addEventListener('drop',e=>{
    e.preventDefault()
    c.el.classList.remove('over')
    if (!c.data) readFile(c,e.dataTransfer.files.length===1?e.dataTransfer.files[0]:null)
  })
  c.el.addEventListener('click',e=>{
    const button = e.target.closest('button')
    if (!button) return
    const {act,example,trace:index,source} = button.dataset
    // Immutable evidence remains usable during a slow native status read.
    if (c.busy && (!c.data || act==='new' || button.closest('.review'))) return
    const data = c.data
    if (example) return sample(c,example)
    if (button.dataset.panel) return inspectPanel(c,button.dataset.panel)
    if (source) return open('Case '+c.slot+' · Source',sourceRecord(data,source))
    if (index !== undefined) {
      const t = data.report.transfers[index]
      return open('Case '+c.slot+' · Transfer evidence',trace(data,t))
    }
    if (act==='new') replaceDraft(c,c.draft,c.name)
    if (act==='revise') revise(c)
    if (act==='previous') {
      Object.assign(c,c.previous,{previous:null,error:''})
      render(c)
    }
    if (act==='register') {
      const review = c.el.querySelector('.review')
      review.focus({preventScroll:true})
      review.scrollIntoView({block:'start'})
    }
    if (act==='header') {
      const {credits,evidence,...header} = data.packet
      open('Case '+c.slot+' · Alert and coverage',recordGrid(header,''))
    }
    if (act==='preflight') return checkDraft(c)
    if (act==='input') open('Case '+c.slot+' · Submitted packet',html`<pre>${c.draft}</pre>`)
    if (act==='verify') c.el.querySelector('[data-verify]').click()
    if (act==='upload') c.el.querySelector('input[type=file]').click()
    if (act==='edit') edit(c)
    if (act==='reset') sample(c,c.sample)
    if (act==='run') run(c)
    if (act==='math') inspectMath(c)
    if (act==='approve' || act==='deny') update(c,act)
    if (act==='refresh') update(c)
  })
  sample(c,c.sample)
}
if (inspector) {
  $('#close').onclick = () => inspector.close()
  inspector.addEventListener('click',event=>{
    const button = event.target.closest('[data-impact]')
    if (button) showImpact(button)
  })
  $('#comparison').addEventListener('click',comparePair)
  cases.forEach(setup)
  request('/api/mode').then(value => {
    runtimeMode = value
    modeLabel(value.live)
  })
    .catch(()=>{ $('#mode').textContent='Mode unavailable' })
}
