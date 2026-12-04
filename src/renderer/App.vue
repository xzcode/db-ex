<script setup lang="ts">
import {displayOperationError} from "../shared/confirmation-cancel"
import { databaseCapabilities } from '../shared/database-capabilities'
import { t, localize } from './i18n'
import brandLogo from '../../build/icon-brand.png'
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import ConnectionDialog from './ConnectionDialog.vue'
import ConnectionSidebar from './components/ConnectionSidebar.vue'
import DatabaseIcon from './components/DatabaseIcon.vue'
import ConnectionResourceTree from './components/ConnectionResourceTree.vue'
import { colorStyle } from '../shared/connection-appearance'
import DatabaseWorkbench from './DatabaseWorkbench.vue'
import ObjectList from './components/ObjectList.vue'
import CatalogInspector from './components/CatalogInspector.vue'
import ObjectActionDialog from './components/ObjectActionDialog.vue'
import type {ObjectActionMode} from './components/ObjectActionDialog.vue'
import {objectMenu,type ObjectMenuAction} from '../shared/object-menu'
import {nativeToolTasks,type NativeToolTask} from '../shared/preferences'
import {catalogInspection} from '../shared/catalog-inspection'
import {openGlobalInspector} from './inspector-preferences'
import SavedQueryEditor from './components/SavedQueryEditor.vue'
import ClickHouseWorkbench from './components/ClickHouseWorkbench.vue'
import {queryFolder,isQueryFolder,folderQueryMode,savedQueryNode,querySummary,type QueryMode,type QuerySummary} from '../shared/saved-query'
import {mysqlCategoryNodes,mysqlPhysicalCategory,mysqlProgramKind} from '../shared/mysql-catalog'
import {isMysqlFamily} from '../shared/relational-capabilities'
import {designIdentifier} from '../shared/table-designer'
import ObjectTreeIcon from './components/ObjectTreeIcon.vue'
import { mongoCategory, mongoCategoryNodes } from '../shared/mongo-catalog'
import { protectedDatabase,canCreateObject,canDesignObject } from '../shared/database-admin'
import PreferencesDialog from './components/PreferencesDialog.vue'
import {workspaceStorageKey,PRIMARY_WORKSPACE} from '../shared/workspace-windows'
import { normalizeWorkspace, mergePendingWorkspace,forgetWorkspaceConnection,workspacePosition, categoryForNode, matchWorkspaceNode, validWorkbenchTab, type WorkspacePosition,type WorkspaceSnapshot, type WorkbenchTab } from '../shared/workspace-recovery'
import { preferences, resolvedTheme } from './preferences'
import NativeToolDialog from './components/NativeToolDialog.vue'
import MigrationDialog from './components/MigrationDialog.vue'
import DataCompareDialog from './components/DataCompareDialog.vue'
import {compareSupported} from '../shared/data-compare'
import {migrationSupported,type MigrationMode} from '../shared/migration'
import NativeCliDialog from './components/NativeCliDialog.vue'
import ProgramDesignerDialog from './components/ProgramDesignerDialog.vue'
import {programKinds,type ProgramKind} from '../shared/program-design'
import TableAlterDialog from './components/TableAlterDialog.vue'
import CollectionDesignerDialog from './components/CollectionDesignerDialog.vue'
import TableDesignerDialog from './components/TableDesignerDialog.vue'
import DatabaseActionsDialog from './components/DatabaseActionsDialog.vue'
import ConfirmDialog from './components/ConfirmDialog.vue'
import { useConfirmation } from './composables/useConfirmation'
import type { ConnectionAppearancePatch, ConnectionDraft, ExplorerNode, SavedConnection, SessionInfo } from '../shared/types'

