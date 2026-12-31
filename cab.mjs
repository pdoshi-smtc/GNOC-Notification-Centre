// Automatic External CAB drafts: classify a partner maintenance mail, extract its values with the
// rules in cab-rules/partners.json, and render the summary, description (Jira ADF) and fields.
// Pure functions, no I/O except loadRules().
import {readFileSync} from 'node:fs'

export function loadRules(path=new URL('./cab-rules/partners.json',import.meta.url)){
  return JSON.parse(readFileSync(path,'utf8'))
}

const re=(src,flags='i')=>new RegExp(src,flags)
const clean=s=>(s||'').replace(/\r/g,'').replace(/[\u00a0\u200c\u200b\u034f]/g,' ').replace(/[ \t]+/g,' ').replace(/ *\n */g,'\n').trim()
const oneLine=s=>clean(s).replace(/\s*\n\s*/g,' ')
export const TBD='TBD'

// ---------- partner matching and classification ----------

export function findPartner(mail,rules){
  const from=(mail.from||'').toLowerCase()
  const byDomain=rules.partners.find(p=>p.match.from.some(d=>from.includes(d.toLowerCase())))
  if(byDomain) return byDomain
  // Forwarded mail: look for the partner's domain in the body's From: lines
  const fwd=(mail.text||'').match(/^\s*From:.*$/gim)?.join(' ').toLowerCase()||''
  return rules.partners.find(p=>p.match.from.some(d=>fwd.includes(d.toLowerCase())))||null
}

function firstMatch(list,subject,text){
  for(const r of list||[]){
    const hay=r.scope==='text'?subject+'\n'+text:subject
    if(re(r.pattern).test(hay)) return r
  }
}

// decision: 'create' | 'update' | 'skip' | 'review' | 'ignore'
export function classify(mail,rules){
  const partner=findPartner(mail,rules)
  if(!partner) return {decision:'ignore',reason:'Not from a known maintenance partner.'}
  if(partner.match.subject&&!re(partner.match.subject).test(mail.subject||''))
    return {partner:partner.name,decision:'ignore',reason:'Mail from '+partner.name+' that does not look like a maintenance notice.'}
  const subject=mail.subject||'',text=clean(mail.text)
  const ex=firstMatch(partner.exclude,subject,text)
  if(ex) return {partner:partner.name,decision:'skip',reason:ex.reason}
  if(partner.update&&re(partner.update).test(subject+(partner.updateScope==='text'?'\n'+text:'')))
    return {partner:partner.name,decision:'update',reason:'Follow-up to an earlier notice (rescheduled, modified or cancelled).'}
  const rv=firstMatch(partner.review,subject,text)
  if(rv) return {partner:partner.name,decision:'review',reason:rv.reason}
  return {partner:partner.name,decision:'create',reason:partner.remark||''}
}

// ---------- dates ----------

const MONTHS={jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12,
  janv:1,fevr:2,févr:2,mars:3,avr:4,mai:5,juin:6,juil:7,aout:8,août:8,sept:9,okt:10,maj:5}
const ZONES={UTC:0,GMT:0,Z:0,EST:-300,EDT:-240,CST:-360,CDT:-300,PST:-480,PDT:-420,CET:60,CEST:120,EET:120,EEST:180}
const IANA={ET:'America/New_York',CT:'America/Chicago',PT:'America/Los_Angeles'}

function tzOffsetMinutes(utcMs,tz){
  const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:tz,hourCycle:'h23',year:'numeric',month:'2-digit',
    day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}).formatToParts(utcMs).map(x=>[x.type,x.value]))
  return (Date.UTC(+p.year,p.month-1,+p.day,+p.hour,+p.minute,+p.second)-utcMs)/60000
}
function zonedToUtc(y,mo,d,h,mi,tz){
  const local=Date.UTC(y,mo-1,d,h,mi)
  let t=local
  for(let i=0;i<2;i++) t=local-tzOffsetMinutes(t,tz)*60000
  return t
}

