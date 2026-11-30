import type {SyncJob} from '../../shared/data-compare'
type IO={read():Promise<unknown>;write(jobs:SyncJob[]):Promise<void>}
export class SyncHistory{
 private items:SyncJob[]=[]
 private pending:Promise<unknown>=Promise.resolve()
 private ready=false
 constructor(private io:IO){}
 async init(){
  const raw=await this.io.read()
  if(!Array.isArray(raw))throw Error('DATA_SYNC: 同步历史不可用')
  this.items=raw.filter(v=>v&&typeof v.id==='string'&&Array.isArray(v.objects)).map(v=>{
   const job=v as SyncJob
   if(job.state==='running'){
    job.state='uncertain';job.endedAt=Date.now()
    for(const item of job.objects)if(item.state==='running')item.state='uncertain';else if(item.state==='queued')item.state='cancelled'
   }
   return job
  })
  await this.io.write(this.items);this.ready=true
 }
 list(){return structuredClone(this.items)}
 put(job:SyncJob){
  const snapshot=structuredClone(job)
  const next=this.pending.then(async()=>{
   if(!this.ready)throw Error('DATA_SYNC: 同步历史不可用')
   const items=[snapshot,...this.items.filter(j=>j.id!==job.id)]
   // Keep every running job, and a bounded history of completed jobs.
   const retained=[...items.filter(j=>j.state==='running'),...items.filter(j=>j.state!=='running').slice(0,100)]
   await this.io.write(retained);this.items=retained
  })
  this.pending=next.catch(()=>{});return next
 }
 remove(id:unknown){
  const next=this.pending.then(async()=>{
   if(!this.ready||typeof id!=='string'||this.items.some(j=>j.id===id&&j.state==='running'))throw Error('DATA_SYNC: 同步历史不可用')
   const items=this.items.filter(j=>j.id!==id);await this.io.write(items);this.items=items
  });this.pending=next.catch(()=>{});return next
 }
}
