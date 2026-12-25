export function select(rows,query='',folder='',filter='',today=0){
  const q=query.trim().toLowerCase()
  return rows.filter(m=>(!folder||m.folder===folder)
    &&(filter!=='high'||m.high)&&(filter!=='today'||m.time>=today)&&(filter!=='alerts'||m.folder==='Alerts')
    &&(m.sender+' '+m.subject).toLowerCase().includes(q))
    .sort((a,b)=>b.time-a.time)
}

export function monitor(read){
  const interval=300000
  const state={messages:[],updated:0,busy:false,error:'',next:Date.now()+interval}
  let pending
  function refresh(){
    if(state.busy) return pending
    state.busy=true
    pending=read().then(data=>{
      Object.assign(state,data,{updated:Date.now(),error:''})
    }).catch(e=>{state.error=e.message}).finally(()=>{state.busy=false})
    return pending
  }
  const timer=setInterval(()=>{state.next=Date.now()+interval;refresh()},interval)
  let attempts=0
  const startup=setInterval(()=>{
    if(state.updated||++attempts>8) clearInterval(startup)
    else refresh()
  },15000)
  refresh()
  return {state,refresh,stop:()=>{clearInterval(timer);clearInterval(startup)}}
}
