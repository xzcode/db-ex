<script setup lang="ts">
import {displayOperationError} from "../../shared/confirmation-cancel"
import {computed,ref,watch} from 'vue'
import {t,localize} from '../i18n'
import {addMongoJsonSchema,addMongoSchemaField,addMongoSchemaItems,mongoBsonTypes,mongoSchemaEditableKeywords,mongoSchemaLocations,mongoSchemaNodes,mongoSchemaObject,mongoSchemaPathKey,parseMongoSchemaJson,parseMongoValidator,removeMongoSchemaField,renameMongoSchemaField,setMongoSchemaRequired,updateMongoSchemaKeywords,type MongoJson,type MongoSchemaKeyword,type MongoSchemaPath} from '../../shared/mongo-schema'
const props=defineProps<{modelValue:string;disabled?:boolean}>()
const emit=defineEmits<{'update:modelValue':[value:string];pending:[value:boolean];validity:[value:boolean]}>()
const selectedPath=ref<MongoSchemaPath>(),rootPath=ref<MongoSchemaPath>(),error=ref(''),pending=ref(false),name=ref(''),required=ref(false)
const changes=ref<Partial<Record<MongoSchemaKeyword,string>>>({}),newField=ref(''),newType=ref('string')
const parsed=computed(()=>{try{return {document:parseMongoValidator(props.modelValue),error:''}}catch(e){return {document:undefined,error:displayOperationError(e)}}})
const locations=computed(()=>parsed.value.document?mongoSchemaLocations(parsed.value.document):[])
watch(()=>parsed.value.error,error=>emit('validity',!error),{immediate:true})
const rows=computed(()=>{try{return parsed.value.document&&rootPath.value?mongoSchemaNodes(parsed.value.document,rootPath.value):[]}catch{return []}})
const selected=computed(()=>rows.value.find(row=>mongoSchemaPathKey(row.path)===mongoSchemaPathKey(selectedPath.value||[])))
const preserved=computed(()=>selected.value?Object.fromEntries(Object.entries(selected.value.schema).filter(([key])=>![...mongoSchemaEditableKeywords,'properties','items','required'].includes(key))):{})
const schemaValue=(key:MongoSchemaKeyword)=>selected.value?.schema[key]
function value(key:MongoSchemaKeyword){
 if(Object.hasOwn(changes.value,key))return changes.value[key]!
 const v=schemaValue(key)
 return v===undefined?'':typeof v==='string'?v:JSON.stringify(v)
}
function scalarValue(key:MongoSchemaKeyword){const v=value(key);return ['true','false',''].includes(v)?v:'advanced'}
const typeValue=computed(()=>{
 const raw=value('bsonType')
 if(!raw)return []
 try{const v=raw.startsWith('[')?JSON.parse(raw):raw;return Array.isArray(v)?v:[v]}catch{return []}
})
const selectedTypes=computed<string[]>({get:()=>typeValue.value,set:values=>change('bsonType',values.length===1?values[0]!:values.length?JSON.stringify(values):'')})
const allowsObject=computed(()=>typeValue.value.includes('object')||!!selected.value?.schema.properties||!typeValue.value.length)
const allowsArray=computed(()=>typeValue.value.includes('array')||selected.value?.schema.items!==undefined)
const rootIdWarning=computed(()=>selected.value?.kind==='root'&&scalarValue('additionalProperties')==='false'&&!(mongoSchemaObject(selected.value.schema.properties)&&Object.hasOwn(selected.value.schema.properties,'_id')))
function setPending(value:boolean){pending.value=value;emit('pending',value)}
function reset(){changes.value={};error.value='';name.value=selected.value?.property||'';required.value=selected.value?.required||false;setPending(false)}
function choose(path:MongoSchemaPath){if(pending.value)return;selectedPath.value=path;reset()}
function chooseRoot(event:Event){if(pending.value)return;rootPath.value=JSON.parse((event.target as HTMLSelectElement).value);selectedPath.value=rootPath.value;reset()}
function mark(){error.value='';setPending(true)}
function change(key:MongoSchemaKeyword,next:string){changes.value={...changes.value,[key]:next};mark()}
function eventValue(event:Event){return (event.target as HTMLInputElement).value}
function applyFields(){
 if(props.disabled||!selected.value||!selectedPath.value)return
 try{
  const patch:Partial<Record<MongoSchemaKeyword,MongoJson|undefined>>={}
  for(const [key,raw] of Object.entries(changes.value)){
   const keyword=key as MongoSchemaKeyword
   patch[keyword]=raw===''?undefined:['description','title','pattern'].includes(key)?raw:key==='bsonType'&&!raw.startsWith('[')?raw:parseMongoSchemaJson(raw)
  }
  let next=updateMongoSchemaKeywords(props.modelValue,selectedPath.value,patch),path=selectedPath.value
  const row=selected.value
  if(row.kind==='property'&&row.parentPath&&row.property!==undefined){
   if(name.value!==row.property){next=renameMongoSchemaField(next,row.parentPath,row.property,name.value);path=[...row.parentPath,'properties',name.value]}
   if(required.value!==row.required)next=setMongoSchemaRequired(next,row.parentPath,name.value,required.value)
  }
  selectedPath.value=path;setPending(false);changes.value={};error.value='';emit('update:modelValue',next)
 }catch(e){error.value=displayOperationError(e)}
}
function edit(operation:()=>string,nextPath?:MongoSchemaPath){
 if(props.disabled||pending.value)return
 try{const next=operation();if(nextPath)selectedPath.value=nextPath;error.value='';newField.value='';emit('update:modelValue',next)}catch(e){error.value=displayOperationError(e)}
}
function addField(){if(selectedPath.value)edit(()=>addMongoSchemaField(props.modelValue,selectedPath.value!,newField.value,newType.value),[...selectedPath.value,'properties',newField.value])}
function removeField(){const row=selected.value;if(row?.parentPath&&row.property!==undefined)edit(()=>removeMongoSchemaField(props.modelValue,row.parentPath!,row.property!),row.parentPath)}
watch(()=>props.modelValue,()=>{
 const paths=locations.value
 if(!rootPath.value||!paths.some(row=>mongoSchemaPathKey(row.path)===mongoSchemaPathKey(rootPath.value!)))rootPath.value=paths[0]?.path
 if(!selectedPath.value||!rows.value.some(row=>mongoSchemaPathKey(row.path)===mongoSchemaPathKey(selectedPath.value!)))selectedPath.value=rootPath.value
 reset()
},{immediate:true})
</script>
<template>
 <section class="mongo-schema-editor" :aria-label="t('可视化 JSON Schema')">
  <div class="design-toolbar mongo-schema-toolbar"><strong>{{t('可视化 JSON Schema')}}</strong><select v-if="locations.length>1" :value="JSON.stringify(rootPath)" :disabled="pending" :aria-label="t('验证分支')" @change="chooseRoot"><option v-for="location in locations" :key="mongoSchemaPathKey(location.path)" :value="mongoSchemaPathKey(location.path)">{{location.label}}</option></select><span class="toolbar-spacer"/><span class="helper">{{t('未编辑的规则与外层查询条件会原样保留。')}}</span></div>
  <p v-if="parsed.error" class="inline-message error" role="alert">{{localize(parsed.error)}}</p>
  <template v-else-if="!locations.length"><p class="helper">{{t('尚未定义 JSON Schema。可添加规则，已有查询条件将保留。')}}</p><button class="btn secondary" :disabled="disabled" @click="edit(()=>addMongoJsonSchema(modelValue))">{{t('添加 JSON Schema')}}</button></template>
  <div v-else class="mongo-schema-layout">
   <aside class="mongo-schema-tree" :aria-label="t('字段结构')">
    <button v-for="row in rows" :key="mongoSchemaPathKey(row.path)" class="mongo-schema-tree-row" :class="{active:mongoSchemaPathKey(row.path)===mongoSchemaPathKey(selectedPath||[])}" :style="{paddingInlineStart:(10+row.depth*18)+'px'}" :disabled="pending" :aria-label="row.label" :aria-pressed="mongoSchemaPathKey(row.path)===mongoSchemaPathKey(selectedPath||[])" @click="choose(row.path)"><span class="mongo-schema-node-name">{{row.label}}<span v-if="row.required" class="mongo-schema-required"> *</span></span><small>{{Array.isArray(row.schema.bsonType)?row.schema.bsonType.join(' | '):row.schema.bsonType||row.schema.type||'any'}}</small></button>
   </aside>
   <section v-if="selected" :key="mongoSchemaPathKey(selected.path)" class="mongo-schema-inspector" :aria-label="t('字段约束')">
    <div class="design-toolbar"><strong>{{selected.label}}</strong><span class="toolbar-spacer"/><button v-if="selected.kind==='property'" class="btn danger-text small" :disabled="disabled||pending" @click="removeField">{{t('删除字段规则')}}</button></div>
    <div class="design-property-grid">
     <label v-if="selected.kind==='property'" class="field">{{t('字段名称')}}<input v-model="name" :aria-label="t('Schema 字段名称')" :disabled="disabled" @input="mark"/></label>
     <label v-if="selected.kind==='property'" class="design-checks"><input v-model="required" type="checkbox" :disabled="disabled" @change="mark"/>{{t('必填字段')}}</label>
     <label class="field">{{t('BSON 类型（可多选）')}}<select v-model="selectedTypes" multiple size="5" :aria-label="t('BSON 类型（可多选）')" :disabled="disabled"><option v-for="type in mongoBsonTypes" :key="type" :value="type">{{type}}</option></select></label>
     <div class="mongo-schema-description"><label class="field">{{t('说明')}}<textarea :value="value('description')" :disabled="disabled" :aria-label="t('Schema 说明')" rows="3" @input="change('description',eventValue($event))"/></label><p class="helper">{{t('必填控制字段是否存在；允许 null 请同时选择 null 类型。')}}</p></div>
     <label class="field design-full">{{t('枚举值（JSON 数组）')}}<textarea :value="value('enum')" :disabled="disabled" :aria-label="t('枚举值（JSON 数组）')" rows="2" spellcheck="false" placeholder='["active", "disabled"]' @input="change('enum',eventValue($event))"/></label>
    </div>
    <details class="mongo-schema-constraints" open><summary>{{t('数值与字符串约束')}}</summary><div class="design-property-grid">
     <label v-for="field in ([['minimum','最小值'],['maximum','最大值'],['multipleOf','倍数'],['minLength','最小长度'],['maxLength','最大长度']] as const)" :key="field[0]" class="field">{{t(field[1])}}<input :value="value(field[0])" :aria-label="t(field[1])" :disabled="disabled" inputmode="decimal" @input="change(field[0],eventValue($event))"/></label>
     <label class="field">{{t('正则表达式')}}<input :value="value('pattern')" :aria-label="t('正则表达式')" :disabled="disabled" spellcheck="false" @input="change('pattern',eventValue($event))"/></label>
     <label v-for="field in ([['exclusiveMinimum','不包含最小值'],['exclusiveMaximum','不包含最大值']] as const)" :key="field[0]" class="field">{{t(field[1])}}<select :value="scalarValue(field[0])" :aria-label="t(field[1])" :disabled="disabled" @change="change(field[0],eventValue($event))"><option value="">{{t('未指定')}}</option><option value="true">true</option><option value="false">false</option><option v-if="scalarValue(field[0])==='advanced'" value="advanced" disabled>{{t('原始定义（保留）')}}</option></select></label>
    </div></details>
    <details v-if="allowsObject||allowsArray" class="mongo-schema-constraints" open><summary>{{t('对象与数组约束')}}</summary><div class="design-property-grid">
     <template v-if="allowsObject"><label v-for="field in ([['minProperties','最少字段数'],['maxProperties','最多字段数']] as const)" :key="field[0]" class="field">{{t(field[1])}}<input :value="value(field[0])" :aria-label="t(field[1])" :disabled="disabled" inputmode="numeric" @input="change(field[0],eventValue($event))"/></label><label class="field">{{t('允许额外字段')}}<select :value="scalarValue('additionalProperties')" :aria-label="t('允许额外字段')" :disabled="disabled" @change="change('additionalProperties',eventValue($event))"><option value="">{{t('未指定')}}</option><option value="true">true</option><option value="false">false</option><option v-if="scalarValue('additionalProperties')==='advanced'" value="advanced" disabled>{{t('原始定义（保留）')}}</option></select></label></template>
     <template v-if="allowsArray"><label v-for="field in ([['minItems','最少元素数'],['maxItems','最多元素数']] as const)" :key="field[0]" class="field">{{t(field[1])}}<input :value="value(field[0])" :aria-label="t(field[1])" :disabled="disabled" inputmode="numeric" @input="change(field[0],eventValue($event))"/></label><label class="field">{{t('元素不重复')}}<select :value="scalarValue('uniqueItems')" :aria-label="t('元素不重复')" :disabled="disabled" @change="change('uniqueItems',eventValue($event))"><option value="">{{t('未指定')}}</option><option value="true">true</option><option value="false">false</option></select></label></template>
    </div></details>
    <p v-if="rootIdWarning" class="inline-message">{{t('根层禁止额外字段时，请定义 _id 字段或相应的 patternProperties。')}}</p>
    <p v-if="selected.kind==='property'" class="helper">{{t('重命名会同步 required；高级规则中的字段引用请在原始 JSON 中检查。')}}</p>
    <div v-if="pending" class="design-toolbar mongo-schema-apply"><span class="helper">{{t('请先应用字段修改，再保存集合。')}}</span><span class="toolbar-spacer"/><button class="btn secondary small" :disabled="disabled" @click="reset">{{t('撤销字段修改')}}</button><button class="btn primary small" :disabled="disabled" @click="applyFields">{{t('应用字段修改')}}</button></div>
    <p v-if="error" class="inline-message error" role="alert">{{localize(error)}}</p>
    <div v-if="allowsObject" class="mongo-schema-add"><label class="field">{{t('新增子字段')}}<input v-model="newField" :disabled="disabled||pending" :aria-label="t('新增子字段')" @keydown.enter.prevent="addField"/></label><label class="field">{{t('类型')}}<select v-model="newType" :disabled="disabled||pending" :aria-label="t('新增字段类型')"><option v-for="type in mongoBsonTypes" :key="type">{{type}}</option></select></label><button class="btn secondary small" :disabled="disabled||pending||!newField" @click="addField">{{t('添加字段')}}</button></div>
    <button v-if="allowsArray&&selected.schema.items===undefined" class="btn secondary small" :disabled="disabled||pending" @click="edit(()=>addMongoSchemaItems(modelValue,selected!.path),[...selected.path,'items'])">{{t('添加数组元素规则')}}</button>
    <details v-if="Object.keys(preserved).length" class="mongo-schema-constraints"><summary>{{t('保留的高级规则')}}</summary><pre class="design-ddl">{{JSON.stringify(preserved,null,2)}}</pre><p class="helper">{{t('这些规则不会被可视化编辑覆盖；可在原始 JSON 中修改。')}}</p></details>
   </section>
  </div>
 </section>
