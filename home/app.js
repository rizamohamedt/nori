// All answers here describe the bundled synthetic examples. Only the desk can start a case.
const get = selector => document.querySelector(selector)
const all = selector => [...document.querySelectorAll(selector)]
const reduced = matchMedia('(prefers-reduced-motion: reduce)')
const mobile = matchMedia('(max-width: 1050px)')
const mast = get('.mast')
const toggle = get('#toggle')
const menus = all('#links details')

function closeMenus(except) {
  menus.forEach(menu => { if (menu !== except) menu.open = false })
  if (!except) {
    get('#links').classList.remove('show')
    toggle.setAttribute('aria-expanded', 'false')
  }
}
toggle.onclick = event => {
  if (toggle.getAttribute('aria-expanded') === 'true') closeMenus()
  else {
    get('#links').classList.add('show')
    toggle.setAttribute('aria-expanded', 'true')
    if (event.detail === 0) menus[0].querySelector('summary').focus()
  }
}
for (const menu of menus) {
  const summary = menu.querySelector('summary')
  menu.onpointerenter = e => {
    if (!mobile.matches && e.pointerType === 'mouse') {
      closeMenus(menu)
      menu.open = true
    }
  }
  menu.onpointerleave = e => {
    if (!mobile.matches && e.pointerType === 'mouse' && !menu.matches(':focus-within')) menu.open = false
  }
  summary.onclick = e => {
    closeMenus(menu)
    if (!mobile.matches && e.detail && menu.open && matchMedia('(hover:hover)').matches) e.preventDefault()
  }
}
document.addEventListener('click', e => {
  if (!mast.contains(e.target) || e.target.closest('a')) closeMenus()
})
document.addEventListener('focusin', e => {
  if (!mast.contains(e.target)) closeMenus()
  else if (e.target.closest('details') === null && !mobile.matches) closeMenus()
})
document.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return
  const open = menus.find(menu => menu.open)
  if (mobile.matches && get('#links').classList.contains('show')) toggle.focus()
  else if (open) open.querySelector('summary').focus()
  closeMenus()
})
mobile.onchange = () => closeMenus()
function revealWallet() {
  if (location.hash === '#wallet') get('#wallet').open = true
}
window.addEventListener('hashchange', revealWallet)
revealWallet()

const phases = [[get('#vision'), 'red'], [get('#cases'), 'dark'], [get('.bottom'), 'red']]
function matchHeader() {
  const phase = phases.find(([element]) => {
    const box = element.getBoundingClientRect()
    return box.top <= 32 && box.bottom > 32
  })
  if (phase) mast.dataset.tone = phase[1]
  else if (mast.dataset.tone) delete mast.dataset.tone
}
window.addEventListener('scroll', matchHeader, { passive:true })
window.addEventListener('resize', matchHeader)
matchHeader()

const packets = {
  ordinary: {
    title:'Parent relationship documented', credit:'C4', sender:'AC1', owner:'P1 · O1', relation:'Parent · R1',
    gross:'₹1,60,000', family:'₹1,60,000', color:'yellow', finding:'Parent link documented'
  },
  decoy: {
    title:'No owner on record for AC2', credit:'C4', sender:'AC2', owner:'Missing', relation:'Unverified',
    gross:'₹1,60,000', family:'₹1,20,000', color:'red', finding:'Owner missing'
  },
  conflict: {
    title:'T4 excluded because C4 and C5 differ by one paisa', credit:'C4 + C5', sender:'AC1', owner:'—', relation:'—',
    gross:'₹1,20,000 partial', family:'₹1,20,000', color:'green', finding:'Two amounts for T4'
  }
}
const options = all('[data-packet]')
const picker = get('.picker select')
const entryPoints = all('[data-demo]')
function displaySample(sample) {
  const option = options.find(item => item.dataset.packet === sample) || options[0]
  const name = option.dataset.packet
  picker.value = name
  const packet = packets[name]
  for (const peer of options) peer.setAttribute('aria-pressed', String(peer === option))
  get('.board').className = 'board ' + packet.color
  get('#finding').textContent = packet.title
  for (const field of ['credit','sender','owner','relation','gross','family']) {
    get('#' + field).textContent = packet[field]
  }
  get('#slip-amount').textContent = name === 'conflict' ? 'Excluded' : '₹40,000'
  get('#slip-route').textContent = packet.sender + ' → AC9'
  get('#slip-finding').textContent = packet.finding
  for (const link of entryPoints) link.href = './review/?sample=' + name
  get('#packet').href = './examples/bank/' + name + '.json'
  return name
}

