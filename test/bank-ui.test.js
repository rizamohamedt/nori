import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {parsePacket} from '../src/bank/parse.ts'
import {review} from '../src/bank/engine.ts'
import {createHash} from 'node:crypto'
import {analyze} from '../src/bank/analysis.ts'
import {sensitivity} from '../src/bank/sensitivity.ts'
import {bankTools} from '../src/bank/tools.ts'
import {
  matchingScope, revisionDetails, lines, lineSummary, consistentUpdate, samePacket, mergeStatus, previewExpired, controls, analysisMenu, scopePanel,
  dayPanel, senderPanel, requestsPanel, coveragePanel, submitDraft, setDraft,
  fileMatches, transferSelection, impactDetail, validationPanel, initialSamples, checkCorrection, correctionDetails
} from '../public/bank/app.js'

function sample(name = 'ordinary') {
  const url = new URL('../examples/bank/'+name+'.json',import.meta.url)
  return parsePacket(readFileSync(url,'utf8'))
}

function changes(a,b) {
  const [left,right] = [a,b].map(packet => lines({ packet, report:review(packet) }))
  return [...new Set([...left.keys(), ...right.keys()])].filter(id => left.get(id)?.sig !== right.get(id)?.sig)
}

test('bank links select a named example for case A and keep the ordinary comparison in case B', () => {
  for (const selected of ['decoy', 'conflict', 'X01']) {
    assert.deepEqual(initialSamples('?sample='+selected), [selected, 'ordinary'])
  }
  for (const search of [undefined, '', '?sample=ordinary', '?sample=unknown', '?other=conflict',
    '?sample=https://example.invalid/packet.json', '?handle=demo']) {
    assert.deepEqual(initialSamples(search), ['ordinary', 'decoy'])
  }
})

test('the desk highlights changed source fields even if attribution and amount are constant', () => {
  const original = sample()
  const edited = sample()
  edited.evidence.push({type:'assertion', rowId:'A1', transactionId:'T4', claim:'support',
    from:edited.from, to:edited.to})
  assert.deepEqual(changes(original,edited), ['T4'])
  const changed = structuredClone(edited)
  changed.evidence.at(-1).claim = 'refund'
  assert.deepEqual(changes(edited,changed), ['T4'])
  const renamed = sample()
  renamed.credits[0].rowId = 'C0'
  assert.deepEqual(changes(original,renamed), ['T1'])
})

test('bank comparison ignores record ordering and tracks removal and flag changes', () => {
  const original = sample()
  const reordered = sample()
  reordered.credits.reverse()
  reordered.evidence.reverse()
  reordered.flaggedIds.reverse()
  reordered.credits[1] = Object.fromEntries(Object.entries(reordered.credits[1]).reverse())
  assert.deepEqual(changes(original,reordered), [])
  reordered.flaggedIds.shift()
  assert.deepEqual(changes(original,reordered), ['T4'])
  reordered.credits.shift()
  assert.deepEqual(changes(original,reordered), ['T4'])
})

test('comparison distinguishes withheld, missing and absent IDs without fabricating amounts', () => {
  const row = packet => lines({packet,report:review(packet)}).get('T4')
  const absent = sample()
  absent.credits.pop()
  assert.equal(lineSummary(row(absent)), 'Absent · Flagged')
  absent.flaggedIds.pop()
  assert.equal(lineSummary(row(absent)), 'No record')
  assert.equal(lineSummary(row(sample('conflict'))), 'Withheld · Flagged')
  assert.equal(lineSummary(row(sample('decoy'))), 'Owner missing · ₹40,000.00 · Flagged')
})

