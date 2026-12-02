import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {createHash} from 'node:crypto'
const expected: Record<string,string> = {
  "icon.png": "d034de48a61fdc6a15fa56f3091ca8647891e326ded675ff49360c6a6710c7b0",
  "icon-brand.png": "6929fcd23e412ba56930c6981c8975cdae6ac7d24637dd1038ba1ee7226980f1",
  "icon.ico": "e886bf9504ac596fdae84fb1b83c822b6677a2a7b4a4bf048345ca3536cbfd29",
  "icon.icns": "ffc432f5ed5978cdb886f3b53138ba248ee3c08b3b16cc822f52ebfa607db4a1",
  "icon-mac.png": "152103acf4c22daa6970807a396cf261dd3a4b826da6c56a8340682ade88bac6"
}
const sha=(b:Buffer)=>createHash('sha256').update(b).digest('hex')
test('native application icons match the pinned EX Brand exports',()=>{
 const result=spawnSync(process.execPath,['scripts/generate-icons.mjs'],{encoding:'utf8'})
 assert.equal(result.status,0,result.stderr||result.stdout)
 for(const [name,hash] of Object.entries(expected))assert.equal(sha(readFileSync('build/'+name)),hash,name)
 for(const [name,size] of [['icon.png',1024],['icon-mac.png',1024],['icon-brand.png',64]] as const){
  const b=readFileSync('build/'+name);assert.equal(b.subarray(0,8).toString('hex'),'89504e470d0a1a0a');assert.equal(b.readUInt32BE(16),size);assert.equal(b.readUInt32BE(20),size);assert.equal(b[25],6)
 }
 const ico=readFileSync('build/icon.ico');assert.equal(ico.readUInt16LE(2),1);assert.equal(ico.readUInt16LE(4),7)
 const icns=readFileSync('build/icon.icns');assert.equal(icns.toString('ascii',0,4),'icns');assert.equal(icns.readUInt32BE(4),icns.length)
 let found=false;for(let at=8;at+8<=icns.length;){const len=icns.readUInt32BE(at+4);assert(len>=8&&at+len<=icns.length);if(icns.toString('ascii',at,at+4)==='ic10'){assert.deepEqual(icns.subarray(at+8,at+len),readFileSync('build/icon-mac.png'));found=true}at+=len}
 assert(found)
})

test('macOS composition uses approved full-canvas artwork rather than inset legacy PNG',()=>{
 const composition=JSON.parse(readFileSync('build/DBEX.icon/icon.json','utf8'))
 assert.deepEqual(readFileSync('build/DBEX.icon/Assets/DBEX.png'),readFileSync('build/icon.png'))
 assert.equal(composition.groups[0].layers[0]['image-name'],'DBEX.png')
 assert.equal(composition['supported-platforms'].squares,'shared')
 assert.equal(composition.groups[0].translucency.enabled,false)
 const pkg=JSON.parse(readFileSync('package.json','utf8'))
 assert.equal(pkg.build.mac.icon,'build/DBEX.icon')
 assert.equal(pkg.build.dmg.icon,'build/icon.icns')
})
