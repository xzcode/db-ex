import {join} from 'node:path'
/** Existing installations used the npm package name db-ex (the old productName
 * was only a builder option). Never rename that directory
 * merely to change branding; configuration, encryption and workspace data remain valid. */
export function legacyProfilePath(appData:string,explicitProfile:boolean):string|undefined{
 return explicitProfile?undefined:join(appData,'db-ex')
}
