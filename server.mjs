import {createServer} from 'node:http'
import {readFileSync,writeFileSync,existsSync,renameSync,rmSync} from 'node:fs'
import {dirname,resolve} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {randomUUID} from 'node:crypto'
import {monitor} from './dashboard.mjs'
import {exchangeCode,readSlack,openSlack,SCOPES} from './slack.mjs'
import {readOpenAlerts} from './jsm.mjs'
import {jiraClient} from './jira-cab.mjs'
import {cabService} from './cab-service.mjs'
import {parseEml} from './tools/eml-to-text.mjs'
import {claudeRunner} from './claude-fill.mjs'
import {tmpdir} from 'node:os'
import {mkdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

const run=promisify(execFile)
const root=fileURLToPath(new URL('.',import.meta.url))
const token=randomUUID()
try{process.loadEnvFile(root+'.env')}catch{}
const slackPort=Number(process.env.SLACK_CALLBACK_PORT)||53682   // must match the redirect URL registered in the Slack app
const slackRedirect='http://127.0.0.1:'+slackPort+'/slack/callback'
const clientId=process.env.SLACK_CLIENT_ID
const clientSecret=process.env.SLACK_CLIENT_SECRET
const tokenFile=root+'slack-token.json'
// OAuth "state": only a Connect Slack link from this dashboard session is accepted by the callback.
const slackState=randomUUID()
let slackListening=!!(clientId&&clientSecret)
let slack
try{if(existsSync(tokenFile)) slack=JSON.parse(readFileSync(tokenFile,'utf8'))}catch{}
const jsmConfig=process.env.JIRA_BASE_URL&&process.env.JIRA_USER_EMAIL&&process.env.JIRA_API_TOKEN&&{
  baseUrl:process.env.JIRA_BASE_URL.replace(/\/$/,''),email:process.env.JIRA_USER_EMAIL,token:process.env.JIRA_API_TOKEN
}
async function outlook(id){
  try {
    const args=['-NoProfile','-NonInteractive','-STA','-File',root+'outlook.ps1']
    if(id) args.push('-OpenId',id)
    const {stdout}=await run('powershell.exe',args,{windowsHide:true,timeout:120000,maxBuffer:128*1024*1024})
    if(id) return
    const data=JSON.parse(stdout.replace(/^\uFEFF/,''))
    if(!Array.isArray(data.messages)||!data.folders) throw Error()
    return data
  }catch(e){
    throw Error(e.code===3?'Open Outlook (classic), finish signing in and keep the Inbox open. Then click Refresh.':
      'Could not read Outlook. Check the desktop connection and local PowerShell permissions, then refresh.')
  }
}
// CAB drafts: partner maintenance mails get a draft External change ticket for the user to verify and create.
const msgDir=tmpdir()+'/notification-centre-cab/'
// Saved mails and images are only needed while a draft is open: start clean, and delete a mail's folder when it is done with.
try{ rmSync(msgDir,{recursive:true,force:true}) }catch{}
mkdirSync(msgDir,{recursive:true})
function discardMailFiles(path){
  if(!path) return
  const dir=resolve(dirname(path))
  if(dir.startsWith(resolve(msgDir))&&dir!==resolve(msgDir)) try{ rmSync(dir,{recursive:true,force:true}) }catch{}
}
async function readBody(id){
  const dir=msgDir+randomUUID()+'/'
  mkdirSync(dir)
  const saved=dir+'mail.msg'
  const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-STA','-File',root+'outlook.ps1','-BodyId',id,'-SaveTo',saved,'-ImgDir',dir+'img'],
    {windowsHide:true,timeout:60000,maxBuffer:32*1024*1024})
  const body=JSON.parse(stdout.replace(/^\uFEFF/,''))
  // Attach under the mail's subject, as the hand-made CABs did
  const named=dir+(body.subject||'mail').replace(/[<>:"/\\|?*;\x00-\x1f]/g,'_').slice(0,120)+'.msg'
  let msgPath=null
  try{ renameSync(saved,named); msgPath=named }catch{ if(existsSync(saved)) msgPath=saved }
  return {...body,msgPath}
}
async function searchOutlook(q,days,inBody){
  const args=['-NoProfile','-NonInteractive','-STA','-File',root+'outlook.ps1','-Search',q,'-Days',String(days)]
  if(inBody) args.push('-InBody')
  const {stdout}=await run('powershell.exe',args,{windowsHide:true,timeout:300000,maxBuffer:16*1024*1024})
  return JSON.parse(stdout.replace(/^\uFEFF/,'')).results||[]
}
// A dropped .msg/.eml: saved for the Jira attachment, then read (.msg through Outlook, .eml directly).
async function readDropped(name,bytes){
  const safe=String(name||'mail').replace(/[<>:"/\\|?*;\x00-\x1f]/g,'_').slice(0,140)
  if(!/\.(msg|eml)$/i.test(safe)) throw Error('Drop a .msg or .eml file (drag the mail from Outlook, or save it first).')
  const dir=msgDir+randomUUID()+'/'
  mkdirSync(dir)
  const path=dir+safe
  writeFileSync(path,bytes)
  if(/\.eml$/i.test(safe)){
    const m=parseEml(bytes.toString('latin1'))
    const images=(m.images||[]).map((im,i)=>{ mkdirSync(dir+'img',{recursive:true}); const p=dir+'img/'+(i+1)+'-'+im.name.replace(/[^\w.-]/g,'_'); writeFileSync(p,im.data); return {path:p,name:im.name,size:im.data.length} })
    return {...m,images,time:Date.parse(m.date)||Date.now(),msgPath:path}
  }
  const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-STA','-File',root+'outlook.ps1','-MsgFile',path,'-ImgDir',dir+'img'],
    {windowsHide:true,timeout:60000,maxBuffer:32*1024*1024})
  return {...JSON.parse(stdout.replace(/^\uFEFF/,'')),msgPath:path}
}
// Claude Code (signed in with the user's Claude account) writes the description; set CAB_CLAUDE=off in .env to use the rules only.
const cab=jsmConfig&&cabService({readBody,jira:jiraClient(jsmConfig),stateFile:root+'cab-state.json',log:m=>console.log(m),discard:discardMailFiles,
  ai:process.env.CAB_CLAUDE==='off'?null:claudeRunner()})
async function read(){
  const mail=await outlook()
  const extra={slackClientId:slackListening?clientId:'',slackConnected:!!slack,slackScopes:SCOPES,slackRedirect,slackState}
  let messages=mail.messages
  let error=mail.error
  if(slack){
    try{
      const r=await readSlack(slack.token)
      messages=[...messages,...r.messages]
      if(r.skipped) error=error||('Slack: '+r.skipped+' conversation'+(r.skipped===1?'':'s')+' could not be checked (Slack rate limit); they are tried again next refresh.')
    }catch(e){
      error=error||('Slack: '+e.message)
    }
  }
  if(jsmConfig){
    try{
      const alerts=await readOpenAlerts(jsmConfig)
      messages=[...messages,...alerts]
    }catch(e){
      error=error||('JSM: '+e.message)
    }
  }
  // The CAB scan opens new partner mails one by one; it runs in the background so the mail list and alerts are not held up.
  if(cab) cab.scan(mail.messages).catch(e=>console.log('CAB scan: '+e.message))
  return {...mail,...extra,messages,error,cabCount:cab?cab.count():0}
}
const app=monitor(read)
const files=new Map(['index.html','style.css','client.mjs','dashboard.mjs','cab.html','cab-client.mjs'].map(f=>['/'+f,readFileSync(root+f)]))
let host
const server=createServer(async(req,res)=>{
  function send(status,body='',type='text/plain'){
    res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
      'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'})
    res.end(body)
  }
  if(req.headers.host!==host||req.headers.origin&&req.headers.origin!=='http://'+host) return send(403)
  const path=req.url==='/'?'/index.html':req.url.split('?')[0]
  if(req.method==='GET'&&files.has(path))
    return send(200,files.get(path),path.endsWith('mjs')?'text/javascript':path.endsWith('css')?'text/css':'text/html')
  if(req.headers.authorization!=='Bearer '+token) return send(403)
  const state=app.state
  if(path.startsWith('/cab/')||path==='/cab'){
    if(!cab) return send(503,'Jira is not configured (.env).')
    try{
      const json=v=>send(200,JSON.stringify(v),'application/json')
      if(req.method==='GET'&&path==='/cab') return json({drafts:cab.list(),jiraBase:jsmConfig.baseUrl,partners:cab.partners(),ai:cab.aiStatus()})
      if(req.method==='GET'&&path==='/cab/image'){
        const u=new URL(req.url,'http://x'),img=cab.image(u.searchParams.get('id'),+u.searchParams.get('n'))
        if(!img) return send(404)
        const type={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',bmp:'image/bmp',webp:'image/webp'}[img.path.split('.').pop().toLowerCase()]||'application/octet-stream'
        res.writeHead(200,{'Content-Type':type,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}); return res.end(readFileSync(img.path))
      }
      if(req.method==='POST'&&path==='/cab/ai'){ await cab.refill(req.headers['x-message']); return send(204) }
      if(req.method==='GET'&&path==='/cab/search'){
        const u=new URL(req.url,'http://x'),q=(u.searchParams.get('q')||'').trim()
        if(q.length<3) throw Error('Type at least 3 characters: a partner ticket number, subject words or the sender.')
        const days=Math.min(Math.max(parseInt(u.searchParams.get('days'))||30,1),365)
        return json({results:await searchOutlook(q,days,u.searchParams.get('body')==='1')})
      }
      if(req.method==='POST'&&path==='/cab/add-outlook'){
        const b=JSON.parse(await readJson(req))
        return json({draft:cab.view((await cab.addFromOutlook(b.id,b.partner||undefined)).id)})
      }
      if(req.method==='POST'&&path==='/cab/upload'){
        const mail=await readDropped(decodeURIComponent(req.headers['x-filename']||''),await readRaw(req,25e6))
        const e=await cab.addMail(mail,{source:'file',msgPath:mail.msgPath,partner:req.headers['x-partner']?decodeURIComponent(req.headers['x-partner']):undefined})
        return json({draft:cab.view(e.id)})
      }
      if(req.method==='POST'&&path==='/cab/paste'){
        const b=JSON.parse(await readJson(req))
        const e=await cab.addMail({from:b.from||'',subject:b.subject||'',text:b.text||'',time:Date.now()},{source:'paste',partner:b.partner||undefined})
        return json({draft:cab.view(e.id)})
      }
      if(req.method==='POST'&&path==='/cab/partner'){
        const b=JSON.parse(await readJson(req))
        return json({draft:cab.view((await cab.setPartner(b.id,b.partner)).id)})
      }
      if(req.method==='POST'&&path==='/cab/create'){
        const body=JSON.parse(await readJson(req))
        return send(200,JSON.stringify(await cab.create(body.id,body.edits||{})),'application/json')
      }
      if(req.method==='POST'&&path==='/cab/dismiss'){ cab.dismiss(req.headers['x-message']); return send(204) }
      return send(404)
    }catch(e){ return send(400,e.message) }
  }
  if(req.method==='POST'&&path==='/refresh') app.refresh()
  else if(req.method==='POST'&&path==='/open'){
    const id=req.headers['x-message']
    const msg=state.messages.find(m=>m.id===id)
    if(!msg) return send(404)
    if(msg.folder==='Alerts') return send(404)
    try{
      if(msg.folder==='Slack'){
        const [,channel,ts]=msg.id.split(':')
        await openSlack(slack.team,channel,ts)
      }else await outlook(id)
      return send(204)
    }catch{return send(409)}
  }else if(req.method!=='GET'||!['/mail','/status'].includes(path)) return send(404)
  const {messages,...summary}=state
  send(200,JSON.stringify(path==='/mail'?state:summary),'application/json')
})
function readRaw(req,limit){
  return new Promise((resolve,reject)=>{
    const parts=[];let size=0
    req.on('data',c=>{size+=c.length;if(size>limit){reject(Error('File too large'));req.destroy()}else parts.push(c)})
    req.on('end',()=>resolve(Buffer.concat(parts)))
    req.on('error',reject)
  })
}
function readJson(req){
  return new Promise((resolve,reject)=>{
    let data=''
    req.on('data',c=>{data+=c;if(data.length>1e6){reject(Error('Request too large'));req.destroy()}})
    req.on('end',()=>resolve(data||'{}'))
    req.on('error',reject)
  })
}
const slackServer=clientId&&clientSecret&&createServer(async(req,res)=>{
  const end=(status,body)=>{res.writeHead(status,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});res.end(body)}
  if(req.headers.host!=='127.0.0.1:'+slackPort) return end(403)
  const url=new URL(req.url,'http://x')
  if(req.method!=='GET'||url.pathname!=='/slack/callback') return end(404)
  const code=url.searchParams.get('code')
  if(!code) return end(400,'Missing code.')
  if(url.searchParams.get('state')!==slackState) return end(403,'This Slack link did not come from your open dashboard. Start Connect Slack from the dashboard again.')
  try{
    slack=await exchangeCode(clientId,clientSecret,code,slackRedirect)
    writeFileSync(tokenFile,JSON.stringify(slack))
    app.refresh()
    end(200,'<title>Slack connected</title>Slack connected. You can close this tab and return to the dashboard.')
  }catch{end(500,'Could not connect Slack. Close this tab and try again from the dashboard.')}
})
if(slackServer){
  slackServer.on('error',e=>{
    slackListening=false
    console.log(e.code==='EADDRINUSE'?'Slack connect is off: port '+slackPort+' is in use (is the dashboard already open?). The dashboard still runs.':'Slack connect is off: '+e.message)
  })
  slackServer.listen(slackPort,'127.0.0.1')
}
server.listen(0,'127.0.0.1',()=>{
  host='127.0.0.1:'+server.address().port
  console.log('Local Outlook dashboard running. Keep this window open. Press Ctrl+C to stop.')
  const url='http://'+host+'/#'+token
  if(process.argv.includes('--check')){
    const headers={Authorization:'Bearer '+token}
    Promise.all([fetch('http://'+host+'/mail'),app.refresh()]).then(async ([blocked])=>{
      if(cab) await cab.scanIdle()
      const data=await (await fetch('http://'+host+'/mail',{headers})).json()
      console.log({unauthorized:blocked.status,folders:data.folders,count:data.messages.length,offline:data.offline,error:data.error,cabDrafts:data.cabCount,cab:cab?cab.list().map(d=>d.partner+':'+d.decision+(d.missing?.length?' missing '+d.missing.join('/'):'')):'Jira not configured'})
      if(data.error||blocked.status!==403) process.exitCode=1
    }).finally(()=>{app.stop();server.close();slackServer&&slackServer.close()})
  }else if(process.argv.includes('--no-browser')) console.log('Open this private URL in your browser',url)
  else execFile('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true},err=>{
    if(err) console.log('Open this private URL in your browser',url)
  })
})
