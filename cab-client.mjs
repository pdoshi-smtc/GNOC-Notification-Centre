const $=id=>document.getElementById(id)
const token=location.hash.slice(1)||sessionStorage.getItem('access')
if(token) sessionStorage.setItem('access',token)
let wantOpen=new URLSearchParams(location.search).get('open')   // /cab.html?open=<draft id> opens that draft
history.replaceState(null,'','/cab.html')
const EDITABLE=['systemImpact','customerImpact','changeRisk','changeReason','customerNotificationRequired']
let drafts=[],jiraBase='',current=null,dirty=false,aiInfo={}

async function call(path,{method='GET',headers={},body}={}){
  const r=await fetch('/'+path,{method,body,headers:{Authorization:'Bearer '+token,...headers}})
  const text=await r.text()
  if(!r.ok) throw Error(text||('Request failed ('+r.status+')'))
  return text?JSON.parse(text):null
}
// datetime-local holds UTC wall time here (the label says UTC)
const toInput=iso=>iso?new Date(iso).toISOString().slice(0,16):''
const fromInput=v=>v?v+':00Z':''
const when=t=>t?new Date(t).toLocaleString([],{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):''
const BADGE={create:['New CAB','b-create'],review:['Needs decision','b-review'],update:['Follow-up','b-update'],skip:['No CAB','b-skip'],
  manual:['Added by hand','b-manual'],'needs-partner':['Choose partner','b-review']}
const SOURCE={search:'from Outlook search',file:'from a dropped file',paste:'from pasted text'}

function el(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e}
function link(key){const a=el('a',null,key);a.href=jiraBase+'/browse/'+key;a.target='_blank';a.rel='noreferrer';return a}

function renderList(){
  const active=drafts.filter(d=>d.decision!=='skip'),skipped=drafts.filter(d=>d.decision==='skip')
  $('cabCount').textContent=active.length
  $('cabItems').replaceChildren(...active.map(d=>{
    const b=el('button','cab-item'+(current?.id===d.id?' selected':''))
    const [label,cls]=BADGE[d.decision]||[d.decision,'']
    const top=el('div','cab-item-top');top.append(el('span','badge '+cls,label),el('span','cab-time',when(d.received)))
    b.append(top,el('div','cab-item-partner',(d.partner||'Unknown sender')+(d.ticket?' · '+d.ticket:'')),el('div','cab-item-subject',d.mail?.subject||''))
    if(d.decision==='update'&&d.existing?.length) b.append(el('div','cab-item-note','Existing: '+d.existing.map(x=>x.key).join(', ')))
    b.onclick=()=>open(d.id)
    return b
  }))
  $('cabEmpty').hidden=!!active.length
  $('cabEmpty').textContent='No partner maintenance mail waiting. Drafts appear here when an unread partner notice arrives.'
  $('skipped').hidden=!skipped.length
  $('skipCount').textContent=skipped.length
  $('skipItems').replaceChildren(...skipped.map(d=>{
    const row=el('div','skip-row')
    row.append(el('div','cab-item-partner',d.partner),el('div','cab-item-subject',d.mail?.subject||''),el('div','skip-reason',d.reason))
    const x=el('button','quiet small','Hide');x.onclick=()=>dismiss(d.id);row.append(x)
    return row
  }))
}

function open(id){
  current=drafts.find(d=>d.id===id)
  if(current) $('addView').hidden=true
  renderList()
  $('cabPlaceholder').hidden=!!current
  $('cabView').hidden=!current
  if(!current) return
  const d=current
  $('mFrom').textContent=d.mail.from; $('mSubject').textContent=d.mail.subject; $('mReceived').textContent=new Date(d.received).toLocaleString()
  $('mBody').textContent=d.mail.text.replace(/\r/g,'').replace(/[ \t\u00a0]+$/gm,'').replace(/\n\s*\n+/g,'\n\n').trim()
  const notice=$('cabNotice'); notice.replaceChildren(); notice.className='cab-notice'
  const lines=[]
  if(d.decision==='update'){
    notice.classList.add('n-update')
    notice.append(el('b',null,'Follow-up to an earlier notice. '),d.reason+' ')
    if(d.existing?.length){ notice.append('Existing CAB: '); d.existing.forEach((x,i)=>{ if(i) notice.append(', '); notice.append(link(x.key),' ('+x.status+')') }); notice.append('. Update or cancel that ticket in Jira; a new CAB is usually not needed.') }
    else notice.append('No existing GNOC ticket was found for '+(d.ticket||'this notice')+', so you may create one below.')
  }else{
    if(d.decision==='review'){ notice.classList.add('n-review'); lines.push('Needs your decision: '+d.reason) }
    if(d.existing?.length) lines.push('A CAB already mentions '+d.ticket+': ')
    if(d.missing?.length) lines.push('Fill in by hand: '+d.missing.join(', ')+'.')
    if(d.reason&&d.decision==='create') lines.push(d.reason)
    lines.forEach(l=>{ const p=el('div',null,l); if(l.startsWith('A CAB already')) d.existing.forEach((x,i)=>{ if(i) p.append(', '); p.append(link(x.key)) }); notice.append(p) })
  }
  if(d.decision==='needs-partner'||d.decision==='manual'){
    notice.classList.add('n-review')
    notice.append(el('div',null,d.decision==='needs-partner'?'The sender is not a known partner. Type or choose the partner above the summary, then click Re-draft.':d.reason))
  }
  if(d.source&&d.source!=='auto') notice.append(el('div','muted','Added by hand '+(SOURCE[d.source]||'')+'.'+(d.attachable?'':' No mail file to attach.')))
  notice.hidden=!notice.childNodes.length
  renderAi(d)
  showImages(d)
  $('fPartner').value=d.partner||''
  const f=d.fields||{}
  $('fSummary').value=d.summary||''
  $('fStart').value=toInput(f.start); $('fEnd').value=toInput(f.end)
  // Always set every select, so a value from the previously opened draft can never carry over
  for(const k of EDITABLE){ const sel=$('f'+k); sel.value=f[k]||''; if(sel.selectedIndex<0) sel.selectedIndex=0 }
  $('fLabels').value=(f.labels||[]).join(', ')
  $('fDescription').value=d.description||''
  dirty=false
  $('fVerified').checked=false
  $('fVerified').disabled=!d.fields
  $('create').disabled=true
  $('cabResult').textContent=''
}

// Images from the mail body (e.g. Skylo's notification table), fetched with the session token and shown as blob URLs.
let imageUrls=[]
async function showImages(d){
  const box=$('mImages')
  imageUrls.forEach(u=>URL.revokeObjectURL(u)); imageUrls=[]
  box.replaceChildren()
  const list=d.images||[]
  box.hidden=!list.length
  if(!list.length) return
  box.append(el('h4',null,'Images in the mail ('+list.length+')'))
  for(const im of list){
    try{
      const r=await fetch('/cab/image?id='+encodeURIComponent(d.id)+'&n='+im.n,{headers:{Authorization:'Bearer '+token}})
      if(!r.ok||current?.id!==d.id) continue
      const url=URL.createObjectURL(await r.blob()); imageUrls.push(url)
      const a=el('a','mail-image'); a.href=url; a.target='_blank'; a.title='Open full size'
      const img=el('img'); img.src=url; img.alt=im.name||'Image from the mail'
      a.append(img); box.append(a)
    }catch{}
  }
}
function renderAi(d){
  const bar=$('aiBar'); bar.replaceChildren(); bar.className='ai-bar'
  const a=d.ai||{status:'off'}
  if(a.status==='queued'||a.status==='running'){ bar.classList.add('busy'); bar.append(el('span','spinner'),el('span',null,a.status==='running'?'Claude is writing the description from the full mail…':'Waiting for Claude to write the description…')) }
  else if(a.status==='done'){
    bar.classList.add('done')
    bar.append(el('b',null,'Description written by Claude'),' from the full mail. Times, partner ticket, CAB decision and fields come from the rules.')
    if(d.aiWarnings?.length){ const ul=el('ul'); d.aiWarnings.forEach(w=>ul.append(el('li',null,w))); bar.append(ul) }
    if(d.pendingLoad){ const b=el('button','quiet small','Load Claude\'s version'); b.type='button'; b.onclick=()=>{ dirty=false; open(d.id) }; bar.append(' ',b) }
  }
  else if(a.status==='failed'){ bar.classList.add('failed'); bar.append(el('b',null,'Claude could not write the description: '),a.error||'unknown error','. The rules\' description is shown; click Re-write with Claude to try again.') }
  else if(aiInfo.enabled===false&&aiInfo.reason){ bar.append('Rules-only description (Claude: '+aiInfo.reason+').') }
  bar.hidden=!bar.childNodes.length
  $('aiRewrite').hidden=!d.fields||a.status==='queued'||a.status==='running'
}
$('cabForm').addEventListener('input',()=>{ dirty=true })
$('aiRewrite').onclick=async()=>{
  if(!current) return
  if(dirty&&!confirm('Re-write with Claude? Your edits to this draft will be replaced when Claude finishes.')) return
  try{ await call('cab/ai',{method:'POST',headers:{'X-Message':current.id}}); dirty=false; current.ai={status:'queued'}; renderAi(current); setTimeout(load,1500) }
  catch(err){ $('cabResult').textContent=err.message }
}
function edits(){
  return {summary:$('fSummary').value,start:fromInput($('fStart').value),end:fromInput($('fEnd').value),
    labels:$('fLabels').value.split(','),description:$('fDescription').value,verified:$('fVerified').checked,
    ...Object.fromEntries(EDITABLE.map(k=>[k,$('f'+k).value]))}
}

async function load(){
  try{
    const data=await call('cab')
    drafts=data.drafts; jiraBase=data.jiraBase; aiInfo=data.ai||{}
    if(data.partners&&!$('partnerList').children.length) $('partnerList').replaceChildren(...data.partners.map(p=>new Option(p,p)))
    $('cabWarning').hidden=true
    if(current&&!drafts.some(d=>d.id===current.id)) current=null
    // Claude finished the open draft: refresh it if untouched, otherwise offer to load Claude's version
    if(current){
      const fresh=drafts.find(d=>d.id===current.id)
      const changed=(fresh.ai?.version||0)!==(current.ai?.version||0)
      if(changed&&!dirty) open(fresh.id)
      else{ if(changed) fresh.pendingLoad=true; current.ai=fresh.ai; renderAi({...fresh,pendingLoad:changed||current.pendingLoad}); if(changed) current.pendingLoad=true }
    }
    renderList()
    if(!$('addView').hidden) return
    if(wantOpen&&drafts.some(d=>d.id===wantOpen)){ const id=wantOpen; wantOpen=null; return open(id) }
    if(!current&&drafts.some(d=>d.decision!=='skip')) open(drafts.find(d=>d.decision!=='skip').id)
    else if(!current){ $('cabView').hidden=true; $('cabPlaceholder').hidden=false }
  }catch(e){ $('cabWarning').hidden=false; $('cabWarning').textContent=e.message||'Could not load CAB drafts.' }
}

async function dismiss(id){
  try{ await call('cab/dismiss',{method:'POST',headers:{'X-Message':id}}); if(current?.id===id) current=null; await load() }
  catch(e){ alert(e.message) }
}

// Keep the description's Time Window in step with the start/end fields
const MON=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
const fmt=v=>{const d=new Date(v+':00Z');return String(d.getUTCDate()).padStart(2,'0')+'-'+MON[d.getUTCMonth()]+'-'+d.getUTCFullYear()+' '+v.slice(11,16)+' UTC'}
function syncWindow(){
  const s=$('fStart').value,e=$('fEnd').value
  let t=$('fDescription').value
  if(s) t=t.replace(/(Start Time:\s*)[^\n]*/,'$1'+fmt(s))
  if(e) t=t.replace(/(End Time:\s*)[^\n]*/,'$1'+fmt(e))
  if(s&&e){ const m=Math.round((Date.parse(e+':00Z')-Date.parse(s+':00Z'))/60000)
    if(m>0) t=t.replace(/(Duration:\s*)[^\n]*/,'$1'+(m>=1440?Math.floor(m/1440)+'d ':'')+Math.floor(m%1440/60)+'h '+String(m%60).padStart(2,'0')+'m') }
  $('fDescription').value=t
}
$('fStart').onchange=$('fEnd').onchange=syncWindow
$('fVerified').onchange=()=>{ $('create').disabled=!$('fVerified').checked }
$('cabForm').onsubmit=async e=>{
  e.preventDefault()
  if(!current) return
  const btn=$('create'); btn.disabled=true; $('cabResult').textContent='Creating…'
  try{
    const r=await call('cab/create',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:current.id,edits:edits()})})
    $('cabResult').replaceChildren('Created ',link(r.key),r.attachError?' (mail not attached: '+r.attachError+')':' with the mail attached.')
    current=null
    setTimeout(load,4000)
  }catch(err){ $('cabResult').textContent=err.message; btn.disabled=!$('fVerified').checked }
}
$('dismiss').onclick=()=>current&&confirm('Dismiss this draft? It will not come back.')&&dismiss(current.id)
$('copyClaude').onclick=async()=>{
  if(!current) return
  const e=edits()
  const prompt=`Please check this draft External CAB (Jira change ticket) against the partner maintenance mail below.
Rules: times must be in UTC; summary format "<Partner>: Planned/Emergency Maintenance on <Activity> -- <Partner ticket>"; description has 6 sections (Basic Details, Time Window, Scope, Activity, Impact, GNOC Remarks).
List anything wrong or missing (especially start/end times, partner ticket number, impact), then give the corrected summary, start, end and description.

=== MAIL ===
From: ${current.mail.from}
Subject: ${current.mail.subject}

${current.mail.text.trim()}

=== DRAFT ===
Summary: ${e.summary}
Planned start (UTC): ${e.start}
Planned end (UTC): ${e.end}
System Impact: ${e.systemImpact} | Customer Impact: ${e.customerImpact} | Change risk: ${e.changeRisk} | Change reason: ${e.changeReason} | Customer notification: ${e.customerNotificationRequired}
Labels: ${e.labels.join(', ')}

${e.description}`
  try{ await navigator.clipboard.writeText(prompt); $('cabResult').textContent='Copied. Paste it into Claude Desktop, then bring corrections back here.' }
  catch{ $('cabResult').textContent='Could not copy to the clipboard.' }
}
load()
setInterval(()=>{ if(drafts.some(d=>d.ai?.status==='queued'||d.ai?.status==='running')||Date.now()%30000<3000) load() },3000)

