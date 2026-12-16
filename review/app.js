import { samples, review } from './engine.js'
import { createDecisions } from './decision.js'

const el = id => document.getElementById(id)
const money = paise => '₹' + (paise / 100).toLocaleString('en-IN', {minimumFractionDigits:paise % 100 ? 2 : 0})
const day = iso => String(Number(iso.slice(-2))) + ' Dec'
const icon = name => `<svg aria-hidden="true"><use href="#${name}"/></svg>`
const statusIcon = ok => `<span class="seal ${ok ? 'ok' : 'issue'}">${icon(ok ? 'tick' : 'warning')}</span>`
const dialog = el('drawer')
const variations = {
  decoy: {
    ask:'What if AC2 belonged to the same person?',
    hint:'Try a dated ownership record linking AC2 to P1.',
    apply:'Add proof', change:'Added O2 · AC2 belongs to P1 from 1 to 15 Dec.',
    edit(p) { p.evidence.push({ ...p.evidence[0], rowId:'O2', senderId:'AC2' }) }
  },
  conflict: {
    ask:'What if the bank corrected the second copy?',
    hint:'Make C5 match C4, then check whether T4 counts twice.',
    apply:'Correct C5', change:'Changed C5 to ₹40,000. The two copies now agree.',
    edit(p) { p.credits[4].paise = p.credits[3].paise }
  },
  ordinary: {
    ask:'What if ownership ended on 9 December?',
    hint:'Move the end date of O1 to before the last two transfers.',
    apply:'Change date', change:'O1 now ends on 9 Dec. T3 and T4 fall outside its dates.',
    edit(p) { p.evidence[0].to = '2026-12-09' }
  }
}
const recommendation = {
  review:'Review the documented family links.',
  missing_owner:'Request dated proof of account ownership.',
  conflicting_duplicate:'Request corrected entries for T4.'
}
let sample, selected, changed, packet, result
// Each synthetic scenario and its what-if have separate, tab-only decisions.
const decisions = createDecisions()
const revision = () => sample + (changed ? '-edit' : '-base')
const labels = {decoy:'Same name', conflict:'One paisa apart', ordinary:'All linked'}
const rowsFor = id => packet.credits.filter(r => r.transactionId === id)
const transfer = id => result.transfers.find(t => t.transactionId === id)
const ids = () => [...new Set(packet.credits.map(r => r.transactionId))]
const records = () => [...packet.credits, ...packet.evidence]
const owner = () => packet.evidence.find(r => r.type === 'ownership' && r.senderId === rowsFor(selected)[0].senderId)
const pointer = row => row.type ? '/evidence/' + packet.evidence.indexOf(row) : '/credits/' + packet.credits.indexOf(row)
function openScenario(next, push = false) {
  sample = Object.hasOwn(samples, next) ? next : 'decoy'
  selected = 'T4'
  changed = false
  if (dialog.open) dialog.close()
  if (push) history.pushState(null, '', './?sample=' + sample)
  el('back-link').href = '../?sample=' + sample + '#evidence'
  document.querySelectorAll('[data-sample]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.sample === sample)))
  recalculate()
}
function recalculate() {
  packet = structuredClone(samples[sample])
  if (changed) variations[sample].edit(packet)
  result = review(packet)
  el('payments').innerHTML = ids().map(id => {
    const row = rowsFor(id)[0], item = transfer(id)
    const linked = item?.verdict === 'family'
    return `<button data-tx="${id}" aria-pressed="${id === selected}">
      ${statusIcon(linked)}
      <span class="payment-name">${id} <span>· ${day(row.date)}</span></span>
      <span class="amount">${item ? money(item.paise) : 'Excluded'}</span>
      <span class="payment-detail">${row.senderId} · ${linked ? 'Family link' : (item ? 'Owner unverified' : 'Rows disagree')}</span>
    </button>`
  }).join('')
  el('count-label').textContent = result.partial ? 'Counted · partial' : 'Counted'
  el('counted').textContent = money(result.ledgerPaise)
  el('documented').textContent = money(result.familyPaise)
  el('unknown-sum').textContent = money(result.unattributedPaise)
  el('bar').innerHTML = ids().map(id => `<span class="${!transfer(id) ? 'held' : transfer(id).verdict}"></span>`).join('')
  const variant = variations[sample]
  const delta = result.familyPaise - review(samples[sample]).familyPaise
  el('question').textContent = changed ? `What-if · ${delta > 0 ? '+' : '−'}${money(Math.abs(delta))} linked to family` : variant.ask
  el('change').textContent = changed ? variant.change + ' Family total ' + money(result.familyPaise - delta) + ' → ' + money(result.familyPaise) + '.' : variant.hint
  el('modify').textContent = changed ? 'Undo change' : variant.apply
  el('modify').setAttribute('aria-pressed', String(changed))
  renderTrail()
  renderAction()
}
function card(kind, art, title, value, note, tone = '') {
  return `<button class="node ${tone}" data-record="${kind}">
    <span class="node-title">${title} ${icon('out')}</span>
    <svg class="art" aria-hidden="true"><use href="#${art}"/></svg>
    <b>${value}</b><small>${note}</small>
  </button>`
}
function wire(state) {
  return `<div aria-hidden="true" class="wire ${state}"><i></i><span>${icon(state === 'broken' ? 'cross' : state === 'muted' ? 'arrow' : 'tick')}</span></div>`
}
function renderTrail() {
  const item = transfer(selected), rows = rowsFor(selected), first = rows[0], ok = item?.verdict === 'family'
  let html, title, text
  if (!item) {
    html = card('C4','paper','Credit C4',money(first.paise),'Transfer T4') + wire('broken') +
      card('C5','paper','Credit C5',money(rows[1].paise),'Transfer T4','problem') + wire('muted') +
      card('problem','unknown','Counted','Excluded','Partial total','dimmed')
    title = 'One transfer. Two different amounts.'
    text = 'C4 and C5 both describe T4. They disagree by one paisa, so Nori sets both aside and counts only T1–T3.'
  } else {
    const who = owner()
    html = card(first.rowId,'bank','Account',first.senderId,first.displayName) + wire(ok ? 'solid' : 'broken') +
      (ok ? card(who.rowId,'face','Owner',item.personId,'Record ' + who.rowId,'linked') :
        card('problem','unknown','Owner',who ? 'Expired' : 'Missing',who ? 'Ended 9 Dec' : 'No match','problem')) +
      wire(ok ? 'solid' : 'muted') + (ok ? card('R1','family','Family link','Parent','Of P9 · R1','linked') :
        card('relation','family','Family link','Unknown','Unverified','dimmed'))
    if (ok) {
      title = item.creditIds.length > 1 ? 'Two matching copies count once.' : 'The records support a family link.'
      text = `${item.creditIds.join(' and ')} ${item.creditIds.length > 1 ? 'identify' : 'identifies'} ${first.senderId}. ${who.rowId} links it to P1 on ${day(first.date)}. R1 identifies P1 as the recipient’s parent.`
    } else if (who) {
      title = 'The ownership record had expired.'
      text = `${who.rowId} ended on ${day(who.to)}, before ${selected} arrived on ${day(first.date)}. Its ${money(item.paise)} still counts, but the family link is unverified.`
    } else {
      title = 'Same name. Different account.'
      text = 'All four transfers list River Linden. Only T4 comes from AC2. Record O1 covers AC1, so this ₹40,000 has no documented family link.'
    }
  }
  el('graph').innerHTML = html
  el('trail-name').textContent = `${selected} · ${day(first.date)} ${first.date.slice(0,4)}`
  el('finding-icon').innerHTML = statusIcon(ok)
  el('finding').textContent = title
  el('detail').textContent = text
  document.querySelectorAll('[data-tx]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.tx === selected)))
}
function renderAction() {
  const decision = decisions.get(revision())
  el('status').textContent = packet.caseId + '  /  ' + (changed ? 'WHAT-IF  /  ' : '') + (decision ? 'SIMULATED DECISION' : 'PROPOSED FOLLOW-UP')
  el('action').textContent = decision ? (decision.approved ? 'Simulated receipt · Alert still open' : 'Denied · No report filed') : recommendation[result.actions[0].id]
  el('preview').innerHTML = (decision ? 'View decision ' : 'Review report ') + icon('arrow')
}
function show(kind, title, html) {
  el('kind').textContent = kind
  el('body').innerHTML = `<h2 id="dialog-title" tabindex="-1">${title}</h2>` + html
  if (!dialog.open) dialog.showModal()
  el('dialog-title').focus({preventScroll:true})
  dialog.scrollTop = 0
}
function rowCard(row) {
  const changedHere = changed && row.rowId === {decoy:'O2',ordinary:'O1',conflict:'C5'}[sample]
  const heading = row.type === 'relationship' ? 'Relationship' : row.type === 'ownership' ? 'Ownership' : 'Credit'
  const info = row.type === 'relationship' ? row.personId + ' is a ' + row.role + ' of ' + row.recipientPersonId : row.type === 'ownership' ?
    `${row.personId} owns ${row.senderId}` : `${row.transactionId} · ${money(row.paise)} from ${row.senderId} to ${row.recipientId}`
  return `<details class="record" open><summary>${row.rowId} · ${heading}${changedHere ? ' (what-if)' : ''} <code>${pointer(row)}</code></summary>
    <p>${info}</p><small>${row.date ? row.displayName + ' · ' + row.date : row.from + ' through ' + row.to}</small>
    <details><summary>Raw JSON</summary><pre>${JSON.stringify(row,null,2)}</pre></details></details>`
}
function inspect(key) {
  const row = records().find(r => r.rowId === key)
  const paired = row && !row.type && transfer(selected)?.creditIds.length > 1
  const matches = paired ? rowsFor(selected) : key === 'problem' ? [...rowsFor(selected), ...(!transfer(selected) ? [] : packet.evidence.filter(r => r.type === 'ownership'))]
    : key === 'relation' ? [packet.evidence.find(r => r.rowId === 'R1')]
    : row ? [row] : records()
  const why = key === 'problem' ? el('detail').textContent : key === 'relation' ?
    'R1 documents a relationship for P1, but no ownership record connects this account to P1 on ' + day(rowsFor(selected)[0].date) + '.' :
    'These are the synthetic rows used in this review. Each path points to a record in the packet.'
  show(changed ? 'WHAT-IF · SYNTHETIC ROWS' : 'SYNTHETIC PACKET',paired ? 'Credit rows C4 + C5' : row ? 'Record ' + key : 'Source evidence',
    `<p>${why}</p>${matches.map(rowCard).join('')}<a class="textlink" href="../examples/bank/${sample}.json" target="_blank" rel="noopener">Original JSON ${icon('out')}</a>`)
}
function math() {
  const items = ids().map(id => {
    const item = transfer(id)
    const path = item ? [...item.creditIds,...item.ownerIds,...item.relationshipIds] : rowsFor(id).map(r=>r.rowId)
    return `<tr><th scope="row">${id}<small>${path.join(' · ')}</small></th><td>${item ? money(item.paise) : 'Excluded'}</td><td>${!item ? '—' : money(item.verdict === 'family' ? item.paise : 0)}</td></tr>`
  }).join('')
  return `<table><thead><tr><th>Source rows</th><th>Counted</th><th>Family</th></tr></thead><tbody>${items}</tbody>
    <tfoot><tr><th>${result.partial ? 'Partial' : 'Total'}</th><td>${money(result.ledgerPaise)}</td><td>${money(result.familyPaise)}</td></tr></tfoot></table>
    <p>${money(result.unattributedPaise)} counted without a documented family link.${result.partial ? ' T4 is excluded from both totals.' : ''}</p>`
}
function calculate() {
  show('CALCULATION · ' + (changed ? 'WHAT-IF' : 'ORIGINAL'), 'Every credit accounted for',
    `<p>Only a dated owner and family record can support a family link. Nori counts each transaction at most once.</p>${math()}
    <button class="textlink" id="more-rows">Inspect all source rows ${icon('arrow')}</button>`)
  el('more-rows').onclick = () => inspect('all')
}
function viewDecision() {
  const key = revision(), d = decisions.get(key)
  const proposal = decisions.preview(key, packet, result)
  const action = result.actions[0]
  const situation = labels[sample] + (changed ? ' · What-if' : ' · Original')
  const title = d ? (d.approved ? 'Simulated receipt' : 'No report filed') : 'Review the report'
  const reportStatus = action.id === 'review' ? 'Documented' : 'Unresolved'
  // The reviewer cites the whole case by JSON pointer when no specific row needs a follow-up.
  const rowIds = action.sources.filter(source => source !== '/caseId')
  const references = rowIds.length ? packet.caseId + ' · ' + rowIds.join(' + ') : packet.caseId
  const earlier = changed && decisions.get(sample + '-base')
  const prior = earlier ? `<p class="prior">Original proposal ${earlier.proposal.id} was ${earlier.approved ? 'approved' : 'denied'}. This change has its own decision.</p>` : ''
  const basis = `<div class="proposal"><span class="mono">${reportStatus} · <span class="citations">${references}</span></span><p>${action.text}</p>
    <small>Proposal <code id="proposal-id">${proposal.id}</code></small></div>${prior}`
  const verification = d?.approved ? `<div class="proof">
    <span>Receipt <code id="receipt-id">${d.receipt.id}</code> · for <code id="for-id">${d.receipt.proposalId}</code></span>
    <button class="textlink" id="verify">Verify receipt ${icon('arrow')}</button>
    <span id="matched" role="status"></span></div>` : ''
  show('SIMULATION · ' + situation, title,
    (d ? `<div class="outcome">${statusIcon(d.approved)}<p>${d.approved ? 'Approved in this simulation. The alert stays open.' : 'You denied the proposal. No receipt was issued. The alert stays open.'}</p></div>` : '') +
    verification + basis + math() + `<p class="disclaimer">This simulation stays in your tab. No live agent, filing or payment. A family link cannot prove the source of funds.</p>` +
    (d ? `<button class="primary full" id="done">Back to case ${icon('arrow')}</button>` :
      `<div class="decisions"><button id="deny">Deny</button><button class="primary" id="approve">${icon('tick')} Approve once</button></div>`))
  if (d?.approved) el('verify').onclick = () => {
    const matches = key === revision() && el('proposal-id').textContent === proposal.id &&
      decisions.verify(key, packet, result, { id: el('receipt-id').textContent, proposalId: el('for-id').textContent })
    el('matched').textContent = matches
      ? 'Match. The receipt points to this proposal. Rechecking the rows reproduced the report approved in this tab.'
      : 'Mismatch. Check the receipt, proposal and evidence against the approved copy.'
    el('matched').className = matches ? 'pass' : 'mismatch'
    el('verify').textContent = 'Check again'
  }
  if (d) el('done').onclick = () => dialog.close()
  else {
    const decide = approved => {
      if (!dialog.open || key !== revision() || decisions.get(key)) return
      if (el('proposal-id').textContent !== proposal.id || !decisions.decide(proposal, approved, key, packet, result)) {
        show('SIMULATION', 'Review again', '<p>The preview changed. Close it and reopen the report before deciding.</p>')
        return
      }
      renderAction()
      viewDecision()
    }
    el('approve').onclick = () => decide(true)
    el('deny').onclick = () => decide(false)
  }
}
el('payments').onclick = e => {
  const btn = e.target.closest('[data-tx]')
  if (!btn) return
  selected = btn.dataset.tx
  renderTrail()
}
el('graph').onclick = e => {
  const b = e.target.closest('[data-record]')
  if (b) inspect(b.dataset.record)
}
el('close').onclick = () => dialog.close()
dialog.onclick = e => {
  const box = dialog.getBoundingClientRect()
  if (e.target === dialog && (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)) dialog.close()
}
el('preview').onclick = viewDecision
el('source-list').onclick = () => inspect('all')
el('math').onclick = calculate
el('modify').onclick = () => {
  changed = !changed
  selected = 'T4'
  recalculate()
}
el('reset').onclick = () => {
  decisions.reset(sample)
  openScenario(sample)
}
document.querySelectorAll('[data-sample]').forEach(b => b.onclick = () => {
  if (sample !== b.dataset.sample) openScenario(b.dataset.sample, true)
})
function load() {
  const query = new URLSearchParams(location.search).getAll('sample')
  openScenario(query.length === 1 ? query[0] : 'decoy')
}
window.addEventListener('popstate',load)
load()
el('desk').hidden = false
el('waiting').hidden = true
