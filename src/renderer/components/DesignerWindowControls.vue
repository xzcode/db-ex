<script setup lang="ts">
import {ref} from 'vue'
import {t} from '../i18n'
const maximized=ref(false)
function toggle(event:MouseEvent){const target=event.currentTarget as HTMLElement,dialog=target.closest('[role="dialog"]');if(dialog){maximized.value=!maximized.value;dialog.classList.toggle('designer-maximized',maximized.value)}}
</script>
<template><button type="button" class="icon-button designer-size-button" :aria-label="t(maximized?'还原窗口':'最大化设计器')" :title="t(maximized?'还原窗口':'最大化设计器')" @click="toggle">{{maximized?'❐':'□'}}</button></template>
