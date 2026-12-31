const ENDPOINT='/gateway/api/jsm/ops/web/3a7467b6-6c2f-4bfc-a2d9-21020a74bee4/v1/alerts'
const MAX=2000
const QUERY='(status:open AND details.key = "Environment" AND (details.value = "Production" OR details.value = "Operations") AND tag != "autoclose_maintenance" AND (priority = "P1" OR priority = "P2" OR priority = "P3" OR priority = "P4" OR priority = "P5") AND NOT (detailsPair("incident-alert-type":"owner") OR detailsPair("incident-alert-type":"responder") OR detailsPair("incident-alert-type":"associated"))) OR (status:open AND integration.name:"External NOC")'

async function fetchPage(baseUrl,auth,offset,limit){
  const url=new URL(baseUrl+ENDPOINT)
  url.searchParams.set('sort','insertedAt')
  url.searchParams.set('limit',limit)
  url.searchParams.set('offset',offset)
  url.searchParams.set('applyVisibilityFilter','false')
  url.searchParams.set('query',QUERY)
  const r=await fetch(url,{headers:{Accept:'application/json',Authorization:'Basic '+auth}})
  if(!r.ok) throw Error('JSM alerts API '+r.status+': '+(await r.text()).slice(0,200))
  return r.json()
}

export async function readOpenAlerts({baseUrl,email,token}){
  const auth=Buffer.from(email+':'+token).toString('base64')
  const limit=100
  let offset=0,all=[],total=Infinity
  while(all.length<Math.min(total,MAX)){
    const data=await fetchPage(baseUrl,auth,offset,limit)
    const values=data.values||[]
    total=data.count??values.length
    if(!values.length) break
    all.push(...values)
    offset+=limit
    if(offset>=total) break
  }
  return all.slice(0,MAX).map(a=>({
    id:'jsm:'+(a.tinyId||a.id),
    tinyId:a.tinyId,
    sender:a.source||a.owner||'JSM',
    subject:a.message||'(no message)',
    source:a.source||'Unknown',
    priority:a.priority||'P5',
    folder:'Alerts',
    high:a.priority==='P1'||a.priority==='P2',
    time:a.createdAt||0
  }))
}
