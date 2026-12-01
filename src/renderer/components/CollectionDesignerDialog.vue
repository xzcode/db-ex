<script setup lang="ts">
import {computed,onMounted,ref} from 'vue'
import {t,localize} from '../i18n'
import type {SessionInfo} from '../../shared/types'
import {validateManagedCollection} from '../../shared/database-admin'
import {collectionCommand,newCollectionSettings,normalizeCollectionSettings,type CollectionDesignSnapshot,type CollectionSettings} from '../../shared/collection-design'
const props=defineProps<{session:SessionInfo;database:string;entity?:string}>()
const emit=defineEmits<{close:[];session:[session:SessionInfo];created:[name:string]}>()
const name=ref(props.entity||''),originalEntity=ref(props.entity),tab=ref('properties'),settings=ref<CollectionSettings>(newCollectionSettings()),snapshot=ref<CollectionDesignSnapshot>()
const capped=ref(false),size=ref(1048576),max=ref<number|undefined>(),locale=ref('')
const busy=ref(false),error=ref(''),writable=ref(props.session.writable)
const indexName=ref(''),indexFields=ref([{name:'',direction:'1'}]),unique=ref(false),sparse=ref(false),hidden=ref(false),ttlEnabled=ref(false),expireAfterSeconds=ref(3600),partial=ref('{}')
const draft=computed<CollectionSettings>(()=>({...settings.value,...(!originalEntity.value&&capped.value?{capped:true,size:size.value,...(max.value?{max:max.value}:{})}:{}),...(!originalEntity.value&&locale.value?{locale:locale.value}:{})}))
const preview=computed(()=>{try{return collectionCommand(props.database,validateManagedCollection(name.value),normalizeCollectionSettings(draft.value,!originalEntity.value),!originalEntity.value)}catch{return ''}})
const indexDocs=computed(()=>snapshot.value?.indexes.map(text=>{try{const v=JSON.parse(text);return {name:String(v.name),keys:JSON.stringify(v.key),definition:text}}catch{return {name:'',keys:'',definition:text}}})||[])
const indexSpec=computed(()=>{
 if(!indexFields.value.length||indexFields.value.some(f=>!f.name.trim())||new Set(indexFields.value.map(f=>f.name)).size!==indexFields.value.length)return
 try{
  const filter=JSON.parse(partial.value||'{}')
  if(!filter||typeof filter!=='object'||Array.isArray(filter)||ttlEnabled.value&&(!Number.isSafeInteger(expireAfterSeconds.value)||expireAfterSeconds.value<0||indexFields.value.length!==1))return
  return {keys:JSON.stringify(Object.fromEntries(indexFields.value.map(f=>[f.name,['1','-1'].includes(f.direction)?Number(f.direction):f.direction]))),options:JSON.stringify({...(indexName.value?{name:indexName.value}:{}),...(unique.value?{unique:true}:{}),...(sparse.value?{sparse:true}:{}),...(hidden.value?{hidden:true}:{}),...(ttlEnabled.value?{expireAfterSeconds:expireAfterSeconds.value}:{}),...(Object.keys(filter).length?{partialFilterExpression:filter}:{})})}
 }catch{return}
})
const canEdit=computed(()=>!busy.value&&(!originalEntity.value||snapshot.value?.writable===true))
const canIndex=computed(()=>!!originalEntity.value&&!!snapshot.value?.writable&&writable.value&&!busy.value)
async function load(){
 if(!originalEntity.value)return
 const result=await window.dbex.execute(props.session.id,{action:'mongo.collectionDesign',database:props.database,entity:originalEntity.value})
 if(!result.collectionDesign)throw Error('OBJECT_DESIGN: 无法完整读取对象结构')
 snapshot.value=result.collectionDesign
 settings.value={...result.collectionDesign.settings}
}
async function work(fn:()=>Promise<void>){if(busy.value)return;busy.value=true;error.value='';try{await fn()}catch(e){error.value=e instanceof Error?e.message:String(e)}finally{busy.value=false}}
async function unlock(){await work(async()=>{const s=await window.dbex.setWriteAccess(props.session.id,true);writable.value=s.writable;emit('session',s)})}
async function save(){
 if(!preview.value||!canEdit.value||!writable.value)return
 await work(async()=>{
  const value=normalizeCollectionSettings(JSON.parse(JSON.stringify(draft.value)),!originalEntity.value)
  if(originalEntity.value&&snapshot.value)await window.dbex.execute(props.session.id,{action:'mongo.alterCollection',database:props.database,entity:originalEntity.value,baseline:JSON.parse(JSON.stringify(snapshot.value)),settings:value,confirmed:true})
  else await window.dbex.execute(props.session.id,{action:'mongo.createCollection',database:props.database,entity:validateManagedCollection(name.value),settings:value,confirmed:true})
  emit('created',name.value)
 })
}
async function addIndex(){
 if(!canIndex.value||!indexSpec.value||!originalEntity.value)return
 await work(async()=>{await window.dbex.execute(props.session.id,{action:'mongo.createIndex',database:props.database,entity:originalEntity.value!,...indexSpec.value!,confirmed:true});await loadIndexesOnly();indexName.value='';indexFields.value=[{name:'',direction:'1'}]})
}
async function dropIndex(name:string){
 if(!canIndex.value||!name||name==='_id_'||!originalEntity.value)return
 await work(async()=>{await window.dbex.execute(props.session.id,{action:'mongo.dropIndex',database:props.database,entity:originalEntity.value!,name,confirmed:true});await loadIndexesOnly()})
}
async function loadIndexesOnly(){
 // Retain the user's unapplied validator draft, but revalidate collection
 // options against the original snapshot before adopting refreshed indexes.
 const old=snapshot.value
 const result=await window.dbex.execute(props.session.id,{action:'mongo.collectionDesign',database:props.database,entity:originalEntity.value!})
 const next=result.collectionDesign
 if(!next||old?.options!==next.options||old.identity!==next.identity){snapshot.value=undefined;throw Error('OBJECT_DESIGN: 表结构已变化，请重新加载')}
 snapshot.value=next
}
function validatorExample(){settings.value.validator=JSON.stringify({$jsonSchema:{bsonType:'object',required:['name'],properties:{name:{bsonType:'string',description:'Name'}}}},null,2)}
onMounted(()=>{if(originalEntity.value)void work(load)})
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="!busy&&emit('close')"><section class="dialog object-designer-dialog" role="dialog" aria-modal="true" :aria-label="t(entity?'设计集合':'新建集合')">
  <header class="dialog-header"><div><span class="eyebrow">{{session.name}} / {{database}} · MongoDB</span><h2>{{t(entity?'设计集合':'新建集合')}}<template v-if="entity"> — {{entity}}</template></h2></div><button class="icon-button" :disabled="busy" :aria-label="t('关闭')" @click="emit('close')">×</button></header>
  <div class="object-designer-tabs"><button v-for="item in [{key:'properties',label:'集合属性'},{key:'validation',label:'验证规则'},{key:'indexes',label:'索引'},{key:'preview',label:'命令预览'}]" :key="item.key" :class="{active:tab===item.key}" @click="tab=item.key">{{t(item.label)}}</button><span class="toolbar-spacer"/><button v-if="entity" :disabled="busy" @click="work(load)">{{t('刷新结构')}}</button></div>
  <div class="object-designer-body">
   <p v-if="error" role="alert" class="inline-message error">{{localize(error)}}</p>
   <div v-if="!writable" class="design-toolbar"><span>{{t('当前会话只读，请先点击右上角“启用写入”。')}}</span><button class="btn secondary small" :disabled="busy" @click="unlock">{{t('启用写入')}}</button></div>
   <p v-if="snapshot&&!snapshot.writable" class="helper">{{t('当前对象仅支持查看原始结构。')}}</p>
   <template v-if="tab==='properties'">
    <div class="design-property-grid">
     <label class="field">{{t('名称')}}<input v-model="name" :aria-label="t('名称')" :disabled="busy||!!originalEntity" maxlength="200"/></label>
     <template v-if="!originalEntity"><label class="field">{{t('默认排序规则')}}<input v-model="locale" :disabled="busy" placeholder="simple / en / zh"/></label><label class="design-checks"><input v-model="capped" type="checkbox" :disabled="busy"/>{{t('固定大小集合（Capped）')}}</label><template v-if="capped"><label class="field">{{t('集合大小（字节）')}}<input v-model.number="size" type="number" min="4096" :disabled="busy"/></label><label class="field">{{t('最大文档数（可选）')}}<input v-model.number="max" type="number" min="1" :disabled="busy"/></label></template></template>
    </div>
    <template v-if="snapshot"><strong>{{t('原始集合选项')}}</strong><pre class="design-ddl">{{JSON.stringify(JSON.parse(snapshot.options),null,2)}}</pre></template>
    <p v-else class="helper">{{t('MongoDB 文档没有固定字段结构。可通过验证规则定义文档约束。')}}</p>
   </template>
   <template v-else-if="tab==='validation'">
    <div class="design-property-grid"><label class="field">validationLevel<select v-model="settings.validationLevel" :disabled="!canEdit"><option>strict</option><option>moderate</option><option>off</option></select></label><label class="field">validationAction<select v-model="settings.validationAction" :disabled="!canEdit"><option>error</option><option>warn</option></select></label></div>
    <div class="design-toolbar"><strong>Validator / Extended JSON</strong><button class="btn secondary small" :disabled="!canEdit" @click="validatorExample">{{t('JSON Schema 示例')}}</button></div><textarea v-model="settings.validator" class="design-json" spellcheck="false" :disabled="!canEdit" aria-label="Validator"/><p class="helper">{{t('更改验证规则不会自动修改已有文档；服务器决定后续写入是否符合规则。')}}</p>
   </template>
   <template v-else-if="tab==='indexes'">
    <template v-if="originalEntity">
     <div class="design-record-grid"><table><thead><tr><th>{{t('索引名称')}}</th><th>{{t('索引字段')}}</th><th>{{t('索引定义')}}</th><th>{{t('操作')}}</th></tr></thead><tbody><tr v-for="i in indexDocs" :key="i.name"><td>{{i.name}}</td><td>{{i.keys}}</td><td><pre>{{i.definition}}</pre></td><td><button class="btn danger-text small" :disabled="!canIndex||!i.name||i.name==='_id_'" @click="dropIndex(i.name)">{{t('删除索引')}}</button></td></tr></tbody></table></div>
     <div class="design-property-grid"><label class="field">{{t('索引名称')}}<input v-model="indexName" :disabled="!canIndex"/></label><div class="design-checks"><label><input v-model="unique" type="checkbox" :disabled="!canIndex"/>UNIQUE</label><label><input v-model="sparse" type="checkbox" :disabled="!canIndex"/>SPARSE</label><label><input v-model="hidden" type="checkbox" :disabled="!canIndex"/>HIDDEN</label><label><input v-model="ttlEnabled" type="checkbox" :disabled="!canIndex"/>TTL</label><input v-if="ttlEnabled" v-model.number="expireAfterSeconds" type="number" min="0" :disabled="!canIndex" aria-label="TTL"/></div>
     <div class="design-full"><div class="design-toolbar"><strong>{{t('索引字段')}}</strong><button class="btn secondary small" :disabled="!canIndex||indexFields.length>=32" @click="indexFields.push({name:'',direction:'1'})">＋ {{t('添加字段')}}</button></div><div v-for="(f,i) in indexFields" :key="i" class="design-index-row"><input v-model="f.name" :disabled="!canIndex" :placeholder="t('字段名称')"/><select v-model="f.direction" :disabled="!canIndex"><option v-for="v in ['1','-1','text','hashed','2d','2dsphere']" :key="v">{{v}}</option></select><button class="ghost-icon" :disabled="!canIndex||indexFields.length<=1" @click="indexFields.splice(i,1)">×</button></div></div>
     <label class="field design-full">partialFilterExpression<textarea v-model="partial" :disabled="!canIndex" rows="3" spellcheck="false"/></label></div>
     <pre v-if="indexSpec" class="design-ddl">createIndex({{indexSpec.keys}}, {{indexSpec.options}})</pre>
     <div class="design-toolbar"><button class="btn secondary" :disabled="!canIndex||!indexSpec" @click="addIndex">{{t('创建索引')}}</button><span class="helper">{{t('索引操作单独确认并立即提交。')}}</span></div>
    </template>
    <p v-else class="helper">{{t('请先创建集合，再打开集合设计器管理索引。')}}</p>
   </template>
   <pre v-else class="design-ddl">{{preview||t('请完善对象定义。')}}</pre>
  </div>
  <footer class="dialog-footer"><span class="design-bottom-note">{{t('保存前重新校验原始结构；服务器 DDL 可能立即提交，删除字段将删除数据。')}}</span><button class="btn secondary" :disabled="busy" @click="emit('close')">{{t('取消')}}</button><button class="btn primary" :disabled="!canEdit||!writable||!preview" @click="save">{{t(entity?'保存结构':'确认执行')}}</button></footer>
 </section></div></Teleport>
</template>
