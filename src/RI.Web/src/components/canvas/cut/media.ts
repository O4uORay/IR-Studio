import { tr as ui } from '../../../utils/uiLanguage.ts'
import {invoke} from '../../../bridge'
import {playbackPlan} from './playbackPlan'
import {audioGains} from './automation'
import {clamp,uid,type Media,type Clip,type Sequence} from './types'

type Source=Media & {videoCodec?:string;audioCodec?:string;pixelFormat?:string}
type ProxyJob={path:string;name:string;requestId:string;active:number;promise:Promise<string>}
export type ProxyInfo=Pick<ProxyJob,'path'|'name'>
type Listener=(jobs:readonly ProxyInfo[])=>void
const jobs=new Map<string,ProxyJob>()
const listeners=new Set<Listener>()
const pools=new Set<MediaPool>()
// Background previews must never launch a file conversion. Reuse only
// compatibility URLs already prepared for this exact, versioned source.
const converted=new Map<string,string>()
const stopped=new Set<string>()
function publish(){
  const list=Array.from(jobs.values(),({path,name})=>({path,name}))
  listeners.forEach(fn=>fn(list))
}
export function watchMediaProxy(fn:Listener){
  listeners.add(fn);publish()
  return ()=>{listeners.delete(fn)}
}
export function cancelMediaProxy(path?:string){
  for(const job of jobs.values())if(!path||job.path===path){
    stopped.add(job.path)
    void invoke('cutProxyCancel',{requestId:job.requestId}).catch(()=>{})
  }
}
export function retryMedia(path?:string){
  converted.clear()
  if(path)stopped.delete(path);else stopped.clear()
  for(const pool of pools)pool.reset(path)
}
export type ProxyStatus={bytes:number;files:number;limit:number;running:number}
export const proxyStatus=()=>invoke<ProxyStatus>('cutProxyStatus')
export async function clearMediaProxies(){
  if(jobs.size)throw Error(ui("请先等待兼容转换完成，或取消当前转换"))
  converted.clear()
  for(const pool of pools)pool.reset(undefined,true)
  return invoke<ProxyStatus>('cutProxyClear')
}
const abortError=()=>new DOMException(ui("已取消"),'AbortError')
async function proxy(m:Source,signal:AbortSignal,passive=false){
  signal.throwIfAborted()
  if(stopped.has(m.path))throw Error(ui("兼容转换已取消 · ")+m.name)
  const key=m.mediaUrl||m.path
  if(passive){
    const prepared=converted.get(key)
    if(!prepared)throw Error(ui("等待素材就绪"))
    return prepared
  }
  let job=jobs.get(key)
  if(!job){
    const requestId=uid()
    const alpha=/^(?:yuva|rgba|bgra|argb|abgr|gbrap)/.test(m.pixelFormat??'')
    const promise=invoke<{mediaUrl:string}>('cutProxy',{requestId,path:m.path,alpha})
      .then(r=>r.mediaUrl).finally(()=>{jobs.delete(key);publish()})
    job={path:m.path,name:m.name,active:0,requestId,promise}
    jobs.set(key,job);publish()
  }
  job.active++
  let released=false
  const release=()=>{
    if(released)return
    released=true
    job.active--
    if(job.active===0&&jobs.get(key)===job)void invoke('cutProxyCancel',{requestId:job.requestId}).catch(()=>{})
  }
  signal.addEventListener('abort',release,{once:true})
  try{
    const url=await job.promise
    signal.throwIfAborted()
    converted.set(key,url)
    if(converted.size>64)converted.delete(converted.keys().next().value!)
    return url
  }finally{signal.removeEventListener('abort',release);release()}
}

