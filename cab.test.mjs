import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {loadRules,classify,draft,parseDate,fmtUtc} from './cab.mjs'

const rules=loadRules()
const iso=t=>new Date(t).toISOString().slice(0,16)

// Synthetic mails written in each partner's template (no real mail content).
const orange={from:'Orange Support <orange.support@orange.com>',
  subject:'PW;RLCOR4 - CSC OWF LIMOGES;T600000001;MOBIQUITHINGS;Tuesday 12/Jan/2027 at 06:00;Tuesday 12/Jan/2027 at 17:00;0h10mn0s;;Mini-failure',
  text:`Planned work N° T600000001 impacting Orange's network
Characteristics of the operation
Type: Planned work
Nature: Mobile France Intervention
Cause: Operating actions
Beginning: Tuesday 12/Jan/2027 at 06:00 (UTC + 01:00 )
End: Tuesday 12/Jan/2027 at 17:00 (UTC + 01:00 )
Duration: 10mn
Impact: Mini-failure
Number of impacted services: 1
Comment for operator affected by traffic: no impact
The services concerned by the operation are listed in the table hereafter.
ORT-MOBIQUITHINGS TP`}
const dna={from:'efecte-no-reply@dna.fi',subject:'Advance notice, Information, CT000001, Information / Tiedoksi: SGSN101 päivitys',
  text:`TICKET ID: CT000001
CHANGE ID: DNA-SCHG-0000001
BREAK START TIME: 15.12.2026 00:00 EET / 14.12.2026 22:00 UTC
BREAK END TIME: 15.12.2026 04:00 EET / 15.12.2026 02:00 UTC
DETAILS:
SGSN101 päivitetään. / Please be advised that DNA will perform SGSN101 upgrade. Should not affect customers.
This is an automatic email from https://example.invalid`}

test('parses dates in the partners\' formats and zones',()=>{
  assert.equal(iso(parseDate('12/Jan/2027 at 06:00 (UTC + 01:00 )')),'2027-01-12T05:00')
  assert.equal(iso(parseDate('14.12.2026 22:00 UTC')),'2026-12-14T22:00')
  assert.equal(iso(parseDate('EST December 10 2026 9:00 AM')),'2026-12-10T14:00')
  assert.equal(iso(parseDate('2026-12-15 07:00','Europe/Rome')),'2026-12-15T06:00')
  assert.equal(iso(parseDate('2026-07-15 07:00','Europe/Rome')),'2026-07-15T05:00')       // summer time
  assert.equal(iso(parseDate('2026-11-14 06:00','America/Los_Angeles')),'2026-11-14T14:00')
  assert.equal(iso(parseDate('03.11.2026, 09:00 PM')),'2026-11-03T21:00')
  assert.equal(iso(parseDate('25 November 2026 05:00')),'2026-11-25T05:00')
  assert.equal(iso(parseDate('04 March 11:00','UTC',Date.UTC(2026,11,31))),'2027-03-04T11:00')   // no year: next occurrence
  assert.equal(iso(parseDate('20 December 11:00','UTC',Date.UTC(2026,11,31))),'2026-12-20T11:00')
  assert.equal(fmtUtc(Date.UTC(2026,5,17,19,30)),'17-Jun-2026 19:30 UTC')
})

test('Orange mail becomes a complete External CAB draft',()=>{
  const d=draft(orange,rules)
  assert.equal(d.decision,'create')
  assert.equal(d.summary,'Orange: Planned Maintenance on Operating Actions (Mobile France Intervention) -- T600000001')
  assert.deepEqual(d.missing,[])
  const f=d.fields
  assert.equal(f.customfield_10005.value,'External')
  assert.deepEqual(f.customfield_10003,[{accountId:rules.fixed.approverAccountId}])
  assert.equal(f.customfield_10044,'2027-01-12T05:00:00.000Z')
  assert.equal(f.customfield_10045,'2027-01-12T16:00:00.000Z')
  assert.equal(f.customfield_10004.value,'Moderate / Limited')            // Mini-failure
  assert.equal(f.customfield_10126.value,'Yes')
  assert.deepEqual(f.labels,['Orange','Orange_901'])
  assert.equal(f.customfield_10010,undefined)                             // not settable via the create API
  assert.match(d.descriptionText,/1\. Basic Details[\s\S]*Start Time: 12-Jan-2027 05:00 UTC \(06:00 UTC\+01:00\)[\s\S]*6\. GNOC Remarks/)
  assert.equal(f.description.type,'doc')
})