test('receipt refresh requires the same case, proposal and decision', () => {
  const preview = {proposalId:'P1', digest:'input', reportDigest:'report', status:'unresolved'}
  const pending = {handle:'case',digest:preview.digest,preview,receipt:{applied:false,status:'pending'},live:true}
  const filed = {...pending,receipt:{...preview,applied:true,reportId:'R',receiptId:'F'}}
  assert.equal(consistentUpdate({...pending,preview:null},pending),true)
  assert.equal(consistentUpdate(pending,filed),true)
  for (const patch of [{handle:'other'},{digest:'wrong'},{live:false},{preview:null},
    {preview:{...preview,proposalId:'P2'}},{receipt:{...filed.receipt,reportDigest:'wrong'}}]) {
    assert.equal(consistentUpdate(pending,{...filed,...patch}),false)
  }
  assert.equal(consistentUpdate(filed,pending),false)
  assert.equal(consistentUpdate({...pending,receipt:{applied:false,status:'denied'}},filed),false)
  assert.equal(consistentUpdate(filed,{...filed,receipt:{...filed.receipt,receiptId:'other'}}),false)
})

test('the bank desk blocks approval at the expiry boundary and keeps completed receipts readable', () => {
  const snapshot = {preview:{expiresAt:'2026-12-01T14:00:00Z'},receipt:{status:'pending'}}
  const end = Date.parse(snapshot.preview.expiresAt)
  assert.equal(previewExpired(snapshot,end-1),false)
  assert.equal(previewExpired(snapshot,end),true)
  assert.equal(previewExpired({...snapshot,preview:{}},end),true)
  assert.equal(previewExpired({...snapshot,receipt:{status:'denied'}},end),false)
  assert.equal(previewExpired({...snapshot,receipt:{status:'documented'}},end),false)
})

test('export is offered only on confirmed mock filings and includes the report digest', () => {
  const view = receipt => controls({data:{handle:'case',receipt}}).value
  for (const status of ['pending','denied']) assert.doesNotMatch(view({applied:false,status}),/filing\.json/)
  const applied = view({applied:true,status:'unresolved',reportDigest:'report-hash'})
  assert.match(applied,/href="\/api\/bank\/case\/filing.json" download/)
  assert.match(applied,/report-hash/)
})

test('desk keeps register history separate per snapshot and labels imported timestamps', () => {
  const history = [
    {event:'imported',at:'2026-12-01T14:00:00Z',sequence:1,hash:'h1',previousHash:null},
    {event:'denied',at:'2026-12-01T14:05:00Z',sequence:2,hash:'h2',previousHash:'h1'}
  ]
  const show = history => controls({data:{receipt:{applied:false,status:'denied'},history}}).value
  assert.doesNotMatch(show(undefined),/Register history/)
  const markup = show(history)
  assert.match(markup,/Earlier snapshot imported[\s\S]+Filing denied/)
  assert.match(markup,/Previous <code>h1<\/code>/)
  assert.doesNotMatch(markup,/data-act="approve"/)
})

test('run costs distinguish zero wait from unavailable telemetry', () => {
  const show = progress => controls({data:{receipt:{applied:false,status:'pending'},progress}}).value
  const active = show({status:'running',toolCalls:2,reviewSeconds:null})
  assert.match(active,/Tool calls/)
  assert.doesNotMatch(active,/Approval wait|Model calls|Processing/)
  const done = show({status:'done',processingSeconds:12,reviewSeconds:0,modelCalls:4})
  assert.match(done,/Processing<\/dt><dd>12s/)
  assert.match(done,/Approval wait<\/dt><dd>0s/)
  assert.match(show({status:'unavailable'}),/Do not resubmit/)
})

test('expected TrueForge calls stay distinct from reported tool counts and the register', () => {
  const pending = {applied:false,status:'pending'}
  const offline = controls({data:{live:false,receipt:pending}}).value
  assert.match(offline,/Local rehearsal/)
  assert.doesNotMatch(offline,/TrueForge trace|Open TrueForge session/)
  const live = controls({data:{live:true,receipt:pending,progress:{status:'running',toolCalls:5}}}).value
  assert.match(live,/Expected TrueForge sequence/)
  assert.deepEqual([...live.matchAll(/<code>(\w+)<\/code>/g)].map(m=>m[1]),bankTools().map(t=>t.name))
  assert.match(live,/TrueForge trace · Unverified/)
  assert.doesNotMatch(live,/data-act="(approve|deny)"|Receipt confirmed|No report filed/)
})

