import {test} from 'node:test'
import assert from 'node:assert/strict'
import {collectionChanges,collectionAlterCommand} from '../src/shared/collection-design'
import {mysqlTableRenameSql} from '../src/shared/mysql-table-rename'
import {mysqlCategoryNodes} from '../src/shared/mysql-catalog'
import {objectMenu} from '../src/shared/object-menu'
import {confirmationHtml,confirmationPreview} from '../src/shared/confirmation-html'
import {confirmationCancelledCode,displayOperationError} from '../src/shared/confirmation-cancel'
test('unchanged collection produces no command; validator whitespace does not count',()=>{
 const settings={validator:'{}',validationLevel:'strict',validationAction:'error'} as const
 assert.deepEqual(collectionChanges(settings,{...settings,validator:'{  }'}),{})
 assert.equal(collectionAlterCommand('app','users',settings,settings),'')
 assert.deepEqual(collectionChanges(settings,{...settings,validationAction:'warn'}),{validationAction:'warn'})
 const cmd=collectionAlterCommand('app','users',settings,{...settings,validationAction:'warn'})
 assert.match(cmd,/"validationAction": "warn"/)
 assert.doesNotMatch(cmd,/"validator"|"validationLevel"/)
})
test('table rename guards system database and unsafe new names, quotes identifiers',()=>{
 const q=String.fromCharCode(96)
 assert.equal(mysqlTableRenameSql('mysql','app','a','b'),'RENAME TABLE '+q+'app'+q+'.'+q+'a'+q+' TO '+q+'app'+q+'.'+q+'b'+q)
 assert.throws(()=>mysqlTableRenameSql('mysql','mysql','a','b'))
 for(const name of ['a','a.b','a/b','', 'a\nb'])assert.throws(()=>mysqlTableRenameSql('mysql','app','a',name))
 const node={kind:'table' as const,id:'t',label:'a',database:'app',entity:'a'}
 assert.ok(objectMenu('mysql',node,true).some(x=>x.action==='rename-table'))
 assert.ok(!objectMenu('mysql',{...node,readOnly:true},true).some(x=>x.action==='rename-table'))
 assert.equal(mysqlCategoryNodes('app').length,7)
})
test('confirmation preserves long preview, escapes markup and distinguishes user cancellation',()=>{
 const labels={title:'confirm',cancel:'cancel',accept:'ok',preview:'preview',copy:'copy',expand:'expand',truncated:'shortened'}
 const detail='db\n\n'+('SELECT 1;\n').repeat(400)+'<script>alert(1)</script>'
 const html=confirmationHtml('gray','Confirm',detail,labels)
 assert.ok(html.includes('401 lines'))
 assert.ok(html.includes('&lt;script&gt;'))
 assert.ok(!html.includes('<script>'))
 assert.ok(confirmationPreview(detail).preview.endsWith('</script>'))
 assert.equal(displayOperationError(new Error(confirmationCancelledCode)),'')
 assert.equal(displayOperationError(new Error("Error invoking remote method 'sessions:execute': Error: "+confirmationCancelledCode)),'')
 assert.equal(displayOperationError(new Error('CANCELLED: 连接已中断')),'CANCELLED: 连接已中断')
})
