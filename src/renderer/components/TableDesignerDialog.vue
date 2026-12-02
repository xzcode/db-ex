<script setup lang="ts">
import {displayOperationError} from "../../shared/confirmation-cancel"
import {vDesignerDialog} from '../designer-dialog'
import DesignerWindowControls from './DesignerWindowControls.vue'
import {computed,onMounted,ref} from 'vue'
import {t,localize} from '../i18n'
import type {SessionInfo} from '../../shared/types'
import type {DatabaseCreationOptions} from '../../shared/database-admin'
import {isMysqlFamily} from '../../shared/relational-capabilities'
import {integerType,newTableColumn,supportsTableDesigner,tableTypes,typeParameters,type TableDraft,type TableColumnDraft,type TableKind} from '../../shared/table-designer'
import {createDesignStatements,type ExtendedTableDraft,type DesignIndex,type DesignForeignKey,type DesignCheck} from '../../shared/object-design'
import {clickHouseEngines,type ClickHouseDesignOptions} from '../../shared/clickhouse-design'
import ClickHouseDesignFields from './ClickHouseDesignFields.vue'
import DesignAdvancedColumnFields from './DesignAdvancedColumnFields.vue'
import DesignIndexFields from './DesignIndexFields.vue'
import DesignCheckFields from './DesignCheckFields.vue'
import DesignForeignFields from './DesignForeignFields.vue'
import DatabaseEncodingFields from './DatabaseEncodingFields.vue'
const props=defineProps<{session:SessionInfo;database:string}>()
const emit=defineEmits<{close:[];session:[session:SessionInfo];created:[name:string]}>()
const kind=computed<TableKind>(()=>supportsTableDesigner(props.session.kind)?props.session.kind:'mysql')
const sqlFamily=computed(()=>isMysqlFamily(kind.value))
const clickHouse=computed(()=>kind.value==='clickhouse')
const sqlite=computed(()=>kind.value==='sqlite')
const name=ref(''),engine=ref(clickHouse.value?'MergeTree':''),charset=ref(''),collation=ref(''),comment=ref('')
const columns=ref<TableColumnDraft[]>([newTableColumn(kind.value,'id',true)])
const options=ref<DatabaseCreationOptions>(),busy=ref(false),writable=ref(props.session.writable),error=ref(''),loadingOptions=ref(false)
const engines=computed(()=>clickHouse.value?clickHouseEngines:options.value?.engines||[])
const advanced=ref(-1),chOptions=ref<ClickHouseDesignOptions>({sumColumns:[]})
const tab=ref('fields'),indexes=ref<DesignIndex[]>([]),foreignKeys=ref<DesignForeignKey[]>([]),checks=ref<DesignCheck[]>([]),partitionColumns=ref<string[]>([])
const index=ref<DesignIndex>({name:'',columns:[],unique:false,...(kind.value==='clickhouse'?{method:'minmax',granularity:4}:{})})
const check=ref<DesignCheck>({name:'',column:'',operator:'>=',valueType:'number',value:'0'})
const foreign=ref<DesignForeignKey>({name:'',columns:[],parent:'',parentColumns:[],onDelete:'RESTRICT',onUpdate:'RESTRICT'})
const fieldNames=computed(()=>columns.value.map(c=>c.name).filter(Boolean))
const draft=computed<ExtendedTableDraft>(()=>({name:name.value,columns:columns.value,...(clickHouse.value?{clickhouse:chOptions.value}:{}),...(engine.value?{engine:engine.value}:{}),...(charset.value?{encoding:{charset:charset.value,...(collation.value?{collation:collation.value}:{})}}:{}),...(comment.value?{comment:comment.value}:{}),...(indexes.value.length?{indexes:indexes.value}:{}),...(foreignKeys.value.length?{foreignKeys:foreignKeys.value}:{}),...(checks.value.length?{checks:checks.value}:{}),...(partitionColumns.value.length?{partitionColumns:partitionColumns.value}:{})}))
const initialDraft=JSON.stringify(draft.value)
const initialEditors={index:JSON.stringify(index.value),foreign:JSON.stringify(foreign.value),check:JSON.stringify(check.value)}
const pendingEditors=computed(()=>JSON.stringify(index.value)!==initialEditors.index||JSON.stringify(foreign.value)!==initialEditors.foreign||JSON.stringify(check.value)!==initialEditors.check)
const dirty=computed(()=>JSON.stringify(draft.value)!==initialDraft||pendingEditors.value)
function close(){if(!busy.value&&(!dirty.value||window.confirm(t('关闭将放弃未保存的结构修改。'))))emit('close')}
function addIndex(){indexes.value.push(JSON.parse(JSON.stringify(index.value)));index.value=JSON.parse(initialEditors.index)}
function addForeign(){foreignKeys.value.push(JSON.parse(JSON.stringify(foreign.value)));foreign.value=JSON.parse(initialEditors.foreign)}
function addCheck(){checks.value.push(JSON.parse(JSON.stringify(check.value)));check.value=JSON.parse(initialEditors.check)}
function resetEditors(){index.value=JSON.parse(initialEditors.index);foreign.value=JSON.parse(initialEditors.foreign);check.value=JSON.parse(initialEditors.check)}
const preview=computed(()=>{
 try{return {sql:createDesignStatements(kind.value,props.database,draft.value,options.value).join(';\n\n'),error:''}}
 catch(e){return {sql:'',error:displayOperationError(e)}}
})
async function loadOptions(){
 if(!sqlFamily.value||busy.value)return
 busy.value=true;loadingOptions.value=true;error.value=''
 try{const result=await window.dbex.execute(props.session.id,{action:'mysql.databaseOptions'});if(!result.databaseOptions)throw Error('INVALID_DATABASE: 无法完整读取服务器创建选项');options.value=result.databaseOptions}
 catch(e){error.value=displayOperationError(e)}finally{busy.value=false;loadingOptions.value=false}
}
function addColumn(){
 const c=newTableColumn(kind.value)
 c.type=sqlite.value?'TEXT':clickHouse.value?'String':'VARCHAR'
 c.parameters=typeParameters(kind.value,c.type)?.defaultValue||''
 columns.value.push(c)
}
function setType(c:TableColumnDraft){
 c.parameters=typeParameters(kind.value,c.type)?.defaultValue||''
 if(!integerType(kind.value,c.type))c.autoIncrement=false
 if(!integerType(kind.value,c.type)&&!['DECIMAL','NUMERIC','FLOAT','DOUBLE'].includes(c.type))c.unsigned=false
 c.defaultMode='none';c.defaultValue=''
}
function setKey(c:TableColumnDraft){
 if(c.key){c.nullable=false;if(c.defaultMode==='null')c.defaultMode='none'}
 else c.autoIncrement=false
}
function setAuto(c:TableColumnDraft){
 if(c.autoIncrement){for(const other of columns.value)if(other!==c)other.autoIncrement=false;c.key=true;c.nullable=false;c.defaultMode='none';c.defaultValue=''}
}
function move(index:number,offset:number){const next=index+offset;if(next<0||next>=columns.value.length)return;const a=columns.value[index]!;columns.value[index]=columns.value[next]!;columns.value[next]=a}
async function unlock(){if(busy.value)return;busy.value=true;error.value='';try{const session=await window.dbex.setWriteAccess(props.session.id,true);writable.value=session.writable;emit('session',session)}catch(e){error.value=displayOperationError(e)}finally{busy.value=false}}
async function submit(){
 if(busy.value||!writable.value||props.session.transaction||!preview.value.sql||pendingEditors.value)return
 const definition=JSON.parse(JSON.stringify(draft.value)) as ExtendedTableDraft
 busy.value=true;error.value=''
 try{
  await window.dbex.execute(props.session.id,clickHouse.value?{action:'clickhouse.createTable',database:props.database,definition,confirmed:true}:{action:'mysql.createTable',database:props.database,definition,confirmed:true})
  emit('created',definition.name)
 }catch(e){error.value=displayOperationError(e)}finally{busy.value=false}
}
onMounted(()=>{if(sqlFamily.value)void loadOptions()})
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="close"><section v-designer-dialog class="dialog table-designer" role="dialog" aria-modal="true" :aria-label="t('新建表')">
  <header class="dialog-header"><div><span class="eyebrow">{{session.name}} / {{database}} · {{session.kind}}</span><h2>{{t('新建表')}}</h2></div><DesignerWindowControls/><button class="icon-button" :aria-label="t('关闭')" :disabled="busy" @click="close">×</button></header>
  <div class="table-name-bar"><label class="field">{{t('表名称')}}<input v-model="name" :aria-label="t('表名称')" :disabled="busy" :maxlength="sqlFamily?64:200" autofocus/></label></div>
  <div class="object-designer-tabs"><button v-for="item in [{key:'fields',label:'字段'},{key:'indexes',label:'索引'},...(!clickHouse?[{key:'foreign',label:'外键'}]:[]),{key:'checks',label:'CHECK'},{key:'options',label:'表选项'},{key:'preview',label:'SQL 预览'}]" :key="item.key" :class="{active:tab===item.key}" @click="tab=item.key">{{t(item.label)}}</button></div>
  <div class="table-designer-body">
   <div v-if="!writable" class="editor-toolbar"><span class="muted-text">{{t('当前会话只读，请先点击右上角“启用写入”。')}}</span><button class="btn secondary small" :disabled="busy" @click="unlock">{{t('解锁此会话')}}</button></div>
   <p v-if="error" role="alert" class="inline-message error">{{localize(error)}}</p>
   <div class="table-create-options" v-if="tab==='options'">
    <label v-if="!sqlite" class="field">{{t('存储引擎')}}<select v-model="engine" :aria-label="t('存储引擎')" :disabled="busy||(sqlFamily&&!options)"><option v-if="sqlFamily" value="">{{t('服务器默认值')}}</option><option v-for="v in engines" :key="v" :value="v">{{v}}</option></select></label>
    <DatabaseEncodingFields v-if="sqlFamily" v-model:charset="charset" v-model:collation="collation" :options="options" :loading="loadingOptions" :disabled="busy" inherit/>
    <label v-if="!sqlite" class="field table-comment">{{t('表注释')}}<input v-model="comment" :aria-label="t('表注释')" maxlength="2048" :disabled="busy"/></label>
   </div>
   <p v-if="tab==='options'&&sqlFamily&&!options&&!loadingOptions" class="helper">{{t('无法读取创建选项时可以使用服务器默认值。')}} <button class="btn secondary small" :disabled="busy" @click="loadOptions">{{t('刷新')}}</button></p>
   <template v-if="tab==='fields'"><div class="table-designer-toolbar"><strong>{{t('字段')}}</strong><button class="btn secondary small" type="button" :disabled="busy||columns.length>=500" @click="addColumn">＋ {{t('添加字段')}}</button><span class="muted-text">{{columns.length}} {{t('个字段')}}</span></div>
   <div class="table-designer-grid"><table><thead><tr><th>{{t('字段名称')}}</th><th>{{t('字段类型')}}</th><th>{{t('长度 / 精度')}}</th><th>{{t(clickHouse?'排序键':'主键')}}</th><th>NULL</th><th v-if="!clickHouse">{{t('自增')}}</th><th v-if="sqlFamily">UNSIGNED</th><th>{{t('默认值')}}</th><th v-if="!sqlite">{{t('注释')}}</th><th>{{t('操作')}}</th></tr></thead><tbody>
    <tr v-for="(column,i) in columns" :key="i">
     <td><input v-model="column.name" :aria-label="t('字段名称')+' '+(i+1)" maxlength="200" :disabled="busy"/></td>
     <td><select v-model="column.type" :aria-label="t('字段类型')+' '+(i+1)" :disabled="busy" @change="setType(column)"><option v-for="type in tableTypes(kind)" :key="type" :value="type">{{type}}</option></select></td>
     <td><input v-model="column.parameters" :aria-label="t('长度 / 精度')+' '+(i+1)" :placeholder="typeParameters(kind,column.type)?.placeholder||'—'" :disabled="busy||!typeParameters(kind,column.type)" maxlength="512"/></td>
     <td class="table-check"><input v-model="column.key" type="checkbox" :aria-label="t(clickHouse?'排序键':'主键')+' '+(i+1)" :disabled="busy" @change="setKey(column)"/></td>
     <td class="table-check"><input v-model="column.nullable" type="checkbox" :aria-label="t('允许 NULL')+' '+(i+1)" :disabled="busy||column.key||kind==='mariadb'&&!!column.generatedMode&&column.generatedMode!=='none'"/></td>
     <td v-if="!clickHouse" class="table-check"><input v-model="column.autoIncrement" type="checkbox" :aria-label="t('自增')+' '+(i+1)" :disabled="busy||!integerType(kind,column.type)" @change="setAuto(column)"/></td>
     <td v-if="sqlFamily" class="table-check"><input v-model="column.unsigned" type="checkbox" :aria-label="'UNSIGNED '+(i+1)" :disabled="busy||(!integerType(kind,column.type)&&!['DECIMAL','NUMERIC','FLOAT','DOUBLE'].includes(column.type))"/></td>
     <td><div class="default-cell"><select v-model="column.defaultMode" :aria-label="t('默认值类型')+' '+(i+1)" :disabled="busy||column.autoIncrement||!!column.generatedMode&&column.generatedMode!=='none'"><option value="none">{{t('未指定')}}</option><option value="null" :disabled="!column.nullable">NULL</option><option value="literal">{{t('指定值')}}</option><option value="current-timestamp">CURRENT_TIMESTAMP</option><option value="expression">{{t('表达式')}}</option></select><input v-if="column.defaultMode==='literal'||column.defaultMode==='expression'" v-model="column.defaultValue" :aria-label="t('默认值')+' '+(i+1)" :disabled="busy" maxlength="4096"/></div></td>
     <td v-if="!sqlite"><input v-model="column.comment" :aria-label="t('注释')+' '+(i+1)" :disabled="busy" maxlength="1024"/></td>
     <td><div class="table-row-actions"><button class="ghost-icon" :aria-label="t('高级字段属性')+' '+(i+1)" :class="{active:advanced===i}" :disabled="busy" @click="advanced=advanced===i?-1:i">⋯</button><button class="ghost-icon" :aria-label="t('上移字段')+' '+(i+1)" :disabled="busy||i===0" @click="move(i,-1)">↑</button><button class="ghost-icon" :aria-label="t('下移字段')+' '+(i+1)" :disabled="busy||i===columns.length-1" @click="move(i,1)">↓</button><button class="ghost-icon" :aria-label="t('移除字段')+' '+(i+1)" :disabled="busy||columns.length===1" @click="columns.splice(i,1)">×</button></div></td>
    </tr>
   </tbody></table></div>
   <div v-if="advanced>=0&&columns[advanced]" class="design-form-panel"><strong>{{t('高级字段属性')}} · {{columns[advanced]!.name}}</strong><DesignAdvancedColumnFields v-model="columns[advanced]!" :kind="kind" :disabled="busy"/></div>
   <p v-if="clickHouse" class="helper">{{t('ClickHouse 排序键不保证唯一性；未选排序键时使用 ORDER BY tuple()。')}}</p>
   </template>
   <template v-else-if="tab==='indexes'">
    <div class="design-record-grid"><table><thead><tr><th>{{t('索引名称')}}</th><th>{{t('索引字段')}}</th><th>{{t('类型')}}</th><th>{{t('操作')}}</th></tr></thead><tbody><tr v-for="(i,n) in indexes" :key="n"><td>{{i.name}}</td><td>{{i.columns.map(c=>c.name+' '+c.direction).join(', ')}}</td><td>{{i.method|| (i.unique?'UNIQUE':'INDEX')}}</td><td><button class="btn danger-text small" :disabled="busy" @click="indexes.splice(n,1)">{{t('移除')}}</button></td></tr></tbody></table></div>
    <DesignIndexFields v-model="index" :kind="kind" :fields="fieldNames" :disabled="busy"/><div class="design-toolbar"><button class="btn secondary" :disabled="busy||!index.name||!index.columns.length" @click="addIndex">{{t('添加索引')}}</button></div>
   </template>
   <template v-else-if="tab==='foreign'">
    <div class="design-record-grid"><table><thead><tr><th>{{t('外键名称')}}</th><th>{{t('引用表')}}</th><th>{{t('字段映射')}}</th><th>{{t('操作')}}</th></tr></thead><tbody><tr v-for="(f,n) in foreignKeys" :key="n"><td>{{f.name}}</td><td>{{f.parent}}</td><td>{{f.columns.join(', ')}} → {{f.parentColumns.join(', ')}}</td><td><button class="btn danger-text small" :disabled="busy" @click="foreignKeys.splice(n,1)">{{t('移除')}}</button></td></tr></tbody></table></div>
    <DesignForeignFields v-model="foreign" :fields="fieldNames" :disabled="busy"/><div class="design-toolbar"><button class="btn secondary" :disabled="busy||!foreign.name||!foreign.parent||!foreign.columns.length" @click="addForeign">{{t('添加外键')}}</button></div>
   </template>
   <template v-else-if="tab==='checks'"><div class="design-record-grid"><table><thead><tr><th>{{t('约束名称')}}</th><th>{{t('定义')}}</th><th>{{t('操作')}}</th></tr></thead><tbody><tr v-for="(c,n) in checks" :key="n"><td>{{c.name}}</td><td>{{c.expression||(c.column+' '+c.operator+' '+c.value)}}</td><td><button class="btn danger-text small" :disabled="busy" @click="checks.splice(n,1)">{{t('移除')}}</button></td></tr></tbody></table></div><DesignCheckFields v-model="check" :fields="fieldNames" :disabled="busy"/><div class="design-toolbar"><button class="btn secondary" :disabled="busy||!check.name||(!check.column&&!check.expression)" @click="addCheck">{{t('新建 CHECK')}}</button></div></template>
   <template v-else-if="tab==='options'&&clickHouse"><ClickHouseDesignFields v-model="chOptions" :engine="engine" :fields="fieldNames" :disabled="busy"/><div class="design-property-grid"><strong>{{t('分区键')}}</strong><div class="design-checks"><label v-for="f in fieldNames" :key="f"><input v-model="partitionColumns" :value="f" type="checkbox" :disabled="busy"/>{{f}}</label></div></div></template>
   <div v-if="tab==='preview'" class="table-create-preview"><strong>{{t('DDL 预览')}}</strong><pre v-if="preview.sql">{{preview.sql}};</pre><p v-else class="muted-text">{{name.trim()?localize(preview.error):t('输入表名并设置字段后预览 DDL。')}}</p></div>
  </div>
  <p v-if="name.trim()&&!preview.sql&&tab!=='preview'" class="helper" style="margin:0 16px 8px">{{localize(preview.error)}}</p>
  <div v-if="pendingEditors" class="design-toolbar designer-pending-input"><span>{{t('索引或约束仍有未添加的输入。')}}</span><button class="btn secondary small" :disabled="busy" @click="resetEditors">{{t('清空未添加的输入')}}</button></div>
  <footer class="dialog-footer"><button class="btn secondary" :disabled="busy" @click="close">{{t('取消')}}</button><button class="btn primary" :disabled="busy||!writable||session.transaction||!preview.sql||pendingEditors" @click="submit">{{t('创建表')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>
.table-designer{width:min(1260px,calc(100vw - 32px));height:min(790px,calc(100vh - 32px));max-width:none;display:flex;flex-direction:column}
.table-designer-body{flex:1;min-height:0;overflow:auto;padding:14px;display:flex;flex-direction:column;gap:10px}
.table-create-options{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.table-create-options .field{display:flex;flex-direction:column;gap:4px;min-width:0}.table-comment{grid-column:1/-1}
.table-designer-toolbar{display:flex;align-items:center;gap:10px;font-size:12px}.table-designer-toolbar strong{font-size:13px}
.table-name-bar{padding:8px 16px;border-bottom:1px solid var(--border)}.table-name-bar .field{display:flex;align-items:center;gap:10px}.table-name-bar input{width:min(440px,65%);min-width:0}.table-designer-grid{min-height:116px;flex:1;overflow:auto;border:1px solid var(--border)}
.table-designer-grid table{border-collapse:collapse;min-width:860px;width:100%;text-align:start;font-size:12px}.table-designer-grid th,.table-designer-grid td{padding:5px;border-bottom:1px solid var(--border-soft);text-align:start;vertical-align:middle;white-space:nowrap}.table-designer-grid th{position:sticky;top:0;background:var(--panel-raised);user-select:none}.table-designer-grid input:not([type=checkbox]),.table-designer-grid select{width:100%;min-width:86px;box-sizing:border-box;font-size:12px}.table-designer-grid td:first-child{min-width:115px}.table-designer-grid td:nth-child(3){width:88px}.table-designer-grid .table-check{text-align:center}.table-designer-grid .table-check input{width:auto;min-width:0}.default-cell{display:flex;flex-direction:column;gap:4px;min-width:100px}.table-row-actions{display:flex;gap:3px}
.table-create-preview{flex:1;min-height:120px;display:flex;flex-direction:column;gap:7px;font-size:12px}.table-create-preview pre{flex:1;min-height:86px;overflow:auto;padding:10px;border:1px solid var(--border);background:var(--input);font:12px ui-monospace,monospace;white-space:pre-wrap;margin:0}.table-designer-body>.helper{margin:0}
</style>
