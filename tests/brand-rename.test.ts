import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {legacyProfilePath} from '../src/main/storage/profile-path'
test('EX DB branding keeps legacy app and profile identity',()=>{
 const pkg=JSON.parse(readFileSync('package.json','utf8'))
 const lock=JSON.parse(readFileSync('package-lock.json','utf8'))
 assert.equal(pkg.name,'ex-db');assert.equal(pkg.productName,'EX DB');assert.equal(pkg.build.productName,'EX DB')
 assert.equal(lock.name,'ex-db');assert.equal(lock.packages[''].name,'ex-db')
 assert.equal(pkg.build.appId,'dev.dbex.desktop')
 assert.equal(pkg.build.deb.packageName,'db-ex')
 assert.equal(pkg.build.linux.executableName,'ex-db')
 assert.equal(pkg.build.artifactName,'EX-DB-\${version}-\${os}-\${arch}.\${ext}')
 assert.equal(legacyProfilePath('/profiles',false),join('/profiles','db-ex'))
 assert.equal(legacyProfilePath('/profiles',true),undefined)
 assert.equal(pkg.homepage,'https://github.com/xzcode/ex-db')
})
