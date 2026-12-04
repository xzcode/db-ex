import {BrowserWindow,clipboard} from 'electron'
import {confirmationHtml,confirmationPreview,type ConfirmationLabels} from '../shared/confirmation-html'
import {confirmationCancelledCode} from '../shared/confirmation-cancel'
const pending=new Set<number>()
export async function confirmOperation(parent:BrowserWindow,message:string,detail:string,labels:ConfirmationLabels):Promise<void>{
 const id=parent.id
 if(parent.isDestroyed())throw Error(confirmationCancelledCode)
 if(pending.has(id))throw Error('SESSION_BUSY: 已有等待确认的操作')
 pending.add(id)
 try{
  const theme=await parent.webContents.executeJavaScript('document.documentElement.dataset.theme || "dark"').catch(()=> 'dark')
  if(parent.isDestroyed())throw Error(confirmationCancelledCode)
  const win=new BrowserWindow({parent,modal:true,show:false,frame:false,resizable:true,width:780,height:560,minWidth:480,minHeight:380,backgroundColor:theme==='light'||theme==='soft-light'||theme==='classic-light'?'#f6f4ed':'#303236',title:labels.title,webPreferences:{nodeIntegration:false,contextIsolation:true,sandbox:true,webSecurity:true,spellcheck:false,devTools:false}})
  await new Promise<void>((resolve,reject)=>{
   let finished=false
   const finish=(accepted:boolean,failure?:Error)=>{if(finished)return;finished=true;parent.removeListener('closed',parentClosed);if(!win.isDestroyed())win.destroy();accepted?resolve():reject(failure||Error(confirmationCancelledCode))}
   const parentClosed=()=>finish(false)
   parent.once('closed',parentClosed)
   win.on('closed',()=>finish(false))
   win.webContents.setWindowOpenHandler(()=>({action:'deny'}))
   win.webContents.on('will-attach-webview',e=>e.preventDefault())
   win.webContents.on('will-navigate',(event)=>{
    const url=event.url
    event.preventDefault()
    if(url==='https://dbex-confirm.invalid/copy'){clipboard.writeText(confirmationPreview(detail).preview);return}
    if(url==='https://dbex-confirm.invalid/accept')finish(!parent.isDestroyed())
    if(url==='https://dbex-confirm.invalid/cancel')finish(false)
   })
   win.webContents.on('before-input-event',(event,input)=>{if(input.type==='keyDown'&&input.key==='Escape'){event.preventDefault();finish(false)}})
   win.webContents.on('render-process-gone',()=>finish(false,Error('CONFIRMATION_FAILED: 确认窗口异常退出')))
   win.once('ready-to-show',()=>{if(!finished)win.show()})
   const html=confirmationHtml(typeof theme==='string'?theme:'dark',message,detail,labels)
   void win.loadURL('data:text/html;base64,'+Buffer.from(html,'utf8').toString('base64')).catch(()=>finish(false,Error('CONFIRMATION_FAILED: 确认窗口无法加载')))
  })
 }finally{pending.delete(id)}
}