test('DNA times come from the UTC half; upgrade sets the change reason',()=>{
  const d=draft(dna,rules)
  assert.equal(d.decision,'create')
  assert.equal(d.ticket,'CT000001')
  assert.equal(d.fields.customfield_10044,'2026-12-14T22:00:00.000Z')
  assert.equal(d.fields.customfield_10007.value,'Upgrade')
  assert.equal(d.fields.customfield_10060.value,'No Impact')
})

test('rules page exclusions, follow-ups, review cases and unknown senders',()=>{
  const c=(from,subject,text='')=>classify({from,subject,text},rules)
  assert.equal(c('orange.support@orange.com','Scheduled work on A2P SMS - maintenance','A2P SMS platform').decision,'skip')
  assert.equal(c('noreply@velosiot.com','Velos IoT Service Update Maintenance - Velos IoT Monthly Release 8.160','Service Impacted: Nomad Platform').decision,'skip')
  assert.equal(c('efecte-no-reply@dna.fi','Advance notice, Information, CT1, Information / Tiedoksi: maintenance break in DNA KeyCom').decision,'skip')
  assert.equal(c('G02689@att.com','AAMG maintenance - provisioning - CHG0000001 CMS','AAMG Provisioning').decision,'skip')
  assert.equal(c('ticketing_noreply@lumen.com','Lumen Scheduled Maintenance #: 1, Postponed').decision,'update')
  assert.equal(c('notification@syniverse.com','Syniverse Interim Planned Maintenance (CN:1-3) - SPONSORED ROAMING').decision,'update')
  assert.equal(c('serviceplatform@tisparkle.com','INC1 | TIS-26-PW0001 - Sparkle Planned - Router - * RESCHEDULE *').decision,'update')
  assert.equal(c('x@telenorconnexion.com','Maintenance','Roaming Profile 91 update').decision,'review')
  assert.equal(c('someone@example.com','Lunch?').decision,'ignore')
  const r=c('ticketing_noreply@lumen.com','Lumen Scheduled Maintenance #: 1, Scheduled')
  assert.equal(r.decision,'create')
})

test('summary does not repeat "Maintenance on Maintenance"',async()=>{
  const {summaryOf}=await import('./cab.mjs')
  assert.equal(summaryOf({partner:'Sparkle',kind:'Planned',title:'Maintenance Activity on Catania IP Router',ticket:'TIS-26-PW0227'}),
    'Sparkle: Planned Maintenance on Catania IP Router -- TIS-26-PW0227')
})

test('emergency wording gives an Emergency summary',()=>{
  const d=draft({from:'plannedmaintenance.noreply@bics.com',subject:'BICS Emergency Planned Maintenance [MTT 2026-1] Wed 11 November 2026 - Announcement',
    text:'Our reference MTT 2026-1\nStart time of the event (UTC) Wed 11 November 2026 05:00\nEnd time of the event (UTC) Wed 11 November 2026 07:00\nDescription of the Planned Maintenance:\nBICS will perform a DRA upgrade in our Marseille datacenter.\nCommunication History:'},rules)
  assert.match(d.summary,/^BICS: Emergency Maintenance on DRA Upgrade -- MTT 2026-1$/)
  assert.equal(d.fields.customfield_10045,'2026-11-11T07:00:00.000Z')
})