test('native votes alone never confirm a filing or denial while the register is pending', () => {
  const data = {live:true,receipt:{applied:false,status:'pending'}}
  for (const decision of ['deny','allow']) {
    const view = controls({data:{...data,progress:{decision,status:'running'}}}).value
    assert.match(view,decision==='deny'?/Denial recorded in TrueForge/:/Approval recorded in TrueForge/)
    assert.match(view,/Register outcome unconfirmed/)
    assert.doesNotMatch(view,/No report filed|Receipt confirmed|filing\.json|Choose Approve/)
  }
  for (const patch of [{uncertain:true},{progress:{status:'unavailable'}},
    {progress:{status:'done',verification:'Native decision unconfirmed'}}]) {
    assert.doesNotMatch(controls({data:{...data,...patch}}).value,/Choose Approve|choosing Approve/)
  }
})

test('an applied receipt and a final denial remain distinct from the session trace', () => {
  const preview = {proposalId:'P1',digest:'input',reportDigest:'report',status:'unresolved'}
  const data = {live:true,digest:'input',preview,receipt:{applied:false,status:'pending'}}
  const filed = mergeStatus(data,{...data,receipt:{...preview,applied:true,reportId:'R',receiptId:'F'},
    progress:{decision:'allow',status:'done',verification:'Receipt readback unconfirmed'}})
  const markup = controls({data:filed}).value
  assert.match(markup,/Receipt confirmed/)
  assert.match(markup,/Report status · unresolved/)
  assert.match(markup,/TrueForge trace · Receipt readback unconfirmed/)
  assert.match(markup,/receiptId<\/dt><dd>F/)
  const denied = mergeStatus(data,{...data,receipt:{applied:false,status:'denied'},
    progress:{decision:'deny',status:'done',verification:'Native denial, no filing'}})
  const view = controls({data:denied}).value
  assert.match(view,/No report filed/)
  assert.match(view,/Proposal ID · <code>P1<\/code>/)
  assert.match(view,/TrueForge trace · Native denial, no filing/)
  assert.doesNotMatch(view,/filing\.json|data-act="(approve|deny)"|Receipt confirmed/)
})

function snapshot(packet) {
  const report = review(packet)
  return {packet, report, analysis:analyze(packet,report)}
}

test('flag scope separates records outside the alert, conflicting rows and absent IDs', () => {
  assert.equal(analysisMenu({}), '')
  const packet = sample('conflict')
  packet.flaggedIds.shift()
  packet.flaggedIds.push('T5')
  const data = snapshot(packet)
  const scope = scopePanel(data).value
  assert.match(analysisMenu(data).value,/data-panel="scope"/)
  assert.match(scope,/5 credit rows accounted for/)
  assert.match(scope,/2 withheld for conflict/)
  assert.match(scope,/Unflagged · ₹40,000.00/)
  assert.match(scope,/T4 · withheld/)
  assert.match(scope,/T5 · missing/)
  assert.match(scope,/data-source="\/flaggedIds\/3"/)
})

test('daily chart labels exact paise and never invents activity for absent dates', () => {
  const packet = sample('decoy')
  packet.credits[3].paise = 1
  const view = dayPanel(snapshot(packet)).value
  assert.match(view,/Running sum ₹1,20,000.01/)
  assert.match(view,/Flagged · ₹0.01/)
  assert.doesNotMatch(view,/2026-12-02/)
  packet.credits = []
  assert.match(dayPanel(snapshot(packet)).value,/No dates with counted credits/)
})

test('the sender view separates display name collisions and escapes customer text', () => {
  const packet = sample('decoy')
  for (const c of packet.credits) c.displayName = '<b>same</b>'
  const markup = senderPanel(snapshot(packet)).value
  assert.match(markup,/Shared display name/)
  assert.match(markup,/&lt;b&gt;same&lt;\/b&gt;/)
  assert.doesNotMatch(markup,/<b>same<\/b>/)
  assert.match(markup,/AC1 · ₹1,20,000.00[\s\S]*?75.00%/)
  assert.match(markup,/AC2 · ₹40,000.00[\s\S]*?25.00%/)
  assert.match(markup,/one or more dates · None/)
})

