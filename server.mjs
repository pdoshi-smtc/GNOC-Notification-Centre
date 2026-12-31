import {createServer} from 'node:http'
import {readFileSync,writeFileSync,existsSync,renameSync} from 'node:fs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {randomUUID} from 'node:crypto'
import {monitor} from './dashboard.mjs'
import {exchangeCode,readSlack,openSlack,SCOPES} from './slack.mjs'
import {readOpenAlerts} from './jsm.mjs'
import {jiraClient} from './jira-cab.mjs'
import {cabService} from './cab-service.mjs'
import {tmpdir} from 'node:os'
import {mkdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'

const run=promisify(execFile)
const root=fileURLToPath(new URL('.',import.meta.url))
const token=randomUUID()
try{process.loadEnvFile(root+'.env')}catch{}
const slackPort=53682
const slackRedirect='http://127.0.0.1:'+slackPort+'/slack/callback'
const clientId=process.env.SLACK_CLIENT_ID
const clientSecret=process.env.SLACK_CLIENT_SECRET
const tokenFile=root+'slack-token.json'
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
mkdirSync(msgDir,{recursive:true})
async function readBody(id){
  const dir=msgDir+randomUUID()+'/'
  mkdirSync(dir)
  const saved=dir+'mail.msg'
  const {stdout}=await run('powershell.exe',['-NoProfile','-NonInteractive','-STA','-File',root+'outlook.ps1','-BodyId',id,'-SaveTo',saved],
    {windowsHide:true,timeout:60000,maxBuffer:32*1024*1024})
  const body=JSON.parse(stdout.replace(/^\uFEFF/,''))
  // Attach under the mail's subject, as the hand-made CABs did
  const named=dir+(body.subject||'mail').replace(/[<>:"/\\|?*;\x00-\x1f]/g,'_').slice(0,120)+'.msg'
  let msgPath=null
  try{ renameSync(saved,named); msgPath=named }catch{ if(existsSync(saved)) msgPath=saved }
  return {...body,msgPath}
}
const cab=jsmConfig&&cabService({readBody,jira:jiraClient(jsmConfig),stateFile:root+'cab-state.json',log:m=>console.log(m)})
async function read(){
  const mail=await outlook()
  const extra={slackClientId:clientId||'',slackConnected:!!slack,slackScopes:SCOPES,slackRedirect}
  let messages=mail.messages
  let error=mail.error
  if(slack){
    try{
      const slackMessages=await readSlack(slack.token)
      messages=[...messages,...slackMessages]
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
  if(cab){ try{ await cab.scan(mail.messages) }catch(e){ error=error||('CAB: '+e.message) } }
  return {...mail,...extra,messages,error,cabCount:cab?cab.count():0}
}
const app=monitor(read)
const files=new Map(['index.html','style.css','client.mjs','dashboard.mjs','cab.html','cab-client.mjs'].map(f=>['/'+f,readFileSync(root+f)]))
let host
const server=createServer(async(req,res)=>{
  function send(status,body='',type='text/plain'){
    res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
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
      if(req.method==='GET'&&path==='/cab') return send(200,JSON.stringify({drafts:cab.list(),jiraBase:jsmConfig.baseUrl}),'application/json')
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
  try{
    slack=await exchangeCode(clientId,clientSecret,code,slackRedirect)
    writeFileSync(tokenFile,JSON.stringify(slack))
    app.refresh()
    end(200,'<title>Slack connected</title>Slack connected. You can close this tab and return to the dashboard.')
  }catch{end(500,'Could not connect Slack. Close this tab and try again from the dashboard.')}
}).listen(slackPort,'127.0.0.1')
server.listen(0,'127.0.0.1',()=>{
  host='127.0.0.1:'+server.address().port
  console.log('Local Outlook dashboard running. Keep this window open. Press Ctrl+C to stop.')
  const url='http://'+host+'/#'+token
  if(process.argv.includes('--check')){
    const headers={Authorization:'Bearer '+token}
    Promise.all([fetch('http://'+host+'/mail'),app.refresh()]).then(async ([blocked])=>{
      const data=await (await fetch('http://'+host+'/mail',{headers})).json()
      console.log({unauthorized:blocked.status,folders:data.folders,count:data.messages.length,offline:data.offline,error:data.error,cabDrafts:data.cabCount,cab:cab?cab.list().map(d=>d.partner+':'+d.decision+(d.missing?.length?' missing '+d.missing.join('/'):'')):'Jira not configured'})
      if(data.error||blocked.status!==403) process.exitCode=1
    }).finally(()=>{app.stop();server.close();slackServer&&slackServer.close()})
  }else if(process.argv.includes('--no-browser')) console.log('Open this private URL in your browser',url)
  else execFile('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true},err=>{
    if(err) console.log('Open this private URL in your browser',url)
  })
})