// Regression check against the local reference set (cab-reference/, not committed): skipped when absent.
test('reference set: decisions and times match past tickets',{skip:!existsSync(new URL('./cab-reference/',import.meta.url))&&'no cab-reference/'},async()=>{
  const {evaluate}=await import('./tools/evaluate-cab-rules.mjs')
  const rows=evaluate(rules).filter(r=>r.status!=='no-mail')
  const timed=rows.filter(r=>r.d?.data)
  assert.equal(rows.filter(r=>!r.decisionOk).length,0,'every decision matches')
  // Known gaps for the rules alone: Skylo start and end are only in an image (read by Claude); AT&T/Telia free-text windows;
  // tickets filed from updated mails.
  assert.ok(timed.filter(r=>r.startOk).length>=80,'start times')
  assert.ok(timed.filter(r=>r.endOk).length>=80,'end times')
})

test('description text round-trips to Jira ADF',async()=>{
  const {textToAdf}=await import('./cab.mjs')
  const adf=textToAdf('1. Basic Details\n\t• Type: Planned Maintenance\n\t• Nature: X\n2. Time Window\n\t• Start Time: 12-Jan-2027 05:00 UTC')
  assert.deepEqual(adf.content.map(n=>n.type),['orderedList','bulletList','orderedList','bulletList'])
  assert.equal(adf.content[1].content.length,2)
  assert.equal(adf.content[2].attrs.order,2)
  assert.equal(adf.content[3].content[0].content[0].content[0].text,'Start Time: 12-Jan-2027 05:00 UTC')
})

test('CAB service: drafts partner mail, needs verification, creates once and attaches the mail',async()=>{
  const {cabService}=await import('./cab-service.mjs')
  const created=[],attached=[]
  const jira={baseUrl:'https://jira.example',myself:async()=>({accountId:'me-1'}),
    findByPartnerTicket:async t=>t==='T600000001'?[]:[{key:'GNOC-1',status:'Open'}],
    createIssue:async f=>{created.push(f);return 'GNOC-99'},attach:async(k,p)=>attached.push([k,p])}
  const svc=cabService({rules,jira,readBody:async()=>({...orange,time:5,msgPath:'C:/tmp/mail.msg'})})
  await svc.scan([{id:'m1',folder:'Inbox',sender:'Orange Support',email:'orange.support@orange.com',subject:orange.subject,time:5},
    {id:'m2',folder:'Inbox',sender:'Colleague',email:'someone@example.com',subject:'Lunch',time:6}])
  const list=svc.list()
  assert.equal(list.length,1)
  assert.equal(list[0].decision,'create')
  assert.equal(list[0].fields.start,'2027-01-12T05:00:00.000Z')
  assert.equal(svc.count(),1)
  await assert.rejects(svc.create('m1',{}),/Confirm/)
  await assert.rejects(svc.create('m1',{verified:true,summary:'Orange: Planned Maintenance on TBD -- T600000001'}),/TBD/)
  const r=await svc.create('m1',{verified:true,summary:'Orange: edited',start:'2027-01-12T06:00:00Z',changeRisk:'Low',labels:['Orange'],description:'1. Basic Details\n\t• Type: Planned'})
  assert.equal(r.key,'GNOC-99')
  assert.equal(created[0].summary,'Orange: edited')
  assert.equal(created[0].customfield_10044,'2027-01-12T06:00:00.000Z')
  assert.equal(created[0].customfield_10006.value,'Low')
  assert.deepEqual(created[0].assignee,{accountId:'me-1'})
  assert.deepEqual(created[0].labels,['Orange'])
  assert.deepEqual(attached,[['GNOC-99','C:/tmp/mail.msg']])
  assert.equal(svc.list().length,0)                         // handled drafts leave the list
  await assert.rejects(svc.create('m1',{verified:true}),/Already created/)
})

