import {test} from 'node:test'
import {createServer} from 'node:http'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {readFileSync,mkdtempSync,rmSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
test('Edge displays sample mail and filters nested folders and urgent mail',{skip:!existsSync(edge)},async t=>{
 const sample={updated:Date.now(),folders:3,next:Date.now()+300000,messages:[
   {id:'a',time:Date.now(),sender:'Alex',subject:'Invoice',folder:'Inbox',high:true},
   {id:'b',time:Date.now(),sender:'Taylor',subject:'<b>Daily</b>',folder:'Inbox / Work / Reports',high:false}
 ]}
 const server=createServer((req,res)=>{
   const file={'/':'index.html','/client.mjs':'client.mjs','/dashboard.mjs':'dashboard.mjs','/style.css':'style.css'}[req.url]
   if(file){
     res.setHeader('Content-Type',file.endsWith('html')?'text/html':file.endsWith('css')?'text/css':'text/javascript')
     let content=readFileSync(file,'utf8')
     if(file==='index.html')content+='<script type="module">const check=()=>{if(document.querySelectorAll(".message").length!==2)return;const f=document.querySelector("select");f.selectedIndex=2;f.onchange();if(document.querySelector(".message").textContent.includes("<b>Daily</b>") && document.querySelectorAll(".message").length===1){f.selectedIndex=0;f.onchange();document.querySelectorAll(".cards button")[1].click();if(document.querySelectorAll(".message").length===1 && document.querySelector(".message").textContent.includes("Invoice"))document.title="TEST PASSED"}}; setInterval(check,100)</script>'
     res.end(content)
   }else res.end(JSON.stringify(sample))
 })
 await new Promise(r=>server.listen(0,'127.0.0.1',r))
 const profile=mkdtempSync(join(tmpdir(),'mailtest-'))
 t.after(()=>{server.close();rmSync(profile,{recursive:true,force:true,maxRetries:5})})
 const {stdout}=await promisify(execFile)(edge,['--headless','--no-first-run','--disable-background-networking','--disable-extensions','--disable-gpu','--user-data-dir='+profile,'--virtual-time-budget=4000','--dump-dom','http://127.0.0.1:'+server.address().port+'/#test'],{timeout:25000,windowsHide:true})
 assert.ok(stdout.includes('<title>TEST PASSED</title>'))
})