interface ObjectTab {node:ExplorerNode;tab?:WorkbenchTab;requestedTab?:WorkbenchTab;tabRequest?:number;busy?:boolean;dirty?:boolean;mounted?:boolean}
interface QueryEditorHandle {requestClose:()=>Promise<boolean>}
const queryEditors=new Map<string,QueryEditorHandle>()
const queryEditorKey=(id:string,tabId:string)=>JSON.stringify([id,tabId])
function registerQueryEditor(id:string,tabId:string,instance:unknown){
 const key=queryEditorKey(id,tabId)
 if(instance&&typeof (instance as QueryEditorHandle).requestClose==='function')queryEditors.set(key,instance as QueryEditorHandle)
 else queryEditors.delete(key)
}
interface ExplorerState { roots: ExplorerNode[]; children: Record<string, ExplorerNode[]>; expanded: string[]; selected?: ExplorerNode; tab?:WorkbenchTab; busy: boolean; loading: Set<string>; tabs:ObjectTab[]; activeObject?:string; catalog?:ExplorerNode; catalogVisible:boolean; catalogSelection?:ExplorerNode; catalogBusy?:boolean; catalogRevision?:number; baseBusy?:boolean; externalQueryTasks?:Set<string>; baseTab?:WorkbenchTab }
const connections = ref<SavedConnection[]>([])
const sessions = ref<SessionInfo[]>([])
const explorers = reactive<Record<string, ExplorerState>>({})
const current = ref<string | null>(null)
const activeSession = computed(() => sessions.value.find(item => item.id === current.value))
function expandable(node:ExplorerNode) { return node.kind==='sql-category'&&node.sqlCategory!=='backups'||isQueryFolder(node)||node.kind==='database' || node.kind==='mongo-category' && !!mongoCategory(node.category)?.expandable }
type DatabaseMode='create'|'drop'|'search'|'import'|'export'|'schema'
const dbMenu=ref<{sessionId:string;node?:ExplorerNode;x:number;y:number}>()
const dbMenuHost=ref<HTMLElement>()
const cliDialog=ref<{sessionId:string;database:string}>()
const cliSession=computed(()=>sessions.value.find(item=>item.id===cliDialog.value?.sessionId))
const compareDialog=ref<{sourceId?:string;database?:string;entity?:string}>()
function openDataCompare(session=activeSession.value,database?:string,entity?:string){
 if(!session||!compareSupported(session.kind)||!session.connectionId){compareDialog.value={};return}
 const selected=explorers[session.id]?.selected
 compareDialog.value={sourceId:session.connectionId,database:database||selected?.database||explorers[session.id]?.catalog?.database,entity:entity||(selected?.kind==='table'||selected?.kind==='collection'?selected.entity:undefined)}
}
const migrationDialog=ref<{mode:MigrationMode;sourceId?:string;database?:string;objects?:string[]}>()
function openMigration(mode:MigrationMode,session=activeSession.value,database?:string,objects?:string[]){
 if(!session||!migrationSupported(session.kind)||!session.connectionId){migrationDialog.value={mode};return}
 migrationDialog.value={mode,sourceId:session.connectionId,database:database||explorers[session.id]?.selected?.database||explorers[session.id]?.catalog?.database,objects}
}
const nativeDialog=ref<{sessionId:string;database:string;task?:NativeToolTask;entity?:string}>()
const nativeSession=computed(()=>sessions.value.find(item=>item.id===nativeDialog.value?.sessionId))
const dbDialog=ref<{sessionId:string;database:string;mode:DatabaseMode;entity?:string;afterSelect?:'structure'}>()
const eventDialog=ref<{title:string;sql:string;loading:boolean;error:string}>()
function copyEventDefinition(){if(eventDialog.value?.sql)void window.dbex.copyText(eventDialog.value.sql)}
const programDialog=ref<{sessionId:string;database:string;kind?:ProgramKind;entity?:string}>()
const programDialogSession=computed(()=>sessions.value.find(s=>s.id===programDialog.value?.sessionId))
const tableDialog=ref<{sessionId:string;database:string;entity?:string}>()
const tableDialogSession=computed(()=>sessions.value.find(s=>s.id===tableDialog.value?.sessionId))
const objectDialog=ref<{sessionId:string;node:ExplorerNode;mode:ObjectActionMode}>()
const objectDialogSession=computed(()=>sessions.value.find(s=>s.id===objectDialog.value?.sessionId))
const dbDialogSession=computed(()=>sessions.value.find(item=>item.id===dbDialog.value?.sessionId))
const dbMenuSession=computed(()=>sessions.value.find(item=>item.id===dbMenu.value?.sessionId))
const isObjectMenu=computed(()=>!!dbMenu.value?.node&&dbMenu.value.node.kind!=='database')
const objectMenuItems=computed(()=>dbMenuSession.value&&dbMenu.value?.node&&isObjectMenu.value?objectMenu(dbMenuSession.value.kind,dbMenu.value.node,!!dbMenuSession.value.connectionId,dbMenuSession.value.transaction):[])
const busy = ref(false)
const error = ref('')
const notice = ref('')
const dialogOpen = ref(false)
const connectionDraft = ref<ConnectionDraft>()
const theme = computed(()=>resolvedTheme(preferences.value.theme))
const preferencesOpen=ref(false)
const workspaceId=window.dbex?.workspaceWindowId||PRIMARY_WORKSPACE
const workspaceKey=workspaceStorageKey(workspaceId)
async function newWorkspaceWindow(){await task(async()=>{await window.dbex.newWorkspaceWindow()})}
function settingsKey(event:KeyboardEvent){if(!(event.metaKey||event.ctrlKey))return;if(event.key===','){event.preventDefault();if(!dialogOpen.value)preferencesOpen.value=true}else if(event.key.toLowerCase()==='n'&&event.shiftKey){event.preventDefault();if(!dialogOpen.value)void newWorkspaceWindow()}}
const sidebarWidth = ref(300)
const { confirmation, confirm, answer } = useConfirmation()
let stopResize: (() => void) | undefined
let restoringWorkspace=true
const workspaceReady=ref(false)
const pendingWorkspace=ref<WorkspaceSnapshot>(normalizeWorkspace({}))
function workspaceSnapshot(){
  const positions:Record<string,WorkspacePosition>=Object.create(null)
  const ids:string[]=[]
  for(const s of sessions.value){
    if(!s.connectionId||ids.includes(s.connectionId))continue
    ids.push(s.connectionId)
    const state=explorers[s.id]
    positions[s.connectionId]={...workspacePosition(state?.selected,state?.tab),tabs:state?.tabs.map(item=>workspacePosition(item.node,item.tab))}
  }
  return mergePendingWorkspace(normalizeWorkspace({ids,active:activeSession.value?.connectionId,positions}),pendingWorkspace.value)
}
function persistWorkspace(){if(restoringWorkspace)return;try{localStorage.setItem(workspaceKey,JSON.stringify(workspaceSnapshot()))}catch{}}
watch(workspaceSnapshot,persistWorkspace,{deep:true})
function ordinarySessionBusy(state?:ExplorerState){return !!state&&(state.busy||state.loading.size>0||!!state.baseBusy||!!state.externalQueryTasks?.size||state.tabs.some(tab=>tab.busy))}
function sessionBusy(state?:ExplorerState){return ordinarySessionBusy(state)||!!state?.catalogBusy}
function catalogInspectorBlocked(id:string){return busy.value||ordinarySessionBusy(explorers[id])||!!dbDialog.value||!!nativeDialog.value||!!cliDialog.value||!!objectDialog.value||!!eventDialog.value||!!programDialog.value||!!tableDialog.value||!!migrationDialog.value||dbMenu.value?.sessionId===id}
function selectCatalogObject(id:string,node?:ExplorerNode){const state=explorers[id];if(state)state.catalogSelection=node}
function workbenchTabChanged(id:string,tab:WorkbenchTab,objectId?:string){
 const state=explorers[id];if(!state)return
 if(objectId){const item=state.tabs.find(x=>x.node.id===objectId);if(item)item.tab=tab;if(state.activeObject===objectId)state.tab=tab}
 else{state.baseTab=tab;if(!state.activeObject&&!state.catalogVisible)state.tab=tab}
}
function workbenchBusyChanged(id:string,value:boolean,objectId?:string){
 const state=explorers[id];if(!state)return
 if(objectId){const item=state.tabs.find(x=>x.node.id===objectId);if(item)item.busy=value}
 else state.baseBusy=value
}
function workbenchExternalQueryBusy(owner:string,objectId:string,target:string,value:boolean){
 const state=explorers[target];if(!state)return
 const key=JSON.stringify([owner,objectId])
 if(value){state.externalQueryTasks??=new Set();state.externalQueryTasks.add(key)}
 else state.externalQueryTasks?.delete(key)
}
function workbenchDirtyChanged(id:string,value:boolean,objectId:string){const item=explorers[id]?.tabs.find(x=>x.node.id===objectId);if(item)item.dirty=value}
function showCatalog(state:ExplorerState,node=state.catalog){
 if(state.catalog?.id!==node?.id)state.catalogSelection=undefined
 state.catalog=node;state.catalogVisible=true;state.activeObject=undefined;state.selected=node;state.tab='data'
}
function openObject(state:ExplorerState,node:ExplorerNode,tab?:WorkbenchTab){
 let item=state.tabs.find(x=>x.node.id===node.id||!!node.queryId&&x.node.queryId===node.queryId)
 if(!item){
   if(state.tabs.length>=12){error.value='最多打开 12 个对象标签页，请先关闭不使用的标签页。';return}
   state.tabs.push({node,tab,mounted:!restoringWorkspace});item=state.tabs[state.tabs.length-1]!
 }
 if(!restoringWorkspace)item.mounted=true
 state.activeObject=item.node.id;state.catalogVisible=false;state.selected=item.node;state.tab=item.tab||'data'
}
function activateObject(id:string,node:ExplorerNode){const state=explorers[id];if(!state||sessionBusy(state))return;openObject(state,node)}
function activateCatalog(id:string){const state=explorers[id];if(!state||sessionBusy(state))return;showCatalog(state);if(state.catalog)void loadCatalog(id,state.catalog)}
function catalogNodes(state?:ExplorerState):ExplorerNode[]{
 if(!state)return []
 if(!state.catalog)return state.roots
 const children=state.children[state.catalog.id]||[]
 if(state.catalog.kind==='database'&&children.some(n=>n.kind==='sql-category'))return children.filter(n=>n.sqlCategory==='tables'||n.sqlCategory==='views').flatMap(n=>state.children[n.id]||[])
 return children.filter(node=>state.catalog?.kind!=='database'||node.kind!=='query-folder')
}
function objectTabTitle(node:ExplorerNode){return node.kind==='sql-category'||node.kind==='mongo-category'||node.kind==='database-query'||node.kind==='query-folder'||node.kind==='saved-query'&&!node.queryId?t(node.label):node.label}
function objectTabTooltip(node:ExplorerNode,session:SessionInfo){return objectTabTitle(node)+(node.database?'@'+node.database:'')+' ('+session.name+')'}
async function mayCloseTab(id:string,state:ExplorerState,item:ObjectTab):Promise<boolean>{
 if(!item.dirty)return true
 if(item.node.kind!=='saved-query')return confirm({title:t('关闭'),message:t('关闭标签页将丢弃未保存的修改。'),danger:false,confirmLabel:t('关闭')})
 const editor=queryEditors.get(queryEditorKey(id,item.node.id))
 if(!editor)return false
 current.value=id;openObject(state,item.node,item.tab)
 await nextTick()
 return editor.requestClose()
}
async function closeObject(id:string,objectId:string){
 const state=explorers[id];if(!state||sessionBusy(state))return
 const index=state.tabs.findIndex(x=>x.node.id===objectId);if(index<0)return
 const item=state.tabs[index]!
 if(!await mayCloseTab(id,state,item))return
 // Saving refreshes the query catalog asynchronously. That unrelated
 // refresh must not veto a successful Save & Close.
 if(explorers[id]!==state||!state.tabs.includes(item)||item.busy)return
 state.tabs=state.tabs.filter(x=>x.node.id!==objectId)
 if(state.activeObject===objectId){
   const next=state.tabs[Math.max(0,index-1)]
   if(next)openObject(state,next.node)
   else showCatalog(state)
 }
}
async function mayCloseTabs(id:string,items:ObjectTab[]):Promise<boolean>{
 const state=explorers[id];if(!state)return false
 for(const item of items){if(explorers[id]!==state||!await mayCloseTab(id,state,item))return false}
 return true
}
async function loadCatalog(id:string,node:ExplorerNode,force=false){
 const state=explorers[id];if(!state||state.loading.has(node.id)||(!force&&state.children[node.id]))return
 state.loading.add(node.id)
 try{
   const session=sessions.value.find(s=>s.id===id)
   if(!session)return
   const database=node.database||node.label
   let children:ExplorerNode[]
   if(isQueryFolder(node))children=session.connectionId?(await window.dbex.listSavedQueries(id,database,folderQueryMode(node))).map(savedQueryNode):[]
   else if(isMysqlFamily(session.kind)&&(node.kind==='database'||node.kind==='sql-category'&&(node.sqlCategory==='tables'||node.sqlCategory==='views'))){
     const root=state.roots.find(n=>n.database===database)
     if(!root)return
     const folders=mysqlCategoryNodes(database),first=!state.children[root.id]
     const objects=await window.dbex.children(id,database,undefined,true)
     if(explorers[id]!==state)return
     state.children[root.id]=[...folders.filter(n=>n.sqlCategory!=='backups'),queryFolder(database,session.kind),...folders.filter(n=>n.sqlCategory==='backups')]
     for(const folder of folders.filter(n=>n.sqlCategory==='tables'||n.sqlCategory==='views'))state.children[folder.id]=objects.filter(n=>mysqlPhysicalCategory(n)===folder.sqlCategory)
     if(first&&state.expanded.includes(root.id))state.expanded=[...new Set([...state.expanded,folders[0]!.id])]
     children=state.children[node.id]||[]
   }else if(isMysqlFamily(session.kind)&&node.kind==='sql-category'){
     const kind=mysqlProgramKind(node.sqlCategory)
     if(kind){
      const result=await window.dbex.execute(id,{action:'program.list',database,kind})
      children=(result.programObjects||[]).map(item=>({id:JSON.stringify(['sql-program',database,item.kind,item.name]),kind:'sql-program',sqlCategory:node.sqlCategory,database,entity:item.name,label:item.name}))
      if(result.nextOffset!==undefined)children.push({id:node.id+':more',kind:'sql-program',sqlCategory:node.sqlCategory,database,label:'更多对象…'})
     }else if(node.sqlCategory==='events'){
      const result=await window.dbex.execute(id,{action:'mysql.query',database,sql:'SELECT EVENT_NAME FROM information_schema.EVENTS WHERE EVENT_SCHEMA = ? ORDER BY EVENT_NAME LIMIT 500',parameters:[database],limit:500})
      children=result.rows.map(row=>({id:JSON.stringify(['sql-event',database,row.EVENT_NAME]),kind:'sql-event',sqlCategory:'events',database,entity:row.EVENT_NAME,label:row.EVENT_NAME||'',readOnly:true}))
     }else children=[]
   }else{
     children=await window.dbex.children(id,database,node.category,true)
     if(node.kind==='database'&&session.kind!=='mongodb'&&session.kind!=='redis')children=[...children,queryFolder(database,session.kind)]
   }
   if(explorers[id]===state){state.children[node.id]=children;if(state.catalog?.id===node.id){state.catalogSelection=catalogNodes(state).find(n=>n.id===state.catalogSelection?.id);state.catalogRevision=(state.catalogRevision||0)+1}}
 }catch(reason){if(explorers[id]===state)error.value=messageOf(reason)}
 finally{if(explorers[id]===state)state.loading.delete(node.id)}
}
async function refreshCatalog(id:string){
 const state=explorers[id];if(!state||sessionBusy(state))return
 if(state.catalog)await loadCatalog(id,state.catalog,true)
 else await refreshRoots(id)
}
async function restorePosition(session:SessionInfo,position:WorkspacePosition|undefined){
  const state=explorers[session.id]
  if(!state||!position)return
  state.tab=validWorkbenchTab(session.kind,position.tab)
  const desired=position.node
  if(!desired){state.baseTab=state.tab;if(state.tabs.length&&session.kind!=='redis')showCatalog(state);return}
  const root=state.roots.find(n=>n.database===desired.database)
  if(!root)return
  if(desired.kind==='database'){showCatalog(state,root);state.expanded=[...new Set([...state.expanded,root.id])];await loadCatalog(session.id,root);return}
  if(desired.kind==='keyspace'){state.selected=root;state.baseTab=state.tab;return}
  if(desired.kind==='saved-query'&&desired.queryId&&session.connectionId&&session.kind!=='redis'){
    const item=await window.dbex.getSavedQuery(session.id,desired.database,desired.queryId)
    state.catalog=queryFolder(desired.database,session.kind,item.mode)
    openObject(state,savedQueryNode(querySummary(item)),position.tab);return
  }
  if((desired.kind==='query-folder'||desired.kind==='mongo-category'&&(desired.category==='queries'||desired.category==='pipelines'))&&session.kind!=='redis'){
    const folder=queryFolder(desired.database,session.kind,desired.queryMode||(session.kind==='mongodb'?(desired.category==='pipelines'?'mongo-aggregation':'mongo-find'):'sql'))
    showCatalog(state,folder);await loadCatalog(session.id,root);state.expanded=[...new Set([...state.expanded,root.id,folder.id])];await loadCatalog(session.id,folder);return
  }
  if(desired.kind==='database-query'&&databaseCapabilities(session.kind).editor==='query'){openQuery(session.id,desired.database);return}
  if(desired.kind==='saved-query'&&desired.draftId&&session.connectionId&&session.kind!=='redis'){
    const mode=desired.queryMode||(session.kind==='mongodb'?'mongo-find':'sql')
    if((session.kind==='mongodb')===(mode==='sql'))return
    state.catalog=queryFolder(desired.database,session.kind,mode)
    openObject(state,{id:'query-draft:'+desired.draftId,draftId:desired.draftId,kind:'saved-query',label:'未命名查询',database:desired.database,queryMode:mode},position.tab)
    return
  }
  if(desired.kind==='saved-query'){showCatalog(state,root);return}

  await loadCatalog(session.id,root)
  const children=state.children[root.id]||[];state.expanded=[...new Set([...state.expanded,root.id])]
  let found=matchWorkspaceNode(children,desired)
  if(isMysqlFamily(session.kind)&&!found){
    const folder=children.find(n=>n.kind==='sql-category'&&n.sqlCategory===mysqlPhysicalCategory(desired as unknown as ExplorerNode))
    if(folder){await loadCatalog(session.id,folder);state.expanded=[...new Set([...state.expanded,folder.id])];state.catalog=folder;found=matchWorkspaceNode(state.children[folder.id]||[],desired)}
  }
  if(session.kind==='mongodb'&&!found){
    const category=categoryForNode(desired)
    const folder=children.find(n=>n.kind==='mongo-category'&&n.category===category)
    if(folder&&expandable(folder)){
      const objects=await window.dbex.children(session.id,root.database||root.label,category,true)
      state.children[folder.id]=objects;state.expanded.push(folder.id);state.catalog=folder
      found=matchWorkspaceNode(objects,desired)
    }
  }
  state.catalog=state.catalog||root
  if(found&&!expandable(found))openObject(state,found,validWorkbenchTab(session.kind,position.tab,found.readOnly))
  else{showCatalog(state,found||root);if(found&&expandable(found))await loadCatalog(session.id,found)}
}

