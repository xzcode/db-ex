import test from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {compileDesignExpression} from '../src/shared/design-expression'
import {createDesignStatements,compileDesignChanges,type ExtendedTableDraft,type TableDesignSnapshot} from '../src/shared/object-design'
import {newTableColumn,designColumnSql} from '../src/shared/table-designer'
import {mysqlNativeColumnDraft} from '../src/shared/mysql-column-design'
import {clickHouseType,clickHouseCodec,clickHouseColumnDraft} from '../src/shared/clickhouse-design'

test('advanced expressions reject statement and function escapes while preserving scalar meaning',()=>{
 for(const s of ['x); DROP TABLE y;--','SLEEP(1)','LOAD_FILE(\'/etc/passwd\')','(SELECT x FROM y)','1 /* */ + 2','@@version','x UNION SELECT 1',"'a\\' OR 1=1",'NOW() INTO OUTFILE \'x\''])assert.throws(()=>compileDesignExpression('mysql',s))
 const db=new DatabaseSync(':memory:')
 try{
  const sql=compileDesignExpression('sqlite',"CASE WHEN quantity BETWEEN 1 AND 5 THEN price * quantity ELSE 0 END")
  assert.equal(db.prepare('SELECT '+sql+' AS value FROM (SELECT 3 AS quantity, 2.5 AS price)').get()!.value,7.5)
  assert.equal(db.prepare('SELECT '+compileDesignExpression('sqlite',"COALESCE(NULL, 'O''Brien')")+' AS value').get()!.value,"O'Brien")
 }finally{db.close()}
})

test('SQLite native generated fields, expression defaults and expression CHECK enforce actual records',()=>{
 const db=new DatabaseSync(':memory:')
 const definition:ExtendedTableDraft={name:'orders',columns:[{...newTableColumn('sqlite','id',true)},{...newTableColumn('sqlite','price'),type:'REAL',nullable:false,defaultMode:'literal',defaultValue:'2.5'},{...newTableColumn('sqlite','quantity'),defaultMode:'literal',defaultValue:'2'},{...newTableColumn('sqlite','total'),type:'REAL',generatedMode:'stored',generatedExpression:'price * quantity'},{...newTableColumn('sqlite','code'),type:'TEXT',defaultMode:'expression',defaultValue:"UPPER('new')"}],checks:[{name:'valid',column:'',operator:'>=',valueType:'number',value:'',expression:'price >= 0 AND quantity BETWEEN 1 AND 100'}]}
 try{
  db.exec(createDesignStatements('sqlite','main',definition)[0]!)
  db.exec('INSERT INTO orders(id) VALUES(1)')
  assert.deepEqual({...db.prepare('SELECT total,code FROM orders').get()},{total:5,code:'NEW'})
  assert.throws(()=>db.exec('INSERT INTO orders(price,quantity) VALUES(-1,2)'),/CHECK/)
  assert.throws(()=>db.exec('INSERT INTO orders(total) VALUES(99)'),/generated/)
 }finally{db.close()}
})

