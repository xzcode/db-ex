<script setup lang="ts">
import {displayOperationError} from "../../shared/confirmation-cancel"
import {computed,onMounted,ref} from 'vue'
import {t,localize} from '../i18n'
import type {OperationResult,SessionInfo,RedisValueType,DatabaseOperation} from '../../shared/types'
import {redisKeyDefinition,redisRenameDefinition,redisMemberDefinition,redisTypes,type RedisDesignRow,type RedisMemberEdit} from '../../shared/redis-design'
import {redisTranscode,redisStringChange,type RedisByteEncoding} from '../../shared/redis-binary'
import {vDesignerDialog} from '../designer-dialog'
import DesignerWindowControls from './DesignerWindowControls.vue'
const props=defineProps<{session:SessionInfo;initialKey?:string}>()
const emit=defineEmits<{close:[];session:[session:SessionInfo];created:[key:string]}>()
const tab=ref('properties'),name=ref(props.initialKey||''),kind=ref<RedisValueType>('string'),ttl=ref(-1),changeTtl=ref(false),value=ref('')
const encoding=ref<RedisByteEncoding>('utf8'),pattern=ref(''),position=ref<RedisMemberEdit['position']>('append')
const rows=ref<RedisDesignRow[]>([{field:'',value:'',score:'0'}]),detail=ref<OperationResult>(),busy=ref(false),writable=ref(props.session.writable),error=ref('')
const adding=computed(()=>!props.initialKey),loaded=computed(()=>adding.value||!!detail.value&&redisTypes.includes(detail.value.redisType as RedisValueType))
const pair=computed(()=>['hash','stream'].includes(kind.value)),scored=computed(()=>kind.value==='zset')
const preview=computed(()=>{
 try{return adding.value?redisKeyDefinition({key:name.value,type:kind.value,ttl:ttl.value,value:value.value,rows:rows.value,encoding:encoding.value}):redisRenameDefinition(props.initialKey,name.value,detail.value?.redisType,changeTtl.value?ttl.value:undefined)}catch{return undefined}
})
const editRow=ref<RedisDesignRow>({field:'',value:'',score:'0'}),streamRows=ref<RedisDesignRow[]>([{field:'',value:'',score:'0'}])
const selected=ref(-1)
const selectedComplete=computed(()=>selected.value>=0&&!detail.value?.redisBinary?.rowTruncated.includes(selected.value))
const selectedOriginal=computed(()=>detail.value?.redisBinary?.rows[selected.value])
const pageHistory=ref<Array<{cursor?:string;offset?:number}>>([]),pagePosition=ref<{cursor?:string;offset?:number}>({})
const base64To=(content:string,to=encoding.value)=>redisTranscode(content,'base64',to)
function displayCell(column:string,content:string):string{
 if(['index','score','id'].includes(column))return content
 try{return column==='fields'?JSON.stringify((JSON.parse(content) as string[]).map(x=>base64To(x))):base64To(content)}catch{return t('此成员超出单页预览，请按字段筛选后读取。')}
}
const displayedRows=computed(()=>detail.value?.redisBinary?.rows.map(row=>Object.fromEntries(Object.entries(row).map(([c,v])=>[c,displayCell(c,v)])))||[])
const stringChange=computed(()=>{
 try{if(!props.initialKey||!detail.value?.redisBinary||kind.value!=='string')return undefined;return redisStringChange(props.initialKey,{encoding:encoding.value,value:value.value},{offset:detail.value.redisBinary.offset||0,length:detail.value.length||0,value:{encoding:'base64',value:detail.value.redisBinary.value||''}})}catch{return undefined}
})
function byteKey(content:string){try{return redisTranscode(content,encoding.value,'base64')}catch{return 'invalid:'+encoding.value+':'+content}}
const memberKey=()=>JSON.stringify({row:{field:byteKey(editRow.value.field),value:byteKey(editRow.value.value),score:editRow.value.score},rows:streamRows.value.map(row=>({field:byteKey(row.field),value:byteKey(row.value),score:row.score})),position:position.value})
const memberBaseline=ref(memberKey())
const memberDirty=computed(()=>!adding.value&&kind.value!=='string'&&memberKey()!==memberBaseline.value)
const stringDirty=computed(()=>!adding.value&&kind.value==='string'&&!!detail.value?.redisBinary&&byteKey(value.value)!==(detail.value.redisBinary.value||''))
const valuesDirty=computed(()=>memberDirty.value||stringDirty.value)
const creationKey=()=>JSON.stringify({name:name.value,kind:kind.value,ttl:ttl.value,value:byteKey(value.value),rows:rows.value.map(row=>({field:byteKey(row.field),value:byteKey(row.value),score:row.score}))})
const initialCreation=creationKey()
const dirty=computed(()=>adding.value?creationKey()!==initialCreation:name.value!==props.initialKey||changeTtl.value||valuesDirty.value)
const canSave=computed(()=>writable.value&&!busy.value&&loaded.value&&!!preview.value&&!valuesDirty.value)
function close(){if(!busy.value&&(!dirty.value||window.confirm(t('关闭将放弃未提交的 Key、值或成员修改。'))))emit('close')}
function mayReloadValues(){return !valuesDirty.value||window.confirm(t('切换或刷新将放弃尚未提交的值与成员修改。'))}
function resetStringDraft(){if(detail.value?.redisBinary){value.value=base64To(detail.value.redisBinary.value||'');error.value=''}}
function resetMemberDraft(){
 editRow.value={field:'',value:'',score:'0'};streamRows.value=[{field:'',value:'',score:'0'}];position.value='append'
 const row=selectedOriginal.value
 if(row&&selectedComplete.value&&kind.value!=='stream')editRow.value={field:row.field!==undefined?base64To(row.field):row.index||'',value:base64To(row.value??row.member??''),score:row.score??'0'}
 memberBaseline.value=memberKey();error.value=''
}
async function work(fn:()=>Promise<void>){if(busy.value)return;busy.value=true;error.value='';try{await fn()}catch(e){error.value=displayOperationError(e)}finally{busy.value=false}}
function encodeFields(input:RedisDesignRow,from:RedisByteEncoding,to:RedisByteEncoding):RedisDesignRow{return {field:redisTranscode(input.field,from,to),value:redisTranscode(input.value,from,to),score:input.score}}
function changeEncoding(event:Event){
 const element=event.target as HTMLSelectElement,to=element.value as RedisByteEncoding,from=encoding.value
 try{
  const convertedValue=redisTranscode(value.value,from,to)
  for(const original of detail.value?.redisBinary?.rows||[])for(const [column,content]of Object.entries(original)){
   if(['index','score','id'].includes(column))continue
   if(column==='fields'){let parts:string[];try{parts=JSON.parse(content)}catch{continue};parts.forEach(part=>base64To(part,to))}else base64To(content,to)
  }
  const convertedRows=rows.value.map(row=>encodeFields(row,from,to)),convertedEdit=encodeFields(editRow.value,from,to),convertedStream=streamRows.value.map(row=>encodeFields(row,from,to))
  value.value=convertedValue;rows.value=convertedRows;editRow.value=convertedEdit;streamRows.value=convertedStream;encoding.value=to;error.value=''
 }catch(e){element.value=from;error.value=displayOperationError(e)}
}
async function load(cursor?:string,offset?:number){
 if(!props.initialKey)return
 const preserveTtl=changeTtl.value,draftTtl=ttl.value
 const result=await window.dbex.execute(props.session.id,{action:'redis.getBinary',key:props.initialKey,cursor,offset,pattern:pattern.value})
 detail.value=result;kind.value=result.redisType as RedisValueType
 if(!redisTypes.includes(kind.value))throw Error('OBJECT_DESIGN: Key 定义无效')
 let format=encoding.value
 try{
  if(result.redisBinary?.value!==undefined)base64To(result.redisBinary.value,format)
  for(const row of result.redisBinary?.rows||[])for(const [column,content]of Object.entries(row)){
   if(['index','score','id'].includes(column))continue
   if(column==='fields'){try{(JSON.parse(content) as string[]).forEach(x=>base64To(x,format))}catch{format='hex'}}else base64To(content,format)
  }
 }catch{format='hex'}
 encoding.value=format;value.value=result.redisBinary?.value!==undefined?base64To(result.redisBinary.value,format):''
 ttl.value=preserveTtl?draftTtl:result.ttl??-1;changeTtl.value=preserveTtl;selected.value=-1;pagePosition.value={cursor,offset}
 resetMemberDraft()
}
async function nextPage(){if(!mayReloadValues())return;await work(async()=>{const previous={...pagePosition.value};await load(detail.value?.nextCursor,detail.value?.nextOffset);pageHistory.value.push(previous)})}
async function previousPage(){if(!mayReloadValues())return;await work(async()=>{const previous=pageHistory.value.at(-1);if(!previous)return;await load(previous.cursor,previous.offset);pageHistory.value.pop()})}
async function refresh(){if(!mayReloadValues())return;await work(async()=>{await load();pageHistory.value=[]})}
async function unlock(){await work(async()=>{const session=await window.dbex.setWriteAccess(props.session.id,true);writable.value=session.writable;emit('session',session)})}
async function save(){
 if(!canSave.value)return
 await work(async()=>{
  const op:DatabaseOperation=adding.value?{action:'redis.createKey',definition:{key:name.value,type:kind.value,ttl:ttl.value,value:value.value,rows:JSON.parse(JSON.stringify(rows.value)),encoding:encoding.value},confirmed:true}:{action:'redis.designKey',key:props.initialKey!,next:name.value,type:kind.value,...(changeTtl.value?{ttl:ttl.value}:{}),confirmed:true}
  await window.dbex.execute(props.session.id,op);emit('created',name.value)
 })
}
async function saveString(){
 if(!props.initialKey||!detail.value?.redisBinary||!writable.value||!stringChange.value||!stringDirty.value)return
 await work(async()=>{await window.dbex.execute(props.session.id,{action:'redis.setBinary',key:props.initialKey!,value:{encoding:encoding.value,value:value.value},expected:{value:{encoding:'base64',value:detail.value!.redisBinary!.value||''},offset:detail.value!.redisBinary!.offset||0,length:detail.value!.length||0},confirmed:true});await load(undefined,pagePosition.value.offset)})
}
function selectRow(i:number){
 if(memberDirty.value&&!window.confirm(t('切换或刷新将放弃尚未提交的值与成员修改。')))return
 selected.value=i
 resetMemberDraft()
}
async function member(action:'add'|'update'|'delete'){
 if(!props.initialKey||!detail.value||!writable.value||kind.value==='string'||action!=='add'&&!selectedComplete.value||action==='delete'&&memberDirty.value)return
 const original=selectedOriginal.value
 const edit:RedisMemberEdit={key:props.initialKey,type:kind.value,mode:action,row:JSON.parse(JSON.stringify(editRow.value)),encoding:encoding.value,originalEncoding:'base64',rename:kind.value==='hash'||kind.value==='zset',position:position.value,...(kind.value==='list'?{expectedLength:detail.value.length}:{}),...(kind.value==='stream'&&action==='add'?{rows:JSON.parse(JSON.stringify(streamRows.value))}:{}),...(original?{original:JSON.parse(JSON.stringify(original))}:{})}
 await work(async()=>{redisMemberDefinition(edit);await window.dbex.execute(props.session.id,{action:'redis.editMember',edit,confirmed:true});await load(pagePosition.value.cursor,pagePosition.value.offset)})
}
onMounted(()=>{if(!adding.value)void work(()=>load())})
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="close"><section v-designer-dialog class="dialog object-designer-dialog" role="dialog" aria-modal="true" :aria-label="t(initialKey?'设计 Key':'新建 Key')">
  <header class="dialog-header"><div><span class="eyebrow">{{session.name}} · Redis</span><h2>{{t(initialKey?'设计 Key':'新建 Key')}}</h2></div><DesignerWindowControls/><button class="icon-button" :disabled="busy" :aria-label="t('关闭')" @click="close">×</button></header>
  <div class="object-designer-tabs"><button v-for="item in [{key:'properties',label:'Key 属性'},{key:'values',label:'值与成员'},{key:'preview',label:'命令预览'}]" :key="item.key" :class="{active:tab===item.key}" @click="tab=item.key">{{t(item.label)}}</button></div>
  <div class="object-designer-body">
   <p v-if="error" role="alert" class="inline-message error">{{localize(error)}}</p>
   <div v-if="!writable" class="design-toolbar"><span>{{t('当前会话只读，请先点击右上角“启用写入”。')}}</span><button class="btn secondary small" :disabled="busy" @click="unlock">{{t('启用写入')}}</button></div>
   <template v-if="tab==='properties'">
    <div class="design-property-grid"><label class="field">{{t('Redis Key 名称')}}<input v-model="name" :disabled="busy" maxlength="4096"/></label><label class="field">{{t('类型')}}<select v-model="kind" :aria-label="t('类型')" :disabled="busy||!adding"><option v-for="v in redisTypes" :key="v">{{v}}</option></select></label><label v-if="!adding" class="design-checks"><input v-model="changeTtl" type="checkbox" :disabled="busy"/>{{t('修改 TTL')}}</label><label class="field">TTL ({{t('秒')}})<input v-model.number="ttl" type="number" min="-1" :disabled="busy||!adding&&!changeTtl"/></label></div>
    <p class="helper">{{t('新建或重命名 Key 不覆盖已有 Key。未选择修改 TTL 时保留原过期时间。')}}</p>
    <p v-if="session.redisMode==='cluster'&&!adding" class="helper">{{t('Redis Cluster 仅支持同一哈希槽内重命名。')}}</p>
    <button v-if="adding" class="btn secondary" @click="tab='values'">{{t('配置初始值')}}</button>
   </template>
   <template v-else-if="tab==='values'">
    <div class="design-toolbar"><label class="field redis-encoding">{{t('字节编码')}}<select :value="encoding" :aria-label="t('字节编码')" :disabled="busy" @change="changeEncoding"><option value="utf8">UTF-8</option><option value="hex">Hex</option><option value="base64">Base64</option></select></label><span class="helper">{{t('切换编码保留原始字节；无法解码为文本时使用 Hex 或 Base64。')}}</span></div>
    <template v-if="kind==='string'">
     <label class="field">{{t('值')}}<textarea v-model="value" class="design-json" :aria-label="t('值')" :disabled="busy||!adding&&!detail" spellcheck="false"/></label>
     <div v-if="!adding" class="design-toolbar"><button class="btn primary" :disabled="busy||!writable||!stringChange||!stringDirty" @click="saveString">{{t('保存 String')}}</button><button v-if="stringDirty" class="btn secondary" :disabled="busy" @click="resetStringDraft">{{t('撤销值修改')}}</button><span class="helper">{{t('字节范围')}} {{detail?.redisBinary?.offset||0}} · {{t('总字节数')}} {{detail?.length??'—'}}</span></div>
     <p v-if="!adding&&(detail?.nextOffset!==undefined||(detail?.redisBinary?.offset||0)>0)" class="helper">{{t('大值按 64 KiB 分页；分页修改保持页长度并保留其他字节与 TTL。')}}</p>
    </template>
    <template v-else-if="adding">
     <div class="design-toolbar"><strong>{{t('初始成员')}}</strong><button class="btn secondary small" :disabled="busy" @click="rows.push({field:'',value:'',score:'0'})">＋ {{t('添加成员')}}</button></div>
     <div class="design-record-grid"><table><thead><tr><th v-if="pair">{{t('字段名称')}}</th><th>{{t('值')}}</th><th v-if="scored">Score</th><th>{{t('操作')}}</th></tr></thead><tbody><tr v-for="(r,i) in rows" :key="i"><td v-if="pair"><input v-model="r.field" :aria-label="t('字段名称')+' '+(i+1)" :disabled="busy"/></td><td><input v-model="r.value" :aria-label="t('值')+' '+(i+1)" :disabled="busy"/></td><td v-if="scored"><input v-model="r.score" :aria-label="'Score '+(i+1)" :disabled="busy"/></td><td><button class="ghost-icon" :aria-label="t('删除选中成员')+' '+(i+1)" :disabled="busy||rows.length===1" @click="rows.splice(i,1)">×</button></td></tr></tbody></table></div>
    </template>
    <template v-else-if="detail">
     <div v-if="['hash','set','zset'].includes(kind)" class="design-toolbar"><label class="field redis-filter">{{t('成员匹配（MATCH）')}}<input v-model="pattern" :aria-label="t('成员匹配（MATCH）')" placeholder="*" :disabled="busy" @keydown.enter="refresh"/></label><button class="btn secondary small" :disabled="busy" @click="refresh">{{t('筛选')}}</button></div>
     <div class="design-record-grid"><table><thead><tr><th v-for="c in detail.columns" :key="c">{{c}}</th><th>{{t('状态')}}</th></tr></thead><tbody><tr v-for="(r,i) in displayedRows" :key="i" tabindex="0" :class="{selected:selected===i}" :aria-selected="selected===i" @click="selectRow(i)" @keydown.enter="selectRow(i)" @keydown.space.prevent="selectRow(i)"><td v-for="c in detail.columns" :key="c">{{r[c]}}</td><td>{{detail.redisBinary?.rowTruncated.includes(i)?t('预览不完整'):''}}</td></tr></tbody></table></div>
     <p v-if="detail.truncated" class="helper">{{t('本次 SCAN 返回超出预览预算，请缩小 MATCH 后读取。')}}</p>
     <div v-if="kind==='stream'" class="design-record-grid"><table><thead><tr><th>{{t('字段名称')}}</th><th>{{t('值')}}</th><th>{{t('操作')}}</th></tr></thead><tbody><tr v-for="(r,i) in streamRows" :key="i"><td><input v-model="r.field" :aria-label="t('字段名称')+' '+(i+1)" :disabled="busy"/></td><td><input v-model="r.value" :aria-label="t('值')+' '+(i+1)" :disabled="busy"/></td><td><button class="ghost-icon" :disabled="busy||streamRows.length===1" :aria-label="t('删除选中成员')+' '+(i+1)" @click="streamRows.splice(i,1)">×</button></td></tr></tbody></table><button class="btn secondary small" :disabled="busy" @click="streamRows.push({field:'',value:'',score:'0'})">＋ {{t('字段名称')}}</button></div>
     <div v-else class="design-property-grid"><label v-if="kind==='hash'" class="field">{{t('字段名称')}}<input v-model="editRow.field" :aria-label="t('字段名称')" :disabled="busy"/></label><label class="field">{{t('值')}}<input v-model="editRow.value" :aria-label="t('值')" :disabled="busy"/></label><label v-if="scored" class="field">Score<input v-model="editRow.score" aria-label="Score" :disabled="busy"/></label><label v-if="kind==='list'" class="field">{{t('插入位置')}}<select v-model="position" :aria-label="t('插入位置')" :disabled="busy"><option value="append">{{t('列表末尾')}}</option><option value="prepend">{{t('列表开头')}}</option><option value="before">{{t('选中项之前')}}</option><option value="after">{{t('选中项之后')}}</option></select></label></div>
     <div class="design-toolbar"><button class="btn secondary" :disabled="busy||!writable||kind==='list'&&['before','after'].includes(position||'')&&!selectedComplete" @click="member('add')">{{t('添加成员')}}</button><button v-if="kind!=='stream'" class="btn secondary" :disabled="busy||!writable||!selectedComplete" @click="member('update')">{{t('修改选中成员')}}</button><button class="btn danger-text" :disabled="busy||!writable||!selectedComplete||memberDirty" @click="member('delete')">{{t('删除选中成员')}}</button><button v-if="memberDirty" class="btn secondary" :disabled="busy" @click="resetMemberDraft">{{t('撤销成员修改')}}</button></div>
     <p class="helper">{{t('成员操作单独确认并立即提交；Stream 消息只能追加或删除。')}}</p>
     <p v-if="kind==='list'" class="helper">{{t('按索引插入和删除会校验列表长度与原值；重复成员不会误删。')}}</p>
    </template>
    <div v-if="!adding&&detail" class="design-toolbar"><button class="btn secondary small" :disabled="busy" @click="refresh">{{t('刷新')}}</button><button class="btn secondary small" :disabled="busy||!pageHistory.length" @click="previousPage">{{t('上一页')}}</button><button class="btn secondary small" :disabled="busy||!detail.nextCursor&&detail.nextOffset===undefined" @click="nextPage">{{t('下一页元素 →')}}</button><span v-if="kind!=='string'" class="helper">{{t('元素数量')}} {{detail.length??'—'}}</span></div>
   </template>
   <pre v-else class="design-ddl">{{preview?JSON.stringify(preview,null,2):t('请完善对象定义。')}}</pre>
  </div>
  <footer class="dialog-footer"><span v-if="valuesDirty" class="design-bottom-note">{{t('值与成员修改需单独保存或撤销，再保存 Key 属性。')}}</span><button class="btn secondary" :disabled="busy" @click="close">{{t('取消')}}</button><button class="btn primary" :disabled="!canSave" @click="save">{{t(adding?'新建 Key':'保存 Key 属性')}}</button></footer>
 </section></div></Teleport>
</template>
<style scoped>
.redis-encoding { min-width: 140px; max-width: 180px; }
.redis-filter { flex: 1; }
.design-record-grid td { overflow-wrap: anywhere; max-width: 32rem; }
.design-record-grid tr:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
</style>
