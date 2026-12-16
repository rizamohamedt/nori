import { samples, review } from './engine.js'
import { createDecisions } from './decision.js'

const el = id => document.getElementById(id)
const money = paise => '₹' + (paise / 100).toLocaleString('en-IN', {minimumFractionDigits:paise % 100 ? 2 : 0})
const day = iso => String(Number(iso.slice(-2))) + ' Dec'
const icon = name => `<svg aria-hidden="true"><use href="#${name}"/></svg>`
const dialog = el('drawer')
const variations = {
  decoy: {
    ask:'What if AC2 belonged to the same person?',
    hint:'Test a dated record linking T4’s sender AC2 to P1.',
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
// Scripted dialogue is displayed separately and never passed into review().
const scripts = {
  decoy: {
    heading: 'Four transfers.<br><em>One sender?</em>',
    assignment: 'You’re the bank analyst. Ask the customer about the last payment, then check their story against the records.',
    opening: 'My dad sent all four payments. Why are you asking about the last one?',
    followUp: ['Who owns AC2?', 'Dad says it’s his. I can ask him for a dated account statement.'],
    prompts: [
      ['What name is on the transfers?', 'River Linden. It’s the same name on every payment. I checked twice.'],
      ['Did he use the same account?', 'He has two accounts. I couldn’t tell you which one he used on the 15th.']
    ]
  },
  conflict: {
    heading: 'One payment.<br><em>Two amounts?</em>',
    assignment: 'You’re the bank analyst. Find out what arrived on 15 December. Can you count the last payment?',
    opening: 'I only got one payment that day. Why does it show up twice?',
    followUp: ['Does your receipt show the extra paisa?', 'It rounds to whole rupees. You’ll need the bank’s original entry.'],
    prompts: [
      ['What amount did you see?', 'Forty thousand rupees. I didn’t check the paise.'],
      ['Do you have two receipts?', 'Just the one. Can you check the transaction ID on your end?']
    ]
  },
  ordinary: {
    heading: 'A gift from<br><em>Dad?</em>',
    assignment: 'You’re the bank analyst. Check which payments have a documented family link and what that link can prove.',
    opening: 'They’re all gifts from my dad. Isn’t his name on the statement enough?',
    followUp: ['Is there a gift letter?', 'No, just the transfers. He told me over the phone.'],
    prompts: [
      ['Which account did he use?', 'He told me he used the same account for all four. Can you check?'],
      ['Where did the money come from?', 'I know who sent it. I never asked how he got the money.']
    ]
  }
}
let asked, revealed, visited
const notes = new Map()
const quote = text => '“' + text + '”'
function setUpCall() {
  const story = scripts[sample]
  asked = notes.get(sample) || new Set()
  notes.set(sample, asked)
  el('headline').innerHTML = story.heading
  el('assignment').textContent = story.assignment
  el('statement').textContent = quote(story.opening)
  el('questions').innerHTML = story.prompts.map(([text], i) =>
    `<button data-prompt="${i}" aria-pressed="false">${text}${icon('arrow')}</button>`).join('')
  el('notes').textContent = asked.size ? 'Call notes (' + asked.size + ')' : 'Call notes'
  for (const b of el('questions').children) {
    if (asked.has(Number(b.dataset.prompt))) b.querySelector('use').setAttribute('href','#tick')
  }
  el('case-name').textContent = labels[sample]
  el('case-number').textContent = 'Synthetic · ' + packet.caseId
}
function ask(i) {
  asked.add(i)
  const line = el('statement')
  const story = scripts[sample]
  const pair = i === 2 ? story.followUp : story.prompts[i]
  line.textContent = quote(pair[1])
  el('assignment').textContent = i === 2 ? 'You asked “' + pair[0] + '” Check the answer against the records before deciding.' : story.assignment
  line.scrollIntoView({block:'nearest'})
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    line.animate([{opacity:.2,transform:'translateY(8px)'},{opacity:1,transform:'translateY(0)'}], {duration:280})
    el('wave').getAnimations({subtree:true}).forEach(a => { a.currentTime = 0; a.play() })
  }
  for (const b of el('questions').children) {
    const index = Number(b.dataset.prompt)
    b.setAttribute('aria-pressed', String(index === i))
    if (asked.has(index)) b.querySelector('use').setAttribute('href','#tick')
  }
  el('notes').textContent = 'Call notes (' + asked.size + ')'
}
function callNotes() {
  const story = scripts[sample]
  const lines = [...asked].map(i => {
    const [question, answer] = i === 2 ? story.followUp : story.prompts[i]
    return `<dt>You · ${question}</dt><dd>${quote(answer)}</dd>`
  }).join('')
  show('SCRIPTED CALL · ' + packet.caseId, 'Call notes',
    `<p>This scripted conversation refers to the original statement. Nori checks the bank records independently.</p>
    <dl><dt>Customer · P9</dt><dd>${quote(story.opening)}</dd>${lines}</dl>`)
}
function step(id) {
  for (const node of document.querySelectorAll('.steps button')) {
    if (node.id === id) node.setAttribute('aria-current', 'step')
    else node.removeAttribute('aria-current')
  }
}
function focusScene(target) {
  el(target).focus({preventScroll:true})
  window.scrollTo({top:0,behavior:'instant'})
}
function scene(call, focus = true) {
  if (!call) visited = true
  el('investigate').innerHTML = (visited ? 'Back to ' + selected : 'Open the ledger') + ' ' + icon('arrow')
  el('call').hidden = !call
  el('evidence').hidden = call
  step(call ? 'to-call' : 'to-ledger')
  if (focus) focusScene(call ? 'headline' : 'statement-heading')
}
function openScenario(next, push = false) {
  sample = Object.hasOwn(samples, next) ? next : 'decoy'
  el('cases').open = false
  visited = false
  selected = 'T4'
  changed = false
  revealed = false
  if (dialog.open) dialog.close()
  if (push) history.pushState(null, '', './?sample=' + sample)
  el('back-link').href = '../?sample=' + sample + '#evidence'
  document.querySelectorAll('[data-sample]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.sample === sample)))
  recalculate()
  setUpCall()
  scene(true, push)
}
function renderFile() {
  el('payments').innerHTML = ids().map(id => {
    const rows = rowsFor(id)
    const first = rows[0]
    const amounts = rows.map(r => r.rowId + ' ' + money(r.paise)).join(', ')
    return `<button data-tx="${id}" aria-pressed="${id === selected}"
      aria-label="${id}, ${day(first.date)}, ${first.displayName}, account ${first.senderId}, credit ${amounts}">
      <span>${id}</span><span>${day(first.date)}</span><span>${first.displayName}</span>
      <span>${first.senderId}</span><span>${rows.map(r=>`<span>${money(r.paise)}</span>`).join('')}</span></button>`
  }).join('')
  el('version').textContent = changed ? 'What-if' : 'Original'
  el('call-version').hidden = !changed
  el('attachments').innerHTML = packet.evidence.map(r => {
    const caption = r.type === 'relationship' ? r.personId + ' is a parent of ' + r.recipientPersonId : r.personId + ' owns ' + r.senderId
    const mark = changed && r.rowId === (sample === 'decoy' ? 'O2' : sample === 'ordinary' ? 'O1' : '')
    return `<button data-proof="${r.rowId}" class="${mark ? 'added' : ''}"><b>${r.rowId}</b><span>${caption}</span>
    <span>${Number(r.from.slice(-2))}–${day(r.to)}</span>${icon('out')}</button>`
  }).join('')
}
function recalculate() {
  packet = structuredClone(samples[sample])
  if (changed) variations[sample].edit(packet)
  result = review(packet)
  renderFile()
  el('count-label').textContent = result.partial ? 'Partial total' : 'Counted'
  el('counted').textContent = money(result.ledgerPaise)
  el('documented').textContent = money(result.familyPaise)
  el('unknown-sum').textContent = money(result.unattributedPaise)
  const variant = variations[sample]
  const delta = result.familyPaise - review(samples[sample]).familyPaise
  el('question').textContent = changed ? `What-if · ${delta > 0 ? '+' : '−'}${money(Math.abs(delta))} linked to family` : variant.ask
  el('change').textContent = changed ? variant.change + ' Family total ' + money(result.familyPaise - delta) + ' → ' + money(result.familyPaise) + '.' : variant.hint
  el('modify').textContent = changed ? 'Undo change' : variant.apply
  el('modify').setAttribute('aria-pressed', String(changed))
  assess(revealed, null, false)
  renderAction()
}
function assess(showResult, answer = null, focus = true) {
  revealed = showResult
  el('judgment').hidden = revealed
  el('analysis').hidden = !revealed
  for (const b of el('payments').children) b.setAttribute('aria-pressed', String(b.dataset.tx === selected))
  const when = day(rowsFor(selected)[0].date)
  el('transfer-name').textContent = selected + ' · ' + when + (changed ? ' · What-if' : '')
  el('challenge').textContent = 'Check ' + selected + ' against the supporting records, or select another transfer on the statement.'
  el('evidence').classList.toggle('traced', revealed)
  if (revealed) {
    const item = transfer(selected)
    const expected = !item ? 'exclude' : item.verdict === 'family' ? 'family' : 'unknown'
    const feedback = el('feedback')
    feedback.className = !answer ? '' : answer === expected ? 'agree' : 'disagree'
    const judgment = {family:'Family link documented',unknown:'Family link open',exclude:'Credit excluded'}
    feedback.textContent = !answer ? 'Nori’s assessment' : answer === expected ? 'You and Nori agree · ' + judgment[expected] :
      'Your choice · ' + judgment[answer] + ' / Nori · ' + judgment[expected]
    el('callback').hidden = selected !== 'T4' || changed
    el('callback').innerHTML = icon('phone') + ' Ask the caller “' + scripts[sample].followUp[0] + '”'
    renderTrail()
  }
  if (!focus) return
  const target = el(revealed ? 'finding' : 'choice-title')
  target.focus({preventScroll:true})
  if (matchMedia('(max-width: 820px)').matches) el(revealed ? 'analysis' : 'judgment').scrollIntoView({block:'start'})
}
function card(kind, title, value, tone = '') {
  return `<button class="node ${tone}" data-record="${kind}"><small>${title} ${icon('out')}</small><b>${value}</b></button>`
}
function renderTrail() {
  const item = transfer(selected), rows = rowsFor(selected), first = rows[0], ok = item?.verdict === 'family'
  let html, title, text
  if (!item) {
    html = card('C4','Credit C4',money(first.paise)) + icon('cross') +
      card('C5','Credit C5',money(rows[1].paise),'problem') + icon('arrow') + card('problem','Counted','Excluded')
    title = 'One payment, <em>two amounts.</em>'
    text = 'C4 and C5 describe T4. They differ by one paisa. Nori sets both aside until the bank corrects the record.'
  } else {
    const who = owner()
    html = card(first.rowId,'Account',first.senderId) + icon(ok ? 'arrow' : 'cross') +
      (ok ? card(who.rowId,'Owner',item.personId) : card('problem','Owner',who ? 'Expired' : 'Missing','problem')) +
      icon('arrow') + (ok ? card('R1','Relationship','Parent of P9') : card('relation','Family link','Unknown'))
    if (ok) {
      title = item.creditIds.length > 1 ? 'Two copies, <em>one credit.</em>' : 'Family link <em>documented.</em>'
      text = `${item.creditIds.join(' and ')} ${item.creditIds.length > 1 ? 'identify' : 'identifies'} ${first.senderId}. ${who.rowId} links it to P1 on ${day(first.date)}. R1 identifies P1 as the recipient’s parent.`
    } else if (who) {
      title = 'The proof <em>expired.</em>'
      text = `${who.rowId} ended on ${day(who.to)}, before ${selected} arrived on ${day(first.date)}. Count the ${money(item.paise)}, but leave the family link open.`
    } else {
      title = 'Same name, <em>different account.</em>'
      text = 'All four payments say River Linden. Only T4 comes from AC2. O1 covers AC1, so the ₹40,000 counts without a proven family link.'
    }
  }
  if (ok && sample === 'ordinary') text += ' A family link alone can’t prove it was a gift.'
  el('evidence').dataset.finding = !item ? 'conflict' : ok ? 'documented' : owner() ? 'expired' : 'missing'
  for (const row of el('attachments').children) {
    row.classList.toggle('matched', ok && [...item.ownerIds, ...item.relationshipIds].includes(row.dataset.proof))
  }
  el('graph').innerHTML = html
  el('trail-name').textContent = el('transfer-name').textContent
  el('finding').innerHTML = title
  el('detail').textContent = text
}
function renderAction() {
  const decision = decisions.get(revision())
  const missing = result.transfers.filter(t => t.verdict === 'missing_owner')
  const followUp = missing.length ? 'Request proof of who owned ' + missing[0].senderId + ' for ' +
    missing.map(t => t.transactionId).join(' and ') + '.' : recommendation[result.actions[0].id]
  el('status').textContent = packet.caseId + '  /  ' + (changed ? 'WHAT-IF  /  ' : '') + (decision ? 'SIMULATED DECISION' : 'PROPOSED FOLLOW-UP')
  el('action').textContent = decision ? (decision.approved ? 'Simulated receipt · Alert still open' : 'Denied · No report filed') : followUp
  const report = el('to-report')
  const outcome = decision ? (decision.approved ? 'approved' : 'denied') : 'pending'
  report.dataset.outcome = outcome
  report.setAttribute('aria-label', 'Report, ' + (changed ? 'what-if' : 'original') + ', ' + outcome)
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
  step('to-report')
  const order = Object.keys(labels)
  const next = order[(order.indexOf(sample) + 1) % order.length]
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
    (d ? `<div class="outcome"><span class="stamp ${d.approved ? 'ok' : 'issue'}">${d.approved ? 'Approved' : 'Denied'}</span><p>${d.approved ? 'Approved in this simulation. The alert stays open.' : 'You denied the proposal. No receipt was issued. The alert stays open.'}</p></div>` : '') +
    verification + basis + math() + `<p class="disclaimer">This simulation stays in your tab. No live agent, filing or payment. A family link cannot prove the source of funds.</p>` +
    (d ? `<div class="decisions"><button id="done">Back to case</button><button id="next-case" class="primary">Try ${labels[next]} ${icon('arrow')}</button></div>` :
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
  if (d) {
    el('done').onclick = () => {
      dialog.close()
      // The header can open the report before the visitor has seen the evidence.
      if (!el('call').hidden || !revealed) {
        scene(false, false)
        assess(true)
      }
    }
    el('next-case').onclick = () => openScenario(next, true)
  }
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
el('wave').innerHTML = '<i></i>'.repeat(18)
el('questions').onclick = e => {
  const b = e.target.closest('[data-prompt]')
  if (b) ask(Number(b.dataset.prompt))
}
el('notes').onclick = el('show-notes').onclick = callNotes
el('callback').onclick = () => {
  scene(true)
  ask(2)
}
el('to-call').onclick = () => scene(true)
el('investigate').onclick = el('to-ledger').onclick = () => scene(false)
el('to-report').onclick = viewDecision
el('payments').onclick = e => {
  const btn = e.target.closest('[data-tx]')
  if (!btn) return
  selected = btn.dataset.tx
  assess(false)
}
el('attachments').onclick = e => {
  const b = e.target.closest('[data-proof]')
  if (b) inspect(b.dataset.proof)
}
el('choices').onclick = e => {
  const b = e.target.closest('[data-answer]')
  if (b) assess(true, b.dataset.answer)
}
el('reveal').onclick = () => assess(true)
el('retry').onclick = () => assess(false)
el('drawer').addEventListener('close', () => step(el('call').hidden ? 'to-ledger' : 'to-call'))
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && el('cases').open) {
    el('cases').open = false
    el('cases').querySelector('summary').focus()
  }
})
document.addEventListener('click', e => {
  if (!el('cases').contains(e.target)) el('cases').open = false
})
document.addEventListener('focusin', e => {
  if (!el('cases').contains(e.target)) el('cases').open = false
})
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
  el('finding').focus({preventScroll:true})
  el('finding').scrollIntoView({block:'nearest'})
}
el('reset').onclick = () => {
  decisions.reset(sample)
  notes.delete(sample)
  openScenario(sample)
  focusScene('headline')
}
document.querySelectorAll('[data-sample]').forEach(b => b.onclick = () => {
  el('cases').open = false
  if (sample !== b.dataset.sample) openScenario(b.dataset.sample, true)
  else el('cases').querySelector('summary').focus()
})
function load() {
  const query = new URLSearchParams(location.search).getAll('sample')
  const next = query.length === 1 && Object.hasOwn(samples, query[0]) ? query[0] : 'decoy'
  if (next !== sample) openScenario(next)
}
window.addEventListener('popstate',load)
load()
el('desk').hidden = false
el('waiting').hidden = true
