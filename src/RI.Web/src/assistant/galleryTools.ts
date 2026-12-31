import {tr as ui} from '../utils/uiLanguage.ts'
import {useLayoutEffect,useMemo,useRef,useState} from 'react'
import {flushSync} from 'react-dom'
import {getAudioMetadataBatch,invoke} from '../bridge'
import {flushHostUiSettings,hostSettingsAvailable,type HostUiSettings} from '../utils/safeStorage'
import {serializeCategoryAlbums} from '../utils/categoryAlbums'
import {dropGalleryDraft,registerGallery} from './gateway'
import {createGalleryTools,currentImage,sameImage,type GalleryState,type Patch} from './galleryModel'
import {commitImage,imageRecord,type ImageChange,type ImagePorts} from './imageActions'
import type {Asset} from '../types'
import type {ImageActions,ImagePatch} from './imageTypes'

type Live=GalleryState & {
  enabled:boolean
  accept:(patch:Patch)=>void
  applyImage:(change:ImageChange)=>void
  charactersReady:boolean
  canCutout:boolean
  openCutout:(asset:Asset)=>void
}

// Neither request payloads nor exception strings containing native paths are passed
// back to model callers. The injected callback is only installed in the main gallery.
async function bridge<T>(method:string,args:Record<string,unknown>):Promise<T>{
  try{return await invoke<T>(method,args)}
  catch{throw Error(ui('图库数据不可用或已变更，请刷新后重试'))}
}

function same(a:unknown,b:unknown):boolean {
  if(a===b)return true
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false
  const keys=Object.keys(a)
  return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&same(Reflect.get(a,k),Reflect.get(b,k)))
}

// The gallery owns its settings. Serialize with other pending UI saves, reject
// stale sections and read them back before publishing them to React.
let saving=false
async function locked(work:()=>Promise<void>){
  if(saving)throw Error(ui('请等待本次整理完成'))
  if(!hostSettingsAvailable())throw Error(ui('未能连接图库存储'))
  const panel=document.createElement('dialog')
  panel.textContent=ui('正在确认整理结果…')
  panel.style.cssText='margin:auto;padding:12px 20px;border-radius:12px;border:1px solid var(--border-strong);background:var(--surface-panel);color:var(--text-primary);font:inherit'
  panel.oncancel=e=>e.preventDefault()
  const stop=(e:KeyboardEvent)=>{e.preventDefault();e.stopImmediatePropagation()}
  document.body.append(panel)
  saving=true
  try{
    panel.showModal()
    window.addEventListener('keydown',stop,true)
    await flushHostUiSettings()
    await work()
  }finally{
    saving=false
    window.removeEventListener('keydown',stop,true)
    panel.close()
    panel.remove()
  }
}

async function persist(change:Patch,verify:()=>void,live:()=>Live){
  await locked(async()=>{
    if(change.kind==='tag'){
      const items=Object.entries(change.before).map(([key,expected])=>({id:Number(key),expected,tags:change.after[key]}))
      verify()
      await bridge('irGalleryTags',{items})
      const result=await bridge<Record<string,string[]>>('irGalleryReadTags',{ids:items.map(item=>item.id)})
      if(items.some(({id,tags})=>!Array.isArray(result[id])||!same([...tags].sort(),[...result[id]].sort())))
        throw Error(ui('标签写入后的回读不一致，请刷新核对'))
    }else{
      const key=change.kind==='album'?'categoryAlbumsV1':'assetNotes'
      const expected=change.kind==='album'?serializeCategoryAlbums(change.before):change.before
      const value=change.kind==='album'?serializeCategoryAlbums(change.after):change.after
      const read=async()=>{
        const settings=await bridge<HostUiSettings>('getUiSettings',{})
        return settings[key]??(key==='categoryAlbumsV1'?{albums:[]}:{})
      }
      if(!same(await read(),expected))throw Error(ui('相册或备注已变化，请刷新后重试'))
      verify()
      await bridge('saveUiSettings',{[key]:value})
      if(!same(await read(),value))throw Error(ui('整理保存后的回读不一致，请刷新核对'))
    }
    flushSync(()=>live().accept(change))
  })
}

const imagePorts:ImagePorts={
  async read(id){
    const [tags,settings]=await Promise.all([
      bridge<Record<string,string[]>>('irGalleryReadTags',{ids:[id]}),
      bridge<HostUiSettings>('getUiSettings',{})
    ])
    return imageRecord({notes:settings.assetNotes??{},people:settings.imageCharactersV1??{}},id,tags[id])
  },
  async commit({asset,before,after}){
    const {id,path,modifiedAt,sizeBytes}=asset
    const ok=await bridge<boolean>('irImageCommit',{id,path,modifiedAt,sizeBytes,before,after})
    if(ok!==true)throw Error(ui('图片信息未写入，请核对后重试'))
  }
}

export function useGalleryTools(state:Live):ImageActions|undefined{
  const [last,remember]=useState<{entry?:ImageChange;revision:number}>({revision:0})
  const ref=useRef(state)
  const tools=useMemo(()=>state.enabled?createGalleryTools(()=>ref.current,{
    tags:ids=>bridge('irGalleryReadTags',{ids}),
    video:id=>bridge('videoCardMetadata',{id}),
    audio:ids=>getAudioMetadataBatch(ids).catch(()=>{throw Error(ui('未能读取音频信息'))}),
    save:(patch,verify)=>persist(patch,verify,()=>ref.current),
    drop:dropGalleryDraft
  }):null,[state.enabled])
  useLayoutEffect(()=>{ref.current=state})
  useLayoutEffect(()=>{
    tools?.invalidate()
  },[tools,state.assets,state.selected,state.privateIds,state.muted,state.phoneFolders,state.albums,state.notes,state.ready])
  useLayoutEffect(()=>{
    if(!tools)return
    const toolsRef=tools
    const release=registerGallery(toolsRef.call)
    window.addEventListener('ir-assistant-clear-drafts',toolsRef.clear)
    return ()=>{
      window.removeEventListener('ir-assistant-clear-drafts',toolsRef.clear)
      release()
      toolsRef.clear()
    }
  },[tools])

  const image=useMemo(()=>state.enabled?currentImage(state):undefined,[state.enabled,state.activeImage,state.assets,state.ready,
    state.selected,state.muted,state.privateIds,state.phoneFolders])
  return useMemo(()=>{
    if(!state.enabled||!state.activeImage)return
    const live=()=>{
      const s=ref.current
      if(!image||!sameImage(currentImage(s),image))throw Error(ui('请选择一张可用图片'))
      return s
    }
    const previous=last.entry
    const apply=async(input:{apply:ImagePatch}|{undo:ImageChange})=>{
      if(!image||!live().charactersReady)throw Error(ui('图片信息尚未就绪，请刷新后重试'))
      await locked(async()=>{
        const result=await commitImage(live,image,imagePorts,input)
        flushSync(()=>{
          ref.current.applyImage(result)
          remember(old=>({entry:'apply'in input?result:undefined,revision:old.revision+1}))
        })
      })
    }
    return {
      revision:last.revision,
      allowed:Boolean(image),
      canCutout:Boolean(image&&state.canCutout),
      cutout:()=>{
        if(image&&ref.current.canCutout&&sameImage(currentImage(ref.current),image))ref.current.openCutout(image)
      },
      apply:patch=>apply({apply:patch}),
      canUndo:!!image&&!!previous&&sameImage(previous.asset,image),
      undo:async()=>{
        if(!previous)throw Error(ui('没有可撤销的图片整理'))
        await apply({undo:previous})
      }
    }
  },[image,last,state.enabled,state.activeImage,state.canCutout])
}

