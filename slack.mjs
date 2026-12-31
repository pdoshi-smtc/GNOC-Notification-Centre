import {execFile} from 'node:child_process'

export const SCOPES='channels:read,groups:read,im:read,mpim:read,channels:history,groups:history,im:history,mpim:history'

async function api(method,token,params={}){
  const url=new URL('https://slack.com/api/'+method)
  for(const [k,v] of Object.entries(params)) url.searchParams.set(k,v)
  const r=await fetch(url,{headers:{Authorization:'Bearer '+token}})
  const data=await r.json()
  if(!data.ok) throw Error(data.error||'slack_error')
  return data
}

export async function exchangeCode(clientId,clientSecret,code,redirectUri){
  const body=new URLSearchParams({client_id:clientId,client_secret:clientSecret,code,redirect_uri:redirectUri})
  const r=await fetch('https://slack.com/api/oauth.v2.access',{method:'POST',body})
  const data=await r.json()
  if(!data.ok||!data.authed_user?.access_token) throw Error(data.error||'oauth_failed')
  return {token:data.authed_user.access_token,team:data.team.id,user:data.authed_user.id}
}

export async function readSlack(token){
  const list=await api('users.conversations',token,{types:'public_channel,private_channel,mpim,im',exclude_archived:'true',limit:'200'})
  const names=new Map()
  const messages=[]
  for(const c of list.channels||[]){
    let info
    try{info=await api('conversations.info',token,{channel:c.id})}catch{continue}
    const ch=info.channel
    const latest=ch.latest
    if(!latest?.ts) continue
    if(Number(latest.ts)<=Number(ch.last_read||0)) continue
    let sender=ch.name?'#'+ch.name:'Direct message'
    if(ch.is_im){
      if(!names.has(ch.user)){
        try{
          const u=await api('users.info',token,{user:ch.user})
          names.set(ch.user,u.user.real_name||u.user.name||sender)
        }catch{names.set(ch.user,sender)}
      }
      sender=names.get(ch.user)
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
  return messages
}

export function openSlack(team,channel,ts){
  const url='slack://channel?team='+team+'&id='+channel+(ts?'&message='+ts:'')
  return new Promise((resolve,reject)=>{
    execFile('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true},err=>err?reject(err):resolve())
  })
}
