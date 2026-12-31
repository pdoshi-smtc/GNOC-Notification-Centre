// Draft an External CAB from one mail file with the same rules as the dashboard.
// Usage: node tools/draft-cab.mjs <mail.txt | mail.eml>
//   .txt: "From: …", "Subject: …" header lines, a blank line, then the body (as saved by tools/outlook-reference.ps1)
//   .eml: a saved Outlook/RFC 822 message
import {readFileSync} from 'node:fs'
import {loadRules,draft} from '../cab.mjs'
import {parseEml} from './eml-to-text.mjs'

const file=process.argv[2]
if(!file){ console.error('Usage: node tools/draft-cab.mjs <mail.txt|mail.eml>'); process.exit(2) }
let mail
if(/\.eml$/i.test(file)) mail=parseEml(readFileSync(file,'latin1'))
else{
  const raw=readFileSync(file,'utf8').replace(/^\uFEFF/,'').replace(/\r/g,'')
  const i=raw.indexOf('\n\n'),head=i<0?raw:raw.slice(0,i)
  const h=k=>(head.match(new RegExp('^'+k+':\\s*(.*)$','mi'))||[])[1]||''
  mail={from:h('From'),subject:h('Subject'),date:h('Date'),text:i<0?'':raw.slice(i+2)}
}
const d=draft(mail,loadRules())
console.log('DECISION:',d.decision,d.partner?'('+d.partner+')':'')
if(d.reason) console.log('REASON:',d.reason)
if(!d.summary) process.exit(0)
const rules=loadRules(),id=rules.fieldIds,f=d.fields,v=k=>f[id[k]]?.value??''
console.log('\nSUMMARY:',d.summary)
console.log('PLANNED START (UTC):',f[id.plannedStart]||'TBD')
console.log('PLANNED END (UTC):',f[id.plannedEnd]||'TBD')
console.log('CHANGE TYPE:',v('changeType'),'| APPROVER:',rules.fixed.approverName)
console.log('SYSTEM IMPACT:',v('systemImpact'),'| CUSTOMER IMPACT:',v('customerImpact'),'| RISK:',v('changeRisk'))
console.log('CHANGE REASON:',v('changeReason'),'| CUSTOMER NOTIFICATION:',v('customerNotificationRequired'),'| LABELS:',f.labels.join(', '))
if(d.missing.length) console.log('FILL IN BY HAND:',d.missing.join(', '))
console.log('\nDESCRIPTION:\n'+d.descriptionText)
