import test from 'node:test'
import assert from 'node:assert/strict'
import {createTableSql,newTableColumn,type TableDraft} from '../src/shared/table-designer'
import {databaseEncodingClause,canCreateObject,type DatabaseCreationOptions} from '../src/shared/database-admin'
import {adapterAllowsAction,adapterOperationWrites} from '../src/main/connections/adapters'
const metadata:DatabaseCreationOptions={
 charsets:[{name:'utf8mb4',defaultCollation:'utf8mb4_general_ci'},{name:'latin1',defaultCollation:'latin1_swedish_ci'}],
 collations:[{name:'utf8mb4_bin',charset:'utf8mb4'},{name:'latin1_swedish_ci',charset:'latin1'}],
 defaultCharset:'utf8mb4',defaultCollation:'utf8mb4_general_ci',engines:['InnoDB','MyISAM']
}
test('database encoding options are explicit and validated against the actual server',()=>{
 assert.equal(databaseEncodingClause(undefined,metadata),'')
 assert.equal(databaseEncodingClause({charset:'utf8mb4',collation:'utf8mb4_bin'},metadata),' DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin')
 assert.throws(()=>databaseEncodingClause({charset:'utf8mb4',collation:'latin1_swedish_ci'},metadata),/INVALID_DATABASE/)
 assert.throws(()=>databaseEncodingClause({charset:'utf8mb4; DROP TABLE a'}),/INVALID_DATABASE/)
 assert.throws(()=>databaseEncodingClause({collation:'utf8mb4_bin'}),/INVALID_DATABASE/)
 assert.throws(()=>databaseEncodingClause({charset:'missing'},metadata),/INVALID_DATABASE/)
})
test('MySQL/MariaDB structured DDL preserves composite key, default and quoting',()=>{
 const definition:TableDraft={name:'new_table',engine:'InnoDB',encoding:{charset:'utf8mb4',collation:'utf8mb4_bin'},columns:[
  newTableColumn('mysql','id',true),
  {...newTableColumn('mysql','region'),type:'VARCHAR',parameters:'32',nullable:false,key:true,defaultMode:'literal',defaultValue:"O'Reilly"},
  {...newTableColumn('mysql','amount'),type:'DECIMAL',parameters:'30,8',defaultMode:'literal',defaultValue:'12345678901234567890.12345678'}
 ]}
 const sql=createTableSql('mysql','app',definition,metadata)
 assert.match(sql,/PRIMARY KEY \(\x60id\x60, \x60region\x60\)/)
 assert.match(sql,/DEFAULT 'O''Reilly'/)
 assert.match(sql,/DECIMAL\(30,8\) NULL DEFAULT 12345678901234567890\.12345678/)
 assert.match(sql,/ENGINE=InnoDB DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_bin/)
 assert.equal(createTableSql('mariadb','app',definition,metadata),sql)
 assert.throws(()=>createTableSql('mysql','mysql',definition),/PROTECTED_DATABASE/)
 assert.throws(()=>createTableSql('mysql','app',{...definition,engine:'FEDERATED'}),/TABLE_DESIGN/)
 assert.throws(()=>createTableSql('mysql','app',{...definition,columns:[{...definition.columns[0]!,name:'id'},{...definition.columns[1]!,name:'ID'}]}),/字段名称重复/)
 assert.throws(()=>createTableSql('mysql','app',{...definition,columns:[{...definition.columns[0]!,type:'BIGINT); DROP TABLE x'}]}),/TABLE_DESIGN/)
 assert.throws(()=>createTableSql('mysql','app',{...definition,columns:[{...definition.columns[0]!,autoIncrement:false,defaultMode:'literal',defaultValue:'1; DROP TABLE x'}]}),/TABLE_DESIGN/)
})
test('SQLite and ClickHouse use native DDL, key semantics and write policies',()=>{
 const sqlite={name:'items',columns:[newTableColumn('sqlite','id',true),{...newTableColumn('sqlite','value'),type:'TEXT',defaultMode:'literal' as const,defaultValue:'example'}]}
 assert.match(createTableSql('sqlite','main',sqlite),/"id" INTEGER PRIMARY KEY AUTOINCREMENT/)
 assert.throws(()=>createTableSql('sqlite','other',sqlite),/TABLE_DESIGN/)
 assert.throws(()=>createTableSql('sqlite','main',{...sqlite,name:'sqlite_fake'}),/TABLE_DESIGN/)
 const clickhouse={name:'items',engine:'MergeTree',columns:[newTableColumn('clickhouse','id',true),{...newTableColumn('clickhouse','value'),type:'String'}]}
 assert.match(createTableSql('clickhouse','default',clickhouse),/"value" Nullable\(String\)/)
 assert.match(createTableSql('clickhouse','default',clickhouse),/ENGINE=MergeTree ORDER BY \("id"\)/)
 assert.throws(()=>createTableSql('clickhouse','system',clickhouse),/TABLE_DESIGN/)
 assert(adapterAllowsAction('mysql','mysql.databaseOptions'))
 assert(!adapterAllowsAction('sqlite','mysql.databaseOptions'))
 assert(!adapterOperationWrites('mysql',{action:'mysql.databaseOptions'},false))
 assert(adapterOperationWrites('sqlite',{action:'mysql.createTable',database:'main',definition:sqlite},false))
 assert(adapterOperationWrites('clickhouse',{action:'clickhouse.createTable',database:'default',definition:clickhouse},false))
 assert(canCreateObject('mongodb',{id:'db',label:'app',kind:'database',database:'app'}))
 assert(!canCreateObject('mongodb',{id:'db',label:'admin',kind:'database',database:'admin'}))
})
