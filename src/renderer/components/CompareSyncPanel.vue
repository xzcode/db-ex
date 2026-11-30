<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {t,localize} from '../i18n'
import {compareKinds,type CompareJob,type CompareKind,type SyncPlan,type SyncJob,type CompareSelection} from '../../shared/data-compare'
const props=defineProps<{jobs:CompareJob[];selection:Record<string,{id:number;kind:CompareKind}[]>;sync?:SyncJob;busy:boolean;consumed:string[];describe:(request:CompareJob['request'])=>string}>()
const emit=defineEmits<{prepare:[selections:CompareSelection[]];apply:[id:string];export:[id:string];cancel:[]}>()
const plan=defineModel<SyncPlan|undefined>({required:true})
const chosen=ref<string[]>([]),kinds=ref<CompareKind[]>([]),mode=ref<'selected'|'all'>('selected')
const completed=computed(()=>props.jobs.filter(j=>j.state==='completed'&&!props.consumed.includes(j.id)&&(j.counts.sourceOnly+j.counts.changed+j.counts.targetOnly)>0))
const label:Record<CompareKind,string>={'source-only':'新增缺失记录',changed:'更新不同记录','target-only':'删除仅目标存在的记录'}
const counts=(job:CompareJob,k:CompareKind)=>k==='source-only'?job.counts.sourceOnly:k==='changed'?job.counts.changed:job.counts.targetOnly
const requests=computed<CompareSelection[]>(()=>completed.value.filter(j=>chosen.value.includes(j.id)).flatMap(j=>{
 const wanted=kinds.value.filter(k=>counts(j,k)>0)
 if(!wanted.length)return []
 const ids=(props.selection[j.id]||[]).filter(row=>wanted.includes(row.kind)).map(row=>row.id)
 if(mode.value==='selected'&&!ids.length)return []
 return [{comparisonId:j.id,kinds:wanted,...(mode.value==='selected'?{ids}:{})}]
}))
const canPrepare=computed(()=>!props.busy&&requests.value.length>0)
watch(()=>JSON.stringify([chosen.value,kinds.value,mode.value,props.selection,props.consumed,props.jobs.map(j=>j.id)]),()=>{plan.value=undefined},{flush:'sync'})
watch(()=>completed.value.map(j=>j.id).join(','),()=>{chosen.value=chosen.value.filter(id=>completed.value.some(j=>j.id===id))})
const states:Record<string,string>={queued:'已排队',running:'正在执行',completed:'已完成',failed:'失败',cancelled:'已取消',partial:'部分提交',uncertain:'结果不确定'}
const format=(n:number)=>n.toLocaleString()
</script>
<template>
 <section class="sync-panel">
  <div class="sync-heading"><strong>{{t('差异同步计划')}}</strong><span class="muted-text">{{t('先选择对象、操作类型和记录范围，再生成计划。')}}</span></div>
  <template v-if="completed.length">
   <div class="sync-objects"><label v-for="j in completed" :key="j.id" class="sync-object"><input v-model="chosen" :value="j.id" type="checkbox" :disabled="busy" :aria-label="t('选择同步对象')+' '+describe(j.request)"/><span>{{describe(j.request)}}</span><small>{{format(j.counts.sourceOnly)}} / {{format(j.counts.changed)}} / {{format(j.counts.targetOnly)}} · {{t('选中记录')}} {{selection[j.id]?.length||0}}</small></label></div>
   <div class="sync-options"><label v-for="k in compareKinds" :key="k" :class="{'delete-choice':k==='target-only'}"><input v-model="kinds" :value="k" type="checkbox" :disabled="busy"/>{{t(label[k])}}</label></div>
   <div class="sync-options"><label><input v-model="mode" type="radio" value="selected" :disabled="busy"/>{{t('仅勾选的差异记录')}}</label><label><input v-model="mode" type="radio" value="all" :disabled="busy"/>{{t('所选类型的全部差异')}}</label><button class="btn secondary" :disabled="!canPrepare" @click="emit('prepare',requests)">{{t('生成同步计划')}}</button></div>
  </template>
  <p v-else class="muted-text">{{t('没有可用于新计划的差异，请重新比较。')}}</p>
  <template v-if="plan">
   <div class="sync-summary"><span>{{t('新增')}} <strong>{{format(plan.counts.sourceOnly)}}</strong></span><span>{{t('更新')}} <strong>{{format(plan.counts.changed)}}</strong></span><span :class="{'delete-choice':plan.counts.targetOnly>0}">{{t('删除')}} <strong>{{format(plan.counts.targetOnly)}}</strong></span></div>
   <div class="sync-plan-table"><table><thead><tr><th>{{t('对象')}}</th><th>{{t('新增')}}</th><th>{{t('更新')}}</th><th>{{t('删除')}}</th><th>{{t('状态')}}</th></tr></thead><tbody><tr v-for="entry in plan.entries" :key="entry.comparisonId"><td>{{describe(entry.request)}}</td><td>{{format(entry.counts.sourceOnly)}}</td><td>{{format(entry.counts.changed)}}</td><td>{{format(entry.counts.targetOnly)}}</td><td>{{entry.writable?t('可执行'):t(entry.reason||'仅供人工审核')}}</td></tr></tbody></table></div>
   <p v-if="plan.counts.targetOnly" class="delete-choice">{{t('计划包含显式删除目标端记录，请核对后再执行。')}}</p>
   <div class="sync-options"><button class="btn secondary" :disabled="busy" @click="emit('export',plan.id)">{{t('导出差异审核计划')}}</button><button class="btn primary" :disabled="busy||!plan.writable" @click="emit('apply',plan.id)">{{t('确认执行差异同步')}}</button></div>
  </template>
  <template v-if="sync">
   <div class="sync-heading"><strong>{{t(states[sync.state]||sync.state)}}</strong><span>{{t('已提交记录')}} {{format(sync.committed)}} / {{format(sync.total)}} · {{t('待提交或不确定')}} {{format(sync.pending)}}</span><button v-if="sync.state==='running'" class="btn secondary small" @click="emit('cancel')">{{t('取消任务')}}</button></div>
   <div class="sync-plan-table"><table><thead><tr><th>{{t('对象')}}</th><th>{{t('状态')}}</th><th>{{t('已提交记录')}}</th><th>{{t('诊断')}}</th></tr></thead><tbody><tr v-for="o in sync.objects" :key="o.comparisonId"><td>{{describe(o.request)}}</td><td>{{t(states[o.state]||o.state)}}</td><td>{{format(o.committed)}}</td><td>{{o.conflictId?t('冲突记录')+' #'+o.conflictId+' · ':''}}{{localize(o.error||'')}}</td></tr></tbody></table></div>
   <p v-if="sync.error" role="alert" class="inline-message error">{{localize(sync.error)}}</p>
   <p v-if="sync.state!=='running'" class="muted-text">{{t('同步计划已使用，继续操作必须重新比较。')}}</p>
  </template>
 </section>
