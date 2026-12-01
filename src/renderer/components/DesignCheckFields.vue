<script setup lang="ts">
import {computed} from 'vue'
import {t} from '../i18n'
import type {DesignCheck} from '../../shared/object-design'
defineProps<{fields:string[];disabled?:boolean}>()
const check=defineModel<DesignCheck>({required:true})
const expressionMode=computed({get:()=>check.value.expression!==undefined,set:(v:boolean)=>{if(v)check.value.expression='';else delete check.value.expression}})
</script>
<template>
 <div class="design-property-grid">
  <label class="field">{{t('约束名称')}}<input v-model="check.name" :disabled="disabled" maxlength="200"/></label>
  <label class="design-checks"><input v-model="expressionMode" type="checkbox" :disabled="disabled"/>{{t('表达式约束')}}</label>
  <label v-if="expressionMode" class="field design-full">{{t('CHECK 表达式')}}<textarea v-model="check.expression" :aria-label="t('CHECK 表达式')" rows="4" :disabled="disabled" placeholder="price >= 0 AND quantity > 0"/></label>
  <template v-else><label class="field">{{t('字段名称')}}<select v-model="check.column" :aria-label="t('字段名称')" :disabled="disabled"><option value="">{{t('请选择字段')}}</option><option v-for="f in fields" :key="f">{{f}}</option></select></label>
  <label class="field">{{t('比较运算符')}}<select v-model="check.operator" :aria-label="t('比较运算符')" :disabled="disabled"><option v-for="op in ['=','!=','<','<=','>','>=','IS NULL','IS NOT NULL']" :key="op">{{op}}</option></select></label>
  <template v-if="!check.operator.startsWith('IS ')"><label class="field">{{t('值类型')}}<select v-model="check.valueType" :aria-label="t('值类型')" :disabled="disabled"><option value="number">{{t('数字')}}</option><option value="text">{{t('文本')}}</option></select></label><label class="field design-full">{{t('值')}}<input v-model="check.value" :disabled="disabled"/></label></template>
  </template>
 </div>
</template>
