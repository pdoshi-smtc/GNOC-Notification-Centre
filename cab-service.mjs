// Keeps CAB drafts for partner mails: found automatically on the dashboard, or added by hand
// (picked from an Outlook search, dropped as a .msg/.eml file, or pasted). Outlook and Jira are injected so this can be tested.
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {loadRules,findPartner,classify,draft,applyEdits,EDITABLE} from './cab.mjs'
import {mergeAi} from './claude-fill.mjs'

// ai: optional {available(), fill(entry)} (claude-fill.mjs) that writes the description from the full mail.
// discard(path): deletes the saved mail file (and its folder of images) once a draft no longer needs it.
export function cabService({readBody,jira,stateFile,rules=loadRules(),log=()=>{},ai=null,discard=()=>{},now=()=>Date.now()}){
  const drafts=new Map()   // id -> draft entry
  let handled={}           // id -> {status:'created'|'dismissed', key?, at}
  try{ if(stateFile&&existsSync(stateFile)) handled=JSON.parse(readFileSync(stateFile,'utf8')) }catch{}
  const save=()=>{ if(stateFile) writeFileSync(stateFile,JSON.stringify(handled,null,1)) }
  const dropFiles=entry=>{ if(entry?.msgPath) discard(entry.msgPath) }

  // mail: {from, subject, text, time, images}; opts: {force, partner, source, msgPath}
  async function build(id,mail,opts={}){
    const d=draft(mail,rules,{force:opts.force,partner:opts.partner})
    let existing=[]
    if(jira&&d.ticket){ try{ existing=await jira.findByPartnerTicket(d.ticket) }catch(e){ log('CAB lookup: '+e.message) } }
    const entry={id,received:mail.time||now(),mail:{from:mail.from||'',subject:mail.subject||'',text:mail.text||''},
      msgPath:opts.msgPath||null,images:(mail.images||[]).filter(i=>i&&i.path),source:opts.source||'auto',decision:d.decision,partner:d.partner||null,reason:d.reason||'',
      kind:d.data?.kind||null,ticket:d.ticket||null,existing,summary:d.summary||null,description:d.descriptionText||null,fields:d.fields||null,missing:d.missing||[]}
    entry.ai={status:aiState.on&&AI_DECISIONS.has(entry.decision)?'queued':'off'}
    const old=drafts.get(id)
    if(old&&old.msgPath&&old.msgPath!==entry.msgPath) dropFiles(old)   // re-added from a fresh copy of the mail
    drafts.set(id,entry)
    if(entry.ai.status==='queued') enqueue(id)
    return entry
  }

  // ----- Claude fills the description in the background, one mail at a time -----
  const AI_DECISIONS=new Set(['create','review','manual'])
  const aiState={on:false,checkedAt:0,reason:'',queue:[],busy:false}
  // Checked at first use, and again (at most once a minute) while it is off, so installing or signing in later takes effect.
  async function aiReady(force=false){
    if(!ai) return false
    if(!aiState.on&&(force||!aiState.checkedAt||now()-aiState.checkedAt>60000)){
      aiState.checkedAt=now()
      aiState.on=await ai.available()
      aiState.reason=aiState.on?'':'Claude Code CLI not found or not signed in'
    }
    return aiState.on
  }
  function enqueue(id){ if(!aiState.queue.includes(id)) aiState.queue.push(id); pump() }
  async function pump(){
    if(aiState.busy) return
    aiState.busy=true
    try{
      while(aiState.queue.length){
        const id=aiState.queue.shift(),d=drafts.get(id)
        if(!d||handled[id]||!d.fields) continue
        d.ai={...d.ai,status:'running',at:now()}
        try{
          const answer=await ai.fill(d)
          // The draft may have been re-drafted or re-added while Claude was working: never write over the newer one.
          if(drafts.get(id)!==d){ continue }
          const merged=mergeAi(d,answer,rules)
          // A ticket number only Claude found still gets the duplicate-CAB check.
          if(jira&&merged.ticket&&merged.ticket!==d.ticket){
            try{ merged.existing=await jira.findByPartnerTicket(merged.ticket) }catch(e){ log('CAB lookup: '+e.message) }
            if(drafts.get(id)!==d) continue
          }
          drafts.set(id,{...merged,ai:{status:'done',at:now(),version:(d.ai.version||0)+1}})
        }catch(e){
          if(drafts.get(id)===d){ d.ai={status:'failed',error:e.message,at:now(),version:d.ai.version} }
          log('Claude fill for '+d.mail.subject+': '+e.message)
        }
      }
    }finally{ aiState.busy=false }
  }
  async function refill(id){
    const d=drafts.get(id)
    if(!d||!d.fields) throw Error('No draft for this mail. Refresh the page.')
    if(!await aiReady(true)) throw Error('Claude is not available: '+aiState.reason+'. Install Claude Code and sign in (run "claude" once).')
    d.ai={...d.ai,status:'queued'}
    enqueue(id)
  }

  // ----- automatic scan of the dashboard's unread mail -----
  const failures=new Map()   // mail id -> {count, next}: mails that could not be opened are retried later, with growing gaps
  let scanning=null,pendingMessages=null
  // Called after each refresh. Runs one scan at a time; a call during a scan queues the newest list for right after.
  function scan(messages){
    if(scanning){ pendingMessages=messages; return scanning }
    scanning=(async()=>{
      try{
        let list=messages
        while(list){ pendingMessages=null; await scanOnce(list); list=pendingMessages }
      }finally{ scanning=null }
    })()
    return scanning
  }
  async function scanOnce(messages){
    await aiReady()
    for(const m of messages){
      if(m.folder==='Alerts'||m.folder==='Slack'||drafts.has(m.id)||handled[m.id]) continue
      const f=failures.get(m.id)
      if(f&&now()<f.next) continue
      // Cheap check on sender and subject first, so only likely maintenance notices are opened
      const head={from:(m.email||'')+' '+(m.sender||''),subject:m.subject||'',text:''}
      if(!findPartner(head,rules)||classify(head,rules).decision==='ignore') continue
      try{
        const body=await readBody(m.id)
        failures.delete(m.id)
        const d=draft({...body,subject:body.subject||m.subject},rules)
        if(d.decision==='ignore'){ drafts.set(m.id,{id:m.id,decision:'ignore'}); if(body.msgPath) discard(body.msgPath); continue }
        await build(m.id,{...body,subject:body.subject||m.subject,time:body.time||m.time},{msgPath:body.msgPath})
      }catch(e){
        const count=(f?.count||0)+1
        failures.set(m.id,{count,next:now()+Math.min(2**(count-1)*5,60)*60000})   // 5, 10, 20, 40, then every 60 minutes
        log('CAB draft for '+m.subject+': '+e.message)
      }
    }
  }

  // ----- added by hand -----

  // A mail picked from the Outlook search. Brings back a dismissed one; refuses one already created.
  async function addFromOutlook(mailId,partner){
    await aiReady()
    if(handled[mailId]?.status==='created') throw Error('A CAB was already created from this mail: '+handled[mailId].key)
    const cur=drafts.get(mailId)
    if(cur&&cur.decision!=='ignore'&&!handled[mailId]&&!partner&&cur.decision!=='skip') return cur
    delete handled[mailId]; save()
    failures.delete(mailId)
    const body=await readBody(mailId)
    return build(mailId,body,{force:true,partner,source:'search',msgPath:body.msgPath})
  }
  // A dropped .msg/.eml (already read into {from, subject, text, time, images}) or pasted text.
  async function addMail(mail,{partner,source,msgPath}={}){
    await aiReady()
    if(!(mail.subject||'').trim()&&!(mail.text||'').trim()) throw Error('The mail is empty.')
    return build('manual:'+randomUUID(),mail,{force:true,partner,source,msgPath})
  }
  // Re-draft an entry with the partner the user chose.
  function setPartner(id,partner){
    const d=drafts.get(id)
    if(!d) throw Error('No draft for this mail. Refresh the page.')
    if(!String(partner||'').trim()) throw Error('Choose or type a partner.')
    return build(id,{...d.mail,images:d.images,time:d.received},{force:true,partner:String(partner).trim(),source:d.source,msgPath:d.msgPath})
  }

  function list(){
    const fid=rules.fieldIds
    return [...drafts.values()].filter(d=>d.decision!=='ignore'&&!handled[d.id]).sort((a,b)=>b.received-a.received).map(d=>({
      id:d.id,received:d.received,decision:d.decision,partner:d.partner,reason:d.reason,ticket:d.ticket,existing:d.existing,
      missing:d.missing,summary:d.summary,description:d.description,mail:d.mail,source:d.source,attachable:!!d.msgPath,
      ai:d.ai||{status:'off'},aiWarnings:d.aiWarnings||[],images:(d.images||[]).map((im,n)=>({n,name:im.name,size:im.size})),
      fields:d.fields&&{start:d.fields[fid.plannedStart]||'',end:d.fields[fid.plannedEnd]||'',labels:d.fields.labels||[],
        ...Object.fromEntries(EDITABLE.map(k=>[k,d.fields[fid[k]]?.value||'']))}
    }))
  }
  const view=id=>list().find(d=>d.id===id)

  const creating=new Set()   // drafts with a Create in progress: a second click or tab must not make a second issue
  async function create(id,edits){
    const d=drafts.get(id)
    if(!d||!d.fields) throw Error('No draft for this mail. Refresh the page.')
    if(handled[id]?.status==='created') throw Error('Already created as '+handled[id].key)
    if(creating.has(id)) throw Error('This CAB is already being created. Wait a moment and refresh.')
    if(!edits.verified) throw Error('Confirm that you checked the details against the mail.')
    creating.add(id)
    try{
      const me=await jira.myself()
      const {fields,problems}=applyEdits(d.fields,edits,rules,me.accountId)
      if(problems.length) throw Error(problems.join('. ')+'.')
      const key=await jira.createIssue(fields)
      handled[id]={status:'created',key,at:now()}; save()
      let attachError=''
      if(d.msgPath){ try{ await jira.attach(key,d.msgPath) }catch(e){ attachError=e.message } }
      dropFiles(d)
      return {key,url:jira.baseUrl+'/browse/'+key,attachError}
    }finally{ creating.delete(id) }
  }

  function dismiss(id){ handled[id]={status:'dismissed',at:now()}; save(); dropFiles(drafts.get(id)) }

  const image=(id,n)=>drafts.get(id)?.images?.[n]||null
  return {scan,list,view,image,create,dismiss,addFromOutlook,addMail,setPartner,refill,
    scanIdle:async()=>{ while(scanning) await scanning },
    aiStatus:()=>({enabled:aiState.on,reason:aiState.reason,queued:aiState.queue.length+(aiState.busy?1:0)}),
    idle:async()=>{ while(aiState.busy||aiState.queue.length) await new Promise(r=>setTimeout(r,5)) },
    partners:()=>rules.partners.map(p=>p.display||p.name),
    count:()=>list().filter(d=>d.decision!=='skip').length}
}