test('MySQL native advanced fields retain every recognized attribute and refuse lossy rewrites',()=>{
 const d=mysqlNativeColumnDraft('mysql','created',"`created` timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6) ON UPDATE CURRENT_TIMESTAMP(6) COMMENT 'clock'",false)!
 assert.equal(d.onUpdate,'current-timestamp');assert.equal(d.parameters,'6');assert.match(designColumnSql('mysql',d),/DEFAULT CURRENT_TIMESTAMP\(6\) ON UPDATE CURRENT_TIMESTAMP\(6\)/)
 const e=mysqlNativeColumnDraft('mariadb','state',"`state` enum('new','O''Brien') CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'new'",false)!
 assert.deepEqual(e.enumValues,['new',"O'Brien"]);assert.equal(e.collation,'utf8mb4_unicode_ci');assert.match(designColumnSql('mariadb',e),/ENUM\('new', 'O''Brien'\)/)
 const g=mysqlNativeColumnDraft('mysql','total','`total` decimal(18,2) GENERATED ALWAYS AS ((`price` * `quantity`)) STORED',false)!
 assert.equal(g.generatedMode,'stored');assert.match(designColumnSql('mysql',g),/GENERATED ALWAYS AS/)
 const mg=mysqlNativeColumnDraft('mariadb','total','`total` decimal(18,2) GENERATED ALWAYS AS (`price` * `quantity`) STORED',false)!
 assert.doesNotMatch(designColumnSql('mariadb',mg),/ NULL/);assert.throws(()=>designColumnSql('mariadb',{...mg,nullable:false}),/CHECK/)
 const md=mysqlNativeColumnDraft('mariadb','code',"`code` varchar(64) NOT NULL DEFAULT ucase('new')",false)!
 assert.equal(md.defaultMode,'expression');assert.match(designColumnSql('mariadb',md),/UCASE\('new'\)/)
 const nativeDefault=mysqlNativeColumnDraft('mysql','code',"`code` varchar(64) NOT NULL DEFAULT (upper(_utf8mb4'new'))",false)!
 assert.equal(nativeDefault.defaultMode,'expression');assert.match(designColumnSql('mysql',nativeDefault),/UPPER\(_utf8mb4'new'\)/)
 assert.equal(compileDesignExpression('mysql',"UPPER(_utf8mb4'O''Brien')"),"UPPER(_utf8mb4'O''Brien')")
 for(const input of ["_latin1'é'","_utf8mb3'😀'","_utf8mb4'x' SELECT 1","_utf8mb4'x'; DROP TABLE x"])assert.throws(()=>compileDesignExpression('mysql',input))
 assert.throws(()=>compileDesignExpression('sqlite',"_utf8mb4'x'"))
 assert.equal(mysqlNativeColumnDraft('mysql','secret','`secret` varchar(10) INVISIBLE',false),undefined)
 assert.equal(mysqlNativeColumnDraft('mysql','n','`n` int unsigned zerofill',false),undefined)
})

test('ClickHouse compound types, codecs, engine arguments and table settings compile without opaque SQL',()=>{
 assert.equal(clickHouseType('Map(String, Array(UInt64))'),'Map(String, Array(UInt64))')
 assert.throws(()=>clickHouseType('Array(String)) SETTINGS readonly=0'))
 assert.throws(()=>clickHouseCodec('ZSTD(3), HTTP'))
 const d:ExtendedTableDraft={name:'events',engine:'ReplacingMergeTree',columns:[newTableColumn('clickhouse','id',true),{...newTableColumn('clickhouse','version'),nullable:false},{...newTableColumn('clickhouse','created'),type:'DateTime',nullable:false,defaultMode:'expression',defaultValue:'now()'},{...newTableColumn('clickhouse','tags'),type:'Array',parameters:'String',nullable:false,codec:'ZSTD(3)'}],clickhouse:{versionColumn:'version',orderExpression:'tuple(id)',partitionExpression:'toYYYYMM(created)',ttlExpression:'created + INTERVAL 30 DAY',settings:{index_granularity:'4096'}},comment:'events'}
 const sql=createDesignStatements('clickhouse','app',d)[0]!
 assert.match(sql,/ENGINE=ReplacingMergeTree\("version"\)/);assert.match(sql,/Array\(String\) CODEC\(ZSTD\(3\)\)/);assert.match(sql,/SETTINGS index_granularity = 4096 COMMENT 'events'$/)
 const c=clickHouseColumnDraft({name:'status',type:'LowCardinality(Nullable(String))',key:false,defaultKind:'DEFAULT',expression:"'new'",codec:'CODEC(ZSTD(3))',comment:''})!
 assert.equal(c.nullable,true);assert.match(designColumnSql('clickhouse',c),/LowCardinality\(Nullable\(String\)\)/)
 const snapshot:TableDesignSnapshot={kind:'clickhouse',database:'app',entity:'events',engine:'ReplacingMergeTree',definition:sql,columns:[{name:'tags',type:'Array(String)',nullable:false,key:false,extra:'DEFAULT'}],indexes:[],constraints:[],options:{},revision:'a'.repeat(64),writable:true}
 assert.match(compileDesignChanges(snapshot,[{kind:'clickhouse-options',ttlExpression:'created + INTERVAL 60 DAY',settings:{merge_with_ttl_timeout:'3600'}}])[0]!,/MODIFY TTL/)
 assert.throws(()=>compileDesignChanges(snapshot,[{kind:'clickhouse-options',settings:{readonly:'0'}}]))
 assert.throws(()=>compileDesignChanges(snapshot,[{kind:'materialize-column',name:'tags'},{kind:'drop-column',name:'tags'}]))
})
