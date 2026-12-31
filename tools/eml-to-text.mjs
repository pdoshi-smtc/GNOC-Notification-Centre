// Minimal MIME reader: turns a .eml into {from, to, subject, date, text}. No dependencies.
import {readFileSync} from 'node:fs'

const unfold=h=>h.replace(/\r?\n[ \t]+/g,' ')
function decodeWords(s){
  return s.replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=\s*(?==\?)?/gi,(_,cs,enc,data)=>{
    const buf=enc.toLowerCase()==='b'?Buffer.from(data,'base64'):
      Buffer.from(data.replace(/_/g,' ').replace(/=([0-9a-f]{2})/gi,(m,h)=>String.fromCharCode(parseInt(h,16))),'latin1')
    return decodeCharset(buf,cs)
  })
}
function decodeCharset(buf,cs='utf-8'){
  cs=cs.toLowerCase().replace(/^(us-ascii|ascii)$/,'utf-8')
  try{return new TextDecoder(cs).decode(buf)}catch{return buf.toString('latin1')}
}
function split(raw){
  const i=raw.search(/\r?\n\r?\n/)
  const head=i<0?raw:raw.slice(0,i),body=i<0?'':raw.slice(i).replace(/^\r?\n\r?\n/,'')
  const headers={}
  for(const line of unfold(head).split(/\r?\n/)){
    const m=line.match(/^([\w-]+):\s*(.*)$/); if(m) headers[m[1].toLowerCase()]??=m[2]
  }
  return {headers,body}
}
const param=(h,name)=>(h||'').match(new RegExp(name+'="?([^";]+)"?','i'))?.[1]
function decodeBody(body,headers){
  const enc=(headers['content-transfer-encoding']||'').toLowerCase().trim()
  const cs=param(headers['content-type'],'charset')
  let buf
  if(enc==='base64') buf=Buffer.from(body.replace(/\s+/g,''),'base64')
  else if(enc==='quoted-printable') buf=Buffer.from(body.replace(/=\r?\n/g,'').replace(/=([0-9A-F]{2})/gi,(m,h)=>String.fromCharCode(parseInt(h,16))),'latin1')
  else buf=Buffer.from(body,'latin1')
  return decodeCharset(buf,cs)
}
export const htmlToText=h=>h.replace(/<(style|script|head)[\s\S]*?<\/\1>/gi,'').replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d|table)>/gi,'\n')
  .replace(/<\/t[dh]>/gi,' | ').replace(/<[^>]+>/g,'').replace(/&nbsp;|&#160;/g,' ').replace(/&amp;/g,'&').replace(/&lt;/g,'<')
  .replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;|&rsquo;/g,"'").replace(/&#(\d+);/g,(m,n)=>String.fromCharCode(n))
  .replace(/[ \t]+/g,' ').replace(/ *\n */g,'\n').replace(/\n{3,}/g,'\n\n').trim()

function walk(part,acc){
  const type=(part.headers['content-type']||'text/plain').toLowerCase()
  if(type.startsWith('multipart/')){
    const b=param(part.headers['content-type'],'boundary'); if(!b) return
    for(const chunk of part.body.split('--'+b).slice(1)){ if(chunk.startsWith('--')) break; walk(split(chunk.replace(/^\r?\n/,'')),acc) }
  }else if(type.startsWith('message/rfc822')) acc.inner??=split(part.body)
  else if(type.startsWith('image/')&&part.headers['content-id']){   // inline image shown in the body
    const name=param(part.headers['content-type'],'name')||param(part.headers['content-disposition'],'filename')||'image.'+type.split('/')[1].split(';')[0]
    if((part.headers['content-transfer-encoding']||'').toLowerCase().trim()==='base64')
      (acc.images??=[]).push({name,cid:part.headers['content-id'].replace(/[<>]/g,''),data:Buffer.from(part.body.replace(/\s+/g,''),'base64')})
  }
  else if(type.startsWith('text/plain')&&!/attachment/i.test(part.headers['content-disposition']||'')) acc.plain??=decodeBody(part.body,part.headers)
  else if(type.startsWith('text/html')&&!/attachment/i.test(part.headers['content-disposition']||'')) acc.html??=decodeBody(part.body,part.headers)
}
export function parseEml(raw){
  const top=split(raw),acc={}
  walk(top,acc)
  const h=top.headers
  return {from:decodeWords(h.from||''),to:decodeWords(h.to||''),subject:decodeWords(h.subject||''),date:h.date||'',
    images:acc.images||[],
    text:(acc.plain&&acc.plain.trim().length>40?acc.plain:htmlToText(acc.html||acc.plain||'')).replace(/\r/g,'').trim()}
}
if(process.argv[1]&&import.meta.url.endsWith(process.argv[1].replace(/\\/g,'/').split('/').pop())){
  const m=parseEml(readFileSync(process.argv[2],'latin1'))
  console.log(`From: ${m.from}\nSubject: ${m.subject}\nDate: ${m.date}\n\n${m.text}`)
}
