<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { t } from '../i18n'
import type { ConnectionAppearancePatch, SavedConnection, SessionInfo } from '../../shared/types'
import {databaseCapabilities} from '../../shared/database-capabilities'
import { colorStyle } from '../../shared/connection-appearance'
import ConnectionColorPicker from './ConnectionColorPicker.vue'
import DatabaseIcon from './DatabaseIcon.vue'

const props = defineProps<{ connections: SavedConnection[]; sessions: SessionInfo[]; current: string | null; busy: boolean }>()
const emit = defineEmits<{
  refresh: []; refreshAll: []; closeAll: []; create: []; connect: [connection: SavedConnection]; activate: [id: string]; disconnect: [id: string];
  edit: [connection: SavedConnection]; remove: [connection: SavedConnection]; import: []; export: [id?: string];
  appearance: [id: string, patch: ConnectionAppearancePatch]; resourceMenu:[event:MouseEvent,sessionId:string]; createDatabase:[sessionId:string]; refreshResources:[sessionId:string]
}>()
const refreshShortcut=/Mac/.test(navigator.platform)?'⌘ R':'Ctrl+R'
const filter = ref('')
const managerOpen=ref(false),managerFilter=ref('')
const rootMenu=ref<{x:number;y:number}>(),rootHost=ref<HTMLElement>()
const newGroupOpen=ref(false),newGroupName=ref(''),groupError=ref('')
const emptyGroups=ref<string[]>([])
const groupStorageKey='dbex.connection-groups.v1'
function loadGroups(){
 try{const values=JSON.parse(localStorage.getItem(groupStorageKey)||'[]');if(Array.isArray(values))emptyGroups.value=[...new Set<string>(values.filter(v=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=80&&!/[\u0000-\u001f]/.test(v)))].slice(0,1000)}catch{}
}
function groupStorageChanged(event:StorageEvent){if(event.key===groupStorageKey)loadGroups()}
function persistGroups(){try{localStorage.setItem(groupStorageKey,JSON.stringify(emptyGroups.value))}catch{}}
const managed=computed(()=>props.connections.filter(c=>[c.name,c.host,c.kind,c.group||''].some(v=>v.toLowerCase().includes(managerFilter.value.trim().toLowerCase()))))
async function showRootMenu(event:MouseEvent){
 if(props.busy)return
 closeMenu();const point={x:event.clientX,y:event.clientY};rootMenu.value=point
 await nextTick()
 if(rootMenu.value&&rootHost.value){const r=rootHost.value.getBoundingClientRect();rootMenu.value={x:Math.max(4,Math.min(point.x,window.innerWidth-r.width-4)),y:Math.max(4,Math.min(point.y,window.innerHeight-r.height-4))};rootHost.value.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({preventScroll:true})}
}
function rootAction(action:'new'|'close'|'manage'|'group'|'refresh'){
 rootMenu.value=undefined
 if(props.busy)return
 if(action==='new')emit('create')
 else if(action==='close')emit('closeAll')
 else if(action==='manage'){managerFilter.value='';managerOpen.value=true}
 else if(action==='group'){newGroupName.value='';groupError.value='';newGroupOpen.value=true}
 else emit('refreshAll')
}
function removeEmptyGroup(name:string){if(props.busy||props.connections.some(c=>c.group===name))return;emptyGroups.value=emptyGroups.value.filter(x=>x!==name);persistGroups()}
function createGroup(){
 const name=newGroupName.value.trim()
 if(!name||name.length>80||/[\u0000-\u001f]/.test(name))return
 if(groupNames.value.some(x=>x===name)){groupError.value=t('分组已存在');return}
 emptyGroups.value=[...emptyGroups.value,name];persistGroups();collapsed.value=collapsed.value.filter(x=>x!==name);newGroupOpen.value=false
}
function managerAction(action:'open'|'edit'|'remove'|'export'|'group',c:SavedConnection){
 if(props.busy)return
 if(action==='export'){emit('export',c.id);return}
 if(action==='group'){managerOpen.value=false;groupName.value=c.group||'';groupTarget.value=c.id;return}
 managerOpen.value=false
 if(action==='open')open(c)
 else if(action==='edit')emit('edit',c)
 else emit('remove',c)
}

