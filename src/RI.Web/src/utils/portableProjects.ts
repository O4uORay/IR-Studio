import { tr as ui } from './uiLanguage.ts'
import {invoke} from '../bridge'
import {flushHostUiSettings} from './safeStorage'

type Kind='irart'|'irbook'|'irnote'
type Commit={section:'bookshelfV1'|'notebookV1';value:unknown;positions?:unknown;apply:()=>void}
let working=false
async function exclusive<T>(text:string,run:()=>Promise<T>):Promise<T>{
  if(working)throw Error(ui("正在处理另一份工程，请稍候"))
  working=true
  const panel=document.createElement('dialog')
  panel.setAttribute('aria-label',text)
  panel.setAttribute('data-project-busy','')
  panel.style.cssText='padding:20px 26px;background:var(--panel,#23252a);color:var(--text-primary,#eee);border:1px solid #8a93aa66;border-radius:12px;font:inherit'
  panel.textContent=text
  panel.oncancel=e=>e.preventDefault()
  document.body.append(panel)
  const stop=(e:KeyboardEvent)=>{e.preventDefault();e.stopImmediatePropagation()}
  try{
    panel.showModal()
    window.addEventListener('keydown',stop,true)
    await flushHostUiSettings()
    return await run()
  }finally{
    window.removeEventListener('keydown',stop,true)
    panel.close();panel.remove();working=false
  }
}
export function exportPortable(kind:Kind,title:string,payload:unknown):Promise<string|null>{
  return exclusive(ui("正在收集作品与图片…"),()=>invoke<string|null>('portableExport',{kind,title,payload}))
}
export function importPortable<T>(kind:Kind,build:(payload:T)=>Commit):Promise<boolean>{
  return exclusive(ui("正在检查工程和素材…"),async()=>{
    const pick=await invoke<{token:string;payload:T}|null>('portableOpen',{kind})
    if(!pick)return false
    const {payload,token}=pick
    let done=false
    try{
      const {section,value,positions,apply}=build(payload)
      await invoke('portableCommit',{token,section,value,positions})
      done=true
      apply()
      return true
    }finally{if(!done)await invoke('portableCancel',{token}).catch(()=>{})}
  })
}
