<script setup lang="ts">
import {t} from '../i18n'
import type {DesignCheck} from '../../shared/object-design'
defineProps<{fields:string[];disabled?:boolean}>()
const check=defineModel<DesignCheck>({required:true})
</script>
<template>
 <div class="design-property-grid">
  <label class="field">{{t('约束名称')}}<input v-model="check.name" :disabled="disabled" maxlength="200"/></label>
  <label class="field">{{t('字段名称')}}<select v-model="check.column" :aria-label="t('字段名称')" :disabled="disabled"><option value="">{{t('请选择字段')}}</option><option v-for="f in fields" :key="f">{{f}}</option></select></label>
  <label class="field">{{t('比较运算符')}}<select v-model="check.operator" :aria-label="t('比较运算符')" :disabled="disabled"><option v-for="op in ['=','!=','<','<=','>','>=','IS NULL','IS NOT NULL']" :key="op">{{op}}</option></select></label>
  <template v-if="!check.operator.startsWith('IS ')"><label class="field">{{t('值类型')}}<select v-model="check.valueType" :aria-label="t('值类型')" :disabled="disabled"><option value="number">{{t('数字')}}</option><option value="text">{{t('文本')}}</option></select></label><label class="field design-full">{{t('值')}}<input v-model="check.value" :disabled="disabled"/></label></template>
 </div>
</template>