// ----- add a mail by hand: search Outlook, drop a file, paste text -----
async function added(r,status){
  status.textContent=''
  await load()
  $('addView').hidden=true
  open(r.draft.id)
}
function showAdd(){
  current=null; renderList()
  $('addView').hidden=false; $('cabView').hidden=true; $('cabPlaceholder').hidden=true
  $('searchQ').focus()
}
$('addOpen').onclick=showAdd
$('addClose').onclick=()=>{ $('addView').hidden=true; load() }
for(const t of document.querySelectorAll('[data-tab]')) t.onclick=()=>{
  for(const x of document.querySelectorAll('[data-tab]')) x.setAttribute('aria-selected',String(x===t))
  for(const p of document.querySelectorAll('[data-panel]')) p.hidden=p.dataset.panel!==t.dataset.tab
}
const partnerChoice=()=>$('addPartner').value.trim()

$('searchForm').onsubmit=async e=>{
  e.preventDefault()
  const st=$('searchStatus'),box=$('searchResults')
  st.textContent=$('searchBody').checked?'Searching subject, sender and body… this can take a couple of minutes.':'Searching…'
  box.replaceChildren()
  try{
    const q=new URLSearchParams({q:$('searchQ').value.trim(),days:$('searchDays').value,body:$('searchBody').checked?'1':'0'})
    const {results}=await call('cab/search?'+q)
    st.textContent=results.length?results.length+(results.length>=50?'+ (showing the first 50)':'')+' mail'+(results.length===1?'':'s')+' found.':'No mail found. Try fewer words, a longer period, or tick "Also search the message body".'
    box.replaceChildren(...results.sort((a,b)=>b.time-a.time).map(r=>{
      const row=el('div','result')
      const info=el('div','result-info')
      info.append(el('div','cab-item-subject strong',r.subject||'(No subject)'),el('div','muted',(r.sender||'')+' · '+(r.email||'')+' · '+r.folder+' · '+new Date(r.time).toLocaleString()))
      const b=el('button','primary small','Draft CAB')
      b.onclick=async()=>{
        b.disabled=true; b.textContent='Drafting…'
        try{ await added(await call('cab/add-outlook',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:r.id,partner:partnerChoice()})}),st) }
        catch(err){ st.textContent=err.message; b.disabled=false; b.textContent='Draft CAB' }
      }
      row.append(info,b)
      return row
    }))
  }catch(err){ st.textContent=err.message }
}

