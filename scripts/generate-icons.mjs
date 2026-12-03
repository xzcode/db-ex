// EX Brand V2.4: reproduce the approved packaging inputs without redrawing.
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
const paths = {
  "icon.png": {
    "name": "1024.png",
    "sha256": "60027efc1efc06268222075637be267a7828ebe200d1e349a2b46054b7c6ec8e"
  },
  "icon-brand.png": {
    "name": "64.png",
    "sha256": "e1cf3ee480c8e657638630501515137b2242d97fe8427af2756027b8de89b6c8"
  },
  "icon.ico": {
    "name": "icon.ico",
    "sha256": "056faadc1ca438e79ab42bcaf3e224dfc3f3e549f98cee21c40a8c75e973c233"
  },
  "icon.icns": {
    "name": "mac.icns",
    "sha256": "7bf632e384b68d8da98ecb80842e17b432341cf111530e81fd234f0531aa7586"
  },
  "icon-mac.png": {
    "name": "mac.png",
    "sha256": "80d1199ca51f0e1a87730e5f2175af53905b1251b6ba655de1c730eb795b3728"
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
console.log('Verified EX Brand V2.4 EX DB application icons and generated native macOS composition')