test('mails added by hand: unknown sender asks for a partner; skipped notices still draft; dismissed mail comes back',async()=>{
  const {cabService}=await import('./cab-service.mjs')
  const jira={baseUrl:'https://jira.example',myself:async()=>({accountId:'me'}),findByPartnerTicket:async()=>[],
    createIssue:async()=>'GNOC-5',attach:async()=>{}}
  const svc=cabService({rules,jira,readBody:async id=>({...orange,time:9,msgPath:'C:/tmp/'+id+'.msg'})})
  // pasted mail from an unknown carrier
  const e=await svc.addMail({from:'noc@newcarrier.example',subject:'Planned maintenance on core router',
    text:'Start Time: 2027-01-20 22:00 UTC\nEnd Time: 2027-01-21 02:00 UTC'},{source:'paste'})
  assert.equal(svc.view(e.id).decision,'needs-partner')
  const p=await svc.setPartner(e.id,'NewCarrier')
  const v=svc.view(p.id)
  assert.equal(v.decision,'manual')
  assert.equal(v.fields.start,'2027-01-20T22:00:00.000Z')
  assert.deepEqual(v.fields.labels,['NewCarrier'])
  assert.equal(v.attachable,false)
  // a notice the rules page excludes still drafts when added by hand, with the reason kept
  const n=await svc.addMail({from:'noreply@velosiot.com',subject:'Velos IoT Service Update Maintenance - Velos IoT Monthly Release 8.160',
    text:'Service Impacted: Nomad Platform\nStart Time: January 5, 2027 09:00 UTC\nEnd Time: January 5, 2027 13:00 UTC'},{source:'file',msgPath:'C:/tmp/x.msg'})
  assert.equal(svc.view(n.id).decision,'manual')
  assert.match(svc.view(n.id).reason,/Rules page says no CAB: Nomad/)
  // picked from the Outlook search after being dismissed
  await svc.scan([{id:'o1',folder:'Inbox',email:'orange.support@orange.com',subject:orange.subject,time:9}])
  svc.dismiss('o1')
  assert.equal(svc.view('o1'),undefined)
  const back=await svc.addFromOutlook('o1')
  assert.equal(svc.view(back.id).decision,'create')
  assert.equal(svc.view(back.id).source,'search')
  await svc.create('o1',{verified:true})
  await assert.rejects(svc.addFromOutlook('o1'),/already created/)
})

const aiAnswer={activityTitle:'Router Software Upgrade (Marseille-Paris)',type:'Planned Maintenance',nature:'Router software upgrade',cause:'Service improvement',
  geo:'Marseille-Paris',platform:'BICS transport',equipment:'Router',services:'LTE Transport 1000648396',activity:['BICS will upgrade router software.'],
  serviceImpact:'Not impacted; loss of redundancy',trafficImpact:'No interruption',customerImpact:'None expected',actionRequired:'No',
  remarks:['Stated downtime 1 hour'],startUtc:'2027-01-12T05:00Z',endUtc:'2027-01-12T17:00Z',partnerTicket:'T600000001',warnings:[]}

test('Claude answer: description and title from Claude, rules keep times; disagreements become warnings',async()=>{
  const {mergeAi,parseReply}=await import('./claude-fill.mjs')
  const d=draft(orange,rules)
  const entry={partner:d.partner,ticket:d.ticket,mail:orange,fields:d.fields,summary:d.summary}
  const m=mergeAi(entry,aiAnswer,rules)
  assert.equal(m.summary,'Orange: Planned Maintenance on Router Software Upgrade (Marseille-Paris) -- T600000001')
  assert.equal(m.fields.customfield_10044,'2027-01-12T05:00:00.000Z')             // rules start kept
  assert.equal(m.fields.customfield_10045,'2027-01-12T16:00:00.000Z')             // rules end kept…
  assert.match(m.aiWarnings.join(' '),/end as 12-Jan-2027 17:00 UTC/)            // …and the disagreement is flagged
  assert.match(m.description,/Geo Area: Marseille-Paris[\s\S]*Service Impact: Not impacted; loss of redundancy/)
  assert.equal(m.fields.customfield_10005.value,'External')                       // fixed fields untouched
  // no times from the rules: Claude's are used, with a warning
  const gap=mergeAi({...entry,fields:{...d.fields,customfield_10044:undefined,customfield_10045:undefined}},aiAnswer,rules)
  assert.equal(gap.fields.customfield_10045,'2027-01-12T17:00:00.000Z')
  assert.match(gap.aiWarnings.join(' '),/taken from Claude/)
  // CLI envelope with a fenced JSON reply
  assert.equal(parseReply('{"type":"result","is_error":false,"result":"```json\\n{\\"a\\":1}\\n```"}').a,1)
  assert.throws(()=>parseReply('{"is_error":true,"result":"Not logged in"}'),/Not logged in/)
})

