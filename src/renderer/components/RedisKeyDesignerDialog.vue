<script setup lang="ts">
import {computed,onMounted,ref} from 'vue'
import {t,localize} from '../i18n'
import type {OperationResult,SessionInfo,RedisValueType,DatabaseOperation} from '../../shared/types'
import {redisKeyDefinition,redisRenameDefinition,redisMemberDefinition,redisTypes,type RedisDesignRow} from '../../shared/redis-design'
const props=defineProps<{session:SessionInfo;initialKey?:string}>()
const emit=defineEmits<{close:[];session:[session:SessionInfo];created:[key:string]}>()
const tab=ref('properties'),name=ref(props.initialKey||''),kind=ref<RedisValueType>('string'),ttl=ref(-1),changeTtl=ref(false),value=ref('')
const rows=ref<RedisDesignRow[]>([{field:'',value:'',score:'0'}]),detail=ref<OperationResult>(),busy=ref(false),writable=ref(props.session.writable),error=ref('')
const adding=computed(()=>!props.initialKey),loaded=computed(()=>adding.value||!!detail.value&&redisTypes.includes(detail.value.redisType as RedisValueType))
const pair=computed(()=>['hash','stream'].includes(kind.value)),scored=computed(()=>kind.value==='zset')
const preview=computed(()=>{
 try{return adding.value?redisKeyDefinition({key:name.value,type:kind.value,ttl:ttl.value,value:value.value,rows:rows.value}):redisRenameDefinition(props.initialKey,name.value,detail.value?.redisType,changeTtl.value?ttl.value:undefined)}catch{return undefined}
})
const canSave=computed(()=>writable.value&&!busy.value&&loaded.value&&!!preview.value)
const memberCommand=computed(()=>({hash:'HSET',list:'RPUSH',set:'SADD',zset:'ZADD',stream:'XADD'} as Record<string,string>)[kind.value])
const editRow=ref<RedisDesignRow>({field:'',value:'',score:'0'})
const selected=ref(-1)
async function work(fn:()=>Promise<void>){if(busy.value)return;busy.value=true;error.value='';try{await fn()}catch(e){error.value=e instanceof Error?e.message:String(e)}finally{busy.value=false}}
async function load(cursor?:string,offset?:number){
 if(!props.initialKey)return
 const result=await window.dbex.execute(props.session.id,{action:'redis.get',key:props.initialKey,cursor,offset})
 detail.value=result;kind.value=result.redisType as RedisValueType
 if(!redisTypes.includes(kind.value))throw Error('OBJECT_DESIGN: Key 定义无效')
 value.value=result.value||'';ttl.value=result.ttl??-1;changeTtl.value=false;selected.value=-1
}
async function unlock(){await work(async()=>{const session=await window.dbex.setWriteAccess(props.session.id,true);writable.value=session.writable;emit('session',session)})}
async function save(){
 if(!canSave.value)return
 await work(async()=>{
  const op:DatabaseOperation=adding.value?{action:'redis.createKey',definition:{key:name.value,type:kind.value,ttl:ttl.value,value:value.value,rows:JSON.parse(JSON.stringify(rows.value))},confirmed:true}:{action:'redis.designKey',key:props.initialKey!,next:name.value,type:kind.value,...(changeTtl.value?{ttl:ttl.value}:{}),confirmed:true}
  await window.dbex.execute(props.session.id,op);emit('created',name.value)
 })
}
async function saveString(){
 if(!props.initialKey||!detail.value||detail.value.truncated||!writable.value||kind.value!=='string')return
 await work(async()=>{await window.dbex.execute(props.session.id,{action:'redis.set',key:props.initialKey!,value:value.value,expected:detail.value!.value,confirmed:true});await load()})
}
function selectRow(i:number){
 selected.value=i
 const row=detail.value?.rows[i]
 if(row)editRow.value={field:row.field??row.index??'',value:row.value??row.member??'',score:row.score??'0'}
}
async function member(action:'add'|'update'|'delete'){
 if(!props.initialKey||!detail.value||detail.value.truncated||!writable.value||kind.value==='string'||!memberCommand.value)return
 const original=detail.value.rows[selected.value]
 const edit={key:props.initialKey,type:kind.value,mode:action,row:JSON.parse(JSON.stringify(editRow.value)),...(action==='add'||!original?{}:{original:JSON.parse(JSON.stringify(original))})}
 await work(async()=>{redisMemberDefinition(edit);await window.dbex.execute(props.session.id,{action:'redis.editMember',edit,confirmed:true});await load()})
}
onMounted(()=>{if(!adding.value)void work(()=>load())})
</script>
<template>
 <Teleport to="body"><div class="modal-backdrop" @keydown.esc.stop="!busy&&emit('close')"><section class="dialog object-designer-dialog" role="dialog" aria-modal="true" :aria-label="t(initialKey?'设计 Key':'新建 Key')">
  <header class="dialog-header"><div><span class="eyebrow">{{session.name}} · Redis</span><h2>{{t(initialKey?'设计 Key':'新建 Key')}}</h2></div><button class="icon-button" :disabled="busy" :aria-label="t('关闭')" @click="emit('close')">×</button></header>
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
    <template v-if="kind==='string'"><label class="field">{{t('值')}}<textarea v-model="value" class="design-json" :disabled="busy||!adding&&(!detail||detail.truncated)" spellcheck="false"/></label><button v-if="!adding" class="btn primary" :disabled="busy||!writable||!detail||detail.truncated" @click="saveString">{{t('保存 String')}}</button></template>
    <template v-else-if="adding">
     <div class="design-toolbar"><strong>{{t('初始成员')}}</strong><button class="btn secondary small" :disabled="busy||rows.length>=99" @click="rows.push({field:'',value:'',score:'0'})">＋ {{t('添加成员')}}</button></div>
     <div class="design-record-grid"><table><thead><tr><th v-if="pair">{{t('字段名称')}}</th><th>{{t('值')}}</th><th v-if="scored">Score</th><th>{{t('操作')}}</th></tr></thead><tbody><tr v-for="(r,i) in rows" :key="i"><td v-if="pair"><input v-model="r.field" :disabled="busy"/></td><td><input v-model="r.value" :disabled="busy"/></td><td v-if="scored"><input v-model="r.score" :disabled="busy"/></td><td><button class="ghost-icon" :disabled="busy||rows.length===1" @click="rows.splice(i,1)">×</button></td></tr></tbody></table></div>
    </template>
    <template v-else-if="detail">
     <div class="design-record-grid"><table><thead><tr><th v-for="c in detail.columns" :key="c">{{c}}</th></tr></thead><tbody><tr v-for="(r,i) in detail.rows" :key="i" :class="{selected:selected===i}" @click="selectRow(i)"><td v-for="c in detail.columns" :key="c">{{r[c]}}</td></tr></tbody></table></div>
     <div class="design-toolbar"><button class="btn secondary small" :disabled="busy" @click="work(()=>load())">{{t('刷新')}}</button><button class="btn secondary small" :disabled="busy||!detail.nextCursor&&detail.nextOffset===undefined" @click="work(()=>load(detail?.nextCursor,detail?.nextOffset))">{{t('下一页元素 →')}}</button><span class="helper">{{t('元素数量')}} {{detail.length??'—'}}</span></div>
     <div class="design-property-grid"><label v-if="pair" class="field">{{t('字段名称')}}<input v-model="editRow.field" :disabled="busy||detail.truncated"/></label><label class="field">{{t('值')}}<input v-model="editRow.value" :disabled="busy||detail.truncated"/></label><label v-if="scored" class="field">Score<input v-model="editRow.score" :disabled="busy||detail.truncated"/></label></div>
     <div class="design-toolbar"><button class="btn secondary" :disabled="busy||!writable||detail.truncated" @click="member('add')">{{t('添加成员')}}</button><button v-if="['hash','list','zset'].includes(kind)" class="btn secondary" :disabled="busy||!writable||detail.truncated||selected<0" @click="member('update')">{{t('修改选中成员')}}</button><button v-if="kind!=='list'" class="btn danger-text" :disabled="busy||!writable||detail.truncated||selected<0" @click="member('delete')">{{t('删除选中成员')}}</button></div>
     <p class="helper">{{t('成员操作单独确认并立即提交；Stream 消息只能追加或删除。')}}</p>
    </template>
   </template>
   <pre v-else class="design-ddl">{{preview?JSON.stringify(preview,null,2):t('请完善对象定义。')}}</pre>
  </div>
  <footer class="dialog-footer"><button class="btn secondary" :disabled="busy" @click="emit('close')">{{t('取消')}}</button><button class="btn primary" :disabled="!canSave" @click="save">{{t(adding?'新建 Key':'保存 Key 属性')}}</button></footer>
 </section></div></Teleport>
</template>
