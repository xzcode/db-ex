<script setup lang="ts">
import {displayOperationError} from "../../shared/confirmation-cancel"
import {computed,onMounted,ref} from 'vue'
import type {SessionInfo} from '../../shared/types'
import {newProgramDraft,programKinds,programKindLabel,programPlan,type ProgramDraft,type ProgramEngine,type ProgramKind,type ProgramSnapshot,type ProgramSummary} from '../../shared/program-design'
import {t,localize} from '../i18n'
import CodeEditor from './CodeEditor.vue'
import {vDesignerDialog} from '../designer-dialog'
import DesignerWindowControls from './DesignerWindowControls.vue'
const props=defineProps<{session:SessionInfo;database:string;kind?:ProgramKind;entity?:string}>()
const emit=defineEmits<{close:[];session:[session:SessionInfo];created:[name:string,kind:ProgramKind]}>()
const engine=props.session.kind as ProgramEngine,kinds=programKinds(engine),clone=<T,>(v:T):T=>JSON.parse(JSON.stringify(v))
const draft=ref<ProgramDraft>(newProgramDraft(engine,props.kind||'view')),baseline=ref<ProgramSnapshot>(),objects=ref<ProgramSummary[]>([])
const tab=ref('properties'),busy=ref(false),error=ref(''),message=ref(''),writable=ref(props.session.writable),replaceAcknowledged=ref(false)
const listKind=ref<ProgramKind|''>(props.kind||''),listOffset=ref(0),nextOffset=ref<number>(),initial=ref(JSON.stringify(draft.value)),columnsText=ref('')
const dirty=computed(()=>baseline.value?draft.value.body!==baseline.value.body:JSON.stringify(draft.value)!==initial.value)
const enabled=computed(()=>!busy.value&&!props.session.transaction&&(!baseline.value||baseline.value.editable))
const canSave=computed(()=>enabled.value&&writable.value&&!!plan.value.value&&(!baseline.value||dirty.value)&&(!plan.value.value?.replacement||replaceAcknowledged.value))
const plan=computed(()=>{try{return {value:programPlan(engine,props.database,draft.value,baseline.value),error:''}}catch(e){return {value:undefined,error:displayOperationError(e)}}})
const contextRows=computed(()=>Object.entries(baseline.value?.context||{}).filter(([key,value])=>value&&!['schemaVersion','dependencies','temporaryDependencies','columns','triggerOrder','hasSqlMode'].includes(key)))
const tabs=[{key:'properties',label:'对象属性'},{key:'body',label:'SQL 正文'},{key:'preview',label:'SQL 预览'},{key:'original',label:'原始 DDL'}]
function mayDiscard(){return !dirty.value||window.confirm(t('切换对象将放弃尚未保存的程序修改。'))}
async function work(fn:()=>Promise<void>){if(busy.value)return;busy.value=true;error.value='';message.value='';try{await fn()}catch(e){error.value=displayOperationError(e)}finally{busy.value=false}}
async function list(){const result=await window.dbex.execute(props.session.id,{action:'program.list',database:props.database,...(listKind.value?{kind:listKind.value}:{}),offset:listOffset.value});objects.value=result.programObjects||[];nextOffset.value=result.nextOffset}
async function loadObject(kind:ProgramKind,name:string){
 const result=await window.dbex.execute(props.session.id,{action:'program.load',database:props.database,kind,entity:name})
 if(!result.programDesign)throw Error('PROGRAM_DESIGN: 没有权限完整读取原始定义')
 baseline.value=result.programDesign;draft.value={...newProgramDraft(engine,kind),name,body:result.programDesign.body};initial.value=JSON.stringify(draft.value);replaceAcknowledged.value=false;columnsText.value='';tab.value=result.programDesign.editable?'body':'original'
}
function selectObject(item:ProgramSummary){if(!busy.value&&mayDiscard())void work(()=>loadObject(item.kind,item.name))}
function create(kind:ProgramKind=draft.value.kind){if(busy.value||!mayDiscard())return;baseline.value=undefined;draft.value=newProgramDraft(engine,kind);initial.value=JSON.stringify(draft.value);replaceAcknowledged.value=false;columnsText.value='';error.value='';message.value='';tab.value='properties'}
function changeKind(event:Event){const target=event.target as HTMLSelectElement,kind=target.value as ProgramKind;if(!kinds.includes(kind)||busy.value||!mayDiscard()){target.value=draft.value.kind;return}draft.value=newProgramDraft(engine,kind);initial.value=JSON.stringify(draft.value);columnsText.value='';replaceAcknowledged.value=false;error.value='';message.value=''}
function setColumns(){draft.value.columns=columnsText.value.split(',').map(v=>v.trim()).filter(Boolean)}
async function unlock(){await work(async()=>{const session=await window.dbex.setWriteAccess(props.session.id,true);writable.value=session.writable;emit('session',session)})}
async function save(){
 if(!canSave.value)return
 await work(async()=>{
  await window.dbex.execute(props.session.id,{action:'program.save',database:props.database,draft:clone(draft.value),...(baseline.value?{baseline:clone(baseline.value)}:{}),allowReplace:replaceAcknowledged.value,confirmed:true})
  const name=draft.value.name,kind=draft.value.kind;initial.value=JSON.stringify(draft.value);emit('created',name,kind)
  await loadObject(kind,name);await list();message.value=t('程序对象已保存')
 })
}
async function drop(){
 if(!baseline.value?.droppable||!writable.value||busy.value||props.session.transaction||!mayDiscard())return
 await work(async()=>{
  const snapshot=clone(baseline.value!)
  await window.dbex.execute(props.session.id,{action:'program.drop',database:props.database,kind:snapshot.kind,entity:snapshot.name,baseline:snapshot,confirmed:true})
  emit('created',snapshot.name,snapshot.kind);baseline.value=undefined;draft.value=newProgramDraft(engine,snapshot.kind);initial.value=JSON.stringify(draft.value);tab.value='properties';await list();message.value=t('程序对象已删除')
 })
}
function close(){if(!busy.value&&mayDiscard())emit('close')}
function refresh(){if(busy.value||!mayDiscard())return;void work(async()=>{if(baseline.value)await loadObject(baseline.value.kind,baseline.value.name);await list()})}
function page(next:number){listOffset.value=next;void work(list)}
onMounted(()=>{void work(async()=>{await list();if(props.entity&&props.kind)await loadObject(props.kind,props.entity)})})
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="close"><section v-designer-dialog class="dialog object-designer-dialog program-designer" role="dialog" aria-modal="true" :aria-label="t('程序对象设计器')">
  <header class="dialog-header"><div><span class="eyebrow">{{session.name}} / {{database}} · {{session.kind}}</span><h2>{{t('程序对象设计器')}}<span v-if="baseline"> — {{baseline.name}}</span></h2></div><DesignerWindowControls/><button class="icon-button" :disabled="busy" :aria-label="t('关闭')" @click="close">×</button></header>
  <div class="program-workspace">
   <aside class="program-catalog" :aria-label="t('程序对象列表')">
    <div class="program-catalog-tools"><select v-model="listKind" :aria-label="t('对象类型筛选')" :disabled="busy" @change="listOffset=0;work(list)"><option value="">{{t('全部类型')}}</option><option v-for="kind in kinds" :key="kind" :value="kind">{{t(programKindLabel(kind))}}</option></select><button class="btn secondary small" :disabled="busy" :aria-label="t('刷新')" @click="work(list)">↻</button></div>
    <button class="btn secondary small program-new" :disabled="busy" @click="create()">＋ {{t('新建程序对象')}}</button>
    <div class="program-object-list"><button v-for="item in objects" :key="item.kind+':'+item.name" class="program-object" :class="{active:baseline?.name===item.name&&baseline.kind===item.kind}" :disabled="busy" @click="selectObject(item)"><span>{{item.name}}</span><small>{{t(programKindLabel(item.kind))}}<template v-if="item.table"> · {{item.table}}</template><template v-if="item.scope==='server'"> · {{t('服务器范围')}}</template></small></button><p v-if="!objects.length" class="helper">{{t('此页没有程序对象。')}}</p></div>
    <div class="program-pager"><button class="btn secondary small" :disabled="busy||listOffset===0" @click="page(Math.max(0,listOffset-200))">{{t('上一页')}}</button><span>{{Math.floor(listOffset/200)+1}}</span><button class="btn secondary small" :disabled="busy||nextOffset===undefined" @click="page(nextOffset!)">{{t('下一页')}}</button></div>
   </aside>
   <main class="program-main">
    <div class="object-designer-tabs"><button v-for="item in tabs.filter(item=>item.key!=='original'||baseline)" :key="item.key" :class="{active:tab===item.key}" @click="tab=item.key">{{t(item.label)}}</button><span class="toolbar-spacer"/><button :disabled="busy" @click="refresh">{{t('刷新结构')}}</button></div>
    <div class="object-designer-body">
     <p v-if="error" class="inline-message error" role="alert">{{localize(error)}}</p><p v-if="message" class="inline-message" role="status">{{message}}</p>
     <p v-if="baseline?.reason" class="helper">{{localize(baseline.reason)}}</p>
     <div v-if="!writable" class="design-toolbar"><span>{{t('当前会话只读，请先点击右上角“启用写入”。')}}</span><button class="btn secondary small" :disabled="busy" @click="unlock">{{t('启用写入')}}</button></div>
     <p v-if="session.transaction" class="inline-message">{{t('当前已有未完成事务，请先提交或回滚。')}}</p>
     <template v-if="tab==='properties'">
      <div class="design-property-grid"><label class="field">{{t('对象类型')}}<select :value="draft.kind" :aria-label="t('对象类型')" :disabled="busy||!!baseline" @change="changeKind"><option v-for="kind in kinds" :key="kind" :value="kind">{{t(programKindLabel(kind))}}</option></select></label><label class="field">{{t('名称')}}<input v-model="draft.name" :aria-label="t('程序对象名称')" :disabled="busy||!!baseline" maxlength="200"/></label></div>
      <p v-if="baseline" class="helper">{{t('编辑现有对象仅替换 SQL 正文，保留原生参数、返回类型、定义者、安全模式及创建上下文。')}}</p>
      <template v-else>
       <template v-if="draft.kind==='view'"><div class="design-property-grid"><label class="field design-full">{{t('视图列名（逗号分隔，可选）')}}<input v-model="columnsText" :disabled="busy" @input="setColumns"/></label><template v-if="engine==='mysql'||engine==='mariadb'"><label class="field">ALGORITHM<select v-model="draft.algorithm" :disabled="busy"><option>UNDEFINED</option><option>MERGE</option><option>TEMPTABLE</option></select></label><label class="field">SQL SECURITY<select v-model="draft.security" :disabled="busy"><option>INVOKER</option><option>DEFINER</option></select></label><label class="field">CHECK OPTION<select v-model="draft.checkOption" :disabled="busy"><option>NONE</option><option>LOCAL</option><option>CASCADED</option></select></label></template></div></template>
       <template v-else-if="draft.kind==='trigger'"><div class="design-property-grid"><label class="field">{{t('触发表或视图')}}<input v-model="draft.table" :aria-label="t('触发表或视图')" :disabled="busy"/></label><label class="field">{{t('触发时机')}}<select v-model="draft.timing" :disabled="busy"><option>BEFORE</option><option>AFTER</option><option v-if="engine==='sqlite'">INSTEAD OF</option></select></label><label class="field">{{t('触发事件')}}<select v-model="draft.event" :disabled="busy"><option>INSERT</option><option>UPDATE</option><option>DELETE</option></select></label><label v-if="engine==='sqlite'" class="field design-full">WHEN<input v-model="draft.when" :disabled="busy"/></label></div></template>
       <template v-else>
        <div class="design-toolbar"><strong>{{t('例程参数')}}</strong><button class="btn secondary small" :disabled="busy" @click="draft.parameters.push({name:'',type:'INT',mode:'IN'})">＋ {{t('添加参数')}}</button></div>
        <div class="program-parameters"><div v-for="(parameter,i) in draft.parameters" :key="i" class="program-parameter"><select v-if="draft.kind==='procedure'" v-model="parameter.mode" :disabled="busy" :aria-label="t('参数方向')+' '+(i+1)"><option>IN</option><option>OUT</option><option>INOUT</option></select><input v-model="parameter.name" :aria-label="t('参数名称')+' '+(i+1)" :placeholder="t('参数名称')" :disabled="busy"/><input v-if="engine!=='clickhouse'" v-model="parameter.type" :aria-label="t('参数类型')+' '+(i+1)" :placeholder="t('参数类型')" :disabled="busy"/><button class="ghost-icon" :disabled="busy" :aria-label="t('移除参数')+' '+(i+1)" @click="draft.parameters.splice(i,1)">×</button></div></div>
        <div v-if="engine!=='clickhouse'" class="design-property-grid"><label v-if="draft.kind==='function'" class="field">{{t('返回类型')}}<input v-model="draft.returns" :aria-label="t('返回类型')" :disabled="busy"/></label><label class="field">SQL SECURITY<select v-model="draft.security" :disabled="busy"><option>INVOKER</option><option>DEFINER</option></select></label><label class="field">{{t('数据访问')}}<select v-model="draft.dataAccess" :disabled="busy"><option>CONTAINS SQL</option><option>NO SQL</option><option>READS SQL DATA</option><option>MODIFIES SQL DATA</option></select></label><label class="design-checks"><input v-model="draft.deterministic" type="checkbox" :disabled="busy"/>DETERMINISTIC</label><label class="field design-full">{{t('注释')}}<input v-model="draft.comment" :disabled="busy" maxlength="2048"/></label></div>
       </template>
      </template>
      <div v-if="contextRows.length" class="design-record-grid"><table><tbody><tr v-for="[key,value] in contextRows" :key="key"><th>{{key}}</th><td>{{value}}</td></tr></tbody></table></div>
      <p v-if="engine==='clickhouse'&&draft.kind==='function'" class="helper">{{t('ClickHouse SQL 函数属于整个服务器；保存定义不会执行函数。')}}</p>
      <div class="design-toolbar"><button class="btn secondary" :disabled="!enabled" @click="tab='body'">{{t('编辑 SQL 正文')}}</button></div>
     </template>
     <template v-else-if="tab==='body'"><p class="helper">{{t(draft.kind==='view'?'输入 SELECT 查询；保存只创建或修改视图定义。':engine==='sqlite'?'输入触发器内部语句，无需 BEGIN END。':engine==='clickhouse'?'输入 SQL Lambda 表达式，无需参数列表与箭头。':'输入单条语句或 BEGIN END 正文，无需 DELIMITER。')}}</p><div class="program-code" :aria-label="t('SQL 正文')"><CodeEditor v-model="draft.body" :readonly="!enabled" :sql-dialect="engine" :server-version="session.serverVersion"/></div></template>
     <template v-else-if="tab==='preview'"><p v-if="plan.error" class="inline-message error" role="alert">{{localize(plan.error)}}</p><pre class="design-ddl program-preview">{{plan.value?.statements.map(sql=>sql+';').join('\n\n')||t('请完善对象定义。')}}</pre><p v-if="plan.value?.transactional" class="helper">{{t('SQLite 在单个事务中替换定义并验证依赖；失败会回滚。')}}</p></template>
     <pre v-else class="design-ddl program-preview">{{baseline?.definition}}</pre>
     <label v-if="plan.value?.replacement" class="program-replacement"><input v-model="replaceAcknowledged" type="checkbox" :disabled="busy"/><span>{{t('我了解此引擎需要原生替换，期间可能短暂缺少对象；失败时尝试恢复，部分失败需人工检查。')}}</span></label>
    </div>
   </main>
  </div>
  <footer class="dialog-footer"><button v-if="baseline" class="btn danger-text" :disabled="busy||!writable||!baseline.droppable||session.transaction" @click="drop">{{t('删除程序对象')}}</button><span class="design-bottom-note">{{t('保存前重新读取并校验原生定义；不会自动调用函数或存储过程。')}}</span><button class="btn secondary" :disabled="busy" @click="close">{{t('关闭')}}</button><button class="btn primary" :disabled="!canSave" @click="save">{{t('保存程序对象')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>
.program-workspace{display:flex;flex:1;min-height:0;overflow:hidden}.program-catalog{width:220px;min-width:160px;max-width:34%;resize:horizontal;overflow:auto;border-right:1px solid var(--border);background:var(--panel-raised);display:flex;flex-direction:column;gap:8px;padding:10px}.program-catalog-tools{display:flex;gap:6px}.program-catalog-tools select{width:100%;padding:5px}.program-new{width:100%}.program-object-list{flex:1;overflow:auto;min-height:60px}.program-object{display:flex;flex-direction:column;width:100%;padding:9px 8px;text-align:left;border:1px solid transparent;background:transparent;gap:3px;border-radius:2px}.program-object span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}.program-object small{color:var(--muted);font-size:11px}.program-object:hover{background:var(--panel)}.program-object.active{background:var(--selected);border-color:var(--accent)}.program-pager{display:flex;align-items:center;justify-content:space-between;gap:4px;border-top:1px solid var(--border);padding-top:8px}.program-main{display:flex;flex:1;min-width:0;flex-direction:column;overflow:hidden}.program-code{height:320px;min-height:200px;flex:1;border:1px solid var(--border);overflow:hidden}.program-code :deep(.code-editor){height:100%}.program-preview{flex:1;min-height:160px;white-space:pre-wrap;overflow-wrap:anywhere}.program-parameters{display:flex;flex-direction:column;gap:7px}.program-parameter{display:flex;gap:8px}.program-parameter input{flex:1;min-width:0}.program-parameter select{width:90px}.program-replacement{display:flex;align-items:flex-start;gap:8px;padding:10px;border:1px solid var(--warning);background:var(--panel-raised);color:var(--text);font-size:12px;line-height:1.5}.program-replacement input{margin-top:2px}.program-designer :deep(.dialog-header),.program-catalog,.program-designer :deep(label),.program-designer :deep(th){user-select:none}.program-designer :deep(input),.program-designer :deep(textarea),.program-designer :deep(pre){user-select:text}@media(max-width:760px){.program-catalog{width:160px;min-width:130px}.program-designer .object-designer-tabs{padding:0 4px}.program-designer .object-designer-tabs button{padding:9px 8px}.program-designer .design-property-grid{grid-template-columns:1fr}.program-parameter{flex-wrap:wrap}}
</style>