async function upload(file){
  const st=$('fileStatus')
  if(!file) return
  if(!/\.(msg|eml)$/i.test(file.name)){ st.textContent='Only .msg or .eml files can be used.'; return }
  st.textContent='Reading '+file.name+'…'
  try{
    const headers={'X-Filename':encodeURIComponent(file.name)}
    if(partnerChoice()) headers['X-Partner']=encodeURIComponent(partnerChoice())
    await added(await call('cab/upload',{method:'POST',headers,body:file}),st)
  }catch(err){ st.textContent=err.message }
}
const zone=$('dropZone')
zone.ondragover=e=>{ e.preventDefault(); zone.classList.add('over') }
zone.ondragleave=()=>zone.classList.remove('over')
zone.ondrop=e=>{ e.preventDefault(); zone.classList.remove('over'); upload(e.dataTransfer.files[0]) }
$('fileInput').onchange=()=>{ upload($('fileInput').files[0]); $('fileInput').value='' }

$('pasteForm').onsubmit=async e=>{
  e.preventDefault()
  const st=$('pasteStatus'); st.textContent='Drafting…'
  try{
    await added(await call('cab/paste',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({from:$('pasteFrom').value,subject:$('pasteSubject').value,text:$('pasteText').value,partner:partnerChoice()})}),st)
    $('pasteForm').reset()
  }catch(err){ st.textContent=err.message }
}

$('redraft').onclick=async()=>{
  if(!current) return
  $('cabResult').textContent='Re-drafting…'
  try{ const r=await call('cab/partner',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:current.id,partner:$('fPartner').value})})
    await load(); open(r.draft.id) }
  catch(err){ $('cabResult').textContent=err.message }
}
