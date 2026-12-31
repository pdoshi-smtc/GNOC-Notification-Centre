// Keeps CAB drafts for partner mails: found automatically on the dashboard, or added by hand
// (picked from an Outlook search, dropped as a .msg/.eml file, or pasted). Outlook and Jira are injected so this can be tested.
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {loadRules,findPartner,classify,draft,applyEdits,EDITABLE} from './cab.mjs'

export function cabService({readBody,jira,stateFile,rules=loadRules(),log=()=>{}}){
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
      msgPath:opts.msgPath||null,source:opts.source||'auto',decision:d.decision,partner:d.partner||null,reason:d.reason||'',
      ticket:d.ticket||null,existing,summary:d.summary||null,description:d.descriptionText||null,fields:d.fields||null,missing:d.missing||[]}
    drafts.set(id,entry)
    return entry
  }

  // Called after each refresh with the dashboard's message list.
  async function scan(messages){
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
    if(handled[mailId]?.status==='created') throw Error('A CAB was already created from this mail: '+handled[mailId].key)
    const cur=drafts.get(mailId)
    if(cur&&cur.decision!=='ignore'&&!handled[mailId]&&!partner&&cur.decision!=='skip') return cur
    delete handled[mailId]; save()
    const body=await readBody(mailId)
    return build(mailId,body,{force:true,partner,source:'search',msgPath:body.msgPath})
  }
  // A dropped .msg/.eml (already read into {from, subject, text, time}) or pasted text.
  function addMail(mail,{partner,source,msgPath}={}){
    if(!(mail.subject||'').trim()&&!(mail.text||'').trim()) throw Error('The mail is empty.')
    return build('manual:'+randomUUID(),mail,{force:true,partner,source,msgPath})
  }
  // Re-draft an entry with the partner the user chose.
  function setPartner(id,partner){
    const d=drafts.get(id)
    if(!d) throw Error('No draft for this mail. Refresh the page.')
    if(!String(partner||'').trim()) throw Error('Choose or type a partner.')
    return build(id,{...d.mail,time:d.received},{force:true,partner:String(partner).trim(),source:d.source,msgPath:d.msgPath})
  }

  function list(){
    const fid=rules.fieldIds
    return [...drafts.values()].filter(d=>d.decision!=='ignore'&&!handled[d.id]).sort((a,b)=>b.received-a.received).map(d=>({
      id:d.id,received:d.received,decision:d.decision,partner:d.partner,reason:d.reason,ticket:d.ticket,existing:d.existing,
      missing:d.missing,summary:d.summary,description:d.description,mail:d.mail,source:d.source,attachable:!!d.msgPath,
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

  return {scan,list,view,create,dismiss,addFromOutlook,addMail,setPartner,
    partners:()=>rules.partners.map(p=>p.display||p.name),
    count:()=>list().filter(d=>d.decision!=='skip').length}
}