test('dated owner drilldown omits disputed bookings from both owner amounts', () => {
  const packet = sample()
  packet.evidence[0].to = '2026-12-10'
  packet.evidence.push({...packet.evidence[0], rowId:'O2', personId:'P2', from:'2026-12-10', to:'2026-12-15'})
  const [gaps,owners] = senderPanel(snapshot(packet)).value.split('<h3>All counted senders</h3>')
  assert.match(gaps,/Ownership conflict · ₹40,000\.00[\s\S]*2026-12-10[\s\S]*data-source="O1"[\s\S]*data-source="O2"/)
  assert.match(owners,/P1 · ₹80,000\.00/)
  assert.match(owners,/P2 · ₹40,000\.00/)
  assert.doesNotMatch(owners,/2026-12-10/)
})

test('analyst checklist preserves issue priority and cites missing flags without pricing them', () => {
  const packet = sample('decoy')
  packet.flaggedIds.push('T5')
  const markup = requestsPanel(snapshot(packet)).value
  assert.match(markup,/absent flagged IDs[\s\S]*?\/flaggedIds\/4[\s\S]*?AC2 · ₹40,000.00/)
  assert.match(markup,/Owner missing · 2026-12-15/)
  assert.equal(markup.match(/₹/g).length,1)
  assert.doesNotMatch(markup,/data-act=|href=/)
})

test('unused evidence cites candidate dates and recipient scope without inventing a link', () => {
  const packet = sample()
  packet.evidence.push({...packet.evidence[0],rowId:'O2',from:'2026-12-02',to:'2026-12-03'})
  packet.evidence.push({...packet.evidence[1],rowId:'R2',recipientPersonId:'Different'})
  const markup = coveragePanel(snapshot(packet)).value
  assert.match(markup,/O2 · Evidence misses all candidate dates/)
  assert.match(markup,/Candidate dates · 2026-12-01, 2026-12-05/)
  assert.match(markup,/R2 · Relationship points to a different recipient/)
  assert.match(markup,/data-source="\/recipientPersonId"/)
})

test('unchanged submission retries retain an opaque key until acceptance or replacement', async t => {
  const keys = []
  t.mock.method(globalThis,'fetch',async (path,options)=>{
    assert.equal(path,'/api/bank')
    keys.push(options.headers['Idempotency-Key'])
    if (keys.length !== 2) throw new Error('No acknowledgement')
    return Response.json({handle:'accepted',digest:createHash('sha256').update(options.body).digest('hex')})
  })
  const panel = {}
  setDraft(panel,'{}','draft')
  await assert.rejects(submitDraft(panel),/No acknowledgement/)
  assert.equal((await submitDraft(panel)).handle,'accepted')
  assert.equal(keys[0],keys[1])
  assert.match(keys[0],/^[A-Za-z0-9_-]{16,96}$/)
  await assert.rejects(submitDraft(panel))
  assert.notEqual(keys[2],keys[1])
  setDraft(panel,'{}','replacement')
  await assert.rejects(submitDraft(panel))
  assert.notEqual(keys[3],keys[2])
})

test('validation failures prompt an edit while a lost server response permits keyed recovery', async t => {
  let status = 400
  let signal
  t.mock.method(globalThis,'fetch',async (path,options)=>{
    signal = options.signal
    return Response.json({error:'Request failed'},{status})
  })
  const panel = {}
  setDraft(panel,'{}','draft')
  await assert.rejects(submitDraft(panel),/Request failed/)
  assert.equal(panel.requestKey,null)
  assert.ok(signal instanceof AbortSignal)
  status = 503
  await assert.rejects(submitDraft(panel),/Request failed/)
  assert.ok(panel.requestKey)
})

