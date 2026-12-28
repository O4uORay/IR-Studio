import {autoBounds,defaults,parseAuto,planWindow,type AutoOptions,type Bounds} from './previewPlanner.ts'
import type {Clip,Media,Sequence} from './types.ts'

export type Range=[number,number]
export const MiB=1024*1024
export const budgets=[0,64,128,256,512,1024,2048]
const key='ir.cut.previewMiB.v1'
const autoKey='ir.cut.autoPreview.v1'
function savedAuto(){
  try{return parseAuto(localStorage.getItem(autoKey))}catch{return {...defaults}}
}
export function savedBudget(){
  try{
    const raw=localStorage.getItem(key)
    if(raw!==null&&budgets.includes(+raw))return +raw
  }catch{/* temporary profile */}
  return 256
}

type Scope={seq:Sequence;media:Media[];scale:number;luts:object}
type Dirty=(start:number,end:number)=>void
function changes(before:Scope,after:Scope,dirty:Dirty){
  const a=before.seq,b=after.seq
  if(a.id!==b.id||a.width!==b.width||a.height!==b.height||a.fps!==b.fps||
    before.scale!==after.scale||before.luts!==after.luts)return dirty(0,Infinity)

  // Sessions keep unmodified subtrees by reference. No stringify of masks,
  // thumbnails or waveforms, including while a handle is being dragged.
  const urls=(list:Media[])=>new Map(list.map(m=>[m.id,m.missing?null:m.mediaUrl]))
  const prev=urls(before.media),next=urls(after.media)
  const affected=new Set<Clip>()
  const clips=new Set(a.clips)
  for(const c of b.clips){
    if(!clips.delete(c)||a.tracks[c.track]?.visible!==b.tracks[c.track]?.visible||
      (c.mediaId&&prev.get(c.mediaId)!==next.get(c.mediaId)))affected.add(c)
  }
  for(const c of clips)affected.add(c)
  if(affected.size){
    const ends=new Set<string>()
    const point=(c:Clip,t:number)=>c.track+':'+Math.round(t*a.fps)
    for(const c of affected){
      dirty(c.start,c.start+c.duration)
      ends.add(point(c,c.start+c.duration))
    }
    // A dissolve or push can still read its outgoing neighbour past the cut.
    for(const s of [a,b])for(const c of s.clips)
      if(c.fadeIn>0&&(c.transition==='dissolve'||c.transition==='push')&&ends.has(point(c,c.start)))
        dirty(c.start,c.start+c.fadeIn)
  }
  if(a.subtitles!==b.subtitles||a.subVisible!==b.subVisible||a.subStyle!==b.subStyle){
    const same=a.subVisible===b.subVisible&&a.subStyle===b.subStyle
    const cues=new Set(a.subtitles)
    for(const cue of b.subtitles)if(!same||!cues.delete(cue))dirty(cue.startSec,cue.endSec+1e-6)
    for(const cue of cues)dirty(cue.startSec,cue.endSec+1e-6)
  }
}

