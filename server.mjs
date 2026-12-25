import {createServer} from 'node:http'
import {readFileSync} from 'node:fs'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {randomUUID} from 'node:crypto'
import {monitor} from './dashboard.mjs'
import {readOpenAlerts} from './jsm.mjs'
import {fileURLToPath} from 'node:url'

const run=promisify(execFile)
const root=fileURLToPath(new URL('.',import.meta.url))
const token=randomUUID()
try{process.loadEnvFile(root+'.env')}catch{}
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
async function read(){
  const mail=await outlook()
  if(!jsmConfig) return mail
  try{
    const alerts=await readOpenAlerts(jsmConfig)
    return {...mail,messages:[...mail.messages,...alerts]}
  }catch(e){
    return {...mail,error:mail.error||('JSM: '+e.message)}
  }
}
const app=monitor(read)
const files=new Map(['index.html','style.css','client.mjs','dashboard.mjs'].map(f=>['/'+f,readFileSync(root+f)]))
let host
const server=createServer(async(req,res)=>{
  function send(status,body='',type='text/plain'){
    res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store',
      'Content-Security-Policy':"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
      'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'})
    res.end(body)
  }
  if(req.headers.host!==host||req.headers.origin&&req.headers.origin!=='http://'+host) return send(403)
  const path=req.url==='/'?'/index.html':req.url
  if(req.method==='GET'&&files.has(path))
    return send(200,files.get(path),path.endsWith('mjs')?'text/javascript':path.endsWith('css')?'text/css':'text/html')
  if(req.headers.authorization!=='Bearer '+token) return send(403)
  const state=app.state
  if(req.method==='POST'&&path==='/refresh') app.refresh()
  else if(req.method==='POST'&&path==='/open'){
    const id=req.headers['x-message']
    const msg=state.messages.find(m=>m.id===id)
    if(!msg) return send(404)
    if(msg.folder==='Alerts') return send(404)
    try{await outlook(id);return send(204)}catch{return send(409)}
  }else if(req.method!=='GET'||!['/mail','/status'].includes(path)) return send(404)
  const {messages,...summary}=state
  send(200,JSON.stringify(path==='/mail'?state:summary),'application/json')
})
server.listen(0,'127.0.0.1',()=>{
  host='127.0.0.1:'+server.address().port
  console.log('Local Outlook dashboard running. Keep this window open. Press Ctrl+C to stop.')
  const url='http://'+host+'/#'+token
  if(process.argv.includes('--check')){
    const headers={Authorization:'Bearer '+token}
    Promise.all([fetch('http://'+host+'/mail'),app.refresh()]).then(async ([blocked])=>{
      const data=await (await fetch('http://'+host+'/mail',{headers})).json()
      console.log({unauthorized:blocked.status,folders:data.folders,count:data.messages.length,offline:data.offline,error:data.error})
      if(data.error||blocked.status!==403) process.exitCode=1
    }).finally(()=>{app.stop();server.close()})
  }else execFile('rundll32.exe',['url.dll,FileProtocolHandler',url],{windowsHide:true},err=>{
    if(err) console.log('Open this private URL in your browser',url)
  })
})
