<script setup lang="ts">
import {t} from '../i18n'
import type {DesignForeignKey} from '../../shared/object-design'
defineProps<{fields:string[];disabled?:boolean}>()
const foreign=defineModel<DesignForeignKey>({required:true})
const rules=['RESTRICT','CASCADE','SET NULL','NO ACTION']
</script>
<template>
 <div class="design-property-grid">
  <label class="field">{{t('外键名称')}}<input v-model="foreign.name" :disabled="disabled"/></label>
  <label class="field">{{t('引用表')}}<input v-model="foreign.parent" :disabled="disabled" placeholder="parent_table"/></label>
  <label class="field">ON DELETE<select v-model="foreign.onDelete" :disabled="disabled"><option v-for="r in rules" :key="r">{{r}}</option></select></label>
  <label class="field">ON UPDATE<select v-model="foreign.onUpdate" :disabled="disabled"><option v-for="r in rules" :key="r">{{r}}</option></select></label>
  <div class="design-full"><div class="design-toolbar"><strong>{{t('字段映射')}}</strong><button class="btn secondary small" :disabled="disabled||foreign.columns.length>=fields.length" @click="foreign.columns.push(fields.find(n=>!foreign.columns.includes(n))||'');foreign.parentColumns.push('')">＋ {{t('添加字段')}}</button></div>
   <div v-for="(_,i) in foreign.columns" :key="i" class="design-index-row"><select v-model="foreign.columns[i]" :disabled="disabled"><option v-for="f in fields.filter(n=>n===foreign.columns[i]||!foreign.columns.includes(n))" :key="f">{{f}}</option></select><span>→</span><input v-model="foreign.parentColumns[i]" :disabled="disabled" :placeholder="t('引用字段')"/><button class="ghost-icon" :disabled="disabled" @click="foreign.columns.splice(i,1);foreign.parentColumns.splice(i,1)">×</button></div>
  </div>
 </div>
</template>