export class PreviewCache{
  private frames=new Map<number,ImageBitmap>()
  private scope?:Scope
  private epoch=0
  private unit=0
  private mb=savedBudget()
  private fps=1
  private publish?:()=>void
  private timer?:number
  private live=false
  private lastTick=0
  private lastIndex=0
  private protect?:Bounds
  private settings=savedAuto()
  get auto(){return this.settings}
  configure(opt:AutoOptions){
    this.settings=opt;this.epoch++;this.protect=undefined
    try{localStorage.setItem(autoKey,JSON.stringify(opt));return true}catch{return false}
  }
  yieldUntil=0
  noteFrame(index:number,playing:boolean){
    this.protect=undefined
    if(!playing){this.lastTick=0;return}
    const now=performance.now()
    if(this.lastTick&&(index-this.lastIndex>1||now-this.lastTick>Math.max(56,1750/this.fps)))
      this.yieldUntil=now+650
    this.lastTick=now;this.lastIndex=index
    if(this.auto.enabled&&this.capacity){
      const work=this.scope?.seq.workArea
      const bounds=autoBounds(this.auto,work?{first:Math.ceil(work.start*this.fps-1e-6),last:Math.ceil(work.end*this.fps-1e-6)}:{first:0,last:Infinity},Infinity)
      this.protect=planWindow(bounds,index,this.fps,this.capacity,this.auto.seconds,true)
    }
  }
  wants(index:number,playing:boolean){
    if(!this.auto.enabled||!this.capacity||playing&&(!this.auto.past||this.live))return false
    const work=this.scope?.seq.workArea
    return !work||this.auto.scope!=='work'||(index/this.fps>=work.start-1e-7&&index/this.fps<work.end-1e-7)
  }
  // createImageBitmap snapshots the current canvas. Only one foreground copy
  // may be pending, and its completion never delays the audio/video clock.
  capture(index:number,canvas:HTMLCanvasElement,version:number){
    if(this.live||this.has(index))return
    this.live=true
    void this.store(index,canvas,version,this.protect).catch(()=>{this.yieldUntil=performance.now()+1500})
      .finally(()=>{this.live=false})
  }
  hits=0
  get size(){return this.frames.size}
  get bytes(){return this.unit*this.size}
  get budget(){return this.mb}
  get capacity(){return this.unit?Math.floor(this.mb*MiB/this.unit):0}
  get version(){return this.epoch}
  observe(callback?:()=>void){
    this.publish=callback
    if(!callback){clearTimeout(this.timer);this.timer=undefined}
  }
  private notify(now=false){
    if(!this.publish)return
    if(now){clearTimeout(this.timer);this.timer=undefined;this.publish()}
    else this.timer??=window.setTimeout(()=>{this.timer=undefined;this.publish?.()},90)
  }
  private drop(i:number){
    this.frames.get(i)?.close()
    this.frames.delete(i)
  }
  private trim(keep?:Bounds){
    if(keep&&this.size>this.capacity){
      for(const i of this.frames.keys()){
        if(i<keep.first||i>=keep.last)this.drop(i)
        if(this.size<=this.capacity)break
      }
    }
    while(this.size>this.capacity)this.drop(this.frames.keys().next().value!)
  }
  resize(mb:number){
    if(!budgets.includes(mb))return
    this.mb=mb;this.epoch++;this.trim();this.notify(true)
    try{localStorage.setItem(key,String(mb));return true}catch{return false}
  }
  clear(){
    this.epoch++
    for(const i of this.frames.keys())this.drop(i)
    this.hits=0
    this.notify(true)
  }
  sync(seq:Sequence,media:Media[],scale:number,luts:object){
    const old=this.scope
    if(old?.seq===seq&&old.media===media&&old.scale===scale&&old.luts===luts)return
    this.epoch++
    const scope={seq,media,scale,luts}
    this.scope=scope
    this.fps=seq.fps
    this.unit=Math.max(1,Math.round(seq.width*scale))*Math.max(1,Math.round(seq.height*scale))*4
    if(old&&this.size){
      const spans:Range[]=[]
      changes(old,scope,(a,b)=>spans.push([Math.ceil((a-1e-7)*this.fps),Math.ceil((b-1e-7)*this.fps)]))
      if(spans.length){
        spans.sort((a,b)=>a[0]-b[0])
        let k=0
        for(const i of [...this.frames.keys()].sort((a,b)=>a-b)){
          while(k<spans.length&&spans[k][1]<=i)k++
          if(k===spans.length)break
          if(spans[k][0]<=i)this.drop(i)
        }
      }
    }
    this.notify(true)
  }
  ranges(){
    const ranges:Range[]=[]
    for(const i of [...this.frames.keys()].sort((a,b)=>a-b)){
      const last=ranges.at(-1)
      if(last&&last[1]===i/this.fps)last[1]=(i+1)/this.fps
      else ranges.push([i/this.fps,(i+1)/this.fps])
    }
    return ranges
  }
  has(i:number){return this.frames.has(i)}
  // Paused seeks are exact. During forward video playback an isolated exact
  // bitmap can jump ahead of the decoder, then backwards on the next tick.
  // Hand back to the decoder before the end of a contiguous run.
  canPlay(i:number){return this.has(i)&&this.has(i+1)&&this.has(i+2)}
  paint(i:number,canvas:HTMLCanvasElement){
    const frame=this.frames.get(i)
    if(!frame)return false
    if(canvas.width!==frame.width||canvas.height!==frame.height){
      canvas.width=frame.width;canvas.height=frame.height
    }
    canvas.getContext('2d')!.drawImage(frame,0,0)
    this.frames.delete(i);this.frames.set(i,frame)
    this.hits++
    return true
  }
  async store(i:number,canvas:HTMLCanvasElement,version:number,keep?:Bounds,signal?:AbortSignal){
    if(signal?.aborted||!this.capacity||this.has(i)||version!==this.epoch)return
    const frame=await createImageBitmap(canvas)
    if(signal?.aborted||version!==this.epoch||this.has(i)||frame.width*frame.height*4!==this.unit){frame.close();return}
    this.frames.set(i,frame)
    this.trim(keep);this.notify()
  }
}
