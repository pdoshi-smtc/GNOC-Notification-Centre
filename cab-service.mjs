// Keeps CAB drafts for partner mails seen on the dashboard. Outlook and Jira are injected so this can be tested.
import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {loadRules,findPartner,classify,draft,applyEdits,EDITABLE} from './cab.mjs'

export function cabService({readBody,jira,stateFile,rules=loadRules(),log=()=>{}}){
  const drafts=new Map()   // mail id -> draft entry
  let handled={}           // mail id -> {status:'created'|'dismissed', key?, at}
  try{ if(stateFile&&existsSync(stateFile)) handled=JSON.parse(readFileSync(stateFile,'utf8')) }catch{}
  const save=()=>{ if(stateFile) writeFileSync(stateFile,JSON.stringify(handled,null,1)) }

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
        if(d.decision==='ignore') { drafts.set(m.id,{id:m.id,decision:'ignore'}); continue }
        let existing=[]
        if(jira&&d.ticket){ try{ existing=await jira.findByPartnerTicket(d.ticket) }catch(e){ log('CAB lookup: '+e.message) } }
        drafts.set(m.id,{id:m.id,received:body.time||m.time,mail:{from:body.from,subject:body.subject,text:body.text},msgPath:body.msgPath,
          decision:d.decision,partner:d.partner,reason:d.reason,ticket:d.ticket||null,existing,
          summary:d.summary||null,description:d.descriptionText||null,fields:d.fields||null,missing:d.missing||[]})
      }catch(e){ log('CAB draft for '+m.subject+': '+e.message) }
    }
  }

  function list(){
    const fid=rules.fieldIds
    return [...drafts.values()].filter(d=>d.decision!=='ignore'&&!handled[d.id]).sort((a,b)=>b.received-a.received).map(d=>({
      id:d.id,received:d.received,decision:d.decision,partner:d.partner,reason:d.reason,ticket:d.ticket,existing:d.existing,
      missing:d.missing,summary:d.summary,description:d.description,mail:d.mail,
      fields:d.fields&&{start:d.fields[fid.plannedStart]||'',end:d.fields[fid.plannedEnd]||'',labels:d.fields.labels||[],
        ...Object.fromEntries(EDITABLE.map(k=>[k,d.fields[fid[k]]?.value||'']))}
    }))
  }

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

  return {scan,list,create,dismiss,count:()=>list().filter(d=>d.decision!=='skip').length}
}
