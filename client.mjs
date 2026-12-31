import {select} from './dashboard.mjs'
const $=id=>document.getElementById(id)
const token=location.hash.slice(1)||sessionStorage.getItem('access')
if(token) sessionStorage.setItem('access',token)
history.replaceState(null,'','/')
const cards=[...document.querySelectorAll('[data-view]')]
let data={messages:[]},view='',page=0,loading=false,day=0,lost=false
const size=40
const time=t=>new Date(t).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})
const rank={P1:1,P2:2,P3:3,P4:4,P5:5}
function age(ms){
 const s=Math.max(0,Math.round((Date.now()-ms)/1000))
 const d=Math.floor(s/86400),h=Math.floor(s%86400/3600),m=Math.floor(s%3600/60)
 return d?d+'d '+h+'h ago':h?h+'h '+m+'m ago':m?m+'m ago':'just now'
}
async function call(path,method='GET',headers={}){
 const r=await fetch('/'+path,{method,headers:{Authorization:'Bearer '+token,...headers}})
 if(!r.ok) throw Error()
 if(r.status!==204) return r.json()
}
function renderAlerts(){
 const alerts=data.messages.filter(m=>m.folder==='Alerts')
   .sort((a,b)=>(rank[a.priority]||9)-(rank[b.priority]||9)||b.time-a.time)
 $('alertCount').textContent=data.updated?alerts.length:'—'
 $('alertRows').replaceChildren()
 for(const a of alerts){
   const card=document.createElement('div')
   card.className='alert-card '+(a.priority||'')
   const top=document.createElement('div');top.className='alert-top'
   const badge=document.createElement('span');badge.className='priority-badge '+(a.priority||'');badge.textContent=a.priority||''
   const ageEl=document.createElement('span');ageEl.className='alert-age';ageEl.textContent=age(a.time)
   top.append(badge,ageEl)
   const msg=document.createElement('div');msg.className='alert-message';msg.textContent=a.subject
   const src=document.createElement('div');src.className='alert-source';src.textContent=a.source||a.sender
   card.append(top,msg,src)
   $('alertRows').append(card)
 }
 $('alertEmpty').hidden=!!alerts.length
 $('alertEmpty').textContent=!data.updated?'Connecting…':'No open alerts.'
}
function render(){
 const rows=data.messages.filter(m=>m.folder!=='Alerts')
 renderAlerts()
 day=new Date().setHours(0,0,0,0)
 for(const b of cards){
   b.setAttribute('aria-pressed',String(b.dataset.view===view))
   b.querySelector('strong').textContent=data.updated?select(rows,'','',b.dataset.view,day).length:'—'
 }
 const list=select(rows,$('search').value,$('folders').value,view,day)
 page=Math.max(0,Math.min(page,Math.ceil(list.length/size)-1))
 const start=page*size
 $('rows').replaceChildren()
 for(const m of list.slice(start,start+size)){
   const row=document.createElement('button')
   row.className='grid message'
   row.title='Open in Classic Outlook'
   const date=m.time?new Date(m.time):null
   const values=[m.sender||'Unknown sender',m.subject||'(No subject)',m.folder,date?(m.time>=day?time(m.time):date.toLocaleDateString([],{day:'numeric',month:'short',year:'numeric'})):'—']
   values.forEach((value,i)=>{
     const el=document.createElement('span')
     el.textContent=value
     el.title=i===3&&date?date.toLocaleString():value
     if(i===0){
       const avatar=document.createElement('b')
       avatar.textContent=value.trim().split(/\s+/).slice(0,2).map(w=>w[0]).join('').toUpperCase()
       avatar.className='tone'+(value.charCodeAt(0)%4)
       el.prepend(avatar)
     }
     if(i===1&&m.high){el.className='urgent';el.title='High priority · '+value}
     row.append(el)
   })
   row.onclick=async()=>{
     try{await call('open','POST',{'X-Message':m.id})}
     catch{alert('Unable to open this message. Refresh the list and check Classic Outlook.')}
   }
   $('rows').append(row)
 }
 $('empty').hidden=!!list.length
 $('empty').textContent=!data.updated?(data.busy?'Connecting to Classic Outlook…':'Waiting for Outlook'):rows.length?'No messages match these filters.':'No unread messages in your Inbox or subfolders.'
 $('results').textContent=list.length?(start+1)+'–'+Math.min(start+size,list.length)+' of '+list.length:''
 $('page').textContent='Page '+(page+1)
 $('prev').disabled=!page
 $('next').disabled=start+size>=list.length
}
function status(){
 const warning=lost?'Local server unavailable. Restart the dashboard launcher.':data.error||(data.offline?'Outlook is offline. Showing cached mail.':'')
 $('warning').hidden=!warning
 $('warning').textContent=warning
 $('status').textContent=warning?'Check connection':data.busy?'Refreshing…':'Connected'
 $('status').className=warning?'warn':data.busy?'':'ok'
 $('refresh').disabled=!!data.busy&&!lost
 $('updated').textContent=data.updated?'Last updated '+new Date(data.updated).toLocaleString():'Waiting for first sync'
 if(data.folders) $('source').textContent='Inbox and '+(data.folders-1)+' subfolders · Outlook (classic)'
 const cabLink=$('cabLink')
 cabLink.hidden=data.cabCount==null
 cabLink.textContent='CAB drafts'+(data.cabCount?' ('+data.cabCount+')':'')
 cabLink.toggleAttribute('data-zero',!data.cabCount)
 const link=$('slackConnect')
 link.hidden=!data.slackClientId||data.slackConnected
 if(!link.hidden) link.href='https://slack.com/oauth/v2/authorize?client_id='+data.slackClientId+'&user_scope='+data.slackScopes+'&redirect_uri='+encodeURIComponent(data.slackRedirect)+'&state='+encodeURIComponent(data.slackState||'')
}
function beep(){
 try{
   const ctx=new (window.AudioContext||window.webkitAudioContext)()
   const o=ctx.createOscillator(),g=ctx.createGain()
   o.frequency.value=880
   o.connect(g);g.connect(ctx.destination)
   g.gain.setValueAtTime(.2,ctx.currentTime)
   g.gain.exponentialRampToValueAtTime(.001,ctx.currentTime+.3)
   o.start();o.stop(ctx.currentTime+.3)
 }catch{}
}
function notify(count){
 beep()
 const el=$('toast')
 el.hidden=false
 el.textContent=count+' mail'+(count===1?'':'s')+' unread'
 el.style.animation='none'
 el.offsetHeight
 el.style.animation=''
 clearTimeout(notify.t)
 notify.t=setTimeout(()=>{el.hidden=true},8000)
}
async function sync(manual=false){
 if(loading) return
 loading=true
 try{
   const info=await call(manual?'refresh':'status',manual?'POST':'GET')
   const changed=info.updated!==data.updated
   if(changed){
     data=await call('mail')
     const current=$('folders').value
     const mail=data.messages.filter(m=>m.folder!=='Alerts')
     const paths=[...new Set(mail.map(m=>m.folder))].sort()
     $('folders').replaceChildren(new Option('All folders',''),...paths.map(p=>new Option(p,p)))
     if(paths.includes(current)) $('folders').value=current
     if(mail.length) notify(mail.length)
   }else Object.assign(data,info)
   lost=false
   if(changed||!data.updated)render()
 }catch{lost=true}finally{status();loading=false}
}
for(const b of cards)b.onclick=()=>{view=b.dataset.view;page=0;render()}
$('folders').onchange=$('search').oninput=()=>{page=0;render()}
$('prev').onclick=()=>{page--;render()}
$('next').onclick=()=>{page++;render()}
$('refresh').onclick=()=>sync(true)
setInterval(()=>{
 const s=Math.max(0,Math.ceil((data.next-Date.now())/1000))
 $('clock').textContent=lost?'Disconnected':data.busy?'Refreshing…':data.next?'Next refresh in '+Math.floor(s/60)+':'+String(s%60).padStart(2,'0'):''
 if(day!==new Date().setHours(0,0,0,0)) render()
},1000)
document.addEventListener('visibilitychange',()=>{if(!document.hidden)sync()})
setInterval(()=>sync(),2500)
sync()