const selected = ref('')
const menu = ref<{ id: string; x: number; y: number }>()
const menuHost = ref<HTMLElement>()
const colorHost=ref<HTMLElement>()
const colorMenu=ref<{x:number;y:number}>()
const groupTarget = ref<string>()
const groupName = ref('')
const collapsed = ref<string[]>([])
const collapsedSessions=ref<string[]>([])
function sessionExpanded(id:string){return !collapsedSessions.value.includes(id)}
function expandSession(id:string){collapsedSessions.value=collapsedSessions.value.filter(value=>value!==id)}
function toggleSession(id:string){collapsedSessions.value=sessionExpanded(id)?[...collapsedSessions.value,id]:collapsedSessions.value.filter(value=>value!==id)}
watch(()=>props.sessions.map(item=>item.id),ids=>{collapsedSessions.value=collapsedSessions.value.filter(id=>ids.includes(id))})
const dragging = ref('')
const groupNames = computed(() => [...new Set([...emptyGroups.value,...props.connections.map(item => item.group).filter((x): x is string => Boolean(x))])].sort((a,b)=>a.localeCompare(b)))
const filtered = computed(() => props.connections.filter(item => [item.name, item.host, item.kind, item.group || ''].some(x => x.toLowerCase().includes(filter.value.trim().toLowerCase()))))
const groups = computed(() => {
  const result = new Map<string, SavedConnection[]>()
  for(const group of emptyGroups.value)if(!filter.value.trim()||group.toLowerCase().includes(filter.value.trim().toLowerCase()))result.set(group,[])
  for (const connection of filtered.value) {
    const group = connection.group || ''
    if (!result.has(group)) result.set(group, [])
    result.get(group)!.push(connection)
  }
  return [...result.entries()].sort(([a], [b]) => a ? b ? a.localeCompare(b) : 1 : b ? -1 : 0)
})
const temporary = computed(() => props.sessions.filter(item => !item.connectionId))
const menuConnection = computed(() => props.connections.find(item => item.id === menu.value?.id))
const groupConnection = computed(() => props.connections.find(item => item.id === groupTarget.value))
function active(connection: SavedConnection) { return props.sessions.find(item => item.connectionId === connection.id && item.id === props.current) || props.sessions.find(item => item.connectionId === connection.id) }
function select(connection: SavedConnection) {
  selected.value = connection.id
  const session = active(connection)
  if (session) emit('activate', session.id)
}
function open(connection: SavedConnection) {
  if (props.busy || connection.locked) return
  selected.value = connection.id
  const session = active(connection)
  if (session) { expandSession(session.id);emit('activate', session.id) }
  else emit('connect', connection)
}
function toggleConnection(connection:SavedConnection){
 const session=active(connection)
 if(session)toggleSession(session.id)
 else open(connection)
}
function connectionTooltip(connection:SavedConnection){
 return [connection.name,connection.host,connection.sshEnabled?'SSH':'',connection.tlsEnabled?'TLS':'',connection.proxyEnabled?'PROXY':''].filter(Boolean).join(' · ')
}
function resourceAction(event:MouseEvent,action:'menu'|'refresh'|'create'){
 const connection=menuConnection.value
 const session=connection&&active(connection)
 if(!session||props.busy)return
 if(action==='menu')emit('resourceMenu',event,session.id)
 else if(action==='create')emit('createDatabase',session.id)
 else emit('refreshResources',session.id)
 closeMenu()
}
function expanded(group: string) { return Boolean(filter.value.trim()) || !collapsed.value.includes(group) }
function toggleGroup(group: string) {
  collapsed.value = collapsed.value.includes(group) ? collapsed.value.filter(x => x !== group) : [...collapsed.value, group]
}
function closeColorMenu(){colorMenu.value=undefined}
function closeMenu() { closeColorMenu();menu.value = undefined }
async function showColorMenu(event:MouseEvent|KeyboardEvent){
 if(!menu.value||menuConnection.value?.locked||props.busy)return
 const anchor=(event.currentTarget as HTMLElement).getBoundingClientRect()
 const parent=menuHost.value?.getBoundingClientRect()
 if(!parent)return
 colorMenu.value={x:Math.max(4,Math.min(parent.right-1,window.innerWidth-280)),y:anchor.top}
 await nextTick()
 if(!colorMenu.value||!colorHost.value||!menu.value)return
 const rect=colorHost.value.getBoundingClientRect(),width=rect.width
 const right=parent.right-1,left=parent.left-width+1
 colorMenu.value={x:Math.max(4,Math.min(right+width<=window.innerWidth-4?right:left>=4?left:window.innerWidth-width-4,window.innerWidth-width-4)),y:Math.max(4,Math.min(anchor.top,window.innerHeight-rect.height-4))}
 if(event.type==='click'||event.type==='keydown')colorHost.value.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({preventScroll:true})
}
async function showMenu(event: MouseEvent, connection: SavedConnection, button = false) {
  if (props.busy) return
  selected.value = connection.id
  closeColorMenu()
  const bounds = (event.currentTarget as HTMLElement).getBoundingClientRect()
  const x = button ? bounds.left : event.clientX
  const y = button ? bounds.bottom : event.clientY
  menu.value = { id: connection.id, x: Math.max(4, Math.min(x, window.innerWidth - 276)), y: Math.max(4, Math.min(y, window.innerHeight - 80)) }
  await nextTick()
  if (!menu.value || !menuHost.value) return
  const rect = menuHost.value.getBoundingClientRect()
  menu.value.y = Math.max(4, Math.min(menu.value.y, window.innerHeight - rect.height - 6))
  menuHost.value.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true })
}
function menuAction(action: 'open' | 'disconnect' | 'edit' | 'export' | 'remove' | 'group') {
  const connection = menuConnection.value
  closeMenu()
  if (!connection || props.busy) return
  if (action === 'open') open(connection)
  else if (action === 'disconnect') { const session = active(connection); if (session) emit('disconnect', session.id) }
  else if (action === 'edit') emit('edit', connection)
  else if (action === 'export') emit('export', connection.id)
  else if (action === 'remove') emit('remove', connection)
  else { groupName.value = connection.group || ''; groupTarget.value = connection.id }
}
function setColor(value: string | undefined) {
  const connection = menuConnection.value
  if (!connection || props.busy || connection.locked) return
  closeMenu()
  emit('appearance', connection.id, { color: value || null })
}
function setGroup(value: string) {
  const connection = groupConnection.value
  if (!connection || props.busy || connection.locked) return
  const next = value.trim()
  groupTarget.value = undefined
  if (next) collapsed.value = collapsed.value.filter(x => x !== next)
  emit('appearance', connection.id, { group: next || null })
}
function startDrag(event: DragEvent, connection: SavedConnection) {
  if (props.busy || connection.locked || !event.dataTransfer) { event.preventDefault(); return }
  dragging.value = connection.id
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('application/x-dbex-connection', connection.id)
}
function dropGroup(event: DragEvent, group: string) {
  const id = dragging.value
  dragging.value = ''
  if (!id || props.busy || event.dataTransfer?.getData('application/x-dbex-connection') !== id) return
  const item = props.connections.find(c => c.id === id)
  if (!item || item.locked || (item.group || '') === group) return
  collapsed.value = collapsed.value.filter(x => x !== group)
  emit('appearance', id, { group: group || null })
}
function outside(event: PointerEvent) { if(rootMenu.value&&!rootHost.value?.contains(event.target as Node))rootMenu.value=undefined; if (menu.value && !menuHost.value?.contains(event.target as Node)&&!colorHost.value?.contains(event.target as Node)) closeMenu() }
function key(event: KeyboardEvent) { if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='r'&&(rootMenu.value||(event.target instanceof Element&&!!event.target.closest('.connection-sidebar')))){event.preventDefault();rootAction('refresh');return} if(event.key==='Escape'&&rootMenu.value){rootMenu.value=undefined;return}if(event.key==='Escape'&&newGroupOpen.value){newGroupOpen.value=false;return}if(event.key==='Escape'&&managerOpen.value){managerOpen.value=false;return} if (event.key === 'Escape') {if(colorMenu.value){closeColorMenu();menuHost.value?.querySelector<HTMLButtonElement>('.context-color-trigger')?.focus();return}closeMenu(); groupTarget.value = undefined } }
onMounted(() => {
  loadGroups();window.addEventListener('storage',groupStorageChanged)
  try { const saved = JSON.parse(localStorage.getItem('dbex.collapsed-groups') || '[]'); if (Array.isArray(saved)) collapsed.value = saved.filter(x => typeof x === 'string').slice(0, 200) } catch { /* Optional preference. */ }
  window.addEventListener('pointerdown', outside)
  window.addEventListener('keydown', key)
  window.addEventListener('resize', closeMenu)
})
watch(collapsed, value => { try { localStorage.setItem('dbex.collapsed-groups', JSON.stringify(value)) } catch { /* Optional preference. */ } })
onBeforeUnmount(() => { window.removeEventListener('storage',groupStorageChanged);window.removeEventListener('pointerdown', outside); window.removeEventListener('keydown', key); window.removeEventListener('resize', closeMenu) })
</script>
<template>
  <aside class="sidebar connection-sidebar" @contextmenu.prevent="showRootMenu">
    <div class="sidebar-label"><span>{{ t('连接列表') }}</span><div class="sidebar-heading-actions"><button class="ghost-icon" :title="t('管理连接')" :aria-label="t('管理连接')" :disabled="busy" @click="rootAction('manage')">⚙</button><button class="ghost-icon" :title="t('＋ 新建连接')" :aria-label="t('＋ 新建连接')" :disabled="busy" @click="emit('create')">+</button><button class="ghost-icon" :title="t('刷新连接')" :disabled="busy" @click="emit('refresh')">↻</button></div></div>
    <div class="sidebar-search"><input v-model="filter" :aria-label="t('筛选连接')" :placeholder="t('搜索名称 / 主机')" /></div>
    <div class="saved-list connection-tree" @scroll="closeMenu();rootMenu=undefined">
      <template v-for="[group, items] in groups" :key="group">
        <div v-if="group" class="connection-group" :data-group="group" @dragover.prevent @drop.prevent="dropGroup($event, group)">
          <button class="group-toggle" type="button" :aria-expanded="expanded(group)" @click="toggleGroup(group)"><span class="tree-chevron" :class="{ expanded: expanded(group) }" aria-hidden="true">›</span><span class="folder-icon" aria-hidden="true"><svg viewBox="0 0 20 16" fill="currentColor"><path d="M1 3a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2Z"/></svg></span><span class="ellipsis group-name">{{ group }}</span><span class="group-count">{{ items.length }}</span></button><button v-if="emptyGroups.includes(group)&&!connections.some(c=>c.group===group)" class="ghost-icon empty-group-remove" :title="t('删除空分组')" :aria-label="t('删除空分组')+' '+group" :disabled="busy" @click.stop="removeEmptyGroup(group)">×</button>
        </div>
        <template v-if="!group || expanded(group)">
          <template v-for="connection in items" :key="connection.id">
          <div class="connection-item" :class="{ 'has-color': !!connection.color, 'is-selected': selected === connection.id || active(connection)?.id === current, 'in-group': !!group, 'is-open': !!active(connection) }" :style="colorStyle(connection.color)" :data-connection-id="connection.id" :data-color="connection.color || ''" :title="connectionTooltip(connection)" tabindex="0" :draggable="!connection.locked && !busy" @click="select(connection)" @dblclick="open(connection)" @keydown.enter.self.prevent="open(connection)" @keydown.shift.f10.prevent="showMenu($event as unknown as MouseEvent, connection, true)" @contextmenu.prevent.stop="showMenu($event, connection)" @dragstart="startDrag($event, connection)" @dragend="dragging = ''">
            <button type="button" class="tree-chevron connection-chevron" :class="{expanded:!!active(connection)&&sessionExpanded(active(connection)!.id)}" :aria-expanded="!!active(connection)&&sessionExpanded(active(connection)!.id)" :aria-label="t(active(connection)&&sessionExpanded(active(connection)!.id)?'折叠连接':'展开连接')+' '+connection.name" :disabled="busy||connection.locked" @click.stop="toggleConnection(connection)" @dblclick.stop>›</button>
            <DatabaseIcon :kind="connection.kind" size="small" />
            <div class="connection-description"><div class="connection-title"><strong :title="connectionTooltip(connection)">{{ connection.name }}</strong><span :class="['connection-indicator',{online:!!active(connection)}]" :title="t(active(connection)?'已连接':'未连接')"></span><span v-if="connection.locked" class="tiny-badge">{{ t('待迁移') }}</span><span v-if="active(connection)?.transaction" class="tiny-badge">TX</span><span v-if="active(connection)?.writable" class="tiny-badge write">RW</span></div></div>
            <div class="connection-actions"><button v-if="!active(connection)" class="ghost-icon row-connect" :title="t('连接')" :aria-label="t('连接')" :disabled="busy || connection.locked" @click.stop="open(connection)" @dblclick.stop>▶</button><button class="ghost-icon row-menu" :title="t('连接菜单')" :aria-label="t('连接菜单')" :aria-expanded="menu?.id === connection.id" :disabled="busy" @pointerdown.stop @click.stop="showMenu($event, connection, true)" @dblclick.stop>···</button></div>
          </div>
          <slot v-if="active(connection)&&sessionExpanded(active(connection)!.id)" name="resources" :session="active(connection)!" :grouped="!!group" />
          </template>
        </template>
      </template>
      <template v-if="temporary.length">
        <div class="sidebar-label temporary-heading"><span>{{ t('活动会话') }}</span><span>{{ temporary.length }}</span></div>
        <template v-for="session in temporary" :key="session.id">
          <div class="temporary-session-row" :class="{selected:current===session.id}">
            <button type="button" class="tree-chevron connection-chevron" :class="{expanded:sessionExpanded(session.id)}" :aria-expanded="sessionExpanded(session.id)" :aria-label="t(sessionExpanded(session.id)?'折叠连接':'展开连接')+' '+session.name" @click="toggleSession(session.id)">›</button>
            <button type="button" class="active-item" @click="emit('activate',session.id)" :title="session.name+' · '+session.displayHost"><DatabaseIcon :kind="session.kind" size="small" /><span class="ellipsis">{{ session.name }}</span><span v-if="session.transaction" class="tiny-badge">TX</span><span v-if="session.writable" class="tiny-badge write">RW</span></button>
            <button v-if="session.kind!=='redis'" type="button" class="ghost-icon" :title="t('数据库菜单')" :disabled="busy" @click="emit('resourceMenu',$event,session.id)">···</button><button class="ghost-icon" type="button" :title="t('刷新资源树')" :disabled="busy" @click="emit('refreshResources',session.id)">↻</button>
          </div>
          <slot v-if="sessionExpanded(session.id)" name="resources" :session="session" :grouped="false" />
        </template>
      </template>
      <div v-if="dragging" class="ungroup-drop" @dragover.prevent @drop.prevent="dropGroup($event, '')">{{ t('移出分组') }}</div>
      <div v-if="!filtered.length&&!temporary.length&&!groups.length" class="sidebar-empty">{{ connections.length ? t('没有匹配的连接') : t('创建连接，或导入已有连接备份。') }}</div>
    </div>

    <div class="sidebar-bottom"><button class="btn secondary small" :disabled="busy" @click="emit('import')">{{ t('导入连接') }}</button><button class="btn secondary small" :disabled="busy || !connections.length" :title="t('导出全部连接及加密凭据')" @click="emit('export')">{{ t('导出连接') }}</button></div>
    <Teleport to="body">
      <div v-if="rootMenu" ref="rootHost" class="connection-context-menu connection-root-menu" :style="{left:rootMenu.x+'px',top:rootMenu.y+'px'}" @pointerdown.stop @contextmenu.prevent>
        <button class="context-action" @click="rootAction('new')">{{t('新建连接')}}</button>
        <button class="context-action" :disabled="busy||!sessions.length" @click="rootAction('close')">{{t('关闭所有连接')}}</button>
        <button class="context-action" @click="rootAction('manage')">{{t('管理连接')}}…</button>
        <div class="context-menu-divider"></div>
        <button class="context-action" @click="rootAction('group')">{{t('新建组')}}</button>
        <div class="context-menu-divider"></div>
        <button class="context-action root-refresh" @click="rootAction('refresh')"><span>{{t('刷新')}}</span><small>{{refreshShortcut}}</small></button>
      </div>
      <div v-if="managerOpen" class="modal-backdrop" @click.self="managerOpen=false" @contextmenu.stop>
        <section class="dialog connection-manager" role="dialog" aria-modal="true" :aria-label="t('管理连接')">
          <header class="dialog-header"><h2>{{t('管理连接')}}</h2><button class="icon-button" :aria-label="t('关闭')" @click="managerOpen=false">×</button></header>
          <div class="connection-manager-toolbar"><button class="btn primary" :disabled="busy" @click="managerOpen=false;emit('create')">＋ {{t('新建连接')}}</button><button class="btn secondary" :disabled="busy" @click="emit('refreshAll')">{{t('刷新')}}</button><button class="btn secondary" :disabled="busy" @click="managerOpen=false;rootAction('group')">{{t('新建组')}}</button><input v-model="managerFilter" :aria-label="t('筛选连接')" :placeholder="t('搜索名称 / 主机')"/></div>
          <div class="connection-manager-scroll"><table><thead><tr><th>{{t('名称')}}</th><th>{{t('数据库类型')}}</th><th>{{t('主机')}}</th><th>{{t('分组名称')}}</th><th>{{t('操作')}}</th></tr></thead><tbody>
            <tr v-for="c in managed" :key="c.id"><td><span class="manager-name"><DatabaseIcon :kind="c.kind" size="small"/>{{c.name}}</span></td><td>{{c.kind}}</td><td>{{c.host}}</td><td>{{c.group||'—'}}</td><td class="manager-actions"><button class="btn secondary small" :disabled="busy||c.locked" @click="managerAction('open',c)">{{t('连接')}}</button><button class="btn secondary small" :disabled="busy||c.locked" @click="managerAction('edit',c)">{{t('编辑连接')}}</button><button class="btn secondary small" :disabled="busy||c.locked" @click="managerAction('group',c)">{{t('移动到分组')}}</button><button class="btn secondary small" :disabled="busy||c.locked" @click="managerAction('export',c)">{{t('导出此连接')}}</button><button class="btn secondary small danger-text" :disabled="busy" @click="managerAction('remove',c)">{{t('删除配置')}}</button></td></tr>
          </tbody></table><p v-if="!managed.length" class="sidebar-empty">{{t('没有匹配的连接')}}</p></div>
          <footer class="dialog-footer"><button class="btn secondary" :disabled="busy" @click="managerOpen=false;emit('import')">{{t('导入连接')}}</button><button class="btn secondary" :disabled="busy||!connections.length" @click="emit('export')">{{t('导出连接')}}</button><span class="toolbar-spacer"></span><button class="btn secondary" @click="managerOpen=false">{{t('关闭')}}</button></footer>
        </section>
      </div>
      <div v-if="newGroupOpen" class="modal-backdrop" @click.self="newGroupOpen=false"><section class="dialog" role="dialog" :aria-label="t('新建组')" style="width:min(440px,90vw)"><header class="dialog-header"><h2>{{t('新建组')}}</h2></header><form @submit.prevent="createGroup"><div class="dialog-body"><label class="field field-wide">{{t('分组名称')}}<input v-model="newGroupName" maxlength="80" :aria-label="t('分组名称')" autofocus/></label><p v-if="groupError" class="inline-message error">{{groupError}}</p></div><footer class="dialog-footer"><button type="button" class="btn secondary" @click="newGroupOpen=false">{{t('取消')}}</button><button type="submit" class="btn primary" :disabled="!newGroupName.trim()">{{t('确认')}}</button></footer></form></section></div>

      <div v-if="menu && menuConnection" ref="menuHost" class="connection-context-menu connection-main-menu" :style="{ left: menu.x + 'px', top: menu.y + 'px' }" @pointerdown.stop @contextmenu.prevent>
        <div class="context-title"><strong>{{ menuConnection.name }}</strong><small>{{ menuConnection.host }}</small></div>
        <button v-if="!active(menuConnection)" class="context-action" type="button" @pointerenter="closeColorMenu" :disabled="menuConnection.locked" @click="menuAction('open')">{{ t('连接') }}</button>
        <button v-if="active(menuConnection)" class="context-action" type="button" @pointerenter="closeColorMenu" @click="menuAction('disconnect')">{{ t('断开连接') }}</button>
        <button v-if="active(menuConnection)&&databaseCapabilities(menuConnection.kind).databaseAdministration" class="context-action" type="button" @pointerenter="closeColorMenu" :disabled="active(menuConnection)?.transaction" @click="resourceAction($event,'create')">{{ t('新建数据库') }}…</button>
        <button v-if="active(menuConnection)" class="context-action" type="button" @pointerenter="closeColorMenu" @click="resourceAction($event,'refresh')">{{ t(menuConnection.kind==='redis'?'刷新资源树':'刷新数据库') }}</button>
        <button class="context-action" type="button" @pointerenter="closeColorMenu" :disabled="menuConnection.locked" @click="menuAction('edit')">{{ t('编辑连接') }}</button>
        <button v-if="!menuConnection.locked" class="context-action context-color-trigger" type="button" :aria-label="t('连接颜色')" :aria-expanded="!!colorMenu" aria-haspopup="true" @pointerenter="showColorMenu" @click="showColorMenu" @keydown.right.prevent="showColorMenu"><span>{{t('连接颜色')}}</span><span class="context-current-color" :class="{'no-current-color':!menuConnection.color}" :style="{backgroundColor:menuConnection.color}" :title="menuConnection.color||t('无颜色')">{{menuConnection.color?'':'∕'}}</span><span aria-hidden="true">›</span></button>
        <button class="context-action" type="button" @pointerenter="closeColorMenu" :disabled="menuConnection.locked" @click="menuAction('group')">{{ t('移动到分组') }}</button>
        <button class="context-action" type="button" @pointerenter="closeColorMenu" :disabled="menuConnection.locked" @click="menuAction('export')">{{ t('导出此连接') }}</button>
        <button class="context-action danger" type="button" @pointerenter="closeColorMenu" @click="menuAction('remove')">{{ t('删除配置') }}</button>
      </div>
      <div v-if="menu&&menuConnection&&colorMenu" ref="colorHost" class="connection-context-menu connection-color-submenu" :style="{left:colorMenu.x+'px',top:colorMenu.y+'px'}" @pointerdown.stop @contextmenu.prevent @keydown.left.self.prevent="closeColorMenu"><div class="context-heading">{{t('连接颜色')}}</div><ConnectionColorPicker :model-value="menuConnection.color" :disabled="busy" @update:model-value="setColor"/></div>
      <div v-if="groupConnection" class="modal-backdrop connection-group-backdrop" @click.self="groupTarget = undefined">
        <section class="dialog connection-group-dialog" role="dialog" aria-modal="true" :aria-label="t('移动到分组')"><header class="dialog-header"><h2>{{ t('移动到分组') }}</h2><button class="icon-button" :aria-label="t('关闭弹窗')" @click="groupTarget = undefined">×</button></header><form @submit.prevent="setGroup(groupName)"><div class="dialog-body"><label class="field field-wide">{{ t('分组名称') }}<input v-model.trim="groupName" list="dbex-group-names" maxlength="80" :placeholder="t('选择已有分组或输入新名称')" autofocus /><datalist id="dbex-group-names"><option v-for="name in groupNames" :key="name" :value="name" /></datalist></label></div><footer class="dialog-footer"><button v-if="groupConnection.group" class="btn secondary" type="button" @click="setGroup('')">{{ t('移出分组') }}</button><span class="toolbar-spacer"></span><button class="btn secondary" type="button" @click="groupTarget = undefined">{{ t('取消') }}</button><button class="btn primary" type="submit">{{ t('确认') }}</button></footer></form></section>
      </div>
    </Teleport>
  </aside>
</template>

<style scoped>
.connection-group{display:flex;align-items:center}.group-toggle{min-width:0;flex:1}.empty-group-remove{width:22px;flex:none;color:var(--muted)}.root-refresh{display:flex;justify-content:space-between;gap:12px}.root-refresh small{color:var(--muted)}.connection-manager{width:min(1100px,94vw);max-width:none;height:min(680px,88vh);display:flex;flex-direction:column}.connection-manager-toolbar{display:flex;gap:8px;align-items:center;padding:12px 16px;border-bottom:1px solid var(--border);flex-wrap:wrap}.connection-manager-toolbar input{margin-inline-start:auto;min-width:140px}.connection-manager-scroll{flex:1;min-height:0;overflow:auto}.connection-manager table{width:100%;border-collapse:collapse;font-size:12px}.connection-manager th,.connection-manager td{text-align:start;padding:9px 12px;border-bottom:1px solid var(--border-soft)}.connection-manager th{position:sticky;top:0;background:var(--header-bg);z-index:1}.manager-name{display:flex;align-items:center;gap:8px}.manager-actions{white-space:nowrap}.manager-actions button{margin:2px}.connection-manager tr:hover td{background:var(--selected)}
</style>
