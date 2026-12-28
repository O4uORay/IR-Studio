import {useEffect,useRef,useState,type RefObject} from 'react'
import {invoke} from '../bridge'
import {tr as ui} from '../utils/uiLanguage'

type Device={id:string;name:string}
const command=<T>(action:string,args:Record<string,unknown>={})=>invoke<T>('videoOutput',{action,...args})

// One graph per video session, created only when choosing a non-default device.
// A MediaElementSource can be created only once for a given element.
class VideoGraph{
  context=new AudioContext({sampleRate:48000,latencyHint:'interactive'})
  nodes=new WeakMap<HTMLMediaElement,MediaElementAudioSourceNode>()
  source?:MediaElementAudioSourceNode
  processor?:AudioWorkletNode
  token=''
  live=true
  inFlight=0
  constructor(readonly lost:()=>void){}
  async start(){
    await this.context.resume()
    await this.context.audioWorklet.addModule('/video-output.js')
    if(!this.live)return
    const node=this.processor=new AudioWorkletNode(this.context,'ir-video-pcm',{channelCount:2,channelCountMode:'explicit'})
    node.port.onmessage=({data}:{data:ArrayBuffer})=>{
      const token=this.token,element=this.source?.mediaElement
      if(!this.live||!token||!element||element.paused||element.seeking||element.muted||this.inFlight>=5)return
      this.inFlight++
      const bytes=new Uint8Array(data)
      const fail=()=>{if(this.live&&this.token===token)this.lost()}
      void command<boolean>('pcm',{token,data:btoa(String.fromCharCode(...bytes))})
        .then(ok=>{if(!ok)fail()},fail).finally(()=>this.inFlight--)
    }
    node.onprocessorerror=()=>{if(this.live&&this.token)this.lost()}
    node.connect(this.context.destination)
  }
  attach(element?:HTMLMediaElement|null){
    this.source?.disconnect()
    this.source=undefined
    if(!element||!this.live)return
    let node=this.nodes.get(element)
    if(!node){
      if(!this.token)return
      node=this.context.createMediaElementSource(element)
      this.nodes.set(element,node)
    }
    this.source=node
    node.connect(this.token?this.processor!:this.context.destination)
  }
  flush(){
    if(this.token)void command('flush',{token:this.token}).catch(()=>{})
  }
  release(){
    const token=this.token
    this.token=''
    if(token)void command('close',{token}).catch(()=>{})
  }
  dispose(){
    this.live=false
    this.attach()
    this.processor?.disconnect()
    this.processor?.port.close()
    this.release()
    void this.context.close()
  }
}

export function useVideoOutput(active:boolean,video:RefObject<HTMLVideoElement|null>,
  mirror:RefObject<HTMLAudioElement|null>,track:string,nonce:number,notify:(text:string)=>void){
  const [choices,setChoices]=useState<Device[]>([])
  const [selected,change]=useState<Device>()
  const [busy,wait]=useState(false)
  const graph=useRef<VideoGraph|null>(null)
  const live=useRef(false)
  const current=()=>mirror.current??video.current
  const system={id:'',name:ui('跟随系统默认')}
  const lost=()=>{
    if(!graph.current?.token)return
    video.current?.pause()
    mirror.current?.pause()
    graph.current.release()
    graph.current.attach(current())
    change(undefined)
    notify(ui('输出设备不可用，已暂停'))
  }
  async function refresh(){
    if(!active)return
    try{
      const next=await command<Device[]>('list')
      if(live.current)setChoices(next)
    }catch{if(live.current)setChoices([])}
  }
  useEffect(()=>{
    if(!active)return
    live.current=true
    void refresh()
    navigator.mediaDevices?.addEventListener('devicechange',refresh)
    return ()=>{
      navigator.mediaDevices?.removeEventListener('devicechange',refresh)
      live.current=false
      graph.current?.dispose()
      graph.current=null
    }
  },[active])
  useEffect(()=>{
    if(!selected)return
    if(!choices.some(d=>d.id===selected.id&&d.name===selected.name)){lost();return}
    const timer=setInterval(refresh,3000)
    return ()=>clearInterval(timer)
  },[selected,choices])
  useEffect(()=>{
    const v=video.current
    if(!active||!v)return
    const flush=()=>graph.current?.flush()
    flush()
    try{graph.current?.attach(current())}catch{lost()}
    v.addEventListener('pause',flush)
    v.addEventListener('seeking',flush)
    return ()=>{
      v.removeEventListener('pause',flush)
      v.removeEventListener('seeking',flush)
      graph.current?.attach()
    }
  },[active,nonce,track])
  async function select(device:Device){
    if(!active||busy||device.id===(selected?.id??''))return
    wait(true)
    try{
      if(!device.id){
        graph.current?.release()
        graph.current?.attach(current())
        change(undefined)
        return
      }
      if(!graph.current){
        const g=graph.current=new VideoGraph(lost)
        try{await g.start()}catch(error){g.dispose();graph.current=null;throw error}
      }
      const g=graph.current
      if(!live.current||!g)return
      const token=await command<string>('open',{device:device.id,name:device.name})
      if(!g.live||graph.current!==g){void command('close',{token}).catch(()=>{});return}
      g.token=token
      try{g.attach(current())}catch(error){
        video.current?.pause();mirror.current?.pause()
        g.release();g.attach(current());change(undefined)
        throw error
      }
      change(device)
    }catch{
      if(live.current){notify(ui('切换音频设备失败'));void refresh()}
    }finally{if(live.current)wait(false)}
  }
  return {selected:selected?.id??'',name:selected?.name??system.name,devices:[system,...choices],refresh,select,busy}
}
