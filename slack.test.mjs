import test from 'node:test'
import assert from 'node:assert/strict'
import {readSlack} from './slack.mjs'

test('#13 Slack: reads every page and waits out rate limits instead of dropping conversations',async()=>{
  const calls=[]
  let limited=1
  const fetch=async url=>{
    const m=url.pathname.split('/').pop(),p=Object.fromEntries(url.searchParams)
    calls.push(m)
    const ok=data=>({status:200,headers:{get:()=>null},json:async()=>({ok:true,...data})})
    if(m==='users.conversations') return p.cursor?ok({channels:[{id:'C3'}]}):ok({channels:[{id:'C1'},{id:'C2'}],response_metadata:{next_cursor:'n2'}})
    if(m==='conversations.info'){
      if(p.channel==='C2'&&limited-->0) return {status:429,headers:{get:k=>k==='retry-after'?'1':null},json:async()=>({ok:false,error:'ratelimited'})}
      return ok({channel:{id:p.channel,name:p.channel.toLowerCase(),last_read:'1',latest:{ts:'2',text:'hi '+p.channel}}})
    }
  }
  const slept=[]
  const r=await readSlack('t',{fetch,sleep:async ms=>{ slept.push(ms) }})
  assert.deepEqual(r.messages.map(m=>m.subject).sort(),['hi C1','hi C2','hi C3'])
  assert.equal(r.skipped,0)
  assert.deepEqual(slept,[1000])
  assert.equal(calls.filter(c=>c==='users.conversations').length,2)
})

test('#13 Slack: conversations still rate-limited after retries are counted, not silently lost',async()=>{
  const fetch=async url=>{
    const m=url.pathname.split('/').pop()
    if(m==='users.conversations') return {status:200,headers:{get:()=>null},json:async()=>({ok:true,channels:[{id:'C1'}]})}
    return {status:429,headers:{get:()=>'1'},json:async()=>({ok:false,error:'ratelimited'})}
  }
  const r=await readSlack('t',{fetch,sleep:async()=>{}})
  assert.equal(r.skipped,1)
  assert.equal(r.messages.length,0)
})