function messageOf(reason: unknown) { return displayOperationError(reason) }
async function task<T>(callback: () => Promise<T>): Promise<T | undefined> {
  if (busy.value) return undefined
  busy.value = true; error.value = ''; notice.value = ''
  try { return await callback() } catch (reason) { error.value = messageOf(reason); return undefined }
  finally { busy.value = false }
}
async function refreshConnections() {
  try { connections.value = await window.dbex.listConnections();return true } catch (reason) { error.value = messageOf(reason);return false }
}
async function refreshRoots(id: string, preserve=false) {
  const state = explorers[id]
  if (!state || state.busy) return
  state.busy = true
  try {
    const roots = await window.dbex.roots(id)
    if (explorers[id] !== state) return
    const exists=(database?:string)=>!database||roots.some(root=>root.database===database)
    if(preserve){
      const keep=new Set([...roots,...Object.values(state.children).flat().filter(n=>exists(n.database))].map(n=>n.id))
      state.children=Object.fromEntries(Object.entries(state.children).filter(([id])=>keep.has(id)))
      state.expanded=state.expanded.filter(id=>keep.has(id))
    }else{state.children={};state.expanded=[]}
    state.roots=roots
    state.tabs=state.tabs.filter(tab=>exists(tab.node.database))
    if(state.catalog&&!exists(state.catalog.database)){state.catalog=undefined;state.catalogSelection=undefined}
    if(state.activeObject&&!state.tabs.some(tab=>tab.node.id===state.activeObject))showCatalog(state)
    if(state.selected?.database&&!exists(state.selected.database))state.selected=undefined
    if (sessions.value.find(item => item.id === id)?.kind === 'redis') state.selected = roots[0]
    if(sessions.value.find(item=>item.id===id)?.kind==='clickhouse'&&!state.activeObject&&!state.catalog)showCatalog(state)
  } catch (reason) { if (explorers[id] === state) error.value = messageOf(reason) }
  finally { if (explorers[id] === state) state.busy = false }
}
async function startSession(session: SessionInfo) {
  if (sessions.value.some(item => item.id === session.id)) { current.value = session.id; return }
  explorers[session.id] = { roots: [], children: {}, expanded: [], busy: false, loading: new Set(),tabs:[],catalogVisible:false }
  sessions.value.push(session); current.value = session.id
  if(session.connectionId){try{localStorage.setItem('dbex.last-connection',session.connectionId)}catch{}}
  await refreshRoots(session.id)
}
function updateSession(session: SessionInfo) { sessions.value = sessions.value.map(item => item.id === session.id ? session : item) }
async function connectSaved(connection: SavedConnection) {
  const existing = sessions.value.find(item => item.connectionId === connection.id)
  if (existing) { current.value = existing.id; return }
  const session = await task(() => window.dbex.connectSaved(connection.id))
  if (session){
    await startSession(session)
    const position=pendingWorkspace.value.positions[connection.id]
    if(pendingWorkspace.value.ids.includes(connection.id)){
      const wasRestoring=restoringWorkspace
      restoringWorkspace=true
      try{
        for(const tab of position?.tabs||[])try{await restorePosition(session,tab)}catch(reason){error.value=messageOf(reason)}
        try{await restorePosition(session,position)}catch(reason){error.value=messageOf(reason)}
        const state=explorers[session.id],activeTab=state?.tabs.find(tab=>tab.node.id===state.activeObject)
        if(activeTab)activeTab.mounted=true
        pendingWorkspace.value=forgetWorkspaceConnection(pendingWorkspace.value,connection.id)
      }finally{restoringWorkspace=wasRestoring;persistWorkspace()}
    }
  }
}
async function updateAppearance(id: string, patch: ConnectionAppearancePatch) {
  await task(async () => {
    const updated = await window.dbex.updateConnectionAppearance(id, patch)
    connections.value = connections.value.map(item => item.id === id ? updated : item)
  })
}
function sessionColor(session?: SessionInfo): string | undefined {
  return connections.value.find(item => item.id === session?.connectionId)?.color
}
function newConnection() { connectionDraft.value = undefined; dialogOpen.value = true }
async function editConnection(connection: SavedConnection) {
  const draft = await task(() => window.dbex.editConnection(connection.id))
  if (draft) { connectionDraft.value = draft; dialogOpen.value = true }
}
async function deleteConnection(connection: SavedConnection) {
  if (!await confirm({ title: t('删除保存的连接'), message: t('删除“{0}”的本地连接配置，并断开其活动会话。未提交事务将回滚；数据库中已提交的数据不受影响。', [connection.name]), danger: true, confirmLabel: t('删除配置') })) return
  await task(async () => { await window.dbex.deleteConnection(connection.id);pendingWorkspace.value=forgetWorkspaceConnection(pendingWorkspace.value,connection.id); for (const session of [...sessions.value]) if (session.connectionId === connection.id) removeSession(session.id); await refreshConnections() })
}
function removeSession(id: string) {
  sessions.value = sessions.value.filter(item => item.id !== id)
  delete explorers[id]
  if (current.value === id) current.value = sessions.value[0]?.id || null
}
async function disconnect(id: string) {
  const session = sessions.value.find(item => item.id === id)
  if (!session) return
  if(!await mayCloseTabs(id,[...(explorers[id]?.tabs||[])]))return
  if (session.transaction && !await confirm({ title: t('断开并回滚事务'), message: t('“{0}”仍有打开的事务。断开连接会回滚尚未提交的修改。', [session.name]), danger: true, confirmLabel: t('回滚并断开') })) return
  await task(async () => { await window.dbex.disconnect(id);if(session.connectionId)pendingWorkspace.value=forgetWorkspaceConnection(pendingWorkspace.value,session.connectionId); removeSession(id) })
}
async function closeAllConnections(){
 if(busy.value||sessions.value.some(s=>sessionBusy(explorers[s.id]))){notice.value=t('请先结束正在执行的操作。');return}
 for(const id of sessions.value.map(s=>s.id)){
  await disconnect(id)
  if(sessions.value.some(s=>s.id===id))break
 }
}
async function refreshAllConnections(){
 if(busy.value)return
 await refreshConnections()
 for(const s of [...sessions.value])if(!sessionBusy(explorers[s.id]))await refreshRoots(s.id,true)
}
function closeDbMenu(){dbMenu.value=undefined}
function outsideMenu(event:PointerEvent){if(dbMenu.value&&!dbMenuHost.value?.contains(event.target as Node))closeDbMenu()}
function menuKey(event:KeyboardEvent){if(event.key==='Escape')closeDbMenu()}
async function showDbMenu(event:MouseEvent|KeyboardEvent,node?:ExplorerNode,sessionId=current.value||''){
  const session=sessions.value.find(item=>item.id===sessionId)
  if(!session||databaseCapabilities(session.kind).browser==='keyspace'||busy.value||ordinarySessionBusy(explorers[session.id])||dbDialog.value||nativeDialog.value||objectDialog.value||tableDialog.value||eventDialog.value||programDialog.value||migrationDialog.value)return
  if(node&&node.kind!=='database'&&!objectMenu(session.kind,node,!!session.connectionId,session.transaction).length)return
  if((!node||node.kind==='database')&&sessionBusy(explorers[session.id]))return
  event.preventDefault();event.stopPropagation()
  const rect=(event.currentTarget as HTMLElement).getBoundingClientRect()
  const mouse='clientX' in event
  current.value=session.id
  dbMenu.value={sessionId:session.id,node,x:Math.max(4,Math.min(mouse?event.clientX:rect.left,window.innerWidth-254)),y:Math.max(4,Math.min(mouse?event.clientY:rect.bottom,window.innerHeight-60))}
  await nextTick()
  if(dbMenu.value&&dbMenuHost.value){
    dbMenu.value.y=Math.max(4,Math.min(dbMenu.value.y,window.innerHeight-dbMenuHost.value.getBoundingClientRect().height-4))
    dbMenuHost.value.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({preventScroll:true})
  }
}
function clearDatabase(state:ExplorerState,database:string){
  const known=[...state.roots,...Object.values(state.children).flat()]
  for(const key of Object.keys(state.children)){
    const root=known.find(item=>item.id===key)
    if(root?.database===database||state.children[key]?.some(item=>item.database===database)){
      delete state.children[key];state.expanded=state.expanded.filter(id=>id!==key)
    }
  }
  state.tabs=state.tabs.filter(item=>item.node.database!==database)
  if(state.catalog?.database===database){state.catalog=undefined;state.catalogSelection=undefined}
  if(state.selected?.database===database||state.activeObject&&!state.tabs.some(tab=>tab.node.id===state.activeObject))showCatalog(state)

}
function actualQueryFolder(state:ExplorerState,database:string,kind:import('../shared/saved-query').QueryEngine,mode:QueryMode){
 const matches=(node:ExplorerNode|undefined):node is ExplorerNode=>!!node&&node.database===database&&isQueryFolder(node)&&folderQueryMode(node)===mode
 return Object.values(state.children).flat().find(matches)||(matches(state.catalog)?state.catalog:queryFolder(database,kind,mode))
}
function openQuery(id:string,database?:string,explicitMode?:QueryMode){
 const state=explorers[id],session=sessions.value.find(item=>item.id===id)
 if(!state||!session||!database||sessionBusy(state)||session.kind==='redis')return
 const mode=explicitMode||(session.kind==='mongodb'?(state.catalog?.database===database&&isQueryFolder(state.catalog)?folderQueryMode(state.catalog!):'mongo-find'):'sql')
 state.catalog=actualQueryFolder(state,database,session.kind,mode)
 const draftId=crypto.randomUUID()
 const node:ExplorerNode={id:'query-draft:'+draftId,draftId,kind:'saved-query',label:'未命名查询',database,queryMode:mode}
 openObject(state,node,mode==='sql'?'query':'data')
}
function querySaved(id:string,tabId:string,value:QuerySummary){
 const state=explorers[id],item=state?.tabs.find(t=>t.node.id===tabId)
 if(!state||!item)return
 item.node={...savedQueryNode(value),id:tabId}
 if(state.activeObject===tabId)state.selected=item.node
 const folder=actualQueryFolder(state,value.database,value.kind,value.mode)
 void loadCatalog(id,folder,true)
}
async function catalogQueryAction(id:string,action:'copy'|'delete'|'export'|'export-sql'|'import'|'rename',node?:ExplorerNode,newName?:string,explicitFolder?:ExplorerNode){
 const state=explorers[id],session=sessions.value.find(x=>x.id===id),folder=explicitFolder||state?.catalog
 if(!state||!session?.connectionId||!folder?.database||!isQueryFolder(folder)||sessionBusy(state))return
 const database=folder.database,mode=folderQueryMode(folder)
 const opened=node?.queryId?state.tabs.find(tab=>tab.node.queryId===node.queryId):undefined
 if((action==='delete'||action==='rename')&&opened?.dirty){error.value='请先保存或关闭已修改的查询。';return}
 if(action==='rename'&&opened){error.value='请先关闭已打开的查询，再重命名。';return}
 const ok=await task(async()=>{
   if(action==='import')await window.dbex.importSavedQuery(id,database,mode)
   else if(node?.queryId){
     if(action==='copy')await window.dbex.copySavedQuery(id,database,node.queryId)
     if(action==='delete'){
       await window.dbex.deleteSavedQuery(id,database,node.queryId,node.queryRevision||'')
       state.tabs=state.tabs.filter(tab=>tab.node.queryId!==node.queryId)
       if(state.activeObject&&!state.tabs.some(tab=>tab.node.id===state.activeObject))showCatalog(state,folder)
     }
     if(action==='rename'){
       const item=await window.dbex.getSavedQuery(id,database,node.queryId)
       await window.dbex.saveQueryObject(id,database,{id:item.id,revision:node.queryRevision,draft:{...item,name:newName||''}})
     }
     if(action==='export'||action==='export-sql')await window.dbex.exportSavedQuery(id,database,node.queryId,action==='export-sql'?'sql':'json')
   }
   return true
 })
 if(ok)await loadCatalog(id,folder,true)
}
function objectParent(state:ExplorerState,session:SessionInfo,node:ExplorerNode){
 if(node.kind==='database'||node.kind==='sql-category'||expandable(node))return node
 if(isMysqlFamily(session.kind)&&mysqlPhysicalCategory(node))return Object.values(state.children).flat().find(n=>n.kind==='sql-category'&&n.database===node.database&&n.sqlCategory===mysqlPhysicalCategory(node))||state.roots.find(n=>n.database===node.database)
 if(isQueryFolder(node)||node.kind==='saved-query')return session.kind==='redis'?undefined:actualQueryFolder(state,node.database||'',session.kind,node.queryMode||'sql')
 return Object.values(state.children).flat().find(n=>n.kind==='mongo-category'&&n.database===node.database&&n.category===(node.kind==='view'?'views':node.kind==='mongo-indexes'?'indexes':node.kind==='mongo-function'?'functions':node.kind==='gridfs-bucket'?'gridfs':'collections'))||state.roots.find(n=>n.database===node.database)
}
async function previewObject(id:string,node:ExplorerNode,tab:'info'|'ddl'){
 const state=explorers[id],session=sessions.value.find(s=>s.id===id)
 if(!state||!session||!catalogInspection(session.kind,node))return
 const folder=objectParent(state,session,node)
 if(!folder)return
 showCatalog(state,folder);state.catalogSelection=node
 openGlobalInspector(tab)
 if(!state.children[folder.id])await loadCatalog(id,folder)
}
async function refreshObjectCatalog(id:string,node:ExplorerNode){
 const state=explorers[id],session=sessions.value.find(s=>s.id===id)
 if(!state||!session)return
 const parent=objectParent(state,session,node)
 if(parent){await loadCatalog(id,parent,true)}
 else await refreshRoots(id)
}
function openCreateObject(id:string,node?:ExplorerNode){
 const state=explorers[id],session=sessions.value.find(s=>s.id===id),scope=node||state?.catalog
 if(!state||!session||!scope?.database||!canCreateObject(session.kind,scope)||session.transaction||busy.value||sessionBusy(state))return
 closeDbMenu();current.value=id
 tableDialog.value={sessionId:id,database:scope.database}
}
function openPrograms(id:string,node?:ExplorerNode){
 const state=explorers[id],session=sessions.value.find(s=>s.id===id),scope=node||state?.catalog||state?.selected
 if(!state||!session||!scope?.database||!programKinds(session.kind).length||session.transaction||busy.value||ordinarySessionBusy(state))return
 if(state.tabs.some(tab=>tab.node.database===scope.database&&tab.dirty)){error.value='请先保存或关闭已修改的查询。';return}
 closeDbMenu();const kind=scope.kind==='view'?'view':mysqlProgramKind(scope.sqlCategory);programDialog.value={sessionId:id,database:scope.database,...(kind?{kind,entity:scope.entity}:{})}
}
async function programChanged(name:string,kind:ProgramKind){
 const dialog=programDialog.value;if(!dialog)return
 const state=explorers[dialog.sessionId],root=state?.roots.find(n=>n.database===dialog.database)
 if(!state||!root)return
 if(kind==='view')state.tabs=state.tabs.filter(tab=>tab.dirty||tab.node.kind!=='view'||tab.node.database!==dialog.database||tab.node.entity!==name)
 if(state.activeObject&&!state.tabs.some(tab=>tab.node.id===state.activeObject))state.activeObject=undefined
 if(kind==='view'&&(state.children[root.id]||state.catalog?.database===dialog.database))await loadCatalog(dialog.sessionId,root,true)
 else{const folder=state.children[root.id]?.find(n=>mysqlProgramKind(n.sqlCategory)===kind);if(folder&&state.children[folder.id])await loadCatalog(dialog.sessionId,folder,true)}
 notice.value='操作已完成'
}
function openDesignObject(id:string,node?:ExplorerNode){
 const state=explorers[id],session=sessions.value.find(s=>s.id===id)
 if(!state||!session||!node?.database||!node.entity||!canDesignObject(session.kind,node)||session.transaction||busy.value||ordinarySessionBusy(state))return
 if(state.tabs.some(tab=>tab.node.database===node.database&&tab.node.entity===node.entity&&tab.dirty)){error.value='请先保存或关闭已修改的查询。';return}
 closeDbMenu();current.value=id;tableDialog.value={sessionId:id,database:node.database,entity:node.entity}
}
async function tableCreated(name:string){
 const dialog=tableDialog.value,session=tableDialogSession.value
 tableDialog.value=undefined
 if(!dialog||!session)return
 const state=explorers[dialog.sessionId],root=state?.roots.find(n=>n.database===dialog.database)
 if(!state||!root)return
 // Existing data views cache column metadata. Close only clean affected
 // object tabs after a confirmed schema change; all unrelated editors stay.
 if(dialog.entity){
  state.tabs=state.tabs.filter(tab=>tab.node.database!==dialog.database||tab.node.entity!==dialog.entity)
  if(state.activeObject&&!state.tabs.some(tab=>tab.node.id===state.activeObject))state.activeObject=undefined
 }
 state.expanded=[...new Set([...state.expanded,root.id])]
 let parent=root
 if(isMysqlFamily(session.kind)){if(!state.children[root.id])await loadCatalog(dialog.sessionId,root);parent=state.children[root.id]?.find(n=>n.sqlCategory==='tables')||root;state.expanded=[...new Set([...state.expanded,parent.id])]}
 if(session.kind==='mongodb'){
  if(!state.children[root.id])await loadCatalog(dialog.sessionId,root)
  parent=state.children[root.id]?.find(n=>n.category==='collections')||mongoCategoryNodes(dialog.database).find(n=>n.category==='collections')!
  state.expanded=[...new Set([...state.expanded,parent.id])]
 }
 showCatalog(state,parent);await loadCatalog(dialog.sessionId,parent,true)
 if(explorers[dialog.sessionId]===state)state.catalogSelection=state.children[parent.id]?.find(n=>n.entity===name)
 if(session.kind==='mongodb'){
  for(const folder of state.children[root.id]||[])if(folder.category==='indexes'&&state.children[folder.id])await loadCatalog(dialog.sessionId,folder,true)
 }
 notice.value=session.kind==='mongodb'?dialog.entity?'集合结构已保存':'集合已创建':dialog.entity?'表结构已保存':'表已创建'
}
async function runObjectMenu(action:ObjectMenuAction){
 const menu=dbMenu.value,session=dbMenuSession.value,node=menu?.node
 if(!menu||!session||!node)return
 const entry=objectMenu(session.kind,node,!!session.connectionId,session.transaction).find(i=>i.action===action)
 if(!entry||entry.disabled)return
 const state=explorers[session.id]
 if(!state||sessionBusy(state)||busy.value)return
 closeDbMenu()
 const id=session.id,database=node.database||'',entity=node.entity
 if(action==='open'){await toggleRoot(node,true,id);return}
 if(action==='refresh'){await refreshObjectCatalog(id,node);return}
 if(action==='inspect'||action==='ddl'){await previewObject(id,node,action==='ddl'?'ddl':'info');return}
 if(action==='structure'){
  const item=state.tabs.find(tab=>tab.node.id===node.id)
  if(item){item.requestedTab='structure';item.tabRequest=(item.tabRequest||0)+1}
  openObject(state,node,'structure');return
 }
 if(action==='copy-name'||action==='copy-qualified'){await task(()=>window.dbex.copyText(action==='copy-qualified'&&database?database+'.'+(entity||node.label):node.label));return}
 if(action==='query'){openQuery(id,database,isQueryFolder(node)?folderQueryMode(node):undefined);return}
 if(action==='sync-structure'||action==='transfer-data'){openMigration(action==='sync-structure'?'schema':'structure-data',session,database,entity?[entity]:undefined);return}
 if(action==='index-target'){dbDialog.value={sessionId:id,database,mode:'search',afterSelect:'structure'};return}
 if(action==='schema'||action==='import'||action==='export'){dbDialog.value={sessionId:id,database,mode:action,entity};return}
 if(nativeToolTasks.includes(action as NativeToolTask)){nativeDialog.value={sessionId:id,database,task:action as NativeToolTask,entity:node.kind==='collection'?entity:undefined};return}
 if(action==='programs'||action==='design-program'){openPrograms(id,node);return}
 if(action==='design-table'||action==='design-collection'){openDesignObject(id,node);return}
 if(action==='create-table'||action==='create-collection'){openCreateObject(id,node);return}
 if(action==='rename-table'||action==='rename-collection'||action==='drop-collection'||action==='clear-collection'){
  if(state.tabs.some(tab=>tab.node.database===database&&tab.node.entity===entity&&tab.dirty)){error.value='请先保存或关闭已修改的查询。';return}
  objectDialog.value={sessionId:id,node,mode:action};return
 }
 if(action==='query-rename'){objectDialog.value={sessionId:id,node,mode:'query-rename'};return}
 if(action==='query-copy'||action==='query-delete'||action==='query-export'||action==='query-export-sql'||action==='query-import'){
  const folder=isQueryFolder(node)?node:objectParent(state,session,node)
  if(action==='query-delete'&&!await confirm({title:t('删除已保存的查询？'),message:node.label,danger:true,confirmLabel:t('删除')}))return
  await catalogQueryAction(id,action.slice(6) as 'copy'|'delete'|'export'|'export-sql'|'import',isQueryFolder(node)?undefined:node,undefined,folder)
 }
}
async function objectRenamedQuery(name:string){
 const dialog=objectDialog.value,session=objectDialogSession.value
 if(!dialog||!session)return
 const state=explorers[dialog.sessionId],folder=state?objectParent(state,session,dialog.node):undefined
 objectDialog.value=undefined
 await catalogQueryAction(dialog.sessionId,'rename',dialog.node,name,folder)
}
async function objectChanged(name?:string){
 const dialog=objectDialog.value,session=objectDialogSession.value
 objectDialog.value=undefined
 if(!dialog||!session)return
 const state=explorers[dialog.sessionId],node=dialog.node
 if(!state)return
 const database=node.database||'',entity=node.entity
 // Invalidate opened object/index tabs after collection mutations, without
 // closing unrelated editors or losing unrelated connection state.
 if(dialog.mode!=='create-collection'){
  state.tabs=state.tabs.filter(tab=>tab.node.database!==database||tab.node.entity!==entity)
  if(state.activeObject&&!state.tabs.some(tab=>tab.node.id===state.activeObject))showCatalog(state)
 }
 const root=state.roots.find(n=>n.database===database)
 if(dialog.mode==='rename-table'){
  const parent=objectParent(state,session,node)
  if(parent){state.expanded=[...new Set([...state.expanded,...(root?[root.id]:[]),parent.id])];showCatalog(state,parent);await loadCatalog(dialog.sessionId,parent,true);state.catalogSelection=catalogNodes(state).find(n=>n.entity===name)}
  notice.value='操作已完成';return
 }
 if(root&&dialog.mode==='create-collection'){
  state.expanded=[...new Set([...state.expanded,root.id])]
  if(!state.children[root.id])await loadCatalog(dialog.sessionId,root)
 }
 const parent=Object.values(state.children).flat().find(n=>n.kind==='mongo-category'&&n.database===database&&n.category==='collections')||mongoCategoryNodes(database).find(n=>n.category==='collections')
 if(!parent)return
 state.expanded=[...new Set([...state.expanded,parent.id])]
 showCatalog(state,parent);await loadCatalog(dialog.sessionId,parent,true)
 if(name)state.catalogSelection=state.children[parent.id]?.find(n=>n.entity===name)
 else if(dialog.mode==='clear-collection')state.catalogSelection=state.children[parent.id]?.find(n=>n.entity===entity)
 // Refresh cached index lists, preserving expanded branches and other tabs.
 for(const folder of Object.values(state.children).flat().filter(n=>n.kind==='mongo-category'&&n.database===database&&n.category==='indexes'))if(state.children[folder.id])await loadCatalog(dialog.sessionId,folder,true)
 notice.value='操作已完成'
}
async function dbMenuAction(action:DatabaseMode|'programs'|'create-object'|'close'|'query'|'refresh'|'native'|'sqlite-backup'|'cli'|'sync-structure'|'transfer-data'){
  const menu=dbMenu.value, session=dbMenuSession.value
  closeDbMenu()
  if(!menu||!session||current.value!==session.id)return
  const state=explorers[session.id],database=menu.node?.database||''
  if(!state)return
  if(action==='programs'){openPrograms(session.id,menu.node);return}
  if(action==='create-object'){openCreateObject(session.id,menu.node);return}
  if(action==='sync-structure'||action==='transfer-data'){openMigration(action==='sync-structure'?'schema':'structure-data',session,database);return}
  if(action==='sqlite-backup'){if(databaseCapabilities(session.kind).backup==='file')void task(async()=>{if(await window.dbex.backupSqlite(session.id))notice.value='操作已完成'});return}
  if(action==='cli'){if(database&&['mysql','mariadb','sqlite'].includes(session.kind))cliDialog.value={sessionId:session.id,database};return}
  if(action==='native'){if(database&&databaseCapabilities(session.kind).backup==='native-tools')nativeDialog.value={sessionId:session.id,database};return}
  if(action==='refresh'){if(menu.node)await loadCatalog(session.id,menu.node,true);else await refreshRoots(session.id,true);return}
  if(action==='close'){if(!await mayCloseTabs(session.id,state.tabs.filter(tab=>tab.node.database===database)))return;clearDatabase(state,database);return}
  if(action==='query'){
    if(!database)return
    openQuery(session.id,database)
    return
  }
  if(!databaseCapabilities(session.kind).databaseAdministration&&(action==='create'||action==='drop'))return
  if(action!=='create'&&!database)return
  if(action==='drop'&&(protectedDatabase(session.kind,database)||session.transaction))return
  dbDialog.value={sessionId:session.id,database,mode:action}
}
function openCreateDatabase(id:string){
 const session=sessions.value.find(s=>s.id===id)
 if(!session||!databaseCapabilities(session.kind).databaseAdministration||session.transaction||busy.value||sessionBusy(explorers[id]))return
 current.value=id;dbDialog.value={sessionId:id,database:'',mode:'create'}
}
async function databaseChanged(database:string){
  const dialog=dbDialog.value
  if(!dialog)return
  dbDialog.value=undefined
  const state=explorers[dialog.sessionId]
  if(state)clearDatabase(state,database)
  notice.value=dialog.mode==='drop'?'数据库已删除':'数据库已创建'
  await refreshRoots(dialog.sessionId,true)
}
function databaseObjectSelected(node:ExplorerNode){
  const dialog=dbDialog.value
  if(!dialog)return
  dbDialog.value=undefined
  const state=explorers[dialog.sessionId]
  if(state){if(state.catalog?.database!==node.database)state.catalog=state.roots.find(root=>root.database===node.database);if(dialog.afterSelect==='structure'&&node.readOnly){error.value='只读对象';return}
    openObject(state,node,dialog.afterSelect)}
}
watch(current,()=>{if(dbMenu.value?.sessionId!==current.value)closeDbMenu();const id=activeSession.value?.connectionId;if(id){try{localStorage.setItem('dbex.last-connection',id)}catch{}}})
async function toggleRoot(node: ExplorerNode,fromList=false,id=current.value||'') {
  const state=explorers[id],session=sessions.value.find(item=>item.id===id)
  if(!session||!state||sessionBusy(state))return
  current.value=id
  if(node.kind==='sql-category'&&node.sqlCategory==='backups'&&node.database){nativeDialog.value={sessionId:id,database:node.database};return}
  if(node.kind==='sql-program'){openPrograms(id,node);return}
  if(node.kind==='sql-event'&&isMysqlFamily(session.kind)&&node.database&&node.entity){
   const detail={title:node.label,sql:'',loading:true,error:''};eventDialog.value=detail
   try{const result=await window.dbex.execute(id,{action:'mysql.query',database:node.database,sql:'SHOW CREATE EVENT '+designIdentifier(session.kind,node.database)+'.'+designIdentifier(session.kind,node.entity),limit:1});if(eventDialog.value?.title===detail.title){eventDialog.value.sql=result.rows[0]?.['Create Event']||result.rows[0]?.['Create event']||'';if(!eventDialog.value.sql)eventDialog.value.error='无可见对象'}}catch(e){if(eventDialog.value?.title===detail.title)eventDialog.value.error=messageOf(e)}finally{if(eventDialog.value?.title===detail.title)eventDialog.value.loading=false}
   return
  }
  if(!expandable(node)){
    if(node.kind==='keyspace'){state.selected=node;state.catalogVisible=false;return}
    if(node.kind==='saved-query'&&node.database&&node.queryMode&&session.kind!=='redis')state.catalog=actualQueryFolder(state,node.database,session.kind,node.queryMode)
    openObject(state,node);return
  }
  showCatalog(state,node)
  if(!fromList&&state.expanded.includes(node.id)){state.expanded=state.expanded.filter(value=>value!==node.id);return}
  if(!state.expanded.includes(node.id))state.expanded.push(node.id)
  await loadCatalog(id,node)
}
async function importConnections() {
  await task(async () => { const count = await window.dbex.importConnections(); await refreshConnections(); notice.value = `已导入 ${count} 个连接配置` })
}
async function exportConnections(id?: string) {
  await task(async () => { if (await window.dbex.exportConnections(id)) notice.value = '连接备份已导出（包含加密凭据），其他 EX DB 可直接导入，请妥善保管文件。' })
}
function refreshSessionResources(id:string){if(!busy.value&&!sessionBusy(explorers[id]))void refreshRoots(id,true)}
function persistView() {
  try { localStorage.setItem('dbex.view', JSON.stringify({ theme: theme.value, sidebar: sidebarWidth.value })) } catch { /* UI preferences are optional. */ }
}
function resize(event: PointerEvent) {
  event.preventDefault(); stopResize?.()
  const start = event.clientX
  const width = sidebarWidth
  const initial = width.value
  const direction = document.documentElement.dir === 'rtl' ? -1 : 1
  function move(value: PointerEvent) { width.value = Math.max(170, Math.min(520, initial + direction * (value.clientX - start))) }
  function stop() { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', stop); document.body.classList.remove('resizing'); persistView(); stopResize = undefined }
  stopResize = stop
  document.body.classList.add('resizing')
  window.addEventListener('pointermove', move); window.addEventListener('pointerup', stop, { once: true })
}
function resizeKey(event: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return
  event.preventDefault()
  const width = sidebarWidth
  width.value = Math.max(170, Math.min(520, width.value + (event.key === 'ArrowRight' ? 10 : -10) * (document.documentElement.dir === 'rtl' ? -1 : 1))); persistView()
}
onMounted(() => {
  try {
    const saved = JSON.parse(localStorage.getItem('dbex.view') || '{}')
    if (Number.isFinite(saved.sidebar)) sidebarWidth.value = Math.max(170, Math.min(520, saved.sidebar))
  } catch { /* Ignore invalid preference data. */ }
  document.documentElement.dataset.theme = theme.value
  window.addEventListener('pointerdown',outsideMenu); window.addEventListener('keydown',menuKey); window.addEventListener('keydown',settingsKey); window.addEventListener('resize',closeDbMenu)
  void (async()=>{
    try{
      const restore=preferences.value.startup==='workspace'
      if(restore)pendingWorkspace.value=normalizeWorkspace(JSON.parse(localStorage.getItem(workspaceKey)||'{}'))
      const available=await refreshConnections()
      if(!available)return
      if(preferences.value.startup==='lastConnection'){
        const id=localStorage.getItem('dbex.last-connection');const item=connections.value.find(value=>value.id===id&&!value.locked)
        if(item&&!sessions.value.length)await connectSaved(item)
      }else if(preferences.value.startup==='workspace'){
        const saved=pendingWorkspace.value
        for(const id of saved.ids){
          const item=connections.value.find(value=>value.id===id)
          if(!item)pendingWorkspace.value=forgetWorkspaceConnection(pendingWorkspace.value,id)
          else if(!item.locked)await connectSaved(item)
        }
        const active=sessions.value.find(s=>s.connectionId===saved.active);if(active)current.value=active.id
      }
    }catch{}finally{restoringWorkspace=false;workspaceReady.value=true;persistWorkspace();if(window.dbex.restoreWorkspaceWindows)await window.dbex.restoreWorkspaceWindows(preferences.value.startup==='workspace').catch(()=>{})}
  })()
})
onBeforeUnmount(() => { stopResize?.(); window.removeEventListener('pointerdown',outsideMenu); window.removeEventListener('keydown',menuKey); window.removeEventListener('keydown',settingsKey); window.removeEventListener('resize',closeDbMenu) })
</script>

<template>
  <main class="desktop" :style="{ '--sidebar-width': sidebarWidth + 'px' }">
    <header class="topbar"><div class="brand"><img class="brand-symbol" :src="brandLogo" alt="" draggable="false" aria-hidden="true"/><strong>EX DB</strong><span class="brand-subtitle">DATABASE WORKSPACE</span></div><div class="top-actions"><button class="btn secondary migration-toolbar-button" @click="openMigration('schema')">{{t('结构同步')}}</button><button class="btn secondary migration-toolbar-button" @click="openMigration('structure-data')">{{t('数据传输')}}</button><button class="btn secondary compare-toolbar-button" @click="openDataCompare()">{{t('数据比较')}}</button><button class="icon-button preferences-button" :aria-label="t('偏好设置')" :title="t('偏好设置')" @click="preferencesOpen=true">⚙</button></div></header>
    <div class="workspace"><ConnectionSidebar :connections="connections" :sessions="sessions" :current="current" :busy="busy" @refresh="refreshConnections" @refresh-all="refreshAllConnections" @close-all="closeAllConnections" @create="newConnection" @connect="connectSaved" @activate="current = $event" @disconnect="disconnect" @edit="editConnection" @remove="deleteConnection" @import="importConnections" @export="exportConnections" @appearance="updateAppearance" @resource-menu="(event,id)=>showDbMenu(event,undefined,id)" @create-database="openCreateDatabase" @refresh-resources="refreshSessionResources">
        <template #resources="{session,grouped}">
          <ConnectionResourceTree :session="session" :state="explorers[session.id]" :active="session.id===current" :busy="busy||sessionBusy(explorers[session.id])" :color="sessionColor(session)" :grouped="grouped" @select="node=>toggleRoot(node,false,session.id)" @menu="(event,node)=>showDbMenu(event,node,session.id)" />
        </template>
      </ConnectionSidebar>
      <div class="resize-handle" role="separator" :aria-label="t('调整连接列表宽度')" aria-orientation="vertical" :aria-valuenow="sidebarWidth" :aria-valuemin="170" :aria-valuemax="520" tabindex="0" @pointerdown="resize($event)" @keydown="resizeKey($event)"></div>
      <section class="main-panel"><div v-show="preferences.alwaysShowTabs || sessions.length > 1" class="tabbar"><div v-if="!sessions.length" class="tab active">{{ t('欢迎') }}</div><div v-for="session in sessions" :key="session.id" :class="['session-tab', { active: current === session.id, 'has-color': !!sessionColor(session) }]" :style="colorStyle(sessionColor(session))" :data-color="sessionColor(session) || ''"><button class="tab" :aria-pressed="current===session.id" @click="current = session.id"><DatabaseIcon :kind="session.kind" size="small" />{{ session.name }}</button><button class="tab-close" :title="t('断开 {0}', [session.name])" :disabled="busy" @click="disconnect(session.id)">×</button></div><div class="tab-filler"></div><span v-if="busy" class="tab-trailing">{{ t('正在连接 / 处理…') }}</span></div><div v-if="error" class="inline-message error" role="alert">{{ localize(error) }}<button class="ghost-icon" :aria-label="t('关闭错误')" @click="error = ''">×</button></div><div v-if="notice" class="inline-message notice">{{ localize(notice) }}</div>
        <div v-if="!current" class="welcome-body empty-workspace" aria-hidden="true"></div>
        <div v-else class="data-area"><div class="content-pane"><template v-if="workspaceReady">
  <section v-for="session in sessions" v-show="session.id===current" :key="session.id" class="object-workspace">
    <nav v-if="session.kind!=='redis'" class="object-tabbar" :aria-label="t('对象')">
      <button class="object-list-tab" type="button" :aria-pressed="!!explorers[session.id]?.catalogVisible" :class="{active:explorers[session.id]?.catalogVisible}" :disabled="sessionBusy(explorers[session.id])" @click="activateCatalog(session.id)">{{ t('对象') }}</button>
      <div v-for="item in explorers[session.id]?.tabs||[]" :key="item.node.id" :class="['object-tab',{'active':explorers[session.id]?.activeObject===item.node.id,'has-color':!!sessionColor(session)}]" :style="colorStyle(sessionColor(session))">
        <button class="object-tab-main" type="button" :aria-pressed="explorers[session.id]?.activeObject===item.node.id" :title="objectTabTooltip(item.node,session)" :disabled="sessionBusy(explorers[session.id])" @click="activateObject(session.id,item.node)"><ObjectTreeIcon :node="item.node" class="catalog-object-icon"/><span class="ellipsis">{{ objectTabTitle(item.node) }}<template v-if="item.node.database">@{{ item.node.database }}</template></span><span v-if="item.dirty" class="object-dirty" aria-hidden="true">•</span></button>
        <button class="tab-close" type="button" :title="t('关闭')+' '+objectTabTitle(item.node)" :aria-label="t('关闭')+' '+objectTabTitle(item.node)" :disabled="sessionBusy(explorers[session.id])" @click="closeObject(session.id,item.node.id)">×</button>
      </div>
    </nav>
    <div v-if="explorers[session.id]?.catalogVisible" class="workbench-shell catalog-shell">
      <ObjectList :kind="session.kind" :node="explorers[session.id]?.catalog" :nodes="catalogNodes(explorers[session.id])" :selected-id="explorers[session.id]?.catalogSelection?.id" :inspector-available="!isQueryFolder(explorers[session.id]?.catalog)" :busy="busy||sessionBusy(explorers[session.id])" :can-save-queries="!!session.connectionId" :transaction="session.transaction" @programs="node=>openPrograms(session.id,node)" @create-object="openCreateObject(session.id)" @design-object="node=>openDesignObject(session.id,node)" @select="selectCatalogObject(session.id,$event)" @menu="(event,node)=>showDbMenu(event,node,session.id)" @query-action="(action,node,name)=>catalogQueryAction(session.id,action,node,name)" @open="toggleRoot($event,true,session.id)" @query="openQuery(session.id,explorers[session.id]?.catalog?.database)" @refresh="refreshCatalog(session.id)" />
      <CatalogInspector v-if="!isQueryFolder(explorers[session.id]?.catalog)" :session="session" :node="explorers[session.id]?.catalogSelection" :active="session.id===current" :blocked="catalogInspectorBlocked(session.id)" :revision="explorers[session.id]?.catalogRevision" @busy-change="value=>{if(explorers[session.id])explorers[session.id].catalogBusy=value}" @disconnect="removeSession(session.id)"/>
    </div>
    <DatabaseWorkbench v-if="session.kind!=='clickhouse'" v-show="!explorers[session.id]?.catalogVisible&&!explorers[session.id]?.activeObject" :session="session" :node="session.kind==='redis'?explorers[session.id]?.selected:undefined" :initial-tab="explorers[session.id]?.baseTab" :active="session.id===current&&!explorers[session.id]?.catalogVisible&&!explorers[session.id]?.activeObject" @tab-change="workbenchTabChanged(session.id,$event)" @busy-change="workbenchBusyChanged(session.id,$event)" @update-session="updateSession" @disconnect="removeSession(session.id)" @refresh-tree="refreshRoots(session.id)" />
    <template v-for="item in explorers[session.id]?.tabs||[]" :key="item.node.id">
    <template v-if="item.mounted">
      <SavedQueryEditor v-if="item.node.kind==='saved-query'" :ref="instance=>registerQueryEditor(session.id,item.node.id,instance)" v-show="explorers[session.id]?.activeObject===item.node.id" :session="session" :available-sessions="sessions" :node="item.node" :active="session.id===current&&explorers[session.id]?.activeObject===item.node.id" :table-suggestions="Object.values(explorers[session.id]?.children||{}).flat().filter(n=>(n.kind==='table'||n.kind==='view')&&n.database===item.node.database).map(n=>n.label)" @saved="querySaved(session.id,item.node.id,$event)" @busy-change="workbenchBusyChanged(session.id,$event,item.node.id)" @dirty-change="workbenchDirtyChanged(session.id,$event,item.node.id)" @update-session="updateSession" @execution-busy="(id,value)=>workbenchExternalQueryBusy(session.id,item.node.id,id,value)" @disconnect="removeSession($event)" />
    <ClickHouseWorkbench v-else-if="session.kind==='clickhouse'" v-show="explorers[session.id]?.activeObject===item.node.id" :session="session" :node="item.node" :active="session.id===current&&explorers[session.id]?.activeObject===item.node.id" :initial-tab="item.tab" :requested-tab="item.requestedTab" :tab-request="item.tabRequest" @tab-change="workbenchTabChanged(session.id,$event,item.node.id)" @busy-change="workbenchBusyChanged(session.id,$event,item.node.id)" @dirty-change="workbenchDirtyChanged(session.id,$event,item.node.id)" @update-session="updateSession" @design-object="openDesignObject(session.id,item.node)" @disconnect="removeSession(session.id)" />
    <DatabaseWorkbench v-else v-show="explorers[session.id]?.activeObject===item.node.id"  :session="session" :node="item.node" :initial-tab="item.tab" :requested-tab="item.requestedTab" :tab-request="item.tabRequest" :active="session.id===current&&explorers[session.id]?.activeObject===item.node.id" :table-suggestions="Object.values(explorers[session.id]?.children || {}).flat().filter(n=>(n.kind==='table'||n.kind==='view')&&n.database===item.node.database).map(n=>n.label)" @tab-change="workbenchTabChanged(session.id,$event,item.node.id)" @busy-change="workbenchBusyChanged(session.id,$event,item.node.id)" @dirty-change="workbenchDirtyChanged(session.id,$event,item.node.id)" @update-session="updateSession" @design-object="openDesignObject(session.id,item.node)" @disconnect="removeSession(session.id)" @refresh-tree="refreshRoots(session.id)" />
    </template>
    </template>
  </section>
</template></div></div>
      </section>
    </div>
    <footer class="statusbar"><span class="status-dot"></span>{{ activeSession ? activeSession.displayHost : 'Ready' }}<span class="separator">|</span>{{ activeSession?.name || t('未连接数据库') }}<span v-if="activeSession?.transaction" class="transaction-text">{{ t('事务尚未提交') }}</span><span class="status-right">EX DB · Core Preview</span></footer>
    <Teleport to="body"><div v-if="dbMenu" ref="dbMenuHost" class="connection-context-menu database-context-menu" :style="{left:dbMenu.x+'px',top:dbMenu.y+'px'}" @contextmenu.prevent @pointerdown.stop>
      <div class="context-title"><strong>{{ dbMenu.node?objectTabTitle(dbMenu.node):dbMenuSession?.name }}</strong></div>
      <template v-if="isObjectMenu"><template v-for="item in objectMenuItems" :key="item.action"><div v-if="item.divider" class="context-menu-divider"></div><button type="button" :class="['context-action',{danger:item.danger}]" :disabled="item.disabled||sessionBusy(explorers[dbMenu.sessionId])" @click="runObjectMenu(item.action)">{{t(item.label)}}</button></template></template>
      <template v-else>
      <button v-if="dbMenu.node" class="context-action" @click="dbMenuAction('close')">{{ t('关闭数据库') }}</button>
      <button v-if="dbMenuSession && databaseCapabilities(dbMenuSession.kind).databaseAdministration" class="context-action" :disabled="dbMenuSession?.transaction" @click="dbMenuAction('create')">{{ t('新建数据库') }}…</button>
      <button v-if="dbMenu.node&&dbMenuSession&&canCreateObject(dbMenuSession.kind,dbMenu.node)" class="context-action" :disabled="dbMenuSession.transaction" @click="dbMenuAction('create-object')">{{t(dbMenuSession.kind==='mongodb'?'新建集合':'新建表')}}</button>
      <button v-if="dbMenu.node&&dbMenuSession&&programKinds(dbMenuSession.kind).length" class="context-action" :disabled="dbMenuSession.transaction" @click="dbMenuAction('programs')">{{t('视图与程序对象')}}…</button>
      <button v-if="dbMenu.node && dbMenuSession && databaseCapabilities(dbMenuSession.kind).databaseAdministration" class="context-action danger" :disabled="protectedDatabase(dbMenuSession?.kind || 'mongodb',dbMenu.node.database || '') || dbMenuSession?.transaction" @click="dbMenuAction('drop')">{{ t('删除数据库') }}…</button>
      <template v-if="dbMenu.node"><div class="context-menu-divider"></div><button class="context-action" @click="dbMenuAction('query')">{{ t('新建查询') }}</button><button class="context-action" @click="dbMenuAction('search')">{{ t('查找数据库对象') }}…</button><div class="context-menu-divider"></div><button v-if="dbMenuSession && databaseCapabilities(dbMenuSession.kind).backup==='file'" class="context-action" :disabled="dbMenuSession.transaction" @click="dbMenuAction('sqlite-backup')">{{ t('备份数据库') }}…</button><button v-if="dbMenuSession&&['mysql','mariadb','sqlite'].includes(dbMenuSession.kind)" class="context-action" @click="dbMenuAction('cli')">{{t('原生数据库 CLI')}}…</button><button v-if="dbMenuSession && databaseCapabilities(dbMenuSession.kind).backup==='native-tools'" class="context-action" @click="dbMenuAction('native')">{{ t('外部工具') }}…</button><button v-if="dbMenuSession?.connectionId&&dbMenuSession.kind!=='redis'&&migrationSupported(dbMenuSession.kind)" class="context-action" @click="dbMenuAction('sync-structure')">{{t('结构同步')}}…</button><button v-if="dbMenuSession?.connectionId&&migrationSupported(dbMenuSession.kind)" class="context-action" @click="dbMenuAction('transfer-data')">{{t('数据传输')}}…</button><button v-if="dbMenuSession?.kind!=='clickhouse'" class="context-action" @click="dbMenuAction('schema')">{{ t('导出结构脚本') }}…</button><button v-if="dbMenuSession?.kind!=='clickhouse'" class="context-action" @click="dbMenuAction('import')">{{ t('导入数据') }}…</button><button v-if="dbMenuSession?.kind!=='clickhouse'" class="context-action" @click="dbMenuAction('export')">{{ t('导出数据') }}…</button></template>
      <div class="context-menu-divider"></div><button class="context-action" @click="dbMenuAction('refresh')">{{ t('刷新') }}</button>
      </template>
    </div></Teleport>
    <DataCompareDialog v-if="compareDialog" :connections="connections" :source-id="compareDialog.sourceId" :database="compareDialog.database" :entity="compareDialog.entity" @close="compareDialog=undefined"/>
    <MigrationDialog v-if="migrationDialog" :connections="connections" :initial-mode="migrationDialog.mode" :source-id="migrationDialog.sourceId" :database="migrationDialog.database" :initial-objects="migrationDialog.objects" @close="migrationDialog=undefined"/>
    <NativeCliDialog v-if="cliDialog&&cliSession" :session="cliSession" :database="cliDialog.database" @close="cliDialog=undefined" @session="updateSession"/>
    <NativeToolDialog v-if="nativeDialog&&nativeSession" :session="nativeSession" :database="nativeDialog.database" :initial-task="nativeDialog.task" :initial-entity="nativeDialog.entity" @close="nativeDialog=undefined" @session="updateSession" @disconnect="removeSession(nativeSession.id);nativeDialog=undefined" />
    <DatabaseActionsDialog v-if="dbDialog && dbDialogSession" :session="dbDialogSession" :database="dbDialog.database" :mode="dbDialog.mode" :initial-entity="dbDialog.entity" :existing="explorers[dbDialog.sessionId]?.roots.map(item=>item.database || item.label) || []" @close="dbDialog=undefined" @changed="databaseChanged" @select="databaseObjectSelected" @session="updateSession" />
    <Teleport to="body"><div v-if="eventDialog" class="modal-backdrop" @keydown.esc.stop="eventDialog=undefined"><section class="dialog" role="dialog" :aria-label="t('事件定义')" style="width:min(900px,90vw)"><header class="dialog-header"><h2>{{t('事件定义')}} · {{eventDialog.title}}</h2><button class="icon-button" @click="eventDialog=undefined">×</button></header><div class="dialog-body"><p v-if="eventDialog.loading">{{t('正在加载资源…')}}</p><p v-else-if="eventDialog.error" class="inline-message error">{{localize(eventDialog.error)}}</p><pre v-else style="white-space:pre-wrap;overflow:auto;max-height:60vh;user-select:text">{{eventDialog.sql}}</pre></div><footer class="dialog-footer"><button class="btn secondary" :disabled="!eventDialog.sql" @click="copyEventDefinition">{{t('复制')}}</button><button class="btn secondary" @click="eventDialog=undefined">{{t('关闭')}}</button></footer></section></div></Teleport>
    <ProgramDesignerDialog v-if="programDialog&&programDialogSession" :session="programDialogSession" :database="programDialog.database" :kind="programDialog.kind" :entity="programDialog.entity" @close="programDialog=undefined" @session="updateSession" @created="programChanged"/>
    <CollectionDesignerDialog v-if="tableDialog&&tableDialogSession?.kind==='mongodb'" :session="tableDialogSession" :database="tableDialog.database" :entity="tableDialog.entity" @close="tableDialog=undefined" @session="updateSession" @created="tableCreated"/>
    <TableAlterDialog v-else-if="tableDialog&&tableDialogSession&&tableDialog.entity" :session="tableDialogSession" :database="tableDialog.database" :entity="tableDialog.entity" @close="tableDialog=undefined" @session="updateSession" @created="tableCreated"/>
    <TableDesignerDialog v-else-if="tableDialog&&tableDialogSession" :session="tableDialogSession" :database="tableDialog.database" @close="tableDialog=undefined" @session="updateSession" @created="tableCreated"/>
    <ObjectActionDialog v-if="objectDialog&&objectDialogSession" :session="objectDialogSession" :node="objectDialog.node" :mode="objectDialog.mode" @close="objectDialog=undefined" @session="updateSession" @changed="objectChanged" @rename-query="objectRenamedQuery"/>
    <PreferencesDialog v-if="preferencesOpen" v-show="!dialogOpen" :connection-busy="busy" @create-connection="newConnection" @new-window="newWorkspaceWindow" @close="preferencesOpen=false" />
    <ConnectionDialog v-if="dialogOpen" :draft="connectionDraft" @close="dialogOpen = false" @saved="refreshConnections" @connected="startSession" />
    <ConfirmDialog v-if="confirmation" v-bind="confirmation" @confirm="answer(true)" @cancel="answer(false)" />
  </main>
</template>
