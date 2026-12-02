<script setup lang="ts">
import {computed} from 'vue'
import type {ExplorerNode} from '../../shared/types'
const props=defineProps<{node:ExplorerNode}>()
const type=computed(()=>props.node.sqlCategory||props.node.category||props.node.kind)
const shape=computed(()=>({database:'database',keyspace:'database',table:'table',tables:'table',collection:'collection',collections:'collection',view:'view',views:'view','mongo-function':'function',functions:'function',procedures:'procedure',triggers:'trigger',events:'event',backups:'backup','mongo-indexes':'index',indexes:'index',pipelines:'pipeline','gridfs-bucket':'folder',gridfs:'folder','query-folder':'query','saved-query':'query','database-query':'query',queries:'query'} as Record<string,string>)[type.value]||'table')
const color=computed(()=>({database:'#49a4bf',table:'#4f99e4',collection:'#41b68a',view:'#8f9bea',function:'#ce9cdb',procedure:'#b58bd7',trigger:'#e8a553',event:'#e0b35b',backup:'#54b8ad',index:'#77a8d9',pipeline:'#a09cda',folder:'#e1ad65',query:'#77a5d5'} as Record<string,string>)[shape.value])
</script>
<template>
 <svg class="object-svg" :style="{color}" viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <g v-if="shape==='database'"><path d="M3 5v10c0 2 3.1 3 7 3s7-1 7-3V5" fill="currentColor" fill-opacity=".19"/><ellipse cx="10" cy="5" rx="7" ry="3" fill="currentColor" fill-opacity=".4"/><path d="M3 10c0 2 3.1 3 7 3s7-1 7-3"/></g>
  <g v-else-if="shape==='table'||shape==='view'"><rect x="2.5" y="3" width="15" height="14" rx="2" fill="currentColor" fill-opacity=".13"/><path d="M3 7h14M3 11.7h14M8 7v10M13 7v10"/><path d="M3 6.5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v1.5z" fill="currentColor" fill-opacity=".65" stroke="none"/><path v-if="shape==='view'" d="m7 13 3-2 3 2-3 2z" fill="currentColor"/></g>
  <g v-else-if="shape==='collection'"><rect x="5" y="2.5" width="12" height="13" rx="2" fill="currentColor" fill-opacity=".16"/><path d="M3 6v10a2 2 0 0 0 2 2h10M8 6h6M8 9h6M8 12h4"/></g>
  <g v-else-if="shape==='function'||shape==='procedure'"><rect x="2.5" y="2.5" width="15" height="15" rx="3" fill="currentColor" fill-opacity=".15"/><path d="M12 5H10q-2 0-2 3v5q0 2-2 2M6 9h6M12 12l3 3m0-3-3 3"/></g>
  <g v-else-if="shape==='trigger'"><path d="m11 2-8 10h6l-1 6 9-10h-6z" fill="currentColor" fill-opacity=".28"/></g>
  <g v-else-if="shape==='event'"><circle cx="10" cy="10" r="7.5" fill="currentColor" fill-opacity=".14"/><path d="M10 5v5l4 2"/></g>
  <g v-else-if="shape==='backup'"><rect x="3" y="5.5" width="14" height="12" rx="2" fill="currentColor" fill-opacity=".2"/><rect x="2.5" y="2.5" width="15" height="4" rx="1" fill="currentColor" fill-opacity=".5"/><path d="M7 10h6"/></g>
  <g v-else-if="shape==='index'"><path d="M4 5h12M4 10h12M4 15h12"/><circle cx="8" cy="5" r="1.8" fill="currentColor"/><circle cx="12" cy="10" r="1.8" fill="currentColor"/><circle cx="7" cy="15" r="1.8" fill="currentColor"/></g>
  <g v-else-if="shape==='pipeline'"><rect x="2" y="7" width="4" height="6" rx="1"/><rect x="8" y="7" width="4" height="6" rx="1"/><rect x="14" y="7" width="4" height="6" rx="1"/><path d="M6 10h2m4 0h2"/></g>
  <g v-else-if="shape==='folder'"><path d="M2.5 5a2 2 0 0 1 2-2H8l2 2h5.5a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-11a2 2 0 0 1-2-2z" fill="currentColor" fill-opacity=".2"/></g>
  <g v-else><path d="M5 2.5h6l4 4v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2z" fill="currentColor" fill-opacity=".17"/><path d="M11 3v4h4M6 10h6M6 13h6"/></g>
 </svg>
</template>
<style scoped>.object-svg{flex-shrink:0;vertical-align:middle;display:inline-block}</style>