// Forgiving date parser for the formats partners use. Returns epoch ms (UTC) or null.
// defaultTz: IANA zone or 'UTC', used when the string carries no zone of its own.
// ref: when the mail arrived, used to supply a missing year (the next such date on or after ~60 days before ref).
export function parseDate(str,defaultTz='UTC',ref=Date.now()){
  if(!str) return null
  // ISO 8601 ("2026-11-15T19:00:00Z", "…T19:00+01:00"): split date and time, and read a trailing Z as UTC
  const iso=String(str).replace(/(\d{1,2}:\d{2}:\d{2})\.\d+/g,'$1').replace(/(\d{4}-\d{2}-\d{2})T(\d{1,2}:\d{2})/g,'$1 $2').replace(/(\d{1,2}:\d{2}(?::\d{2})?)Z\b/g,'$1 UTC')
  let s=' '+iso.replace(/\bat\b/gi,' ').replace(/[,;()]/g,' ')+' '
  let offset=null,tz=null
  const off=s.match(/(?:UTC|GMT)?\s*([+-])\s?(\d{1,2}):?(\d{2})\s/)
  if(off&&/\d{1,2}:\d{2}.*[+-]\s?\d/.test(s)){ offset=(off[1]==='-'?-1:1)*(+off[2]*60+ +off[3]); s=s.replace(off[0],' ') }
  if(offset===null){
    const z=s.match(/\b(UTC|GMT|Z|EST|EDT|CST|CDT|PST|PDT|CET|CEST|EET|EEST|ET|CT|PT)\b/)
    if(z){ if(z[1] in ZONES) offset=ZONES[z[1]]; else tz=IANA[z[1]] }
  }
  const time=s.match(/\b(\d{1,2})[:.](\d{2})(?::\d{2})?\s*([AP]\.?M\.?)?(?=\s|$)/i)
  let h=0,mi=0
  if(time){
    h=+time[1]; mi=+time[2]
    const ap=time[3]?.[0]?.toUpperCase()
    if(ap==='P'&&h<12) h+=12
    if(ap==='A'&&h===12) h=0
    s=s.replace(time[0],' ')
  }else{
    const ap=s.match(/\b(\d{1,2})\s*([ap])\.?m\.?\b/i)
    if(ap){ h=+ap[1]%12+(ap[2].toLowerCase()==='p'?12:0); s=s.replace(ap[0],' ') }
  }
  let y,mo,d
  const name=s.match(/\b([a-zéû]{3,9})\.?\b/gi)?.map(w=>w.toLowerCase()).find(w=>MONTHS[w]||MONTHS[w.slice(0,3)])
  const nums=(s.match(/\d+/g)||[]).map(Number)
  if(name){
    mo=MONTHS[name]||MONTHS[name.slice(0,3)]
    y=nums.find(n=>n>1900); d=nums.find(n=>n>=1&&n<=31&&n!==y)
    if(!y&&d){ const r=new Date(ref); y=r.getUTCFullYear(); if(Date.UTC(y,mo-1,d)<ref-60*86400000) y++ }
  }else{
    const iso=s.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/)
    const eu=s.match(/(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/)
    if(iso){ y=+iso[1]; mo=+iso[2]; d=+iso[3] }
    else if(eu){ d=+eu[1]; mo=+eu[2]; y=+eu[3]; if(y<100) y+=2000 }
  }
  if(!y||!mo||!d) return null
  if(offset!==null) return Date.UTC(y,mo-1,d,h,mi)-offset*60000
  const zone=tz||(defaultTz&&defaultTz!=='UTC'?defaultTz:null)
  return zone?zonedToUtc(y,mo,d,h,mi,zone):Date.UTC(y,mo-1,d,h,mi)
}

const MON=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
const pad=n=>String(n).padStart(2,'0')
export const fmtUtc=t=>{const d=new Date(t);return `${pad(d.getUTCDate())}-${MON[d.getUTCMonth()]}-${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`}
export const fmtDay=t=>{const d=new Date(t);return `${pad(d.getUTCDate())}-${MON[d.getUTCMonth()]}-${d.getUTCFullYear()}`}
export function fmtDuration(ms){
  const m=Math.round(ms/60000),d=Math.floor(m/1440),h=Math.floor(m%1440/60),r=m%60
  return (d?d+'d ':'')+h+'h '+pad(r)+'m'
}

// ---------- extraction ----------

function capture(src,hay){
  if(!src) return null
  if(src.startsWith('all:')){   // every match, joined
    const vals=[...hay.matchAll(re(src.slice(4),'gi'))].map(m=>(m[1]??m[0]).trim()).filter(Boolean)
    return vals.length?[...new Set(vals)].join(', '):null
  }
  const m=hay.match(re(src))
  if(!m) return null
  const groups=m.slice(1).filter(g=>g!==undefined)
  return groups.length?groups.join(' ').trim():m[0].trim()
}