test('file check compares exact export bytes locally and rejects oversized selections before reading', async () => {
  const body = '{"currency":"INR","amount":42}'
  const digest = createHash('sha256').update(body).digest('hex')
  const file = value => new File([value],'synthetic.json')
  assert.equal(await fileMatches(file(body),digest),true)
  assert.equal(await fileMatches(file(body+'\n'),digest),false)
  await assert.rejects(fileMatches({size:2*1024*1024+1},digest),/up to 2 MiB/)
  const view = receipt => controls({data:{handle:'review',receipt,exportDigest:digest}}).value
  assert.match(view({applied:true}),/Check saved report/)
  assert.ok(view({applied:true}).includes(digest))
  assert.doesNotMatch(view({applied:false}),/Check saved report/)
})

test('ledger filters intersect evidence status and ID while preserving report totals and trace indexes', () => {
  const packet = sample('decoy')
  packet.flaggedIds.shift()
  const report = review(packet)
  const original = structuredClone(report)
  const select = fields => transferSelection(report,fields)
  assert.equal(select({}).paise,16000000)
  assert.deepEqual(select({filter:'remainder'}),{indexes:new Set([3]),paise:4000000})
  assert.equal(select({flagOnly:true,query:'O1'}).paise,8000000)
  assert.equal(select({query:'O1',filter:'missing_owner'}).paise,0)
  assert.equal(select({query:'o1'}).indexes.size,0)
  assert.equal(select({query:' 2026-12-15 '}).paise,4000000)
  assert.deepEqual(report,original)
})

test('intake verifies submitted UTF-8 bytes and identifies server-recovered cases', async t => {
  const source = '{"note":"₹"}\r\n'
  let digest = createHash('sha256').update(source.trim()).digest('hex')
  t.mock.method(globalThis,'fetch',async ()=>Response.json({digest,receipt:{applied:false}},{
    headers:{'idempotency-replayed':'true'}
  }))
  const panel = {draft:source}
  await assert.rejects(submitDraft(panel),/digest mismatch/)
  assert.ok(panel.requestKey)
  digest = createHash('sha256').update(source).digest('hex')
  const data = await submitDraft(panel)
  assert.equal(data.replayed,true)
  assert.match(controls({data}).value,/Recovered the existing case/)
})

test('single-row simulation warns on dropped conflicts and refuses a different snapshot', () => {
  const data = {handle:'packet',digest:'digest',report:{ledgerPaise:4000000,familyPaise:0,partial:false}}
  const before = structuredClone(data)
  const effect = {...data.report, handle:data.handle, digest:data.digest, rows:[{
    rowId:'O2',effect:'verdict_change',supportCount:1,deltaFamilyPaise:4000000,
    conflictsRemoved:['T4'],affected:[{transactionId:'T4',from:'owner_conflict',to:'family',paise:4000000,creditIds:['C4']}]
  }]}
  const markup = impactDetail(data,effect,'O2').value
  assert.match(markup,/would hide a conflict on T4/)
  assert.match(markup,/Ownership conflict → Family link/)
  assert.match(markup,/₹0.00 → ₹40,000.00/)
  assert.match(markup,/\[C4\]/)
  assert.doesNotMatch(markup,/<button/)
  for (const diff of [{handle:'other'},{digest:'other'},{digest:null},{handle:null},{familyPaise:1},{partial:true},{rows:[]}]) {
    assert.throws(()=>impactDetail(data,{...effect,...diff},'O2'),/mismatch/)
  }
  assert.deepEqual(data,before)
})

test('the same evidence ID in paired packets cannot exchange single-row simulations', () => {
  const [a,b] = ['ordinary','decoy'].map((name,i)=>({
    ...snapshot(sample(name)), handle:'case'+i, digest:'digest'+i
  }))
  const replay = {handle:a.handle,digest:a.digest,...sensitivity(a.packet,a.report)}
  assert.match(impactDetail(a,replay,'O1').value,/₹1,60,000.00 → ₹0.00/)
  assert.throws(()=>impactDetail(b,replay,'O1'),/mismatch/)
})

