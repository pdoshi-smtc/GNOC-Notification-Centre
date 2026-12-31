import {execFile} from 'node:child_process'

export const SCOPES='channels:read,groups:read,im:read,mpim:read,channels:history,groups:history,im:history,mpim:history'

const wait=ms=>new Promise(r=>setTimeout(r,ms))

// One Slack Web API call. A rate-limited call (HTTP 429 / "ratelimited") waits for Retry-After and is retried,
// so busy workspaces are read slowly instead of losing conversations.
async function api(method,token,params={},{fetch:f=fetch,sleep=wait,retries=3}={}){
  const url=new URL('https://slack.com/api/'+method)
  for(const [k,v] of Object.entries(params)) url.searchParams.set(k,v)
  for(let attempt=0;;attempt++){
    const r=await f(url,{headers:{Authorization:'Bearer '+token}})
    const data=r.status===429?{ok:false,error:'ratelimited'}:await r.json()
    if(data.ok) return data
    if(data.error==='ratelimited'&&attempt<retries){
      const after=Number(r.headers?.get?.('retry-after'))||1
      await sleep(Math.min(after,30)*1000)
      continue
    }
    throw Error(data.error||'slack_error')
  }
}

export async function exchangeCode(clientId,clientSecret,code,redirectUri){
  const body=new URLSearchParams({client_id:clientId,client_secret:clientSecret,code,redirect_uri:redirectUri})
  const r=await fetch('https://slack.com/api/oauth.v2.access',{method:'POST',body})
  const data=await r.json()
  if(!data.ok||!data.authed_user?.access_token) throw Error(data.error||'oauth_failed')
  return {token:data.authed_user.access_token,team:data.team.id,user:data.authed_user.id}
}

const userNames=new Map()   // Slack user id -> display name, kept between refreshes

// Unread conversations: every page of users.conversations, then conversations.info per conversation.
// Returns {messages, skipped}; skipped counts conversations that could not be read (so the dashboard can say so).
export async function readSlack(token,opts={}){
  const call=(m,p)=>api(m,token,p,opts)
  const channels=[]
  let cursor=''
  do{
    const page=await call('users.conversations',{types:'public_channel,private_channel,mpim,im',exclude_archived:'true',limit:'200',...(cursor?{cursor}:{})})
    channels.push(...(page.channels||[]))
    cursor=page.response_metadata?.next_cursor||''
  }while(cursor)
  const messages=[]
  let skipped=0
  for(const c of channels){
    let info
    try{info=await call('conversations.info',{channel:c.id})}catch{skipped++;continue}
    const ch=info.channel
    const latest=ch.latest
    if(!latest?.ts) continue
    if(Number(latest.ts)<=Number(ch.last_read||0)) continue
    let sender=ch.name?'#'+ch.name:'Direct message'
    if(ch.is_im){
      if(!userNames.has(ch.user)){
        try{
          const u=await call('users.info',{user:ch.user})
          userNames.set(ch.user,u.user.real_name||u.user.name||sender)
        }catch{}
      }
      sender=userNames.get(ch.user)||sender
    }
    messages.push({
      id:'slack:'+c.id+':'+latest.ts,
      sender,
      subject:(latest.text||'').slice(0,200)||'(no text)',
      folder:'Slack',
      high:false,
      time:Math.round(Number(latest.ts)*1000)
    })
  }
  return {messages,skipped}
}

export function openSlack(team,channel,ts){
  const url='slack://channel?team='+team+'&id='+channel+(ts?'&message='+ts:'')
  return new Promise((resolve,reject)=>{
    execFile('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true},err=>err?reject(err):resolve())
  })
}
