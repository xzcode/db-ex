export interface CollectionSettings {validator:string;validationLevel:'off'|'strict'|'moderate';validationAction:'error'|'warn';capped?:boolean;size?:number;max?:number;locale?:string}
export interface CollectionDesignSnapshot{database:string;entity:string;revision:string;identity:string;settings:CollectionSettings;options:string;indexes:string[];writable:boolean}
export const newCollectionSettings=():CollectionSettings=>({validator:'{}',validationLevel:'strict',validationAction:'error'})
export const collectionDesignError=(message='集合设计参数无效')=>Error('OBJECT_DESIGN: '+message)
export function normalizeCollectionSettings(input:unknown,creating:boolean):CollectionSettings{
 if(!input||typeof input!=='object'||Array.isArray(input))throw collectionDesignError()
 const v=input as CollectionSettings
 if(Object.keys(v).some(k=>!['validator','validationLevel','validationAction','capped','size','max','locale'].includes(k))||typeof v.validator!=='string'||v.validator.length>256*1024||!['off','strict','moderate'].includes(v.validationLevel)||!['error','warn'].includes(v.validationAction))throw collectionDesignError()
 let validator:unknown
 try{validator=JSON.parse(v.validator)}catch{throw collectionDesignError('验证规则必须是 JSON 对象')}
 if(!validator||typeof validator!=='object'||Array.isArray(validator))throw collectionDesignError('验证规则必须是 JSON 对象')
 if(!creating&&(v.capped!==undefined||v.size!==undefined||v.max!==undefined||v.locale!==undefined))throw collectionDesignError('集合类型和默认排序规则只能在创建时设置')
 if(v.capped!==undefined&&typeof v.capped!=='boolean'||v.capped&&(!Number.isSafeInteger(v.size)||v.size!<4096||v.size!>Number.MAX_SAFE_INTEGER)||!v.capped&&(v.size!==undefined||v.max!==undefined)||v.max!==undefined&&(!Number.isSafeInteger(v.max)||v.max<1)||v.locale!==undefined&&(typeof v.locale!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(v.locale)))throw collectionDesignError()
 return {validator:v.validator,validationLevel:v.validationLevel,validationAction:v.validationAction,...(v.capped?{capped:true,size:v.size,...(v.max!==undefined?{max:v.max}:{})}:{}),...(v.locale?{locale:v.locale}:{})}
}
export function collectionCommand(database:string,entity:string,settings:CollectionSettings,creating:boolean){
 const s=normalizeCollectionSettings(settings,creating),options={validator:JSON.parse(s.validator),validationLevel:s.validationLevel,validationAction:s.validationAction,...(s.capped?{capped:true,size:s.size,...(s.max!==undefined?{max:s.max}:{})}:{}),...(s.locale?{collation:{locale:s.locale}}:{})}
 return creating?'db.getSiblingDB('+JSON.stringify(database)+').createCollection('+JSON.stringify(entity)+', '+JSON.stringify(options,null,2)+')':'db.getSiblingDB('+JSON.stringify(database)+').runCommand('+JSON.stringify({collMod:entity,...options},null,2)+')'
}