test('service: Claude fills drafts in the background; a failure keeps the rules description',async()=>{
  const {cabService}=await import('./cab-service.mjs')
  const jira={baseUrl:'x',myself:async()=>({accountId:'me'}),findByPartnerTicket:async()=>[],createIssue:async()=>'GNOC-1',attach:async()=>{}}
  let fail=false
  const ai={available:async()=>true,fill:async()=>{ if(fail) throw Error('Not signed in'); return aiAnswer }}
  const svc=cabService({rules,jira,ai,readBody:async()=>({...orange,time:1})})
  await svc.scan([{id:'a',folder:'Inbox',email:'orange.support@orange.com',subject:orange.subject,time:1}])
  await svc.idle()
  let v=svc.view('a')
  assert.equal(v.ai.status,'done')
  assert.match(v.summary,/Router Software Upgrade/)
  fail=true
  await svc.refill('a'); await svc.idle()
  v=svc.view('a')
  assert.equal(v.ai.status,'failed')
  assert.match(v.ai.error,/Not signed in/)
  assert.match(v.summary,/Router Software Upgrade/)                                // last good description kept
  // without Claude the rules draft is used as before
  const plain=cabService({rules,jira,ai:{available:async()=>false,fill:async()=>aiAnswer},readBody:async()=>({...orange,time:1})})
  await plain.scan([{id:'b',folder:'Inbox',email:'orange.support@orange.com',subject:orange.subject,time:1}])
  assert.equal(plain.view('b').ai.status,'off')
  assert.equal(plain.aiStatus().enabled,false)
})

test('Skylo times come only from the mail body/image, never the subject; images go to Claude',async()=>{
  const {buildMessage,pickImages}=await import('./claude-fill.mjs')
  const skylo={from:'Skylo NOC <noc-team@skylo.tech>',subject:'Planned Network Maintenance Notification - Dec 29, 2026; 17:00 UTC.',
    text:'Dear Team,\nThis is to notify you that our Network Operations Management team has approved a Change Request to commence the software upgrades across our network.\nFor further details, please refer to the Change notification below.'}
  const d=draft(skylo,rules)
  assert.equal(d.data.start,null)                                                    // subject time is not used
  assert.deepEqual(d.missing.slice(0,2),['Planned start','Planned end'])
  const imgs=[{path:'a/logo.png',size:3000},{path:'a/table.png',size:91000},{path:'a/sig.png',size:57000},{path:'a/doc.pdf',size:90000}]
  assert.deepEqual(pickImages(imgs).map(i=>i.path),['a/table.png','a/sig.png'])     // tiny logos and non-images skipped
  const msg=JSON.parse(buildMessage({partner:'Skylo',mail:skylo,fields:d.fields,images:imgs},()=>Buffer.from('PNG')))
  const content=msg.message.content
  assert.equal(content[0].type,'text')
  assert.match(content[0].text,/2 image\(s\) from the email body/)
  assert.deepEqual(content.slice(1).map(c=>[c.type,c.source.media_type,c.source.data]),[['image','image/png','UE5H'],['image','image/png','UE5H']])
})

// ---------- review fixes ----------

test('#12 ISO 8601 date-times keep their time and zone',()=>{
  assert.equal(iso(parseDate('2026-11-15T19:00:00Z')),'2026-11-15T19:00')
  assert.equal(iso(parseDate('2026-11-15T19:00:00.000Z')),'2026-11-15T19:00')
  assert.equal(iso(parseDate('2026-11-15T19:00:00+01:00')),'2026-11-15T18:00')
})

