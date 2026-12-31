// Keeps CAB drafts for partner mails: found automatically on the dashboard, or added by hand
// (picked from an Outlook search, dropped as a .msg/.eml file, or pasted). Outlook and Jira are injected so this can be tested.
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {loadRules,findPartner,classify,draft,applyEdits,EDITABLE} from './cab.mjs'
import {mergeAi} from './claude-fill.mjs'

// ai: optional {available(), fill(entry)} (claude-fill.mjs) that writes the description from the full mail.
export function cabService({readBody,jira,stateFile,rules=loadRules(),log=()=>{},ai=null}){
  const drafts=new Map()   // id -> draft entry
  let handled={}           // id -> {status:'created'|'dismissed', key?, at}
  try{ if(stateFile&&existsSync(stateFile)) handled=JSON.parse(readFileSync(stateFile,'utf8')) }catch{}
  const save=()=>{ if(stateFile) writeFileSync(stateFile,JSON.stringify(handled,null,1)) }

  // mail: {from, subject, text, time}; opts: {force, partner, source, msgPath}
  async function build(id,mail,opts={}){
    const d=draft(mail,rules,{force:opts.force,partner:opts.partner})
    let existing=[]
    if(jira&&d.ticket){ try{ existing=await jira.findByPartnerTicket(d.ticket) }catch(e){ log('CAB lookup: '+e.message) } }
    const entry={id,received:mail.time||Date.now(),mail:{from:mail.from||'',subject:mail.subject||'',text:mail.text||''},
      msgPath:opts.msgPath||null,images:(mail.images||[]).filter(i=>i&&i.path),source:opts.source||'auto',decision:d.decision,partner:d.partner||null,reason:d.reason||'',
      ticket:d.ticket||null,existing,summary:d.summary||null,description:d.descriptionText||null,fields:d.fields||null,missing:d.missing||[]}
    entry.ai={status:aiState.on&&AI_DECISIONS.has(entry.decision)?'queued':'off'}
    drafts.set(id,entry)
    if(entry.ai.status==='queued') enqueue(id)
    return entry
  }

  // ----- Claude fills the description in the background, one mail at a time -----
  const AI_DECISIONS=new Set(['create','review','manual'])
  const aiState={on:false,checked:false,reason:'',queue:[],busy:false}
  async function aiReady(){
    if(!ai) return false
    if(!aiState.checked){ aiState.checked=true; aiState.on=await ai.available(); aiState.reason=aiState.on?'':'Claude Code CLI not found or not signed in' }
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
        d.ai={status:'running',at:Date.now()}
        try{
          const answer=await ai.fill(d)
          const merged=mergeAi(d,answer,rules)
          drafts.set(id,{...merged,ai:{status:'done',at:Date.now(),version:(d.ai.version||0)+1}})
        }catch(e){
          d.ai={status:'failed',error:e.message,at:Date.now()}
          log('Claude fill for '+d.mail.subject+': '+e.message)
        }
      }
    }finally{ aiState.busy=false }
  }
  async function refill(id){
    const d=drafts.get(id)
    if(!d||!d.fields) throw Error('No draft for this mail. Refresh the page.')
    if(!await aiReady()) throw Error('Claude is not available: '+aiState.reason+'. Install Claude Code and sign in (run "claude" once).')
    d.ai={status:'queued'}
    enqueue(id)
  }

  // Called after each refresh with the dashboard's message list.
  async function scan(messages){
    await aiReady()
    for(const m of messages){
      if(m.folder==='Alerts'||m.folder==='Slack'||drafts.has(m.id)||handled[m.id]) continue
      // Cheap check on sender and subject first, so only likely maintenance notices are opened
      const head={from:(m.email||'')+' '+(m.sender||''),subject:m.subject||'',text:''}
      if(!findPartner(head,rules)||classify(head,rules).decision==='ignore') continue
      try{
        const body=await readBody(m.id)
        const d=draft({...body,subject:body.subject||m.subject},rules)
        if(d.decision==='ignore'){ drafts.set(m.id,{id:m.id,decision:'ignore'}); continue }
        await build(m.id,{...body,subject:body.subject||m.subject,time:body.time||m.time},{msgPath:body.msgPath})
      }catch(e){ log('CAB draft for '+m.subject+': '+e.message) }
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
    const body=await readBody(mailId)
    return build(mailId,body,{force:true,partner,source:'search',msgPath:body.msgPath})
  }
  // A dropped .msg/.eml (already read into {from, subject, text, time}) or pasted text.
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

  async function create(id,edits){
    const d=drafts.get(id)
    if(!d||!d.fields) throw Error('No draft for this mail. Refresh the page.')
    if(handled[id]?.status==='created') throw Error('Already created as '+handled[id].key)
    if(!edits.verified) throw Error('Confirm that you checked the details against the mail.')
    const me=await jira.myself()
    const {fields,problems}=applyEdits(d.fields,edits,rules,me.accountId)
    if(problems.length) throw Error(problems.join('. ')+'.')
    const key=await jira.createIssue(fields)
    handled[id]={status:'created',key,at:Date.now()}; save()
    let attachError=''
    if(d.msgPath){ try{ await jira.attach(key,d.msgPath) }catch(e){ attachError=e.message } }
    return {key,url:jira.baseUrl+'/browse/'+key,attachError}
  }

  function dismiss(id){ handled[id]={status:'dismissed',at:Date.now()}; save() }

  const image=(id,n)=>drafts.get(id)?.images?.[n]||null
  return {scan,list,view,image,create,dismiss,addFromOutlook,addMail,setPartner,refill,
    aiStatus:()=>({enabled:aiState.on,reason:aiState.reason,queued:aiState.queue.length+(aiState.busy?1:0)}),
    idle:async()=>{ while(aiState.busy||aiState.queue.length) await new Promise(r=>setTimeout(r,5)) },
    partners:()=>rules.partners.map(p=>p.display||p.name),
    count:()=>list().filter(d=>d.decision!=='skip').length}
}
