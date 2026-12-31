// Jira Cloud REST calls used by the CAB drafts: look up existing CABs, create a Change, attach the mail.
import {readFileSync} from 'node:fs'
import {basename} from 'node:path'

export function jiraClient({baseUrl,email,token}){
  const auth='Basic '+Buffer.from(email+':'+token).toString('base64')
  async function api(path,{method='GET',body,headers={}}={}){
    const r=await fetch(baseUrl+path,{method,body,headers:{Accept:'application/json',Authorization:auth,...headers}})
    const text=await r.text()
    if(!r.ok){
      let msg=text.slice(0,300)
      try{const j=JSON.parse(text);msg=[...(j.errorMessages||[]),...Object.entries(j.errors||{}).map(([k,v])=>k+': '+v)].join('; ')||msg}catch{}
      throw Error('Jira '+r.status+': '+msg)
    }
    return text?JSON.parse(text):null
  }
  let me
  return {
    baseUrl,
    async myself(){ return me??=await api('/rest/api/3/myself') },
    // Existing GNOC Change tickets whose summary mentions the partner ticket number.
    async findByPartnerTicket(ticket){
      if(!ticket) return []
      const jql=`project = GNOC AND issuetype = Change AND summary ~ "\\"${ticket.replace(/["\\]/g,'')}\\"" ORDER BY created DESC`
      const d=await api('/rest/api/3/search/jql',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({jql,fields:['summary','status','created'],maxResults:10})})
      return d.issues.map(i=>({key:i.key,summary:i.fields.summary,status:i.fields.status?.name,created:i.fields.created}))
    },
    async createIssue(fields){
      const d=await api('/rest/api/3/issue',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({fields})})
      return d.key
    },
    async attach(key,path){
      const form=new FormData()
      form.append('file',new Blob([readFileSync(path)]),basename(path))
      await api(`/rest/api/3/issue/${key}/attachments`,{method:'POST',body:form,headers:{'X-Atlassian-Token':'no-check'}})
    }
  }
}
