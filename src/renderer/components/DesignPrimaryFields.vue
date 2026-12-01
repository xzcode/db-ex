<script setup lang="ts">
import {computed} from 'vue'
import {t} from '../i18n'
const props=defineProps<{fields:string[];disabled?:boolean}>()
const selected=defineModel<string[]>({required:true})
const available=computed(()=>props.fields.filter(name=>!selected.value.includes(name)))
function move(i:number,by:number){const copy=[...selected.value],at=i+by;if(at<0||at>=copy.length)return;[copy[i],copy[at]]=[copy[at]!,copy[i]!];selected.value=copy}
</script>
<template>
 <div class="design-property-grid">
  <div class="design-full"><div class="design-toolbar"><strong>{{t('主键字段（按顺序）')}}</strong><button class="btn secondary small" :disabled="disabled||!available.length" @click="selected=[...selected,available[0]!]">＋ {{t('添加字段')}}</button><button class="btn secondary small" :disabled="disabled||!selected.length" @click="selected=[]">{{t('清空')}}</button></div>
   <div v-for="(name,i) in selected" :key="i" class="design-index-row"><span>{{i+1}}</span><select :value="name" :aria-label="t('主键')+' '+(i+1)" :disabled="disabled" @change="selected=selected.map((v,n)=>n===i?($event.target as HTMLSelectElement).value:v)"><option v-for="f in fields.filter(v=>v===name||!selected.includes(v))" :key="f">{{f}}</option></select><button class="ghost-icon" :aria-label="t('上移字段')+' '+(i+1)" :disabled="disabled||i===0" @click="move(i,-1)">↑</button><button class="ghost-icon" :aria-label="t('下移字段')+' '+(i+1)" :disabled="disabled||i===selected.length-1" @click="move(i,1)">↓</button><button class="ghost-icon" :aria-label="t('移除字段')+' '+(i+1)" :disabled="disabled" @click="selected=selected.filter((_,n)=>n!==i)">×</button></div>
   <p v-if="!selected.length" class="helper">{{t('无主键（保存后将删除现有主键）')}}</p>
  </div>
 </div>
</template>
