import test from 'node:test'
import assert from 'node:assert/strict'
import {monitor,select} from './dashboard.mjs'

const mail = [{id:1,folder:'Inbox',sender:'Ana',subject:'Hello',time:1,high:true},
 {id:2,folder:'Inbox / Ops / Daily',sender:'Sam',subject:'Report',time:2,high:false}]
test('search, nested folders, priority, newest first and date cutoff',()=>{
 assert.deepEqual(select(mail).map(m=>m.id),[2,1])
 assert.equal(select(mail,'REPORT','Inbox / Ops / Daily')[0].id,2)
 assert.equal(select(mail,'ana','', 'high').length,1)
 assert.equal(select(mail,'','', 'today',2).length,1)
})
test('updates every 5 minutes, preserves snapshot on failure and clears read mail',async t=>{
 t.mock.timers.enable({apis:['setInterval','Date'],now:1})
 let calls=0
 const app=monitor(async()=>{
   calls++
   if(calls===2) throw Error('offline')
   return {messages:calls===1?mail:[],folders:3}
 })
 await app.refresh()
 assert.equal(calls,1)
 t.mock.timers.tick(299999)
 assert.equal(calls,1)
 t.mock.timers.tick(1)
 await new Promise(setImmediate)
 assert.equal(calls,2)
 assert.ok(app.state.error)
 assert.equal(app.state.messages.length,2)
 t.mock.timers.tick(300000)
 await new Promise(setImmediate)
 assert.equal(app.state.messages.length,0)
 assert.ok(!app.state.error)
 app.stop()
})
test('retries during startup while classic Outlook finishes opening',async t=>{
 t.mock.timers.enable({apis:['setInterval','Date'],now:1})
 let calls=0
 const app=monitor(async()=>{
   if(!calls++) throw Error('waiting')
   return {messages:mail,folders:3}
 })
 await app.refresh()
 t.mock.timers.tick(15000)
 await new Promise(setImmediate)
 assert.equal(app.state.messages.length,2)
 app.stop()
})
