const $=id=>document.getElementById(id)
const token=location.hash.slice(1)||sessionStorage.getItem('access')
if(token) sessionStorage.setItem('access',token)
history.replaceState(null,'','/cab.html')
const EDITABLE=['systemImpact','customerImpact','changeRisk','changeReason','customerNotificationRequired']
let drafts=[],jiraBase='',current=null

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
const BADGE={create:['New CAB','b-create'],review:['Needs decision','b-review'],update:['Follow-up','b-update'],skip:['No CAB','b-skip']}

function el(tag,cls,text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e}
function link(key){const a=el('a',null,key);a.href=jiraBase+'/browse/'+key;a.target='_blank';a.rel='noreferrer';return a}

function renderList(){
  const active=drafts.filter(d=>d.decision!=='skip'),skipped=drafts.filter(d=>d.decision==='skip')
  $('cabCount').textContent=active.length
  $('cabItems').replaceChildren(...active.map(d=>{
    const b=el('button','cab-item'+(current?.id===d.id?' selected':''))
    const [label,cls]=BADGE[d.decision]||[d.decision,'']
    const top=el('div','cab-item-top');top.append(el('span','badge '+cls,label),el('span','cab-time',when(d.received)))
    b.append(top,el('div','cab-item-partner',d.partner+(d.ticket?' · '+d.ticket:'')),el('div','cab-item-subject',d.mail?.subject||''))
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
  notice.hidden=!notice.childNodes.length
  const f=d.fields||{}
  $('fSummary').value=d.summary||''
  $('fStart').value=toInput(f.start); $('fEnd').value=toInput(f.end)
  for(const k of EDITABLE) if(f[k]) $('f'+k).value=f[k]
  $('fLabels').value=(f.labels||[]).join(', ')
  $('fDescription').value=d.description||''
  $('fVerified').checked=false
  $('create').disabled=true
  $('cabResult').textContent=''
}

function edits(){
  return {summary:$('fSummary').value,start:fromInput($('fStart').value),end:fromInput($('fEnd').value),
    labels:$('fLabels').value.split(','),description:$('fDescription').value,verified:$('fVerified').checked,
    ...Object.fromEntries(EDITABLE.map(k=>[k,$('f'+k).value]))}
}

async function load(){
  try{
    const data=await call('cab')
    drafts=data.drafts; jiraBase=data.jiraBase
    $('cabWarning').hidden=true
    if(current&&!drafts.some(d=>d.id===current.id)) current=null
    renderList()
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
setInterval(load,30000)
