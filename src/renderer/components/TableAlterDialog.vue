<script setup lang="ts">
import {computed,onMounted,ref} from 'vue'
import {t,localize} from '../i18n'
import type {SessionInfo} from '../../shared/types'
import type {DatabaseCreationOptions} from '../../shared/database-admin'
import {isMysqlFamily} from '../../shared/relational-capabilities'
import {supportsTableDesigner,newTableColumn,type TableColumnDraft,type TableKind} from '../../shared/table-designer'
import {compileDesignChanges,type TableDesignSnapshot,type TableChange,type DesignIndex,type DesignForeignKey,type DesignCheck} from '../../shared/object-design'
import DatabaseEncodingFields from './DatabaseEncodingFields.vue'
import DesignColumnFields from './DesignColumnFields.vue'
import DesignIndexFields from './DesignIndexFields.vue'
import DesignPrimaryFields from './DesignPrimaryFields.vue'
import DesignCheckFields from './DesignCheckFields.vue'
import DesignForeignFields from './DesignForeignFields.vue'
const props=defineProps<{session:SessionInfo;database:string;entity:string}>()
const emit=defineEmits<{close:[];session:[session:SessionInfo];created:[name:string]}>()
const kind=computed<TableKind>(()=>supportsTableDesigner(props.session.kind)?props.session.kind:'mysql')
const mysql=computed(()=>isMysqlFamily(kind.value)),sqlite=computed(()=>kind.value==='sqlite')
const snapshot=ref<TableDesignSnapshot>(),options=ref<DatabaseCreationOptions>(),changes=ref<TableChange[]>([])
const tab=ref('fields'),busy=ref(false),writable=ref(props.session.writable),error=ref(''),validation=ref('')
const selected=ref(''),column=ref<TableColumnDraft>(newTableColumn(kind.value)),mode=ref<'none'|'add'|'rename'|'modify'|'move'>('none'),nextName=ref(''),after=ref('')
const index=ref<DesignIndex>({name:'',unique:false,columns:[],...(kind.value==='clickhouse'?{method:'minmax',granularity:4}:{})})
const foreign=ref<DesignForeignKey>({name:'',columns:[],parent:'',parentColumns:[],onDelete:'RESTRICT',onUpdate:'RESTRICT'})
const primary=ref<string[]>([]),strict=ref(false),check=ref<DesignCheck>({name:'',column:'',operator:'>=',valueType:'number',value:'0'})
const canRebuild=computed(()=>sqlite.value&&snapshot.value?.sqliteRebuild?.available===true)
const canPrimary=computed(()=>mysql.value||canRebuild.value)
const canConstraints=computed(()=>mysql.value||canRebuild.value)
const canCheck=computed(()=>kind.value==='clickhouse'||canRebuild.value||mysql.value&&snapshot.value?.options.checkConstraints!=='false')
const canMove=computed(()=>!!selectedColumn.value&&(mysql.value?!!selectedColumn.value.nativeDefinition&&!selectedColumn.value.protected:canRebuild.value))
const engine=ref(''),charset=ref(''),collation=ref(''),comment=ref(''),changeComment=ref(false)
const selectedColumn=computed(()=>snapshot.value?.columns.find(c=>c.name===selected.value))
const fieldNames=computed(()=>{
 const names=(snapshot.value?.columns||[]).map(c=>c.name)
 for(const c of changes.value){
  if(c.kind==='add-column')names.push(c.column.name)
  if(c.kind==='rename-column'){const i=names.indexOf(c.name);if(i>=0)names.splice(i,1,c.next)}
  if(c.kind==='move-column'){const i=names.indexOf(c.name);if(i>=0){names.splice(i,1);names.splice(c.after===null?0:names.indexOf(c.after)+1,0,c.name)}}
  if(c.kind==='drop-column'){const i=names.indexOf(c.name);if(i>=0)names.splice(i,1)}
 }
 return names
})
const enabled=computed(()=>!!snapshot.value?.writable&&!busy.value&&!props.session.transaction)
const tabs=computed(()=>[{key:'fields',label:'字段'},...(mysql.value||sqlite.value?[{key:'primary',label:'主键'}]:[]),{key:'indexes',label:'索引'},{key:'constraints',label:'外键与约束'},{key:'options',label:'表选项'},{key:'preview',label:'SQL 预览'},{key:'ddl',label:'原始 DDL'}])
const clone=<T,>(v:T):T=>JSON.parse(JSON.stringify(v))
const plan=computed(()=>{if(!snapshot.value||!changes.value.length)return {sql:[] as string[],error:''};try{return {sql:compileDesignChanges(snapshot.value,changes.value,options.value),error:''}}catch(e){return {sql:[],error:e instanceof Error?e.message:String(e)}}})
async function load(){
 if(busy.value)return
 if(changes.value.length&&!window.confirm(t('重新加载将放弃未保存的结构修改。')))return
 busy.value=true;error.value='';validation.value=''
 try{
  const result=await window.dbex.execute(props.session.id,{action:kind.value==='clickhouse'?'clickhouse.tableDesign':'mysql.tableDesign',database:props.database,entity:props.entity})
  if(!result.tableDesign)throw Error('OBJECT_DESIGN: 无法完整读取对象结构')
  snapshot.value=result.tableDesign;changes.value=[];selected.value='';mode.value='none';comment.value=snapshot.value.options.comment||'';primary.value=[...(snapshot.value.primaryKeys||snapshot.value.indexes.find(i=>i.primary)?.columns||snapshot.value.columns.filter(c=>c.key).map(c=>c.name))];strict.value=snapshot.value.options.strict==='true'
  if(mysql.value)try{options.value=(await window.dbex.execute(props.session.id,{action:'mysql.databaseOptions'})).databaseOptions}catch{/* defaults and existing metadata remain available */}
 }catch(e){error.value=e instanceof Error?e.message:String(e)}finally{busy.value=false}
}
function begin(action:'add'|'rename'|'modify'|'move'){
 if(!enabled.value)return
 validation.value=''
 if(action==='add'){column.value=newTableColumn(kind.value);mode.value='add';return}
 const c=selectedColumn.value;if(!c)return
 if(action==='rename'){nextName.value=c.name;mode.value='rename'}
 else if(action==='move'){after.value=fieldNames.value[fieldNames.value.indexOf(c.name)-1]||'';mode.value='move'}
 else if(c.draft){column.value=clone(c.draft);mode.value='modify'}
}
function stage(change:TableChange){
 if(!enabled.value||!snapshot.value)return
 try{const next=[...changes.value,clone(change)];compileDesignChanges(snapshot.value,next,options.value);changes.value=next;validation.value='';mode.value='none'}
 catch(e){validation.value=e instanceof Error?e.message:String(e)}
}
function stageField(){if(mode.value==='move')stage({kind:'move-column',name:selected.value,after:after.value||null});else if(mode.value==='rename')stage({kind:'rename-column',name:selected.value,next:nextName.value});else if(mode.value==='add')stage({kind:'add-column',column:column.value});else if(mode.value==='modify')stage({kind:'modify-column',name:selected.value,column:column.value})}
function stageOptions(){stage({kind:'options',...(engine.value?{engine:engine.value}:{}),...(charset.value?{encoding:{charset:charset.value,...(collation.value?{collation:collation.value}:{})}}:{}),...(changeComment.value?{comment:comment.value}:{})})}
function summary(c:TableChange){switch(c.kind){case 'add-column':return t('添加字段')+' · '+c.column.name;case 'rename-column':return t('重命名字段')+' · '+c.name+' → '+c.next;case 'modify-column':return t('修改字段')+' · '+c.name;case 'drop-column':return t('删除字段')+' · '+c.name;case 'add-index':return t('新建索引')+' · '+c.index.name;case 'drop-index':return t('删除索引')+' · '+c.name;case 'add-foreign':return t('新建外键')+' · '+c.foreign.name;case 'drop-foreign':return t('删除外键')+' · '+c.name;case 'options':return t('修改表选项');case 'set-primary':return t('修改主键')+' · '+(c.columns.join(', ')||t('无主键'));case 'move-column':return t('调整字段顺序')+' · '+c.name;case 'add-check':return t('新建 CHECK')+' · '+c.check.name;case 'drop-check':return t('删除 CHECK')+' · '+c.name;case 'sqlite-options':return 'STRICT = '+String(c.strict)}}
async function unlock(){busy.value=true;try{const s=await window.dbex.setWriteAccess(props.session.id,true);writable.value=s.writable;emit('session',s)}catch(e){error.value=e instanceof Error?e.message:String(e)}finally{busy.value=false}}
async function save(){if(!enabled.value||!writable.value||!snapshot.value||!plan.value.sql.length)return;busy.value=true;error.value=''
 try{await window.dbex.execute(props.session.id,{action:kind.value==='clickhouse'?'clickhouse.alterTable':'mysql.alterTable',database:props.database,entity:props.entity,baseline:clone(snapshot.value),changes:clone(changes.value),confirmed:true});changes.value=[];emit('created',props.entity)}
 catch(e){error.value=e instanceof Error?e.message:String(e)}finally{busy.value=false}}
