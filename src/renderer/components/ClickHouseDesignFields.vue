<script setup lang="ts">
import {t} from '../i18n'
import {clickHouseSettingNames,type ClickHouseDesignOptions} from '../../shared/clickhouse-design'
defineProps<{engine?:string;fields:string[];disabled?:boolean;existing?:boolean}>()
const options=defineModel<ClickHouseDesignOptions>({required:true})
function setting(key:string,event:Event){const value=(event.target as HTMLInputElement).value,settings={...options.value.settings};if(value==='')delete settings[key];else settings[key]=value;options.value={...options.value,settings}}
</script>
<template>
 <div class="design-property-grid clickhouse-design-fields">
  <template v-if="!existing">
   <label v-if="['ReplacingMergeTree','VersionedCollapsingMergeTree'].includes(engine||'')" class="field">{{t('版本字段')}}<select v-model="options.versionColumn" :disabled="disabled" :aria-label="t('版本字段')"><option :value="undefined">{{t('未指定')}}</option><option v-for="name in fields" :key="name">{{name}}</option></select></label>
   <label v-if="engine==='ReplacingMergeTree'" class="field">{{t('删除标记字段')}}<select v-model="options.deletedColumn" :disabled="disabled" :aria-label="t('删除标记字段')"><option :value="undefined">{{t('未指定')}}</option><option v-for="name in fields" :key="name">{{name}}</option></select></label>
   <label v-if="['CollapsingMergeTree','VersionedCollapsingMergeTree'].includes(engine||'')" class="field">{{t('符号字段')}}<select v-model="options.signColumn" :disabled="disabled" :aria-label="t('符号字段')"><option :value="undefined">{{t('请选择字段')}}</option><option v-for="name in fields" :key="name">{{name}}</option></select></label>
   <div v-if="engine==='SummingMergeTree'" class="field design-full"><span>{{t('求和字段')}}</span><div class="design-checks"><label v-for="name in fields" :key="name"><input v-model="options.sumColumns" type="checkbox" :value="name" :disabled="disabled"/>{{name}}</label></div></div>
   <label class="field">{{t('分区表达式')}}<input v-model="options.partitionExpression" :aria-label="t('分区表达式')" :disabled="disabled" placeholder="toYYYYMM(created_at)"/></label>
   <label class="field">{{t('主键表达式')}}<input v-model="options.primaryExpression" :aria-label="t('主键表达式')" :disabled="disabled" placeholder="tuple(id)"/></label>
   <label class="field">{{t('采样表达式')}}<input v-model="options.sampleExpression" :aria-label="t('采样表达式')" :disabled="disabled" placeholder="intHash32(id)"/></label>
  </template>
  <label class="field">{{t('排序表达式')}}<input v-model="options.orderExpression" :aria-label="t('排序表达式')" :disabled="disabled" :placeholder="existing?t('保持不变'):'tuple(id)'"/></label>
  <label class="field design-full">{{t('TTL 表达式')}}<input v-model="options.ttlExpression" :aria-label="t('TTL 表达式')" :disabled="disabled" placeholder="created_at + INTERVAL 30 DAY"/></label>
  <p class="helper design-full">{{t('TTL 会由服务器异步清理到期数据。修改已有排序键受 MergeTree 原生限制，分区键与引擎不能原地更换。')}}</p>
  <details class="design-full"><summary>{{t('MergeTree 表设置')}}</summary><div class="design-property-grid"><label v-for="key in clickHouseSettingNames" :key="key" class="field">{{key}}<input :value="options.settings?.[key]||''" :disabled="disabled" :aria-label="key" inputmode="numeric" :placeholder="existing?t('保持不变'):t('服务器默认值')" @input="setting(key,$event)"/></label></div></details>
 </div>
</template>
