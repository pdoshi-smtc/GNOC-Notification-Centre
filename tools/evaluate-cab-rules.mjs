// Runs the CAB engine over the local reference set (cab-reference/) and compares each draft with the
// real ticket: decision, planned start/end and partner ticket. Usage:
//   node tools/evaluate-cab-rules.mjs            summary per partner + failures
//   node tools/evaluate-cab-rules.mjs GNOC-13983 full draft for one ticket
import {readdirSync,readFileSync,existsSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {loadRules,draft} from '../cab.mjs'

const root=fileURLToPath(new URL('..',import.meta.url))
const R=root+'cab-reference/'

// Tickets that history created but the External parties maintenance page says to skip (user decision: follow the page).
export const EXPECT_SKIP=/Nomad|AAMG|KeyCom/i

export function readMailTxt(path){
  const raw=readFileSync(path,'utf8').replace(/^\uFEFF/,'')
  const i=raw.indexOf('\n\n')
  const head=raw.slice(0,i),text=raw.slice(i+2)
  const h=k=>(head.match(new RegExp('^'+k+': (.*)$','m'))||[])[1]||''
  return {from:h('From'),subject:h('Subject'),date:h('Date'),text}
}

export function evaluate(rules=loadRules()){
  const rows=[]
  for(const key of readdirSync(R).filter(d=>d.startsWith('GNOC')).sort()){
    const t=JSON.parse(readFileSync(R+key+'/ticket.json','utf8'))
    const mails=readdirSync(R+key).filter(f=>f.endsWith('.txt')).map(f=>({file:f,...readMailTxt(R+key+'/'+f)}))
    if(!mails.length){ rows.push({key,summary:t.summary,status:'no-mail'}); continue }
    const want={start:t.plannedStart&&Date.parse(t.plannedStart),end:t.plannedEnd&&Date.parse(t.plannedEnd)}
    const expectSkip=mails.some(m=>EXPECT_SKIP.test(m.subject+' '+t.summary))
    // A ticket passes if any of its mails gives the expected outcome (some tickets hold an original and its updates).
    const results=mails.map(m=>{
      const d=draft(m,rules)
      const r={file:m.file,subject:m.subject,decision:d.decision,partner:d.partner,reason:d.reason,d}
      if(d.data){
        r.startOk=!!d.data.start&&d.data.start===want.start
        r.endOk=!!d.data.end&&d.data.end===want.end
        r.ticketOk=!d.data.ticket||t.summary.includes(d.data.ticket.replace(/^MTT /,''))||(t.partnerTicket||'').includes(d.data.ticket)
      }
      r.decisionOk=expectSkip?d.decision==='skip':['create','update','review'].includes(d.decision)
      return r
    })
    const score=r=>(r.decisionOk?4:0)+(r.startOk?2:0)+(r.endOk?2:0)+(r.ticketOk?1:0)
    const best=results.sort((a,b)=>score(b)-score(a))[0]
    rows.push({key,summary:t.summary,want,expectSkip,...best})
  }
  return rows
}

if(process.argv[1]&&fileURLToPath(import.meta.url)===process.argv[1]){
  if(!existsSync(R)){ console.log('No cab-reference/ folder: run tools/export-cab-reference.mjs first.'); process.exit(0) }
  const only=process.argv[2]
  const rows=evaluate()
  if(only){
    const r=rows.find(x=>x.key===only)
    console.log(JSON.stringify({key:r.key,real:r.summary,decision:r.decision,reason:r.reason,want:{start:new Date(r.want.start).toISOString(),end:r.want.end&&new Date(r.want.end).toISOString()}},null,1))
    if(r.d?.summary){ console.log('\nSUMMARY: '+r.d.summary+'\nMISSING: '+r.d.missing.join(', ')+'\n\n'+r.d.descriptionText)
      const f=r.d.fields;console.log('\nFIELDS:',JSON.stringify(Object.fromEntries(Object.entries(f).filter(([k])=>k!=='description')),null,1)) }
    process.exit(0)
  }
  const by={}
  for(const r of rows){
    const p=r.partner||r.summary.split(/[:|]/)[0].trim()
    const b=by[p]??={n:0,decision:0,start:0,end:0,timed:0}
    b.n++; if(r.decisionOk) b.decision++
    if(r.d?.data){ b.timed++; if(r.startOk) b.start++; if(r.endOk) b.end++ }
  }
  console.log('partner'.padEnd(20),'tickets','decision','start','end')
  for(const [p,b] of Object.entries(by).sort((a,b)=>b[1].n-a[1].n))
    console.log(p.padEnd(20),String(b.n).padStart(7),`${b.decision}/${b.n}`.padStart(8),`${b.start}/${b.timed}`.padStart(5),`${b.end}/${b.timed}`.padStart(5))
  const tot=rows.filter(r=>r.status!=='no-mail')
  const timed=tot.filter(r=>r.d?.data)
  console.log(`\nDecision ok ${tot.filter(r=>r.decisionOk).length}/${tot.length}; start ok ${timed.filter(r=>r.startOk).length}/${timed.length}; end ok ${timed.filter(r=>r.endOk).length}/${timed.length}`)
  console.log('\nFailures:')
  for(const r of tot.filter(r=>!r.decisionOk||(r.d?.data&&(!r.startOk||!r.endOk)))){
    const got=r.d?.data?`${r.d.data.startText} → ${r.d.data.endText}`:''
    console.log(`${r.key} [${r.partner||'?'}] ${r.decision}${r.decisionOk?'':' (decision wrong)'} | got ${got} | want ${r.want.start&&new Date(r.want.start).toISOString().slice(0,16)} → ${r.want.end&&new Date(r.want.end).toISOString().slice(0,16)} | ${r.subject.slice(0,60)}`)
  }
}
