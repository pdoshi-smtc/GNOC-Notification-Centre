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
  assert.equal(f.customfield_10010,'14')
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
  // Known gaps: Skylo end time is only in an image; AT&T/Telia free-text windows; tickets filed from updated mails.
  assert.ok(timed.filter(r=>r.startOk).length>=89,'start times')
  assert.ok(timed.filter(r=>r.endOk).length>=80,'end times')
})