test('net zero does not mask opposing attribution changes across two booking dates', () => {
  const packet = sample()
  packet.credits = [packet.credits[0],packet.credits[3]]
  packet.flaggedIds = ['T1','T4']
  packet.evidence.push(
    {...packet.evidence[0],rowId:'O2',personId:'P2',from:'2026-12-15'},
    {...packet.evidence[1],rowId:'R2',personId:'P2',from:'2026-12-15'}
  )
  const data = {...snapshot(packet),handle:'current',digest:'input'}
  const replay = {handle:'current',digest:'input',...sensitivity(packet,data.report)}
  const markup = impactDetail(data,replay,'O1').value
  assert.match(markup,/Newly linked · ₹40,000.00. No longer linked · ₹40,000.00/)
  assert.match(markup,/hide a conflict on T4/)
  assert.match(markup,/Family link → Owner missing/)
})

test('draft validation exposes safe field locations and is cleared on a new draft', () => {
  const c = { preflight: { valid: false, error: {
    code: 'invalid_paise', line: 23, column: 4, pointers: ['/credits/1/paise'],
  } } }
  const markup = validationPanel(c.preflight).value
  assert.match(markup, /invalid paise/)
  assert.match(markup, /line 23 column 4/)
  assert.match(markup, /credits\/1\/paise/)
  assert.doesNotMatch(validationPanel({valid:true,warnings:[{code:'<b>',pointers:['<details>']}]}).value, /<b><b>|<code><details>/)
  setDraft(c, '{}', 'replacement')
  assert.equal(c.preflight, null)
})

test('revision breakdown splits net change and never equates unmatched alert scopes', async () => {
  const {compareRevisions} = await import('../src/bank/delta.ts')
  const a = sample()
  assert.ok(matchingScope(a,sample('decoy')))
  for (const key of ['caseId','from','to','recipientPersonId','recipientId']) {
    assert.ok(!matchingScope(a,{...a,[key]:'OTHER'}))
  }
  const output = revisionDetails(compareRevisions(a,sample('decoy'))).value
  assert.match(output,/40,000/)
  assert.match(output,/missing owner/)
  assert.match(revisionDetails(compareRevisions(a,sample('conflict'))).value,/partial/)
})

test('a compact refresh preserves the loaded evidence and clears obsolete session details', () => {
  const packet = sample()
  const report = review(packet)
  const pending = {applied:false,status:'pending'}
  const current = {packet,report,analysis:analyze(packet,report),live:true,digest:'A',handle:'H',
    instruction:'Read',serverName:'local',replayed:true,agentUrl:'local',progress:{status:'running'},
    preview:null,receipt:pending}
  const status = {live:true,digest:'A',handle:'H',receipt:pending,preview:null,history:[],
    exportDigest:null,uncertain:true,agentUrl:null}
  const next = mergeStatus(current,{...status,packet:{},report:{},analysis:{}})
  for (const key of ['packet','report','analysis','serverName','instruction','replayed']) {
    assert.equal(next[key],current[key])
  }
  assert.equal(next.progress,undefined)
  assert.equal(next.agentUrl,null)
  assert.equal(next.uncertain,true)
  assert.equal(current.progress.status,'running')
  for (const patch of [{handle:'other'}, {digest:'B'}, {live:false}, {receipt:null},
    {receipt:{applied:true}}, {preview:{digest:'B'}}]) {
    assert.throws(()=>mergeStatus(current,{...status,...patch}),/mismatch/)
  }
})

test('compact status can introduce a verified preview but cannot replace its proposal', () => {
  const base = {live:true,digest:'A',handle:'H',receipt:{applied:false,status:'pending'},preview:null}
  const preview = {proposalId:'P1',reportDigest:'R',digest:'A',status:'documented',action:{id:'review'}}
  const ready = mergeStatus(base,{...base,preview,progress:{status:'paused'}})
  assert.equal(ready.preview.action.id,'review')
  assert.match(controls({data:ready}).value,/Proposed status/)
  assert.throws(()=>mergeStatus(ready,{...ready,preview:{...preview,proposalId:'P2'}}),/mismatch/)
  assert.throws(()=>mergeStatus(ready,base),/mismatch/)
})

