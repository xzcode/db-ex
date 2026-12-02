import type {ExplorerNode} from './types'
import type {ProgramKind} from './program-design'
export const mysqlCategories=[
 {key:'tables',label:'表'}, {key:'views',label:'视图',program:'view'},
 {key:'functions',label:'函数',program:'function'}, {key:'procedures',label:'存储过程',program:'procedure'},
 {key:'triggers',label:'触发器',program:'trigger'}, {key:'events',label:'事件'}, {key:'backups',label:'备份'}
] as const
export type MysqlCategory=typeof mysqlCategories[number]['key']
export const mysqlCategory=(key:unknown)=>mysqlCategories.find(x=>x.key===key)
export function mysqlProgramKind(key:unknown):ProgramKind|undefined{const category=mysqlCategory(key);return category&&'program' in category?category.program:undefined}
export function mysqlCategoryNodes(database:string):ExplorerNode[]{return mysqlCategories.map(x=>({id:JSON.stringify(['sql-category',database,x.key]),kind:'sql-category',sqlCategory:x.key,database,label:x.label}))}
export function mysqlPhysicalCategory(node:ExplorerNode):MysqlCategory|undefined{return node.kind==='table'?'tables':node.kind==='view'?'views':node.sqlCategory}