const FILTERS={
  title:s=>{
    const allCaps=s===s.toUpperCase()
    return s.replace(/[\wÀ-ÿ]+/g,w=>{
      if(allCaps) return w.length<=3&&!/^(AND|THE|FOR|ON|OF|IN|TO|AT)$/.test(w)?w:w.charAt(0)+w.slice(1).toLowerCase()
      return /^(and|the|for|on|of|in|to|at|a|an|with)$/.test(w)?w:w.charAt(0).toUpperCase()+w.slice(1)
    }).replace(/^./,c=>c.toUpperCase())
  },
  rest:s=>{const t=oneLine(s);const m=t.match(/^.+?[.!?]\s+(.+)$/);return m?m[1]:''},
  cap:s=>s.charAt(0).toUpperCase()+s.slice(1),
  line:s=>oneLine(s),
  sentence:s=>{const t=oneLine(s);const m=t.match(/^(.+?[.!?])(\s|$)/);return m?m[1]:t},
  short:s=>{const t=oneLine(s);if(t.length<=110) return t;const c=t.slice(0,110);return c.slice(0,c.lastIndexOf(' '))+'…'},
  en:s=>{const parts=oneLine(s).split(/\s+\/\s+/);return parts[parts.length-1]},
  nodot:s=>s.replace(/[.\s]+$/,''),
  upperfirst:s=>s.replace(/^\w/,c=>c.toUpperCase())
}

