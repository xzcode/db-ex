<script setup lang="ts">
import {computed} from 'vue'
import {t} from '../i18n'
import type {TableKind} from '../../shared/table-designer'
import type {DesignIndex} from '../../shared/object-design'
const props=defineProps<{kind:TableKind;fields:string[];disabled?:boolean}>()
const index=defineModel<DesignIndex>({required:true})
const remaining=computed(()=>props.fields.filter(name=>!index.value.columns.some(c=>c.name===name)))
function add(){if(remaining.value.length)index.value.columns.push({name:remaining.value[0]!,direction:'ASC'})}
</script>
<template>
 <div class="design-property-grid">
  <label class="field">{{t('索引名称')}}<input v-model="index.name" :disabled="disabled" maxlength="200"/></label>
  <label v-if="kind!=='clickhouse'" class="design-checks"><input v-model="index.unique" type="checkbox" :disabled="disabled"/>{{t('唯一索引')}}</label>
  <template v-else><label class="field">{{t('索引方法')}}<select v-model="index.method" :disabled="disabled"><option>minmax</option><option>set</option><option>bloom_filter</option></select></label><label class="field">GRANULARITY<input v-model.number="index.granularity" type="number" min="1" max="8192" :disabled="disabled"/></label></template>
  <div class="design-full">
   <div class="design-toolbar"><strong>{{t('索引字段')}}</strong><button type="button" class="btn secondary small" :disabled="disabled||!remaining.length||kind==='clickhouse'&&index.columns.length>0" @click="add">＋ {{t('添加字段')}}</button></div>
   <div v-for="(col,i) in index.columns" :key="i" class="design-index-row"><select v-model="col.name" :disabled="disabled"><option v-for="field in fields.filter(n=>n===col.name||!index.columns.some(c=>c.name===n))" :key="field">{{field}}</option></select><select v-model="col.direction" :disabled="disabled||kind==='clickhouse'"><option>ASC</option><option>DESC</option></select><button class="ghost-icon" :disabled="disabled||i===0" @click="index.columns.splice(i-1,2,col,index.columns[i-1]!)">↑</button><button class="ghost-icon" :disabled="disabled" @click="index.columns.splice(i,1)">×</button></div>
  </div>
 </div>
</template>
