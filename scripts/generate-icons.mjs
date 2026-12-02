// EX Brand V1.0: reproduce the approved packaging inputs without redrawing.
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
const paths = {
  "icon.png": {
    "name": "1024.png",
    "sha256": "d034de48a61fdc6a15fa56f3091ca8647891e326ded675ff49360c6a6710c7b0"
  },
  "icon-brand.png": {
    "name": "64.png",
    "sha256": "6929fcd23e412ba56930c6981c8975cdae6ac7d24637dd1038ba1ee7226980f1"
  },
  "icon.ico": {
    "name": "icon.ico",
    "sha256": "e886bf9504ac596fdae84fb1b83c822b6677a2a7b4a4bf048345ca3536cbfd29"
  },
  "icon.icns": {
    "name": "mac.icns",
    "sha256": "ffc432f5ed5978cdb886f3b53138ba248ee3c08b3b16cc822f52ebfa607db4a1"
  },
  "icon-mac.png": {
    "name": "mac.png",
    "sha256": "152103acf4c22daa6970807a396cf261dd3a4b826da6c56a8340682ade88bac6"
  }
}
await mkdir('build',{recursive:true})
for(const [name,{name:source,sha256}] of Object.entries(paths)){
 const data=await readFile('assets/ex-brand/exports/'+source)
 if(createHash('sha256').update(data).digest('hex')!==sha256)throw Error('EX_BRAND_ICON_MISMATCH: '+source)
 await writeFile('build/'+name,data)
}
// Icon Composer uses the full-canvas locked artwork, without the legacy
// macOS safe-area inset. macOS supplies the single outer enclosure.
const iconPackage='build/DBEX.icon'
await mkdir(iconPackage+'/Assets',{recursive:true})
await writeFile(iconPackage+'/Assets/DBEX.png',await readFile('build/icon.png'))
const composition={
 fill:{solid:'srgb:0.07843,0.14510,0.21961,1.00000'},
 groups:[{layers:[{'image-name':'DBEX.png',name:'EX DB'}],shadow:{kind:'none',opacity:0},translucency:{enabled:false,value:0},specular:false}],
 'supported-platforms':{squares:'shared'}
}
await writeFile(iconPackage+'/icon.json',JSON.stringify(composition,null,2)+'\n')
console.log('Verified EX Brand V1.0 EX DB application icons and generated native macOS composition')