function close(){if(!busy.value&&(!changes.value.length||window.confirm(t('关闭将放弃未保存的结构修改。'))))emit('close')}
onMounted(load)
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="close"><section class="dialog object-designer-dialog" role="dialog" aria-modal="true" :aria-label="t('设计表')">
  <header class="dialog-header"><div><span class="eyebrow">{{session.name}} / {{database}} · {{session.kind}}</span><h2>{{t('设计表')}} — {{entity}}</h2></div><button class="icon-button" :disabled="busy" :aria-label="t('关闭')" @click="close">×</button></header>
  <div class="object-designer-tabs"><button v-for="item in tabs" :key="item.key" :class="{active:tab===item.key}" @click="tab=item.key">{{t(item.label)}}</button><span class="toolbar-spacer"/><button :disabled="busy" @click="load">{{t('刷新结构')}}</button></div>
  <div class="object-designer-body">
   <p v-if="error||validation||plan.error" class="inline-message error" role="alert">{{localize(error||validation||plan.error)}}</p>
   <p v-if="snapshot&&!snapshot.writable" class="helper">{{t('当前对象仅支持查看原始结构。')}}</p>
   <div v-if="!writable&&snapshot?.writable" class="design-toolbar"><span>{{t('当前会话只读，请先点击右上角“启用写入”。')}}</span><button class="btn secondary small" :disabled="busy" @click="unlock">{{t('解锁此会话')}}</button></div>
   <template v-if="snapshot">
    <template v-if="tab==='fields'">
     <div class="design-toolbar"><button class="btn secondary small" :disabled="!enabled" @click="begin('add')">＋ {{t('添加字段')}}</button><button class="btn secondary small" :disabled="!enabled||!selectedColumn||selectedColumn.protected" @click="begin('rename')">{{t('重命名字段')}}</button><button class="btn secondary small" :disabled="!enabled||sqlite&&!canRebuild||!selectedColumn?.draft||selectedColumn.protected" @click="begin('modify')">{{t('修改字段')}}</button><button v-if="mysql||sqlite" class="btn secondary small" :disabled="!enabled||!canMove" @click="begin('move')">{{t('调整字段顺序')}}</button><button class="btn danger-text small" :disabled="!enabled||!selectedColumn||selectedColumn.key||selectedColumn.protected" @click="stage({kind:'drop-column',name:selected})">{{t('删除字段')}}</button></div>
     <div class="design-record-grid"><table><thead><tr><th>{{t('字段名称')}}</th><th>{{t('字段类型')}}</th><th>NULL</th><th>{{t(kind==='clickhouse'?'排序键':'主键')}}</th><th>{{t('默认值')}}</th><th>{{t('注释')}}</th><th>{{t('其他属性')}}</th></tr></thead><tbody><tr v-for="c in snapshot.columns" :key="c.name" :class="{selected:selected===c.name}" @click="selected=c.name;mode='none'" @dblclick="selected=c.name;begin('modify')"><td>{{c.name}}</td><td>{{c.type}}</td><td>{{c.nullable?'✓':'—'}}</td><td>{{c.key?'◆':'—'}}</td><td>{{c.defaultExpression??'—'}}</td><td>{{c.comment}}</td><td>{{[c.extra,c.collation].filter(Boolean).join(' · ')}}</td></tr></tbody></table></div>
     <p v-if="sqlite" class="helper">{{canRebuild?t('SQLite 高级结构修改采用事务重建，保留并校验原有数据、索引和触发器。'):localize('OBJECT_DESIGN: '+(snapshot.sqliteRebuild?.reason||'SQLite 表重建需要普通、可完整读取的结构'))}}</p>
     <div v-if="mode!=='none'" class="design-form-panel">
      <label v-if="mode==='rename'" class="field">{{t('新字段名称')}}<input v-model="nextName" :disabled="busy"/></label>
      <label v-else-if="mode==='move'" class="field">{{t('字段位置')}}<select v-model="after" :aria-label="t('字段位置')" :disabled="busy"><option value="">{{t('第一列')}}</option><option v-for="n in fieldNames.filter(n=>n!==selected)" :key="n" :value="n">{{t('位于字段之后')}} · {{n}}</option></select></label>
      <DesignColumnFields v-else v-model="column" :kind="kind" :disabled="busy" :fixed-name="mode==='modify'" fixed-key/>
      <div class="design-toolbar"><button class="btn secondary" :disabled="!enabled" @click="stageField">{{t('加入修改计划')}}</button><button class="btn secondary" @click="mode='none'">{{t('取消')}}</button></div>
     </div>
    </template>
    <template v-else-if="tab==='primary'">
     <strong>{{t('修改主键')}}</strong>
     <DesignPrimaryFields v-model="primary" :fields="fieldNames" :disabled="!enabled||!canPrimary"/>
     <p class="helper">{{t('主键字段必须满足唯一、非空条件；现有自增字段需保留有效主键。')}}</p>
     <div class="design-toolbar"><button class="btn secondary" :disabled="!enabled||!canPrimary" @click="stage({kind:'set-primary',columns:[...primary]})">{{t('加入修改计划')}}</button></div>
    </template>
    <template v-else-if="tab==='indexes'">
     <div class="design-record-grid"><table><thead><tr><th>{{t('索引名称')}}</th><th>{{t('索引定义')}}</th><th>{{t('操作')}}</th></tr></thead><tbody><tr v-for="i in snapshot.indexes" :key="i.name"><td>{{i.name}}</td><td>{{i.definition}}</td><td><button class="btn danger-text small" :disabled="!enabled||!i.droppable" @click="stage({kind:'drop-index',name:i.name})">{{t('删除索引')}}</button></td></tr></tbody></table></div>
     <strong>{{t('新建索引')}}</strong><DesignIndexFields v-model="index" :kind="kind" :fields="fieldNames" :disabled="!enabled"/>
     <div class="design-toolbar"><button class="btn secondary" :disabled="!enabled" @click="stage({kind:'add-index',index})">{{t('加入修改计划')}}</button></div>
    </template>
    <template v-else-if="tab==='constraints'">
     <div class="design-record-grid"><table><thead><tr><th>{{t('名称')}}</th><th>{{t('类型')}}</th><th>{{t('定义')}}</th><th>{{t('操作')}}</th></tr></thead><tbody><tr v-for="c in snapshot.constraints" :key="c.name"><td>{{c.name}}</td><td>{{c.kind}}</td><td><pre>{{c.definition}}</pre></td><td><button v-if="c.kind==='foreign'" class="btn danger-text small" :disabled="!enabled||!canConstraints||!c.droppable" @click="stage({kind:'drop-foreign',name:c.name})">{{t('删除外键')}}</button><button v-if="c.kind==='check'" class="btn danger-text small" :disabled="!enabled||!canCheck||!c.droppable" @click="stage({kind:'drop-check',name:c.name})">{{t('删除 CHECK')}}</button></td></tr></tbody></table></div>
     <template v-if="canConstraints"><strong>{{t('新建外键')}}</strong><DesignForeignFields v-model="foreign" :fields="fieldNames" :disabled="!enabled"/><div class="design-toolbar"><button class="btn secondary" :disabled="!enabled" @click="stage({kind:'add-foreign',foreign})">{{t('加入修改计划')}}</button></div></template>
     <template v-if="canCheck"><strong>{{t('新建 CHECK')}}</strong><p v-if="kind==='clickhouse'" class="helper">{{t('ClickHouse CHECK 仅约束后续写入，不会自动验证已有数据。')}}</p><DesignCheckFields v-model="check" :fields="fieldNames" :disabled="!enabled"/><div class="design-toolbar"><button class="btn secondary" :disabled="!enabled" @click="stage({kind:'add-check',check})">{{t('加入修改计划')}}</button></div></template>
     <p class="helper">{{t('复杂表达式与不支持的约束需使用原生 SQL。SQLite 支持事务重建；其他引擎使用原生 ALTER。')}}</p>
    </template>
    <template v-else-if="tab==='options'">
     <div class="design-record-grid"><table><tbody><tr><th>{{t('存储引擎')}}</th><td>{{snapshot.engine}}</td></tr><tr v-for="(value,key) in snapshot.options" :key="key"><th>{{key}}</th><td>{{value||'—'}}</td></tr></tbody></table></div>
     <template v-if="sqlite"><div class="design-property-grid"><label class="design-checks"><input v-model="strict" type="checkbox" :disabled="!enabled||!canRebuild"/>STRICT</label></div><div class="design-toolbar"><button class="btn secondary" :disabled="!enabled||!canRebuild||String(strict)===snapshot.options.strict" @click="stage({kind:'sqlite-options',strict})">{{t('加入修改计划')}}</button></div></template>
     <template v-if="kind==='clickhouse'&&snapshot.options.commentSupported==='true'"><div class="design-property-grid"><label class="field design-full">{{t('表注释')}}<input v-model="comment" :disabled="!enabled" maxlength="2048"/></label></div><div class="design-toolbar"><button class="btn secondary" :disabled="!enabled||comment===snapshot.options.comment" @click="stage({kind:'options',comment})">{{t('加入修改计划')}}</button></div></template>
     <template v-if="mysql"><div class="design-property-grid"><label class="field">{{t('存储引擎')}}<select v-model="engine" :disabled="!enabled||!options"><option value="">{{t('保持不变')}}</option><option v-for="e in options?.engines||[]" :key="e">{{e}}</option></select></label><DatabaseEncodingFields v-model:charset="charset" v-model:collation="collation" :options="options" :disabled="!enabled"/><label class="design-checks"><input v-model="changeComment" type="checkbox" :disabled="!enabled"/>{{t('修改表注释')}}</label><label class="field design-full">{{t('表注释')}}<input v-model="comment" :disabled="!enabled||!changeComment" maxlength="2048"/></label></div><p class="helper">{{t('修改默认字符集不转换既有字段。存储引擎转换可能重建表。')}}</p><div class="design-toolbar"><button class="btn secondary" :disabled="!enabled" @click="stageOptions">{{t('加入修改计划')}}</button></div></template>
    </template>
    <pre v-else-if="tab==='preview'" class="design-ddl">{{plan.sql.map(s=>s+';').join('\n\n')||t('尚未添加结构修改。')}}</pre>
    <pre v-else class="design-ddl">{{snapshot.definition}}</pre>
    <div class="design-queue"><div class="design-toolbar"><strong>{{t('待保存的修改')}} · {{changes.length}}</strong><button class="btn secondary small" :disabled="busy||!changes.length" @click="changes=[];validation=''">{{t('清空')}}</button><button class="btn secondary small" :disabled="!changes.length" @click="tab='preview'">{{t('SQL 预览')}}</button></div><div class="design-queue-item" v-for="(change,i) in changes" :key="i"><span :class="{ 'danger-text':change.kind.startsWith('drop-') }">{{summary(change)}}</span><button class="ghost-icon" :disabled="busy" :aria-label="t('移除')" @click="changes.splice(i,1)">×</button></div></div>
   </template>
  </div>
  <footer class="dialog-footer"><span class="design-bottom-note">{{t('保存前重新校验原始结构；服务器 DDL 可能立即提交，删除字段将删除数据。')}}</span><button class="btn secondary" :disabled="busy" @click="close">{{t('取消')}}</button><button class="btn primary" :disabled="!enabled||!writable||!plan.sql.length" @click="save">{{t('保存结构')}}</button></footer>
 </section></div></Teleport>
</template>