test('#1 Claude CLI: finds claude.exe from npm, the native installer or PATH; no long or empty argument is lost',async()=>{
  const {findCli,cliArgs}=await import('./claude-fill.mjs')
  const has=set=>p=>set.has(p.replace(/\//g,'\\'))
  const env={APPDATA:'C:\\U\\AppData\\Roaming',USERPROFILE:'C:\\U',PATH:'C:\\tools;C:\\bin'}
  assert.match(findCli(env,has(new Set(['C:\\U\\.local\\bin\\claude.exe']))),/\.local[\\/]bin[\\/]claude\.exe$/)
  assert.match(findCli(env,has(new Set(['C:\\bin\\claude.exe']))),/^C:\\bin[\\/]claude\.exe$/)
  assert.equal(findCli(env,()=>false),'claude')
  assert.equal(findCli({...env,CAB_CLAUDE_CLI:'D:\\x\\claude.exe'},()=>false),'D:\\x\\claude.exe')
  const exe=cliArgs({model:'sonnet',systemFile:'C:\\t\\sp.txt',shell:false}),cmd=cliArgs({model:'sonnet',systemFile:'C:\\t\\sp.txt',shell:true})
  assert.equal(exe[exe.indexOf('--tools')+1],'')
  assert.equal(cmd[cmd.indexOf('--tools')+1],'""')                                  // survives cmd.exe
  assert.ok(exe.includes('--system-prompt-file')&&!exe.includes('--system-prompt'))
  assert.ok(cmd.every(a=>!/\s/.test(a)||a==='""'))                                   // nothing for cmd to split
})

test('#3 an Emergency CAB stays Emergency after Claude writes the description',async()=>{
  const {mergeAi}=await import('./claude-fill.mjs')
  const entry={partner:'Rogers For Business',kind:'Emergency',ticket:'P01261106',mail:{subject:'x'},summary:'Rogers For Business: Emergency Maintenance on X -- P01261106',
    fields:{customfield_10044:'2027-01-12T05:00:00.000Z',customfield_10045:'2027-01-12T06:00:00.000Z'}}
  const m=mergeAi(entry,{...aiAnswer,type:'Unplanned outage repair',partnerTicket:'P01261106',startUtc:null,endUtc:null},rules)
  assert.match(m.summary,/^Rogers For Business: Emergency Maintenance on /)
})

function fakeJira(over={}){
  const calls={create:0,lookups:[]}
  return {calls,jira:{baseUrl:'x',myself:async()=>({accountId:'me'}),
    findByPartnerTicket:async t=>{ calls.lookups.push(t); return over.existing?.[t]||[] },
    createIssue:async()=>{ calls.create++; await new Promise(r=>setTimeout(r,20)); return 'GNOC-'+calls.create },attach:async()=>{}}}
}
const skyloMail={from:'Skylo NOC <noc-team@skylo.tech>',subject:'Planned Network Maintenance Notification - Dec 29, 2026; 17:00 UTC.',
  text:'Dear Team,\nApproved a Change Request to commence the software upgrades across our network.',time:1}

test('#2 a late Claude result never overwrites a newer draft',async()=>{
  const {cabService}=await import('./cab-service.mjs')
  let release
  const gate=new Promise(r=>{ release=r })
  let first=true
  const ai={available:async()=>true,fill:async()=>{ if(first){ first=false; await gate; return {...aiAnswer,activityTitle:'Old Answer'} } return {...aiAnswer,activityTitle:'New Answer'} }}
  const {jira}=fakeJira()
  const svc=cabService({rules,jira,ai,readBody:async()=>({})})
  const e=await svc.addMail({from:'noc@newcarrier.example',subject:'Planned maintenance on core router',text:'Start Time: 2027-01-20 22:00 UTC\nEnd Time: 2027-01-21 02:00 UTC'},{source:'paste',partner:'CarrierA'})
  await new Promise(r=>setTimeout(r,5))                                              // first fill is now waiting
  await svc.setPartner(e.id,'CarrierB')                                              // user re-drafts meanwhile
  release(); await svc.idle()
  const v=svc.view(e.id)
  assert.equal(v.partner,'CarrierB')
  assert.match(v.summary,/^CarrierB: .*New Answer/)
})

test('#4 a ticket number only Claude found still gets the duplicate-CAB check',async()=>{
  const {cabService}=await import('./cab-service.mjs')
  const {jira,calls}=fakeJira({existing:{'SKY-123':[{key:'GNOC-777',status:'Open'}]}})
  const ai={available:async()=>true,fill:async()=>({...aiAnswer,partnerTicket:'SKY-123',startUtc:'2026-12-29T17:00Z',endUtc:'2026-12-29T20:00Z'})}
  const svc=cabService({rules,jira,ai,readBody:async()=>skyloMail})
  await svc.scan([{id:'s',folder:'Inbox',email:'noc-team@skylo.tech',subject:skyloMail.subject,time:1}]); await svc.idle()
  const v=svc.view('s')
  assert.equal(v.ticket,'SKY-123')
  assert.deepEqual(v.existing.map(x=>x.key),['GNOC-777'])
  assert.deepEqual(calls.lookups,['SKY-123'])
})

test('#5 the scan runs one at a time and a mail that cannot be opened is retried later, not on every refresh',async()=>{
  const {cabService}=await import('./cab-service.mjs')
  let t=0,reads=0
  const svc=cabService({rules,jira:fakeJira().jira,now:()=>t,readBody:async()=>{ reads++; throw Error('locked') }})
  const msg=[{id:'x',folder:'Inbox',email:'orange.support@orange.com',subject:orange.subject,time:1}]
  const p1=svc.scan(msg),p2=svc.scan(msg)                                             // overlapping refreshes
  assert.equal(p1,p2)
  await svc.scanIdle()
  assert.equal(reads,1)
  await svc.scan(msg); assert.equal(reads,1)                                          // within 5 minutes: skipped
  t=6*60000; await svc.scan(msg); assert.equal(reads,2)                               // retried after the back-off
  t=12*60000; await svc.scan(msg); assert.equal(reads,2)                              // next gap is 10 minutes
})

test('#6 saved mail files are deleted for ignored, created and dismissed mails',async()=>{
  const {cabService}=await import('./cab-service.mjs')
  const gone=[]
  const bodies={o:{...orange,msgPath:'T/o/m.msg'},i:{from:'Colleague <someone@example.com>',subject:'Lunch',text:'x',msgPath:'T/i/m.msg'},d:{...dna,msgPath:'T/d/m.msg'}}
  const svc=cabService({rules,jira:fakeJira().jira,discard:p=>gone.push(p),readBody:async id=>bodies[id]})
  await svc.scan([{id:'o',email:'orange.support@orange.com',subject:orange.subject},{id:'i',email:'orange.support@orange.com',subject:orange.subject},{id:'d',email:'efecte-no-reply@dna.fi',subject:dna.subject}])
  await svc.create('o',{verified:true})
  svc.dismiss('d')
  // "i" looked like an Orange notice in the list but its body is not a partner mail: ignored, and its files deleted at once
  assert.deepEqual(gone.sort(),['T/d/m.msg','T/i/m.msg','T/o/m.msg'])
})

test('#7 two Create clicks for the same draft make one Jira issue',async()=>{
  const {cabService}=await import('./cab-service.mjs')
  const {jira,calls}=fakeJira()
  const svc=cabService({rules,jira,readBody:async()=>orange})
  await svc.scan([{id:'o',email:'orange.support@orange.com',subject:orange.subject}])
  const results=await Promise.allSettled([svc.create('o',{verified:true}),svc.create('o',{verified:true})])
  assert.equal(calls.create,1)
  assert.deepEqual(results.map(r=>r.status).sort(),['fulfilled','rejected'])
  assert.match(results.find(r=>r.status==='rejected').reason.message,/already being created/)
})

test('#8 Claude is re-checked: installing it later works without a restart',async()=>{
  const {cabService}=await import('./cab-service.mjs')
  let installed=false,t=0
  const ai={available:async()=>installed,fill:async()=>aiAnswer}
  const svc=cabService({rules,jira:fakeJira().jira,ai,now:()=>t,readBody:async()=>orange})
  await svc.scan([{id:'o',email:'orange.support@orange.com',subject:orange.subject}])
  assert.equal(svc.view('o').ai.status,'off')
  installed=true
  await svc.refill('o'); await svc.idle()                                             // Re-write checks again
  assert.equal(svc.view('o').ai.status,'done')
})