</template>
<style scoped>
.mongo-schema-editor{display:flex;flex-direction:column;gap:10px;min-height:0}.mongo-schema-toolbar{margin:0}.mongo-schema-layout{display:grid;grid-template-columns:minmax(170px,27%) minmax(0,1fr);border:1px solid var(--border);min-height:280px}.mongo-schema-tree{border-inline-end:1px solid var(--border);overflow:auto;max-height:65vh;background:var(--panel-bg,var(--panel))}.mongo-schema-tree-row{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;text-align:start;border:0;border-radius:0;background:transparent;padding:9px 10px;color:inherit;min-width:0}.mongo-schema-tree-row:hover,.mongo-schema-tree-row.active{background:var(--selected)}.mongo-schema-tree-row.active{box-shadow:inset 3px 0 var(--accent)}.mongo-schema-tree-row small{color:var(--muted);font-size:10px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:46%}.mongo-schema-node-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.mongo-schema-required{color:var(--accent)}.mongo-schema-inspector{min-width:0;padding:14px;overflow:auto;max-height:65vh;display:flex;flex-direction:column;gap:12px}.mongo-schema-inspector .design-property-grid{gap:10px 14px;margin:0}.mongo-schema-inspector select[multiple]{min-height:112px}.mongo-schema-description{display:flex;flex-direction:column;gap:5px}.mongo-schema-description .helper{font-size:11px;line-height:1.5}.mongo-schema-constraints{border-block-start:1px solid var(--border);padding-top:10px}.mongo-schema-constraints summary{cursor:pointer;font-weight:600;padding-bottom:10px;user-select:none}.mongo-schema-apply{border:1px solid var(--border);padding:9px;position:sticky;bottom:0;background:var(--panel-bg,var(--panel));z-index:1}.mongo-schema-add{display:grid;grid-template-columns:minmax(100px,1fr) minmax(100px,1fr) auto;gap:8px;align-items:end}.mongo-schema-add .field{margin:0}.mongo-schema-inspector .design-ddl{max-height:220px}.mongo-schema-inspector>.helper{margin:0;font-size:11px;line-height:1.5}@media(max-width:700px){.mongo-schema-layout{grid-template-columns:1fr}.mongo-schema-tree{border-inline-end:0;border-block-end:1px solid var(--border);max-height:180px}.mongo-schema-inspector{max-height:none}.mongo-schema-add{grid-template-columns:1fr 1fr}.mongo-schema-add>button{grid-column:1/-1}}
</style>