const stories = [
  ['decoy','The name on C4 matches the other credits, but its sender is AC2. Record O1 only identifies the owner of AC1. The full ₹1,60,000 stays in the ledger, with ₹1,20,000 linked to family.'],
  ['ordinary','Credit C4 shows ₹40,000 from AC1 on 15 December. Ownership row O1 links AC1 to P1. Relationship row R1 identifies P1 as a parent of the recipient on that date.'],
  ['conflict','Rows C4 and C5 both name AC1 for T4. Their amounts differ by one paisa. Nori holds both aside. The remaining three credits total ₹1,20,000, marked partial.'],
  ['decoy','Yes. Open the report and choose Deny. The simulation leaves the alert open and issues no receipt. The reviewer can ask for a record identifying the owner of AC2.']
]
const portraits = all('.portrait')
const film = get('#pulse')
const video = get('#pulse video')
const dialog = get('#example')
const gallery = get('.gallery')
const cycle = get('#cycle')
let selected = 0
let paused = reduced.matches
let timer
let visible = false
const progress = () => {
  clearTimeout(timer)
  cycle.setAttribute('aria-label', paused ? 'Play question rotation' : 'Pause question rotation')
  cycle.classList.toggle('paused', paused)
  if (visible && !paused && !dialog.open && !film.open && !document.hidden &&
      (!gallery.matches(':hover, :focus-within') || cycle.matches(':focus'))) {
    timer = setTimeout(() => choose(selected + 1), 6200)
  }
}
function choose(index) {
  selected = index % portraits.length
  const current = portraits[selected]
  portraits.forEach(item => item.classList.toggle('active', item === current))
  const prompt = get('#prompt')
  prompt.textContent = current.getAttribute('aria-label')
  get('#sources').href = './examples/bank/' + stories[selected][0] + '.json'
  if (!reduced.matches && !gallery.matches(':hover, :focus-within')) {
    prompt.classList.remove('typing')
    requestAnimationFrame(() => requestAnimationFrame(() => prompt.classList.add('typing')))
  }
  get('#another span').textContent = (selected + 1) + '/4'
  progress()
}
function answer() {
  const [name, text] = stories[selected]
  get('#question').textContent = get('#prompt').textContent
  get('#explanation').textContent = text
  get('#source-link').href = './examples/bank/' + name + '.json'
  get('#desk-link').href = './review/?sample=' + name
  dialog.showModal()
  progress()
}
portraits.forEach((item, i) => {
  item.onpointerenter = e => { if (e.pointerType === 'mouse' && !mobile.matches) choose(i) }
  item.onfocus = () => choose(i)
  item.onclick = () => { choose(i); answer() }
})
get('#another').onclick = () => choose(selected + 1)
get('#answer').onclick = answer
get('#dismiss').onclick = () => dialog.close()
dialog.onclick = e => {
  const box = dialog.getBoundingClientRect()
  if (e.target === dialog && (e.clientX < box.left || e.clientX > box.right ||
      e.clientY < box.top || e.clientY > box.bottom)) dialog.close()
}
dialog.onclose = progress

get('.watch-demo').onclick = () => {
  film.showModal()
  progress()
  if (!video.src || video.error) {
    video.hidden = false
    get('#pulse p').hidden = true
    video.poster = './home/nori-pulse.jpg'
    video.src = './home/nori-pulse.mp4'
  }
  // Keep play() in the click handler so mobile browsers can start with sound.
  video.play().catch(() => {
    if (film.open && !video.error) video.focus()
  })
}
video.onerror = () => {
  video.hidden = true
  get('#pulse p').hidden = false
}
get('#pulse button').onclick = () => film.close()
film.onclick = event => { if (event.target === film) film.close() }
film.onclose = () => {
  video.pause()
  if (video.readyState) video.currentTime = 0
  get('.watch-demo').focus({preventScroll:true})
  progress()
}

cycle.onclick = () => { paused = !paused; progress() }
reduced.onchange = () => { paused = reduced.matches; progress() }
for (const event of ['pointerenter','pointerleave','focusin','focusout']) {
  gallery.addEventListener(event, () => requestAnimationFrame(progress))
}
document.addEventListener('visibilitychange', progress)
if ('IntersectionObserver' in window) {
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    progress()
  }).observe(gallery)
} else cycle.hidden = true
progress()

const rail = get('.rail')
all('[data-dir]').forEach(button => {
  button.onclick = () => {
    const forward = button.dataset.dir === '1'
    const end = rail.scrollWidth - rail.clientWidth
    const cards = all('.story')
    const stride = cards[1].offsetLeft - cards[0].offsetLeft
    const offset = forward ? cards.findIndex(item => item.offsetLeft - cards[0].offsetLeft > rail.scrollLeft + 2)
      : Math.ceil((rail.scrollLeft - 2) / stride) - 1
    rail.scrollLeft = forward && rail.scrollLeft >= end - 2 ? 0
      : offset < 0 ? end : offset * stride
  }
})

const steps = [
  ['Case A + Case B','Ordinary · Same name','green'],
  ['Follow T4','Credit C4 · Account AC2 · Owner missing','yellow'],
  ['Ask for proof','Proposal · Request dated ownership','red'],
  ['Verify status','Preview → Decision → Receipt','green']
]
all('.steps details').forEach((step,i) => {
  step.ontoggle = () => {
    if (!step.open) return
    const [title,info,color] = steps[i]
    get('#step-number').textContent = '0' + (i+1) + ' / 04'
    get('#step-name').textContent = title
    get('#step-info').textContent = info
    get('.step-art').className = 'step-art ' + color
  }
})

// Only the three public sample IDs can become part of an example link.
function restoreSample() {
  const samples = new URLSearchParams(location.search).getAll('sample')
  displaySample(samples.length === 1 ? samples[0] : 'decoy')
}
// Changing the picker should keep the visitor at the top of the page.
picker.onchange = () => {
  const name = displaySample(picker.value)
  history.replaceState(null, '', './?sample=' + name)
}
function preview(sample, jump) {
  if (dialog.open) dialog.close()
  const name = displaySample(sample)
  const next = new URL('./?sample=' + name + '#evidence', location.href)
  if (next.href !== location.href) history.pushState(null, '', next)
  if (jump) {
    const target = get('#evidence')
    target.focus({preventScroll:true})
    target.scrollIntoView()
  }
}
for (const option of options) option.onclick = () => preview(option.dataset.packet, false)
for (const link of all('.story')) link.onclick = event => {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || event.button !== 0) return
  event.preventDefault()
  preview(link.dataset.show, true)
}
window.addEventListener('popstate', restoreSample)
window.addEventListener('pageshow', restoreSample)
restoreSample()
document.documentElement.classList.add('interactive')