</template>
<style scoped>
.sync-panel{flex:none;display:flex;flex-direction:column;gap:9px;padding:11px;border:1px solid var(--border);background:var(--panel)}
.sync-heading,.sync-options,.sync-summary{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.sync-heading strong{font-size:13px}.sync-heading span{font-size:12px}.sync-options label{display:inline-flex;align-items:center;gap:5px;font-size:12px}
.sync-objects{max-height:126px;overflow:auto;border:1px solid var(--border)}.sync-object{display:flex;align-items:center;gap:8px;padding:6px 8px;border-bottom:1px solid var(--border-soft);font-size:12px}.sync-object span{flex:1;overflow-wrap:anywhere}.sync-object small{color:var(--muted)}
.sync-summary{background:var(--panel-raised);padding:9px 12px;border:1px solid var(--border);gap:26px}.sync-summary strong{font-size:17px}
.sync-plan-table{max-height:210px;overflow:auto;border:1px solid var(--border)}.sync-plan-table table{width:100%;border-collapse:collapse;font-size:12px}.sync-plan-table td,.sync-plan-table th{padding:7px 9px;border-bottom:1px solid var(--border-soft);text-align:start;overflow-wrap:anywhere}.sync-plan-table th{position:sticky;top:0;background:var(--panel-raised)}
.delete-choice{color:var(--danger);font-size:12px}.muted-text{margin:0;color:var(--muted);font-size:12px}
</style>