function fill(tpl,vars,translate){
  if(tpl==null) return null
  if(typeof tpl==='string'&&tpl.includes('||')){   // fallbacks: first alternative whose placeholders are all present
    for(const alt of tpl.split('||')){ const v=fill(alt,vars,translate); if(v!==TBD) return v }
    return TBD
  }
  if(Array.isArray(tpl)) return tpl.filter(t=>[...t.matchAll(/\{([\w.]+)[|}]/g)].every(m=>vars[m[1]]!=null&&vars[m[1]]!=='')).map(t=>fill(t,vars,translate))
  const names=[...tpl.matchAll(/\{([\w.]+)[|}]/g)].map(m=>m[1])
  const has=n=>vars[n]!=null&&vars[n]!==''
  // Any missing placeholder makes the whole template TBD (so "Circuit ID {circuit}" never prints half-empty)
  if(names.length&&!names.every(has)) return TBD
  let missing=false
  let out=tpl.replace(/\{([\w.]+)((?:\|\w+)*)\}/g,(_,name,fl)=>{
    let v=vars[name]
    if(v==null||v===''){ missing=true; return '' }
    v=String(v)
    for(const [from,to] of Object.entries(translate||{})) v=v.replace(re('\\b'+from.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\b','gi'),to)
    for(const f of fl.split('|').filter(Boolean)) v=FILTERS[f]?FILTERS[f](v):v
    return v
  })
  out=oneLine(out)
  // A template that only had empty placeholders becomes TBD; one with some literal text keeps it.
  if(missing&&!out.replace(/[\s()\-–:,.\/|]+/g,'')) return Array.isArray(tpl)?null:TBD
  return out.replace(/\(\s*\)/g,'').replace(/\s+([,.])/g,'$1').trim()||TBD
}

export function parse(mail,partner,rules){
  const subject=mail.subject||''
  const text=clean(mail.text)
  const hay=subject+'\n'+text
  const vars={partner:partner.display||partner.name,subject}
  for(const [k,src] of Object.entries(partner.fields||{})) vars[k]=capture(src,hay)
  vars.ticket=capture(partner.ticket,hay)
  const tz=partner.tz||'UTC'
  let startRaw,endRaw
  if(partner.window){
    const all=[...hay.matchAll(re(partner.window,'gi'))].map(m=>{
      let s=m.groups?.start??m[1],e=m.groups?.end??m[2]
      // e.g. Telia "2026-11-15, from 19:00 to 22:00": the end has only a time, so borrow the start date
      if(m.groups?.date){ s=m.groups.date+' '+s; e=m.groups.date+' '+e }
      return [s,e]
    })
    // Same window repeated (e.g. Lumen lists GMT then EST rows) is not an alternate
    const seen=new Set(),uniq=all.filter(([s,e])=>{const k=parseDate(s,tz)+'|'+parseDate(e,tz);if(seen.has(k))return false;seen.add(k);return true})
    if(uniq.length){ [startRaw,endRaw]=uniq[0]
      if(uniq.length>1) vars.alternates=uniq.slice(1).map(([s,e])=>fmtUtc(parseDate(s,tz))+' → '+fmtUtc(parseDate(e,tz))).join('; ') }
  }
  startRaw??=capture(partner.start,hay); endRaw??=capture(partner.end,hay)
  const ref=mail.time||Date.parse(mail.date)||Date.now()
  let start=parseDate(startRaw,tz,ref),end=parseDate(endRaw,tz,ref)
  if(start&&end&&end<=start&&!/\d{4}/.test(endRaw||'')) end+=86400000      // window crossing midnight
  if(start&&!end&&vars.durationHours) end=start+parseFloat(vars.durationHours)*3600000
  const emergency=re(rules.emergency).test(subject)
  vars.kind=emergency?'Emergency':'Planned'
  vars.start=start?fmtUtc(start):null
  vars.end=end?fmtUtc(end):null
  vars.day=start?fmtDay(start):null
  vars.duration=start&&end?fmtDuration(end-start):null
  const local=raw=>{
    if(!raw) return null
    const r=oneLine(raw).replace(/\(/g,'').replace(/\s+/g,' ')
    if(/[+-]\s?\d{1,2}:\d{2}/.test(r)) return r.replace(/^.*?(\d{1,2}:\d{2})\s*(UTC)?\s*([+-])\s?(\d{1,2}:\d{2}).*$/,'$1 UTC$3$4')
    if(/\b(UTC|GMT)\b/.test(r)&&!/\b(EST|EDT|PST|PDT|CET|EET)\b/.test(r)) return null
    if(tz==='UTC'&&!/\b(EST|EDT|PST|PDT|CST|CDT|CET|CEST|EET)\b/.test(r)) return null
    const zone=(r.match(/\b(EST|EDT|PST|PDT|CST|CDT|CET|CEST|EET|EEST)\b/)||[])[1]||{'Europe/Rome':'Rome time','Europe/Stockholm':'Swedish time','Europe/Paris':'Paris time','America/Los_Angeles':'Pacific time','America/Chicago':'Central time','America/Toronto':'Eastern time'}[tz]||tz
    const t=(r.match(/\d{1,2}:\d{2}(?: ?[AP]M)?/i)||[''])[0]
    return t?t+' '+zone:null
  }
  vars.startLocal=local(startRaw)
  vars.endLocal=local(endRaw)
  const tpl={...rules.template,...partner.template}
  const tr=partner.translate
  const NA='Not specified in the notice'
  const f=k=>{const v=fill(tpl[k],vars,tr);return v===TBD?NA:v}
  const title=fill(partner.title||rules.title,vars,tr)
  return {
    partner:partner.display||partner.name,kind:vars.kind,ticket:vars.ticket||null,title:title===TBD?null:title,
    start,end,startText:vars.start,endText:vars.end,duration:vars.duration,
    sections:{
      basic:{Type:f('type'),Nature:f('nature'),Cause:f('cause'),...Object.fromEntries(Object.entries(partner.ids||{}).map(([k,v])=>[k,fill(v,vars,tr)]).filter(([,v])=>v&&v!==TBD))},
      time:{'Start Time':vars.start?vars.start+(vars.startLocal?` (${vars.startLocal})`:''):TBD,
        'End Time':vars.end?vars.end+(vars.endLocal?` (${vars.endLocal})`:''):TBD,
        Duration:vars.duration||TBD,Timezone:'UTC'},
      scope:{'Geo Area':f('geo'),Platform:f('platform'),Equipment:f('equipment'),Services:f('services')},
      activity:[].concat(fill(tpl.activity,vars,tr)||TBD),
      impact:{'Service Impact':f('serviceImpact'),'Traffic Impact':f('trafficImpact'),'Customer Impact':f('customerImpact'),'Action Required':f('actionRequired')},
      remarks:[].concat(fill(tpl.remarks,vars,tr)||[]).filter(r=>r&&r!==TBD)
    },
    vars
  }
}

// ---------- rendering ----------

export function summaryOf(d){
  // "Maintenance on Maintenance Activity on X" reads badly: drop a leading "Maintenance (activity) on/of"
  const what=(d.title||TBD).replace(/^(?:planned |scheduled )?maintenance(?: activity| work)?\s+(?:on|of|for)\s+/i,'')
  return `${d.partner}: ${d.kind} Maintenance on ${what} -- ${d.ticket||d.vars?.day||TBD}`
}

const SECTION_TITLES=[['basic','Basic Details'],['time','Time Window'],['scope','Scope'],['activity','Activity'],['impact','Impact'],['remarks','GNOC Remarks']]
const sectionLines=v=>Array.isArray(v)?v:Object.entries(v).map(([k,x])=>`${k}: ${x}`)

export function descriptionText(d){
  return SECTION_TITLES.map(([k,t],i)=>`${i+1}. ${t}\n`+sectionLines(d.sections[k]).map(l=>'\t• '+l).join('\n')).join('\n')
}

// Jira ADF, same shape as the hand-written CABs: numbered heading, then a bullet list.
export function descriptionAdf(d){
  const para=text=>({type:'paragraph',content:[{type:'text',text}]})
  const content=[]
  SECTION_TITLES.forEach(([k,t],i)=>{
    content.push({type:'orderedList',attrs:{order:i+1},content:[{type:'listItem',content:[para(t)]}]})
    const lines=sectionLines(d.sections[k])
    if(lines.length) content.push({type:'bulletList',content:lines.map(l=>({type:'listItem',content:[para(l)]}))})
  })
  return {type:'doc',version:1,content}
}

// Request type and priority are not on Jira's create screen for GNOC Change, so they are not sent.
export function fieldsOf(d,partner,rules){
  const fx=rules.fixed,id=rules.fieldIds
  let values={changeReason:fx.changeReason,...partner.defaults}
  for(const [key,map] of [['impact',partner.byImpact],['products',partner.byProduct]]){
    if(!map) continue
    const v=d.vars[key]||d.vars.subject
    for(const [pat,over] of Object.entries(map)) if(v&&re(pat).test(v)){ values={...values,...over}; break }
  }
  if(rules.upgrade&&re(rules.upgrade).test(d.vars.subject+' '+(d.title||''))) values.changeReason='Upgrade'
  const labels=values.labels||partner.labels||[]
  const opt=value=>value?{value}:undefined
  return {
    project:{key:fx.project},issuetype:{name:fx.issuetype},
    summary:summaryOf(d),
    description:descriptionAdf(d),
    labels,
    [id.changeType]:opt(fx.changeType),
    [id.approvers]:[{accountId:fx.approverAccountId}],
    [id.systemImpact]:opt(values.systemImpact),
    [id.customerImpact]:opt(values.customerImpact),
    [id.changeRisk]:opt(values.changeRisk),
    [id.changeReason]:opt(values.changeReason),
    [id.customerNotificationRequired]:opt(values.customerNotificationRequired),
    ...(d.start?{[id.plannedStart]:new Date(d.start).toISOString()}:{}),
    ...(d.end?{[id.plannedEnd]:new Date(d.end).toISOString()}:{})
  }
}

// One call for the dashboard: classification plus, when useful, a full draft.
// Used when the user picks a mail by hand and the sender is not a known partner.
function genericPartner(name){
  return {name,labels:[name.replace(/\s+/g,'_')],match:{from:[]},tz:'UTC',
    start:'(?:Start(?: Date)?(?:/Time)?|Beginning|Begin|From|Window start)[^:\n]{0,25}:\s*([^\n]+)',
    end:'(?:End(?: Date)?(?:/Time)?|Finish|Until|To|Window end)[^:\n]{0,25}:\s*([^\n]+)',
    // body lines that are prose, not the subject (first line) or a Start/End/From/To label
    fields:{details:'all:\\n(?!\\s*(?:Start|End|Begin|Beginning|From|To|Until|Window|Subject|Sent|Date)\\b)([^\\n]{25,})'},title:'{subject|short}',
    template:{remarks:['Maintenance notification received from {partner}.','Drafted by hand: the sender has no CAB rules yet; check every field.']},
    defaults:{systemImpact:'Minor / Localized',customerImpact:'No Impact',changeRisk:'Low',customerNotificationRequired:'No'}}
}

// opts.force: the user chose this mail, so always return a full draft (rules-page skips keep their reason).
// opts.partner: partner name chosen by the user (overrides detection; unknown names get a generic draft).
export function draft(mail,rules,opts={}){
  let c=classify(mail,rules)
  const want=String(opts.partner||'').toLowerCase()
  let partner=want?rules.partners.find(p=>p.name.toLowerCase()===want||(p.display||'').toLowerCase()===want):null
  if(opts.partner&&partner&&partner.name!==c.partner) c={...classify({...mail,from:partner.match.from[0]||mail.from},rules),partner:partner.name}
  if(!opts.force&&(c.decision==='ignore'||c.decision==='skip')) return c
  partner??=rules.partners.find(p=>p.name===c.partner)
  if(opts.force){
    const name=opts.partner||c.partner
    if(!partner&&!name) return {...c,decision:'needs-partner',reason:'Choose the partner for this mail.'}
    partner??=genericPartner(name)
    if(c.decision==='skip') c={...c,decision:'manual',reason:'Rules page says no CAB: '+c.reason+' Added by hand: create only if it really applies.'}
    else if(c.decision==='ignore'||!c.partner) c={partner:partner.name,decision:'manual',reason:rules.partners.includes(partner)?'Added by hand.':'Added by hand; '+partner.name+' has no CAB rules yet, so check every field.'}
    else c={...c,reason:(c.reason?c.reason+' ':'')+'(added by hand)'}
  }
  const d=parse(mail,partner,rules)
  const fields=fieldsOf(d,partner,rules)
  const missing=[]
  if(!d.start) missing.push('Planned start')
  if(!d.end) missing.push('Planned end')
  if(!d.ticket) missing.push('Partner ticket')
  if(!d.title) missing.push('Activity')
  return {...c,partner:partner.display||partner.name,ticket:d.ticket,summary:fields.summary,descriptionText:descriptionText(d),fields,missing,data:d}
}

// Edited description text (the format descriptionText() produces) back to Jira ADF.
export function textToAdf(text){
  const para=t=>({type:'paragraph',content:t?[{type:'text',text:t}]:[]})
  const content=[]
  let bullets=null
  for(const raw of String(text).replace(/\r/g,'').split('\n')){
    const line=raw.trim()
    if(!line){ bullets=null; continue }
    const head=line.match(/^(\d+)\.\s+(.+)$/)
    const bullet=line.match(/^[•\-*]\s*(.*)$/)
    if(head){ bullets=null; content.push({type:'orderedList',attrs:{order:+head[1]},content:[{type:'listItem',content:[para(head[2])]}]}) }
    else if(bullet){
      if(!bullets){ bullets={type:'bulletList',content:[]}; content.push(bullets) }
      bullets.content.push({type:'listItem',content:[para(bullet[1])]})
    }else{ bullets=null; content.push(para(line)) }
  }
  return {type:'doc',version:1,content}
}

// Final Jira fields: the draft's fields with the user's verified edits applied.
export const EDITABLE=['systemImpact','customerImpact','changeRisk','changeReason','customerNotificationRequired']
export function applyEdits(fields,edits,rules,assigneeAccountId){
  const id=rules.fieldIds
  const out={...fields}
  if(edits.summary) out.summary=String(edits.summary).trim()
  if(edits.description!=null) out.description=textToAdf(edits.description)
  for(const k of EDITABLE) if(edits[k]) out[id[k]]={value:edits[k]}
  for(const [k,f] of [['start','plannedStart'],['end','plannedEnd']]){
    if(edits[k]){ const t=Date.parse(edits[k]); if(Number.isNaN(t)) throw Error('Invalid '+k+' time'); out[id[f]]=new Date(t).toISOString() }
  }
  if(Array.isArray(edits.labels)) out.labels=edits.labels.map(s=>String(s).trim().replace(/\s+/g,'_')).filter(Boolean)
  if(assigneeAccountId) out.assignee={accountId:assigneeAccountId}
  const problems=[]
  if(!out.summary||/\bTBD\b/.test(out.summary)) problems.push('Summary still contains TBD')
  if(!out[id.plannedStart]) problems.push('Planned start is missing')
  if(!out[id.plannedEnd]) problems.push('Planned end is missing')
  if(out[id.plannedStart]&&out[id.plannedEnd]&&out[id.plannedEnd]<=out[id.plannedStart]) problems.push('Planned end is before planned start')
  return {fields:out,problems}
}
