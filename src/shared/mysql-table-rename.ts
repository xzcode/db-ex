import {validateDatabaseName} from './database-admin'
import {designIdentifier} from './table-designer'
export function mysqlTableRenameSql(kind:'mysql'|'mariadb',database:string,entity:string,newName:string){
 const db=designIdentifier(kind,validateDatabaseName(kind,database))
 if(typeof newName!=='string'||newName===entity||/[./]/.test(newName))throw Error('TABLE_DESIGN: 表名称无效')
 return 'RENAME TABLE '+db+'.'+designIdentifier(kind,entity)+' TO '+db+'.'+designIdentifier(kind,newName)
}