test('a comparison survives receipt updates only for the original ordered inputs', () => {
  const a = {handle:'A',digest:'source',live:true}
  assert.ok(samePacket(a,{...a,progress:{status:'paused'}}))
  for (const other of [null,{...a,handle:'B'},{...a,digest:'different'},{...a,live:false}]) {
    assert.equal(samePacket(a,other),false)
  }
})

test('corrections bind both packets and never present the old decision as transferable', async t => {
  const source = JSON.stringify(sample())
  const original = {handle:'old',digest:'before',receipt:{status:'denied',applied:false},preview:{proposalId:'first'}}
  const digests = {before:'before',after:createHash('sha256').update(source).digest('hex')}
  const result = {inputDigest:digests,changed:true,affected:['T4'],
    before:{ledgerPaise:16000000,familyPaise:12000000,unattributedPaise:4000000},
    after:{ledgerPaise:16000000,familyPaise:16000000,unattributedPaise:0},
    change:{ledgerPaise:0,familyPaise:4000000,unattributedPaise:-4000000},
    prior:{text:'Check account',sources:['C4']},next:{text:'Review',sources:['/caseId']}}
  const fetcher = t.mock.method(globalThis,'fetch',async (url,opts)=>{
    assert.equal(url,'/api/bank/old/revision')
    assert.equal(opts.body,source)
    return Response.json(result)
  })
  assert.match(controls({data:original}).value,/Compare corrected evidence/)
  const pending = {...original,receipt:{status:'pending',applied:false}}
  assert.doesNotMatch(controls({data:pending}).value,/Compare corrected evidence/)
  await assert.rejects(checkCorrection(pending,source),/denial/)
  assert.equal(fetcher.mock.callCount(),0)
  const checked = await checkCorrection(original,source)
  const content = correctionDetails(checked).value
  assert.match(content,/₹1,20,000.00 → ₹1,60,000.00/)
  assert.match(content,/fresh decision/)
  assert.match(content,/C4/)
  assert.match(content,/T4/)
  assert.match(correctionDetails({changed:false}).value,/original denial stands/)
  for (const key of ['before','after']) {
    result.inputDigest = {...digests,[key]:'mismatch'}
    await assert.rejects(checkCorrection(original,source),/Input changed/)
  }
})

test('refresh binds the first proposed action to the original findings and their citations', () => {
  const packet = sample('conflict')
  const report = review(packet)
  const base = {handle:'case', live:true, packet, report, digest:'packet',
    preview:null, receipt:{applied:false,status:'pending'}}
  const preview = {proposalId:'proposal',digest:'packet',reportDigest:'report',
    status:'unresolved',action:structuredClone(report.actions[0])}
  const pending = {...base,preview}
  const denied = {...pending,receipt:{applied:false,status:'denied'}}
  assert.equal(mergeStatus(base, pending).preview, preview)
  assert.equal(mergeStatus(pending, denied).receipt.status,'denied')
  for (const before of [base,pending]) {
    for (const change of [{id:'review'},{text:'Changed follow-up'},{sources:['C1']},{sources:['C4','C4']}]) {
      const next = {...pending,preview:{...preview,action:{...preview.action,...change}}}
      assert.throws(()=>mergeStatus(before,next), /mismatch/)
    }
    for (const next of [{...denied,exportDigest:'export'}, {...denied,receipt:{...denied.receipt,reportId:'id'}},
      {...pending,preview:{...preview,digest:undefined}}, {...pending,receipt:{status:'denied'}},
      {...pending,preview:{...preview,status:'documented'}}]) {
      assert.throws(()=>mergeStatus(before,next),/mismatch/)
    }
  }
})
