import {useLayoutEffect,useState,useRef} from 'react'
import {invoke,onViewerEvent} from '../bridge'
import {useInterfaceLanguage} from '../utils/uiLanguage'
import {normalizeHandoffDraft,type PrismHandoffDraft} from '../utils/prismHandoff'
import {DraftSlot,identity} from '../drafts/store'
import {DraftError} from '../drafts/DraftShelf'
import type {Asset} from '../types'

type Action=()=>void|Promise<unknown>
export function useViewerDraft(asset:Asset|undefined,signature:string,restore:(draft?:PrismHandoffDraft)=>void,
  save:()=>Promise<boolean|undefined>,notify:(s:string)=>void,blocked:boolean){
 const en=useInterfaceLanguage()==='en',t=(z:string,e:string)=>en?e:z
 const [slot]=useState(()=>asset?new DraftSlot(identity('viewer',asset.path,asset.name,asset.sizeBytes+'/'+asset.modifiedAt)):undefined)
 const [pending,ask]=useState<{after:Action}>()
 const [synced,mark]=useState(''),[ready,loaded]=useState(!slot)
 const [writing,set]=useState(false),[fault,error]=useState(false)
 const [flushing,count]=useState(0)
 const latest=useRef(signature),mounted=useRef(false),leaving=useRef(false)
 latest.current=signature
 const dirty=!!slot&&synced!==signature
 useLayoutEffect(()=>{
   mounted.current=true
   let alive=true
   if(slot)void slot.load().then(raw=>{
     if(!alive)return
     if(raw){
       const draft=normalizeHandoffDraft(JSON.parse(raw))
       if(!draft||latest.current)throw Error()
       mark(JSON.stringify(draft));restore(draft)
       notify(t('已恢复本地草稿','Local draft restored'))
     }
     loaded(true)
   }).catch(()=>{if(alive){error(true);notify(t('草稿读取失败，未覆盖旧记录','Draft unavailable. Existing edits protected.'))}})
   return ()=>{alive=false;mounted.current=false}
 },[slot])
 async function flush(){
   if(!slot||!dirty)return true
   if(!ready)return false
   try{
     count(n=>n+1)
     await slot.save(signature)
     if(mounted.current){mark(signature);error(false)}
     return true
   }catch{if(mounted.current)error(true);return false}
   finally{if(mounted.current)count(n=>n-1)}
 }
 useLayoutEffect(()=>{
   void invoke('viewerDirty',{dirty:dirty||blocked||writing||flushing>0}).catch(()=>{})
   if(!dirty||!ready||writing||flushing||fault)return
   const id=setTimeout(()=>void flush(),300)
   return ()=>clearTimeout(id)
 },[dirty,blocked,signature,ready,writing,flushing,fault])
 async function proceed(after:Action,discard=false){
   if(leaving.current||writing)return
   if(blocked){notify(t('请先完成或取消当前操作','Finish or cancel the current operation first'));return}
   leaving.current=true
   try{
     if(!discard){
       if(!await flush()){ask({after});return}
       if(flushing&&slot)await slot.save(signature)
     }
     if(!mounted.current||latest.current!==signature)return
     ask(undefined)
     await invoke('viewerDirty',{dirty:false})
     if(latest.current!==signature)return
     await after()
   }catch(e){
     void invoke('viewerDirty',{dirty}).catch(()=>{})
     notify(String(e))
   }finally{leaving.current=false}
 }
 useLayoutEffect(()=>onViewerEvent((action,raw)=>{
   if(action==='confirmNavigation')void proceed(()=>invoke('openLocalMedia',raw as {path:string}))
   if(action==='confirmClose')void proceed(()=>invoke('windowClose'))
   if(action==='notice')notify((raw as {message:string}).message)
 }))
 async function keepCopy(){
   if(writing)return false
   set(true)
   try{if(await save()){await flush();return true}return false}finally{set(false)}
 }
 async function reset(){
   if(!slot)return
   try{await slot.save('');mark('');restore(undefined);error(false);notify(t('已恢复原图','Original restored'))}
   catch{notify(t('请检查其他窗口中的修改','Check edits in other windows'))}
 }
 useLayoutEffect(()=>{
   if(!pending)return
   const key=(e:KeyboardEvent)=>{if(e.key==='Escape'&&!writing){e.preventDefault();e.stopImmediatePropagation();ask(undefined)}}
   window.addEventListener('keydown',key,true)
   return ()=>window.removeEventListener('keydown',key,true)
 },[pending,writing])
 const prompt=pending&&<DraftError saving={writing} stay={()=>ask(undefined)} discard={()=>void proceed(pending.after,true)}
   save={()=>void keepCopy().then(ok=>{if(ok)void proceed(pending.after,true)})}/>
 return {dirty,loading:!ready&&!fault,keepCopy,request:(after:Action)=>void proceed(after),prompt,pending:!!pending,key:slot?.item.key,
   saved:()=>void flush(),reset,fault}
}
