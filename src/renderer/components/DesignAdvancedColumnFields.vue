<script setup lang="ts">
import {computed} from 'vue'
import {t} from '../i18n'
import type {TableColumnDraft,TableKind} from '../../shared/table-designer'
const props=defineProps<{kind:TableKind;disabled?:boolean}>()
const column=defineModel<TableColumnDraft>({required:true})
const mysql=computed(()=>props.kind==='mysql'||props.kind==='mariadb')
const textual=computed(()=>['CHAR','VARCHAR','TEXT','TINYTEXT','MEDIUMTEXT','LONGTEXT','ENUM','SET'].includes(column.value.type))
const values=computed({get:()=>column.value.enumValues?.join('\n')||'',set:(s:string)=>{column.value.enumValues=s.split('\n')}})
function generation(event:Event){column.value.generatedMode=(event.target as HTMLSelectElement).value as TableColumnDraft['generatedMode'];if(column.value.generatedMode!=='none'){column.value.defaultMode='none';column.value.defaultValue='';column.value.autoIncrement=false;column.value.key=false;column.value.onUpdate='none';if(props.kind==='mariadb')column.value.nullable=true}}
</script>
<template>
 <div class="design-property-grid advanced-column-fields">
  <label v-if="mysql&&['ENUM','SET'].includes(column.type)" class="field design-full">{{t('枚举值（每行一个）')}}<textarea v-model="values" :aria-label="t('枚举值（每行一个）')" :disabled="disabled" rows="4" spellcheck="false"/></label>
  <label class="field">{{t('生成字段')}}<select :value="column.generatedMode||'none'" :aria-label="t('生成字段')" :disabled="disabled||column.key" @change="generation"><option value="none">{{t('普通字段')}}</option><template v-if="kind==='clickhouse'"><option value="materialized">MATERIALIZED</option><option value="alias">ALIAS</option></template><template v-else><option value="virtual">VIRTUAL</option><option value="stored">STORED</option></template></select></label>
  <p v-if="kind==='mariadb'&&column.generatedMode&&column.generatedMode!=='none'" class="helper design-full">{{t('MariaDB 生成字段不能直接设置 NOT NULL，请使用 CHECK 约束')}}</p>
  <label v-if="column.generatedMode&&column.generatedMode!=='none'" class="field design-full">{{t('生成表达式')}}<textarea v-model="column.generatedExpression" :aria-label="t('生成表达式')" :disabled="disabled" rows="3" placeholder="price * quantity" spellcheck="false"/></label>
  <label v-if="mysql&&['DATETIME','TIMESTAMP'].includes(column.type)" class="field">{{t('自动更新时间')}}<select v-model="column.onUpdate" :aria-label="t('自动更新时间')" :disabled="disabled"><option :value="undefined">{{t('未指定')}}</option><option value="none">{{t('无')}}</option><option value="current-timestamp">CURRENT_TIMESTAMP</option></select></label>
  <template v-if="mysql&&textual"><label class="field">{{t('字段字符集')}}<input v-model="column.charset" :aria-label="t('字段字符集')" :disabled="disabled" placeholder="utf8mb4"/></label><label class="field">{{t('字段排序规则')}}<input v-model="column.collation" :aria-label="t('字段排序规则')" :disabled="disabled" placeholder="utf8mb4_unicode_ci"/></label></template>
  <label v-if="kind==='clickhouse'" class="field design-full">{{t('压缩编码')}}<input v-model="column.codec" :aria-label="t('压缩编码')" :disabled="disabled||column.generatedMode==='alias'" placeholder="Delta, ZSTD(3)" spellcheck="false"/></label>
  <p class="helper design-full">{{t('表达式支持字段、标量函数、运算符与 CASE；数据库仍会校验类型和依赖。')}}</p>
 </div>
</template>
