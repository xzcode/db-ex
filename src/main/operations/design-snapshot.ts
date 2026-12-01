import {createHash} from 'node:crypto'
import type {TableDesignSnapshot} from '../../shared/object-design'
import {designError,compileDesignChanges} from '../../shared/object-design'
import type {DatabaseCreationOptions} from '../../shared/database-admin'
export function sealDesign(input:Omit<TableDesignSnapshot,'revision'>):TableDesignSnapshot{
 return {...input,revision:createHash('sha256').update(JSON.stringify(input)).digest('hex')}
}
export function verifyDesign(actual:TableDesignSnapshot,baseline:unknown,changes:unknown,metadata?:DatabaseCreationOptions){
 if(!baseline||typeof baseline!=='object'||JSON.stringify(baseline)!==JSON.stringify(actual))throw designError('表结构已变化，请重新加载')
 return compileDesignChanges(actual,changes,metadata)
}
