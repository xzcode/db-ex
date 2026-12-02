export const confirmationCancelledCode='CONFIRMATION_CANCELLED: DBEX_USER_DECLINED'
export function isConfirmationCancelled(reason:unknown){
 const message=reason&&typeof reason==='object'&&'message' in reason&&typeof reason.message==='string'?reason.message:String(reason)
 return message===confirmationCancelledCode||message==='Error: '+confirmationCancelledCode||/^Error invoking remote method '[^']+': Error: CONFIRMATION_CANCELLED: DBEX_USER_DECLINED$/.test(message)
}
export function displayOperationError(reason:unknown){return isConfirmationCancelled(reason)?'':reason instanceof Error?reason.message:String(reason)}
