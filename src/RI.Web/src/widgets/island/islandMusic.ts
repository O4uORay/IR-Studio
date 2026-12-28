import {useEffect,useRef,useSyncExternalStore,type RefObject} from 'react'
import {invoke} from '../../bridge'
import {notebookStore} from '../../utils/notebookStore'

let status={active:false,duck:false}
const listeners=new Set<()=>void>()
const subscribe=(fn:()=>void)=>{listeners.add(fn);return ()=>{listeners.delete(fn)}}
export const islandEnabled=()=>status.active
export const useIslandEnabled=()=>useSyncExternalStore(subscribe,islandEnabled)
export function setIsland(active:boolean,duck=false){
  if(active===status.active&&duck===status.duck)return
  status={active,duck};listeners.forEach(f=>f())
}

type Session={
  key?:number|string; title:string; artist:string; cover?:string; duration:number; volume:number
  muted:boolean; mode:string;playing:boolean;remote:boolean
  command:(name:string,value:number)=>void
}

async function thumbnail(url?:string){
  if(!url)return ''
  try{
    // Only decode covers already supplied by IR. Do not retrieve remote content.
    let image=Array.from(document.images).find(i=>i.currentSrc===url&&i.complete)
    if(!image){
      if(!/^(?:https:\/\/ir-media\.local\/|data:image\/|blob:https:\/\/ir-app\.local\/)/.test(url))return ''
      image=new Image()
      image.crossOrigin='anonymous';image.src=url
      await image.decode()
    }
    const canvas=document.createElement('canvas')
    canvas.width=canvas.height=52
    const ctx=canvas.getContext('2d')
    if(!ctx||!image.naturalWidth)return ''
    const side=Math.min(image.naturalHeight,image.naturalWidth)
    ctx.drawImage(image,(image.naturalWidth-side)/2,(image.naturalHeight-side)/2,side,side,0,0,52,52)
    return canvas.toDataURL('image/png').split(',')[1]
  }catch{return ''}
}

export function useIslandMusic(session:Session,lyrics:boolean,element:RefObject<HTMLAudioElement|null>){
  const state=useSyncExternalStore(subscribe,()=>status)
  const control=useRef(session.command)
  control.current=session.command
  const image=useRef('')
  const publish=useRef(()=>{})
  const {key,title,artist,duration,volume,muted,mode,playing,cover,remote}=session
  useEffect(()=>{
    if(!state.active)return
    function onInput(e:Event){
      const {action,data}=(e as CustomEvent).detail
      if(action==='music')control.current(data.command,Math.max(0,Math.min(1,data.value??0)))
    }
    window.addEventListener('ir-widgets',onInput)
    return ()=>window.removeEventListener('ir-widgets',onInput)
  },[state.active])
  useEffect(()=>{
    image.current=''
    if(!state.active||!cover||key==null)return
    let disposed=false
    void thumbnail(cover).then(value=>{
      if(!disposed&&value){image.current=value;publish.current()}
    })
    return ()=>{disposed=true}
  },[state.active,cover,key])
  useEffect(()=>{
    if(!state.active)return
    publish.current=()=>{void invoke('desktopWidgets',{op:'islandMusic',player:{
      active:key!=null,title,artist,duration:Number.isFinite(duration)?duration:0,playing,
      volume,muted,mode,lyrics,art:image.current
    }}).catch(()=>{})}
    publish.current()
  },[state.active,key,title,artist,duration,volume,muted,mode,lyrics,playing])
  useEffect(()=>{
    const el=element.current
    if(!state.active||!state.duck||remote||key==null||!el)return
    let prev:number|undefined,quiet=0
    const restore=()=>{
      if(prev!=null&&Math.abs(el.volume-quiet)<.001)el.volume=prev
      prev=undefined
    }
    const adjust=()=>{
      const snap=notebookStore.getSnapshot()
      if(!snap.isRinging||!snap.activeAlerts.length)restore()
      else if(prev==null&&el.volume>0&&!el.paused){
        prev=el.volume;quiet=prev*.33;el.volume=quiet
      }
    }
    const off=notebookStore.subscribe(adjust)
    adjust()
    return ()=>{off();restore()}
  },[state.active,state.duck,key,remote,element])
}
