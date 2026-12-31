// Read-only export of past External CAB tickets (and their partner mails) for reference.
// Usage: node tools/export-cab-reference.mjs [JQL]
import {mkdirSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('..',import.meta.url))
try{process.loadEnvFile(root+'.env')}catch{}
const base=(process.env.JIRA_BASE_URL||'').replace(/\/$/,'')
if(!base||!process.env.JIRA_USER_EMAIL||!process.env.JIRA_API_TOKEN) throw Error('Set JIRA_BASE_URL, JIRA_USER_EMAIL, JIRA_API_TOKEN in .env')
const auth='Basic '+Buffer.from(process.env.JIRA_USER_EMAIL+':'+process.env.JIRA_API_TOKEN).toString('base64')
const JQL=process.argv[2]||'project = "GNOC" AND issuetype = "Change" AND created >= "2026-11-01" AND "Change type[Dropdown]" = External ORDER BY created DESC'
const out=root+'cab-reference/'
const FIELDS={
  summary:'summary',description:'description',labels:'labels',priority:'priority',assignee:'assignee',reporter:'reporter',
  created:'created',status:'status',attachment:'attachment',
  customfield_10005:'changeType',customfield_10003:'approvers',customfield_10004:'systemImpact',customfield_10060:'customerImpact',
  customfield_10006:'changeRisk',customfield_10007:'changeReason',customfield_10126:'customerNotificationRequired',
  customfield_10127:'customerNotificationSent',customfield_10044:'plannedStart',customfield_10045:'plannedEnd',
  customfield_10010:'requestType',customfield_10161:'supportRequired'
}

async function api(path,opts={}){
  const r=await fetch(base+path,{...opts,headers:{Accept:'application/json',Authorization:auth,...opts.headers}})
  if(!r.ok) throw Error(path+' '+r.status+': '+(await r.text()).slice(0,200))
  return r
}
const text=html=>(html||'').replace(/<br\s*\/?>|<\/(p|li|h\d|tr)>/gi,'\n').replace(/<[^>]+>/g,'').replace(/&nbsp;/g,' ')
  .replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/\n\s*\n+/g,'\n').trim()
const simple=v=>v==null?null:Array.isArray(v)?v.map(simple):typeof v!=='object'?v:
  v.value??v.displayName??v.name??(v.requestType?{id:v.requestType.id,name:v.requestType.name}:v)
const safe=name=>name.replace(/[<>:"/\\|?*;\x00-\x1f]/g,'_').slice(0,150)

const keys=[]
let next
do{
  const d=await (await api('/rest/api/3/search/jql',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({jql:JQL,fields:['summary'],maxResults:100,nextPageToken:next})})).json()
  keys.push(...d.issues.map(i=>i.key)); next=d.nextPageToken
}while(next)
console.log('Tickets:',keys.length)

const index=[],noMail=[]
for(const key of keys){
  const i=await (await api(`/rest/api/3/issue/${key}?fields=${Object.keys(FIELDS).join(',')},comment&expand=renderedFields`)).json()
  const dir=out+key+'/'; mkdirSync(dir,{recursive:true})
  const t={key,url:base+'/browse/'+key}
  for(const [id,name] of Object.entries(FIELDS)) if(id!=='attachment'&&id!=='description') t[name]=simple(i.fields[id])
  t.descriptionText=text(i.renderedFields.description)
  t.descriptionAdf=i.fields.description
  t.comments=(i.fields.comment?.comments||[]).map((c,n)=>({author:c.author?.displayName,created:c.created,text:text(i.renderedFields.comment?.comments?.[n]?.body)}))
  t.attachments=[]
  for(const a of i.fields.attachment||[]){
    const isMail=/\.(eml|msg)$/i.test(a.filename)||a.mimeType==='message/rfc822'
    const file=safe(a.filename)
    t.attachments.push({filename:a.filename,saved:isMail?file:null,mimeType:a.mimeType,size:a.size})
    if(isMail) writeFileSync(dir+file,Buffer.from(await (await api(`/rest/api/3/attachment/content/${a.id}`)).arrayBuffer()))
  }
  t.partnerTicket=(t.summary.match(/--\s*(.+)$/)||t.summary.match(/Ticket\s*#\s*([^|]+)/i)||[])[1]?.trim()||null
  writeFileSync(dir+'ticket.json',JSON.stringify(t,null,2))
  const mail=t.attachments.some(a=>a.saved)
  if(!mail) noMail.push({key,summary:t.summary,partnerTicket:t.partnerTicket})
  index.push({key,summary:t.summary,created:t.created,labels:t.labels,partnerTicket:t.partnerTicket,mail})
  process.stdout.write('.')
}
writeFileSync(out+'index.json',JSON.stringify(index,null,2))
writeFileSync(out+'no-mail.json',JSON.stringify(noMail,null,2))
console.log(`\nSaved ${index.length} tickets; ${index.length-noMail.length} with mail attached; ${noMail.length} without (see cab-reference/no-mail.json).`)