// Seek completion is a state, not a mandatory event. Chromium can coalesce several
// currentTime assignments or report ready data before dispatching seeked.
function ready(el:HTMLMediaElement,signal:AbortSignal,seeking=false){
  return new Promise<void>((resolve,reject)=>{
    const events=['loadeddata','seeked','canplay','timeupdate','error']
    let interval=0
    const start=performance.now()
    const clear=()=>{
      window.clearInterval(interval)
      for(const type of events)el.removeEventListener(type,inspect)
      signal.removeEventListener('abort',inspect)
    }
    function inspect(){
      if(signal.aborted){clear();reject(abortError());return}
      if(el.error){clear();reject(Error(ui("解码器错误 ")+el.error.code));return}
      if(el.readyState>=2&&!el.seeking){clear();resolve();return}
      if(performance.now()-start>(seeking?6500:12000)){
        clear();reject(Error(seeking?ui("定位超时"):ui("载入超时")))
      }
    }
    for(const type of events)el.addEventListener(type,inspect)
    signal.addEventListener('abort',inspect,{once:true})
    interval=window.setInterval(inspect,80)
    inspect()
  })
}
const withRetry=(url:string)=>/^https?:/.test(url)?url+(url.includes('?')?'&':'?')+'cutTry='+uid():url
function unsupportedAudio(m:Source){
  // Some containers play silently when a browser knows the picture codec but not the soundtrack.
  return !!m.hasAudio&&!!m.audioCodec&&!['aac','mp3','mp2','opus','vorbis','flac','pcm_s16le','pcm_s24le','pcm_f32le'].includes(m.audioCodec)
}
// Chromium can resolve loadeddata with just an audio track. Only accept video
// when a drawable surface exists, including for posters and detached exports.
class NoPicture extends Error {}
async function openSource(v:HTMLVideoElement,m:Source,url:string,signal:AbortSignal){
  v.src=url
  // Reset a previous audio-only resource before inspecting readyState.
  v.load()
  await ready(v,signal)
  if(m.kind==='video'&&(!v.videoWidth||!v.videoHeight))
    throw new NoPicture(ui("只能解码声音，无法读取画面（")+(m.videoCodec||ui("未知编码"))+'）')
}
type Slot={
  el:HTMLVideoElement;path:string;last:number;attempt:number;scope:AbortController
  timelineOffset?:number;speed?:number;prepared?:Clip;active?:Clip;sequenceTime?:number
  ready?:Promise<void>;seeking?:Promise<void>;buffering?:Promise<void>;goal:number;issue?:Error
  nodes?:AudioNode[];gains?:GainNode[];playing?:Promise<void>
}
type ImageSlot={path:string;promise:Promise<HTMLImageElement>;proxy:boolean}
export class MediaPool{
  private slots=new Map<string,Slot>()
  private images=new Map<string,ImageSlot>()
  private abort=new AbortController()
  private tick=0
  private audio?:AudioContext
  private plan?:ReturnType<typeof playbackPlan>
  private seq?:Sequence
  private master?:{slot:Slot;clip:Clip;started:boolean}
  private playing=false
  private audible=true
  private rate=1
  constructor(private passive=false){}
  startAudio(){
    try{this.audio??=new AudioContext();void this.audio.resume().catch(()=>{})}catch{/* fall back to element audio */}
  }
  begin(playing:boolean,rate=1,audible=true){
    if(!this.abort.signal.aborted)pools.add(this)
    this.tick++;this.playing=playing;this.rate=rate;this.audible=audible
    this.master=undefined
  }
  // undefined: no forward media. null: wait for the current in-point.
  position(){
    const master=this.master
    if(!master||master.slot.issue)return undefined
    const {slot,clip,started}=master,v=slot.el
    if(v.ended||v.error)return undefined
    if(!started||v.seeking||v.readyState<2)return null
    return clip.start+(v.currentTime-clip.offset)/clip.speed
  }
  private acquire(m:Source,c:Clip,ghost=false){
    const bank=ghost?'out':this.plan?.bank(c)??0
    const id=c.track+'|'+bank+'|'+m.mediaUrl
    let slot=this.slots.get(id)
    if(!slot){
      const el=document.createElement('video')
      el.crossOrigin='anonymous';el.preload='auto';el.muted=true;el.playsInline=true
      slot={el,path:m.path,last:this.tick,attempt:unsupportedAudio(m)?2:0,scope:new AbortController(),goal:0}
      this.slots.set(id,slot)
      this.init(m,slot)
    }
    slot.last=this.tick
    return slot
  }
  prepare(s:Sequence,media:Media[],time:number){
    if(this.seq!==s){this.plan=playbackPlan(s);this.seq=s}
    if(this.rate<=0)return
    // Stop audio at the outgoing edge even if a cold incoming seek takes time.
    for(const slot of this.slots.values()){
      const clip=slot.active
      if(clip&&!slot.el.paused&&(time<clip.start-1e-7||time>=clip.start+clip.duration-1e-7)&&
        !s.clips.some(next=>next.track===clip.track&&next.mediaId===clip.mediaId&&
          next.start<=time+1e-7&&next.start+next.duration>time+1e-7&&
          this.plan!.bank(next)===this.plan!.bank(clip)))slot.el.pause()
    }
    for(const c of this.plan!.upcoming(time)){
      const m=media.find(item=>item.id===c.mediaId)
      if(!m||m.missing||stopped.has(m.path)||(!(s.tracks[c.track].visible&&c.kind==='video')&&(!m.hasAudio||c.muted)))continue
      const slot=this.acquire(m,c)
      if(slot.prepared===c||slot.issue)continue
      slot.prepared=c
      slot.el.pause();slot.el.muted=true
      // The current deck keeps playing. A failed speculative decode is handled
      // by the regular retry/proxy path only if this clip actually becomes active.
      void slot.ready!.then(()=>{
        if(slot.scope.signal.aborted||slot.prepared!==c)return
        const duration=Math.min(slot.el.duration||m.durationSec,m.durationSec)
        return this.locate(slot,clamp(c.offset+(c.offset>0 ? .000002 : 0),0,Math.max(0,duration-.001)))
      }).catch(()=>{/* Foreground source() owns error reporting and fallback. */})
    }
  }
  private free(slot:Slot){
    slot.scope.abort()
    const v=slot.el
    v.pause();slot.nodes?.forEach(node=>node.disconnect());v.removeAttribute('src');v.load()
  }
  reset(path?:string,onlyProxies=false){
    for(const [id,slot] of this.slots)if((!path||path===slot.path)&&(!onlyProxies||slot.attempt===2)){
      this.free(slot);this.slots.delete(id)
    }
    for(const [id,img] of this.images)if((!path||path===img.path)&&(!onlyProxies||img.proxy))this.images.delete(id)
  }
  end(){
    for(const [id,s] of this.slots)if(s.last!==this.tick){
      s.el.pause()
      if(this.slots.size>6||this.tick-s.last>60){this.free(s);this.slots.delete(id)}
    }
    while(this.images.size>8)this.images.delete(this.images.keys().next().value!)
  }
  pause(){this.playing=false;this.master=undefined;for(const s of this.slots.values())s.el.pause()}
  dispose(){
    this.abort.abort()
    this.master=undefined;this.plan=undefined;this.seq=undefined
    this.reset()
    pools.delete(this)
    if(!pools.size){stopped.clear();converted.clear()}
    if(this.audio)void this.audio.close().catch(()=>{})
  }
  private image(m:Source){
    const key=m.mediaUrl
    let slot=this.images.get(key)
    if(!slot){
      const img=new Image()
      img.crossOrigin='anonymous';img.src=m.mediaUrl
      const load=img.decode().catch(async()=>{
        slot!.proxy=true
        img.src=await proxy(m,this.abort.signal,this.passive)
        await img.decode()
      }).then(()=>img)
      slot={path:m.path,proxy:false,promise:load}
      this.images.set(key,slot)
    }
    return slot.promise
  }
  private init(m:Source,slot:Slot){
    const signal=slot.scope.signal
    const v=slot.el
    slot.ready=(async()=>{
      const url=slot.attempt===2?await proxy(m,signal,this.passive):slot.attempt===1?withRetry(m.mediaUrl):m.mediaUrl
      signal.throwIfAborted()
      await openSource(v,m,url,signal)
    })()
  }
  // At most one seek per decoder is in flight. An intervening pointer move updates
  // the desired time, without piling up listeners or restarting the current decode.
  private locate(slot:Slot,t:number){
    slot.goal=t
    if(!slot.seeking){
      slot.seeking=(async()=>{
        const v=slot.el,signal=slot.scope.signal
        do{
          const target=slot.goal
          if(Math.abs(v.currentTime-target)>.00001)v.currentTime=target
          if(v.seeking||v.readyState<2)await ready(v,signal,true)
          if(target===slot.goal||slot.last!==this.tick)break
        }while(!signal.aborted)
      })().finally(()=>{slot.seeking=undefined})
    }
    return slot.seeking
  }
  async source(m:Source,c:Clip,s:Sequence,t:number,ghost=false):Promise<HTMLImageElement|HTMLVideoElement>{
    this.abort.signal.throwIfAborted()
    if(m.missing)throw Error(ui("素材离线 · ")+m.name)
    if(c.kind==='image')return this.image(m)
    const slot=this.acquire(m,c,ghost)
    slot.prepared=undefined
    slot.active=c
    const current=this.tick
    const v=slot.el
    const run=this.playing&&this.rate>0&&!ghost
    if(run&&(!this.master||this.master.clip.kind!=='video'&&c.kind==='video'))
      this.master={slot,clip:c,started:false}
    if(slot.issue)throw slot.issue
    for(;;){
      try{
        await slot.ready
        if(slot.scope.signal.aborted||current!==this.tick)return v
        if(v.error)throw Error(ui("解码器错误 ")+v.error.code)
        const duration=Number.isFinite(v.duration)?Math.min(v.duration,m.durationSec):m.durationSec
        // Duration can include a trailing audio packet beyond the final video frame.
        const pad=ghost&&m.fps>0?1/m.fps:.001
        const target=clamp(c.offset+t*c.speed,0,Math.max(0,duration-pad))
        const rate=clamp(c.speed*Math.abs(this.rate),.0625,16)
        if(v.playbackRate!==rate)v.playbackRate=rate
        const offset=c.offset-c.start*c.speed
        const discontinuity=(slot.sequenceTime!==undefined&&slot.sequenceTime>c.start+t+.00001)||slot.speed!==c.speed||Math.abs((slot.timelineOffset??offset)-offset)>.00001
        slot.speed=c.speed;slot.timelineOffset=offset;slot.sequenceTime=c.start+t
        if(!run){
          v.pause()
          // HTMLMediaElement can truncate an exact frame boundary by 1 µs.
          // Seek just inside the interval. Keep 0 and the end guard intact.
          await this.locate(slot,target>0?Math.min(duration-pad,target+.000002):0)
          return v
        }
        // An unprepared entry (direct seek, rapid edit, loop) acquires one
        // fixed target. Never chase wall time by seeking on every presented frame.
        const primary=this.master?.slot===slot
        if(v.paused||discontinuity||v.ended||slot.seeking){
          if(slot.seeking||v.seeking||Math.abs(v.currentTime-target)>.002){
            await this.locate(slot,target>0?Math.min(duration-pad,target+.000002):0)
            if(slot.scope.signal.aborted||current!==this.tick)return v
          }
        }else if(!primary&&!v.seeking&&Math.abs(v.currentTime-target)>.12){
          v.currentTime=target
        }
        const pair=audioGains(c,s,t)
        if(this.audio&&m.hasAudio&&!slot.nodes){
          const ctx=this.audio
          const input=ctx.createMediaElementSource(v)
          const bus=ctx.createGain();bus.channelCount=2;bus.channelCountMode='explicit'
          const splitter=ctx.createChannelSplitter(2),merger=ctx.createChannelMerger(2)
          input.connect(bus).connect(splitter)
          slot.gains=pair.map((value,i)=>{
            const gain=ctx.createGain();gain.gain.value=value
            splitter.connect(gain,i);gain.connect(merger,0,i);return gain
          })
          slot.nodes=[input,bus,splitter,merger,...slot.gains]
          merger.connect(ctx.destination)
        }
        slot.gains?.forEach((g,i)=>g.gain.setTargetAtTime(pair[i],g.context.currentTime,.004))
        v.muted=!this.audible||!m.hasAudio||!pair.some(Boolean)
        v.volume=slot.gains?1:clamp(Math.max(...pair),0,1)
        if(v.paused&&!slot.playing){
          const owner=slot
          owner.playing=v.play().catch(e=>{
            if(!owner.scope.signal.aborted&&e?.name!=='AbortError')owner.issue=Error(ui("播放失败 · ")+m.name)
          }).finally(()=>{owner.playing=undefined})
        }
        if(this.master?.slot===slot)this.master.started=true
        if(v.readyState<2){
          const owner=slot
          owner.buffering??=ready(v,owner.scope.signal,true).finally(()=>{owner.buffering=undefined})
          await owner.buffering
        }
        return v
      }catch(error){
        if(slot.scope.signal.aborted||slot.last!==current||current!==this.tick)return v
        if(slot.attempt===2||stopped.has(m.path)){
          const reason=stopped.has(m.path)?ui("兼容转换已取消"):error instanceof Error?error.message:ui("无法解码")
          slot.issue=Error(m.name+' · '+reason+ui("。请检查素材和 FFmpeg，或重新链接 H.264 / AAC 副本。"))
          throw slot.issue
        }
        slot.attempt=slot.attempt===0&&v.error?.code!==4&&!(error instanceof NoPicture)?1:2
        v.pause()
        this.init(m,slot)
      }
    }
  }
}
export async function poster(m:Media):Promise<string|undefined>{
  if(m.kind==='audio'||m.missing)return
  const el=m.kind==='image'?new Image():document.createElement('video')
  el.crossOrigin='anonymous'
  try{
    if(el instanceof HTMLVideoElement){
      el.muted=true
      const signal=new AbortController().signal
      try{await openSource(el,m,m.mediaUrl,signal)}
      catch{await openSource(el,m,await proxy(m,signal),signal)}
      if(el.duration>.08){
        el.currentTime=Math.min(.3,el.duration*.1)+.000002
        await ready(el,signal,true)
      }
    }else{el.src=m.mediaUrl;await el.decode()}
    const can=document.createElement('canvas');can.width=160;can.height=90
    const w=m.width||160,h=m.height||90,k=Math.min(160/w,90/h)
    const ctx=can.getContext('2d')!
    if(el instanceof HTMLVideoElement&&typeof VideoFrame!=='undefined'){
      // loadeddata/seeked may precede presentation in a hidden video element.
      // VideoFrame verifies the actual surface, including genuine black frames.
      const until=performance.now()+2000
      for(;;){
        let decoded:VideoFrame|undefined
        try{
          decoded=new VideoFrame(el)
          ctx.drawImage(decoded,(160-w*k)/2,(90-h*k)/2,w*k,h*k)
          break
        }catch(e){
          if(el.error||performance.now()>=until)throw e
          await new Promise(resolve=>setTimeout(resolve,16))
        }finally{decoded?.close()}
      }
    }else ctx.drawImage(el,(160-w*k)/2,(90-h*k)/2,w*k,h*k)
    return can.toDataURL('image/jpeg',.8)
  }finally{el.removeAttribute('src');if(el instanceof HTMLVideoElement)el.load()}
}
export async function probe(path:string,id:string){
  if(/\.ncm$/i.test(path))throw Error(ui("NCM 是加密音乐，请选择已获授权的普通音频文件"))
  const m=await invoke<Source>('cutProbe',{path})
  return {...m,id}
}
