import type {Clip,Sequence} from './types.ts'

export type AutoOptions={
  enabled:boolean;past:boolean;ahead:boolean;idle:boolean
  scope:'near'|'work';seconds:number;delay:number
}
export const secondsList=[1,3,5,10,15,30]
export const delayList=[.5,1,2,5]
export const defaults:AutoOptions={enabled:true,past:true,ahead:true,idle:true,scope:'near',seconds:5,delay:1}
export function parseAuto(raw:string|null):AutoOptions{
  const opt={...defaults}
  try{
    const x=JSON.parse(raw||'{}')
    for(const k of ['enabled','past','ahead','idle'] as const)if(typeof x[k]==='boolean')opt[k]=x[k]
    if(x.scope==='work')opt.scope='work'
    if(secondsList.includes(x.seconds))opt.seconds=x.seconds
    if(delayList.includes(x.delay))opt.delay=x.delay
  }catch{/* recover the default preferences */}
  return opt
}
export type Bounds={first:number;last:number}
export function autoBounds(o:AutoOptions,area:Bounds,total:number):Bounds{
  return o.scope==='work'?area:{first:0,last:total}
}

export function planWindow(bounds:Bounds,here:number,fps:number,capacity:number,seconds:number,playing:boolean){
  // The moving window never exceeds the pixel budget, even when the whole
  // work area would not fit. Reserve space for the recent past while
  // playing. At rest a small work area can use the entire budget.
  if(!playing)here=Math.max(bounds.first,Math.min(here,bounds.last-1))
  const length=Math.min(capacity,Math.max(0,bounds.last-bounds.first))
  const reserve=playing||bounds.last-bounds.first>capacity
  const lead=Math.min(Math.round(seconds*fps),reserve?Math.ceil(length*.64):length)
  const first=Math.max(bounds.first,Math.min(here+lead-length,bounds.last-length))
  const last=Math.max(first,Math.min(first+length,here+lead,bounds.last))
  const start=playing?here+Math.min(Math.max(1,Math.floor(lead/2)),Math.ceil(.45*fps)):here
  return {first,last,start:Math.max(first,Math.min(last,start)),lead}
}
export type WindowPlan=ReturnType<typeof planWindow>
export function nextFrame(w:WindowPlan,here:number,has:(i:number)=>boolean,playing:boolean,priority:number[],resume?:number){
  const lo=w.start
  for(const p of priority){
    if(p<lo||p>=w.last)continue
    for(let i=p;i<Math.min(w.last,p+4);i++)if(!has(i))return i
  }
  if(playing){
    // Long-GOP seeking often takes longer than one tick. Advancing the
    // starting point on every seek produces isolated frames instead of a
    // playable run. Continue the contiguous run until playback catches it.
    const floor=Math.max(w.first,here+2)
    if(resume!==undefined&&resume>=floor&&resume<w.last&&!has(resume))return resume
    const pivot=Math.min(lo+Math.floor(w.lead*.36),Math.max(lo,w.last-6))
    for(let i=pivot;i<w.last;i++)if(!has(i))return i
    for(let i=lo;i<pivot;i++)if(!has(i))return i
  }else for(let i=lo;i<w.last;i++)if(!has(i))return i
  if(!playing){
    for(let i=Math.min(here-1,w.last-1);i>=Math.max(w.first,here-w.lead);i--)if(!has(i))return i
  }
  return undefined
}

// A playing decoder may expose the previous source frame. Intersect all
// source presentation intervals with the sequence grid. Only an unchanged
// composition may be re-indexed, never a fade, animation or clip boundary.
export type Sample={clip:Clip;pts:number;duration:number}
export function exactIndex(s:Sequence,index:number,samples:Sample[]):number|undefined{
  if(!samples.length)return index
  let lo=index-2,hi=index
  for(const {clip:c,pts,duration} of samples){
    if(!Number.isFinite(pts)||!Number.isFinite(duration)||duration<=0||c.speed<=0)return
    const grid=(us:number)=>Math.ceil((c.start+(us/1e6-c.offset-.000002)/c.speed)*s.fps-1e-8)
    lo=Math.max(lo,grid(pts),Math.ceil((c.start-1e-7)*s.fps))
    hi=Math.min(hi,grid(pts+duration)-1,Math.ceil((c.start+c.duration-1e-7)*s.fps)-1)
  }
  if(hi<lo||hi<0)return
  if(hi===index)return index
  const before=hi/s.fps,now=index/s.fps
  for(const c of s.clips){
    if(c.kind==='audio'||!s.tracks[c.track].visible)continue
    const end=c.start+c.duration
    const seen=(at:number)=>at>=c.start-1e-7&&at<end-1e-7
    if(seen(now)!==seen(before))return
    if(seen(now)&&(before<c.start+c.fadeIn||now>=end-c.fadeOut||Object.keys(c.keys).some(k=>
      k!=='volume'&&k!=='pan'&&c.keys[k].length>0)))return
  }
  if(s.subVisible&&s.subtitles.some(q=>(before>=q.startSec&&before<=q.endSec)!==(now>=q.startSec&&now<=q.endSec)))return
  return hi
}

