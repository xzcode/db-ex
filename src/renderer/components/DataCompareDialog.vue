<script setup lang="ts">
import {computed,onMounted,onBeforeUnmount,reactive,ref} from 'vue'
import {t,localize} from '../i18n'
import type {SavedConnection} from '../../shared/types'
import type {MigrationCatalog,MigrationField} from '../../shared/migration'
import {compareSupported,comparePairSupported,type CompareRequest,type CompareJob,type CompareFilter,type ComparePage,type CompareDetail} from '../../shared/data-compare'
const props=defineProps<{connections:SavedConnection[];sourceId?:string;database?:string;entity?:string}>()
const emit=defineEmits<{close:[]}>()
type End={id:string;database:string;entity:string;catalog?:MigrationCatalog}
const ends=reactive<{source:End;target:End}>({source:{id:props.sourceId||'',database:props.database||'',entity:props.entity||''},target:{id:'',database:'',entity:''}})
const profiles=computed(()=>props.connections.filter(c=>!c.locked&&compareSupported(c.kind)))
const kind=computed(()=>profiles.value.find(c=>c.id===ends.source.id)?.kind)
const targets=computed(()=>profiles.value.filter(c=>!kind.value||comparePairSupported(kind.value,c.kind)))
const manual=ref(false),keys=ref<string[]>([]),fields=ref<MigrationField[]>([]),pattern=ref('')
const busy=ref(false),error=ref(''),job=ref<CompareJob>(),page=ref<ComparePage>(),detail=ref<CompareDetail>()
const pageLoading=ref(false)
const filter=ref<CompareFilter>('all'),limit=ref(50),offset=ref(0),closing=ref(false)
const running=computed(()=>job.value?.state==='running'),disabled=computed(()=>busy.value||running.value||closing.value)
const isRedis=computed(()=>kind.value==='redis'),isMongo=computed(()=>kind.value==='mongodb')
const needsManual=computed(()=>kind.value==='clickhouse'||manual.value)
const canStart=computed(()=>!disabled.value&&!!kind.value&&!!ends.source.id&&!!ends.target.id&&targets.value.some(c=>c.id===ends.target.id)&&!!ends.source.database&&!!ends.target.database&&(isRedis.value?!!pattern.value.trim():!!ends.source.entity&&!!ends.target.entity&&(!needsManual.value||keys.value.length>0))&&!(ends.source.id===ends.target.id&&ends.source.database===ends.target.database&&(isRedis.value||ends.source.entity===ends.target.entity)))
const statuses:Record<string,string>={'source-only':'仅源端存在','target-only':'仅目标端存在',changed:'内容不同',same:'相同记录'}
const phases:Record<string,string>={checking:'检查结构',source:'读取源端',target:'读取目标端',matching:'汇总差异',finished:'已结束'}
const comparedScope=computed(()=>{
 const req=job.value?.request
 if(!req)return ''
 const describe=(side:CompareRequest['source'])=>(profiles.value.find(c=>c.id===side.connectionId)?.name||side.connectionId)+' / '+side.database+(side.entity?' / '+side.entity:'')
 return describe(req.source)+' → '+describe(req.target)+(req.redisPattern?' · '+req.redisPattern:'')+(job.value?.keys.length?' · '+job.value.keys.join(', '):'')
})
const states:Record<string,string>={running:'正在比较',completed:'比较完成',cancelled:'已取消',failed:'失败'}
let timer:ReturnType<typeof setInterval>|undefined,disposed=false,polling=false,revision=0
function report(e:unknown){if(!disposed)error.value=e instanceof Error?e.message:String(e)}
async function act(work:()=>Promise<void>){if(disabled.value)return;busy.value=true;error.value='';try{await work()}catch(e){report(e)}finally{busy.value=false}}
function objects(end:End){return (end.catalog?.objects||[]).filter(o=>o.type==='collection'||o.type==='BASE TABLE'&&(o.engine?.toLowerCase()==='innodb'||o.engine==='MergeTree'||kind.value==='sqlite'))}
function clearFields(){fields.value=[];keys.value=[];manual.value=false}
async function clearResult(){revision++;pageLoading.value=false;job.value=undefined;page.value=undefined;detail.value=undefined;offset.value=0;filter.value='all';await window.dbex.closeDataCompare()}
async function load(side:'source'|'target',database=false){
 const end=ends[side]
 if(!end.id)return
 end.catalog=await window.dbex.migrationCatalog(end.id,database&&!isRedis.value?end.database:undefined)
 if(!end.catalog.databases.includes(end.database))end.database=''
 if(!database&&end.database&&!isRedis.value){await load(side,true);return}
 if(!objects(end).some(o=>o.name===end.entity))end.entity=''
}
function changeProfile(side:'source'|'target'){void act(async()=>{
 const end=ends[side];end.database='';end.entity='';end.catalog=undefined;clearFields();await clearResult()
 if(side==='source'&&!targets.value.some(c=>c.id===ends.target.id))Object.assign(ends.target,{id:'',database:'',entity:'',catalog:undefined})
 await load(side)
})}
function changeDatabase(side:'source'|'target'){void act(async()=>{ends[side].entity='';clearFields();await clearResult();await load(side,true)})}
function changeEntity(side:'source'|'target'){void act(async()=>{clearFields();await clearResult();if(side==='source'&&ends.source.entity&&!isMongo.value&&!isRedis.value)fields.value=await window.dbex.migrationFields(ends.source.id,ends.source.database,ends.source.entity)})}
async function loadFields(){await act(async()=>{fields.value=await window.dbex.migrationFields(ends.source.id,ends.source.database,ends.source.entity)})}
function request():CompareRequest{
 const location=(end:End)=>({connectionId:end.id,database:end.database,...(!isRedis.value?{entity:end.entity}:{})})
 return {source:location(ends.source),target:location(ends.target),...(isRedis.value?{redisPattern:pattern.value}:!isMongo.value&&needsManual.value?{keys:[...keys.value]}:{})}
}
async function getPage(at=0){
 const id=job.value?.id;if(!id||job.value?.state!=='completed')return
 const ticket=++revision;detail.value=undefined;pageLoading.value=true
 try{const result=await window.dbex.listDataDifferences(id,filter.value,at,limit.value);if(!disposed&&ticket===revision){page.value=result;offset.value=result.offset}}
 catch(e){if(ticket===revision)report(e)}finally{if(ticket===revision)pageLoading.value=false}
}
async function select(id:number){
 const jobId=job.value?.id;if(pageLoading.value||!jobId||job.value?.state!=='completed')return
 const ticket=++revision
 try{const result=await window.dbex.getDataDifference(jobId,id);if(ticket===revision&&!disposed)detail.value=result}catch(e){if(ticket===revision)report(e)}
}
async function poll(){
 const id=job.value?.id;if(!id||!running.value||polling||disposed)return
 polling=true
 try{const result=await window.dbex.getDataCompare(id);if(disposed||job.value?.id!==id)return;job.value=result;if(result.state==='completed')await getPage()}
 catch(e){report(e)}finally{polling=false}
}
async function start(){await act(async()=>{pageLoading.value=false;page.value=undefined;detail.value=undefined;filter.value='all';offset.value=0;revision++;job.value=await window.dbex.startDataCompare(request());if(job.value.state==='completed')await getPage()})}
async function cancel(){if(job.value&&running.value)try{await window.dbex.cancelDataCompare(job.value.id)}catch(e){report(e)}}
async function close(){
 if(closing.value)return
 closing.value=true
 try{await window.dbex.closeDataCompare();emit('close')}catch(e){report(e);closing.value=false}
}
onMounted(async()=>{
 if(!profiles.value.some(c=>c.id===ends.source.id))ends.source.id=''
 if(ends.source.id)await act(async()=>{await load('source');if(ends.source.entity&&!isRedis.value&&!isMongo.value)fields.value=await window.dbex.migrationFields(ends.source.id,ends.source.database,ends.source.entity)})
 if(!disposed)timer=setInterval(()=>{void poll()},500)
})
onBeforeUnmount(()=>{disposed=true;if(timer)clearInterval(timer);if(!closing.value)void window.dbex.closeDataCompare().catch(()=>{})})
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop"><section class="dialog compare-dialog" role="dialog" aria-modal="true" :aria-label="t('数据差异比较')">
 <header class="dialog-header"><h2>{{t('数据差异比较')}}</h2><button class="icon-button" :disabled="busy||closing" :aria-label="t('关闭')" @click="close">×</button></header>
 <div class="compare-body">
  <div class="compare-endpoints">
   <section v-for="side in (['source','target'] as const)" :key="side" class="compare-endpoint">
    <strong>{{t(side==='source'?'源数据库':'目标数据库')}}</strong>
    <label class="field">{{t('连接名称')}}<select v-model="ends[side].id" :aria-label="t(side==='source'?'源连接':'目标连接')" :disabled="disabled" @change="changeProfile(side)"><option value="">{{t('请选择连接')}}</option><option v-for="c in (side==='source'?profiles:targets)" :key="c.id" :value="c.id">{{c.name}} · {{c.kind}}</option></select></label>
    <label class="field">{{t('数据库')}}<select v-model="ends[side].database" :aria-label="t(side==='source'?'源数据库':'目标数据库')" :disabled="disabled||!ends[side].catalog" @change="changeDatabase(side)"><option value="">{{t('请选择数据库')}}</option><option v-for="db in ends[side].catalog?.databases||[]" :key="db" :value="db">{{db}}</option></select></label>
    <label v-if="!isRedis" class="field">{{t('对象')}}<select v-model="ends[side].entity" :aria-label="t(side==='source'?'源对象':'目标对象')" :disabled="disabled||!ends[side].database" @change="changeEntity(side)"><option value="">{{t('未选择对象')}}</option><option v-for="o in objects(ends[side])" :key="o.name" :value="o.name">{{o.name}}</option></select></label>
   </section>
  </div>
  <div v-if="isRedis" class="compare-options"><label class="field">{{t('Key 匹配模式')}}<input v-model="pattern" :disabled="disabled" placeholder="app:*" maxlength="1024"/></label><p class="compare-hint">{{t('Redis 比较原生序列化内容，过期时间不参与匹配。')}}</p></div>
  <div v-else class="compare-options">
   <template v-if="isMongo"><span>{{t('比较键')}}：_id</span></template>
   <template v-else-if="kind"><label class="compare-check"><input type="checkbox" :checked="needsManual" @change="manual=($event.target as HTMLInputElement).checked" :disabled="disabled||kind==='clickhouse'"/>{{t('自定义比较键')}}</label><span v-if="!needsManual">{{t('自动使用主键')}}</span><button v-if="needsManual" class="btn secondary" :disabled="disabled||!ends.source.entity" @click="loadFields">{{t('加载字段')}}</button><div v-if="needsManual" class="compare-fields"><label v-for="f in fields" :key="f.name" class="compare-check"><input v-model="keys" type="checkbox" :value="f.name" :disabled="disabled"/>{{f.name}} <small>{{f.type}}</small></label></div></template>
  </div>
  <p class="compare-hint">{{t('只读比较选定对象的全部记录。两端读取不是同一时刻的全局快照；比较键必须唯一且非空。')}}</p>
  <div class="compare-action"><button class="btn primary" :disabled="!canStart" @click="start">{{t('开始比较')}}</button><button v-if="running" class="btn secondary" @click="cancel">{{t('取消任务')}}</button><span v-if="job">{{t(states[job.state]||job.state)}} · {{t(phases[job.phase]||job.phase)}}</span><span v-if="job" class="compare-progress">{{t('源端已读取')}} {{job.sourceRead.toLocaleString()}} · {{t('目标端已读取')}} {{job.targetRead.toLocaleString()}}</span></div>
  <p v-if="error||job?.error" role="alert" class="inline-message error">{{localize(error||job?.error||'')}}</p>
  <template v-if="job">
   <p class="compare-hint compare-scope">{{t('比较范围')}}：{{comparedScope}}</p>
   <div class="compare-counts">
    <button v-for="item in ([['source-only',job.counts.sourceOnly],['target-only',job.counts.targetOnly],['changed',job.counts.changed],['same',job.counts.same]] as const)" :key="item[0]" :class="{active:filter===item[0]}" :disabled="job.state!=='completed'||item[0]==='same'" @click="filter=item[0]==='same'?'all':item[0];getPage()"><small>{{t(statuses[item[0]]!)}}</small><strong>{{item[1].toLocaleString()}}</strong></button>
   </div>
  </template>
  <template v-if="job?.state==='completed'&&page">
   <div class="compare-result-head"><label class="field">{{t('差异筛选')}}<select v-model="filter" @change="getPage()"><option value="all">{{t('全部差异')}}</option><option v-for="k in (['source-only','target-only','changed'] as const)" :key="k" :value="k">{{t(statuses[k]!)}}</option></select></label><span>{{page.total.toLocaleString()}} {{t('条差异')}}</span><div class="compare-pagination"><button class="btn secondary" :disabled="pageLoading||offset===0" @click="getPage(Math.max(0,offset-limit))">‹</button><span>{{page.total?offset+1:0}}–{{Math.min(offset+limit,page.total)}}</span><button class="btn secondary" :disabled="pageLoading||offset+limit>=page.total" @click="getPage(offset+limit)">›</button><select v-model.number="limit" :aria-label="t('每页数量')" @change="getPage()"><option :value="50">50</option><option :value="100">100</option><option :value="200">200</option></select></div></div>
   <div class="compare-table"><table><thead><tr><th>{{t('状态')}}</th><th>{{t('比较键')}}</th></tr></thead><tbody><tr v-for="row in page.items" :key="row.id" :class="{selected:detail?.id===row.id}" tabindex="0" @click="select(row.id)" @keydown.enter="select(row.id)"><td :class="'compare-'+row.kind">{{t(statuses[row.kind]!)}}</td><td><code>{{row.key}}</code></td></tr></tbody></table><div v-if="!page.items.length" class="compare-empty">{{t('没有差异记录')}}</div></div>
   <template v-if="detail"><div class="compare-detail-heading"><strong>{{t('差异详情')}}</strong><span v-if="detail.changedFields.length">{{t('变化字段')}}：{{detail.changedFields.join(', ')}}</span><span v-else-if="detail.kind==='changed'">{{t('原生数据表示不同')}}</span></div><div class="compare-detail"><section><header>{{t('源记录')}}<small v-if="detail.sourceTruncated">{{t('预览已截断')}}</small></header><pre>{{detail.source??'—'}}</pre></section><section><header>{{t('目标记录')}}<small v-if="detail.targetTruncated">{{t('预览已截断')}}</small></header><pre>{{detail.target??'—'}}</pre></section></div></template>
  </template>
  <div v-else-if="!job||running" class="compare-empty">{{running?t('正在读取并比较数据'):t('选择源端和目标端后开始比较。')}}</div>
 </div>
 <footer class="dialog-footer"><span class="compare-hint">{{t('本阶段仅比较，不执行任何数据库写入。关闭后清理临时比较结果。')}}</span><button class="btn secondary" :disabled="busy||closing" @click="close">{{t('关闭')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>
.compare-dialog{width:min(1160px,calc(100vw - 32px));height:min(850px,calc(100vh - 32px));max-width:none;display:flex;flex-direction:column}
.compare-body{flex:1;min-height:0;display:flex;flex-direction:column;overflow:auto;padding:14px 16px;gap:11px}
.compare-endpoints,.compare-detail{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.compare-endpoint{display:grid;gap:8px;background:var(--panel-raised);padding:12px;border:1px solid var(--border);min-width:0}
.compare-endpoint strong{font-size:13px}.compare-endpoint .field,.compare-options .field{display:flex;flex-direction:column;gap:4px}
.compare-options,.compare-action,.compare-result-head,.compare-detail-heading{display:flex;align-items:center;flex-wrap:wrap;gap:9px}
.compare-check{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
.compare-fields{display:flex;flex-wrap:wrap;gap:8px;max-height:110px;overflow:auto}.compare-fields small,.compare-hint{font-size:12px;color:var(--muted)}
.compare-hint{margin:0}.compare-progress,.compare-pagination{margin-inline-start:auto}.compare-pagination{display:flex;align-items:center;gap:6px}
.compare-counts{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}.compare-counts button{display:flex;flex-direction:column;align-items:start;gap:4px;background:var(--panel-raised);border:1px solid var(--border);padding:9px 12px;text-align:start;color:var(--text)}.compare-counts button.active{border-color:var(--accent)}.compare-counts button:disabled{opacity:1}.compare-counts small{font-size:11px;color:var(--muted)}.compare-counts strong{font-size:20px;font-variant-numeric:tabular-nums}
.compare-table{min-height:105px;max-height:240px;overflow:auto;border:1px solid var(--border)}.compare-table table{border-collapse:collapse;width:100%;text-align:start;font-size:12px}.compare-table th,.compare-table td{text-align:start;padding:7px 10px;border-bottom:1px solid var(--border-soft);vertical-align:top}.compare-table th{position:sticky;top:0;background:var(--panel-raised)}.compare-table tr{cursor:pointer}.compare-table tr.selected{background:var(--selected)}.compare-table td:first-child{width:135px}.compare-table code{white-space:pre-wrap;overflow-wrap:anywhere}.compare-changed{color:var(--warning)}
.compare-empty{padding:20px;text-align:center;color:var(--muted);font-size:12px}.compare-detail{min-height:170px;flex:1}.compare-detail section{min-width:0;border:1px solid var(--border);display:flex;flex-direction:column;background:var(--input)}.compare-detail header{padding:8px 10px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;background:var(--panel-raised);font-size:12px}.compare-detail pre{white-space:pre-wrap;overflow-wrap:anywhere;overflow:auto;flex:1;min-height:80px;max-height:240px;margin:0;padding:10px;font:12px ui-monospace,monospace}.compare-detail-heading span{color:var(--muted);font-size:12px;overflow-wrap:anywhere}.dialog-footer .compare-hint{margin-inline-end:auto}
</style>
