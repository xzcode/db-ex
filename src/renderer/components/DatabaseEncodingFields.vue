<script setup lang="ts">
import {computed,watch} from 'vue'
import {t} from '../i18n'
import type {DatabaseCreationOptions} from '../../shared/database-admin'
const props=defineProps<{options?:DatabaseCreationOptions;disabled?:boolean;loading?:boolean;inherit?:boolean}>()
const charset=defineModel<string>('charset',{required:true}),collation=defineModel<string>('collation',{required:true})
const collations=computed(()=>props.options?.collations.filter(v=>v.charset===charset.value)||[])
const charsetDefault=computed(()=>props.options?.charsets.find(v=>v.name===charset.value)?.defaultCollation)
watch(charset,()=>{if(!collations.value.some(v=>v.name===collation.value))collation.value=''})
</script>
<template>
 <label class="field">{{t('字符集')}}<select v-model="charset" :aria-label="t('字符集')" :disabled="disabled||loading||!options"><option value="">{{t(inherit?'继承数据库默认值':'服务器默认值')}}<template v-if="options&&!inherit"> ({{options.defaultCharset}})</template></option><option v-for="item in options?.charsets||[]" :key="item.name" :value="item.name">{{item.name}}</option></select></label>
 <label class="field">{{t('排序规则')}}<select v-model="collation" :aria-label="t('排序规则')" :disabled="disabled||loading||!charset||!options"><option value="">{{t(charset?'字符集默认值':inherit?'继承数据库默认值':'服务器默认值')}}<template v-if="charsetDefault"> ({{charsetDefault}})</template><template v-else-if="options&&!inherit&&!charset"> ({{options.defaultCollation}})</template></option><option v-for="item in collations" :key="item.name" :value="item.name">{{item.name}}</option></select></label>
</template>
