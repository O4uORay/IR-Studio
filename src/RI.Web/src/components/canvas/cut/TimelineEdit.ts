import { tr as ui } from '../../../utils/uiLanguage.ts'
import { clamp, durationOf, frame, uid, type Ease, type Media, type Sequence } from './types.ts'
import { easeKeys } from './CurveOps.ts'
import { editKeys, snapOffset, end, linked, moveClips, sameKey, trimClips, unlocked, type Point } from './timelineOps.ts'

export type Groups=Map<string,Point[]>
const EPS=1e-6
export const gainDb=(percent:number)=>percent<=0?-96:20*Math.log10(percent/100)
export const gainPercent=(db:number)=>db<=-96?0:Math.min(200,100*10**(db/20))
export const displayGain=(percent:number)=>percent<=0?'−∞':String(+gainDb(percent).toFixed(2))

export function playbackWindow(s:Sequence){
  const total=durationOf(s),unit=1/s.fps
  if(!s.workArea||total<=unit)return {start:0,end:total}
  const start=clamp(s.workArea.start,0,total-unit)
  return {start,end:clamp(s.workArea.end,start+unit,total)}
}
export function setWorkArea(s:Sequence,side:'in'|'out'|'move',at:number):Sequence{
  const total=durationOf(s),unit=1/s.fps
  if(!Number.isFinite(at)||total<unit)throw Error(ui("请先添加素材"))
  const t=clamp(frame(at,s.fps),0,total)
  let {start,end}=playbackWindow(s)
  if(side==='move'){
    const width=end-start
    start=clamp(t,0,total-width)
    end=start+width
  }else if(side==='in'){
    start=Math.min(t,total-unit)
    if(start+unit>end+EPS)end=total
  }else{
    end=Math.max(t,unit)
    if(end<start+unit-EPS)start=0
  }
  return {...s,workArea:{start,end}}
}

type Marker=NonNullable<Sequence['markers']>[number]
export function setMarker(s:Sequence,at:number,id?:string,name?:string):Sequence{
  if(!Number.isFinite(at))throw Error(ui("标记时间无效"))
  const time=clamp(frame(at,s.fps),0,86400)
  const all=s.markers??[]
  const prior=id?all.find(m=>m.id===id):all.find(m=>Math.abs(m.time-time)<EPS)
  if(id&&!prior)throw Error(ui("标记不存在"))
  const marker:Marker={id:prior?.id??uid(),time,name:(name?.trim()||prior?.name||ui("标记 ")+(all.length+1)).slice(0,96)}
  if(all.some(m=>m.id!==marker.id&&Math.abs(m.time-time)<EPS))throw Error(ui("此处已有标记"))
  if(prior?.time===time&&prior.name===marker.name)return s
  return {...s,markers:[...all.filter(m=>m.id!==marker.id),marker].sort((a,b)=>a.time-b.time)}
}
export const removeMarker=(s:Sequence,id:string):Sequence=>({...s,markers:s.markers?.filter(m=>m.id!==id)})
export function timelineTargets(s:Sequence,exclude?:Set<string>){
  const targets=[0,...(s.markers??[]).map(m=>m.time)]
  for(const c of s.clips)if(!exclude?.has(c.id)){
    targets.push(c.start,end(c))
    for(const keys of Object.values(c.keys))for(const k of keys)targets.push(c.start+k.t)
  }
  for(const cue of s.subtitles)if(!exclude?.has(cue.id))targets.push(cue.startSec,cue.endSec)
  return targets
}
// The hovered item itself must split, even when a longer linked item would
// otherwise allow a cut on its boundary. Collect snap targets once per edit.
export function razorTarget(s:Sequence){
  const targets=timelineTargets(s)
  const lockedLinks=new Set(s.clips.filter(c=>c.link&&s.tracks[c.track].locked).map(c=>c.link))
  return (item:Sequence['clips'][number]|Sequence['subtitles'][number],raw:number,playhead:number,threshold:number)=>{
    if('track' in item?s.tracks[item.track].locked||lockedLinks.has(item.link):s.subLocked)return
    const inside=(t:number)=>'track' in item
      ? t-item.start>=1/s.fps-EPS&&end(item)-t>=1/s.fps-EPS
      : t>item.startSec+.15&&t<item.endSec-.15 // splitSubtitleCue minimum
    const at=frame(raw,s.fps)
    if(!inside(at))return
    if(!threshold)return at
    const magnet=snapOffset([raw],targets,threshold)
    const snap=Math.abs(playhead-raw)<(magnet.line===undefined?threshold:Math.abs(magnet.delta))?playhead:magnet.line
    const result=snap===undefined?at:frame(snap,s.fps)
    return inside(result)?result:undefined
  }
}

export function alignToCursor(s:Sequence,ids:string[],edge:'in'|'out',trim:boolean,time:number,media:Media[]){
  const primary=s.clips.find(c=>c.id===ids[0])
  if(!primary)throw Error(ui("请选择片段"))
  const clips=linked(s.clips,ids)
  const delta=time-(edge==='in'?primary.start:end(primary))
  return trim?trimClips(s,clips,edge,delta,media):moveClips(s,clips,delta,0)
}

export function mergeGroups(base:Groups,added:Groups){
  const all=new Map(base)
  for(const [id,points] of added){
    const old=all.get(id)??[]
    const fresh=points.filter(p=>!old.some(q=>sameKey(q,p)))
    if(points.length)all.set(id,[...old,...fresh])
  }
  return all
}
// Geometry is measured once when the gesture starts. Keys on the first frame
// are drawn slightly inset; use their actual center rather than a rounded time.
export type Location={id:string;x:number;y:number;points:Point[]}
export function selectKeysInBox(items:Location[],x0:number,y0:number,x:number,y:number){
  const groups:Groups=new Map()
  for(const item of items){
    if(item.x<Math.min(x0,x)-5||item.x>Math.max(x0,x)+5||item.y<Math.min(y0,y)-5||item.y>Math.max(y0,y)+5)continue
    const old=groups.get(item.id)??[]
    old.push(...item.points)
    groups.set(item.id,old)
  }
  return groups
}
function checkGroups(s:Sequence,groups:Groups){
  const clips=s.clips.filter(c=>groups.has(c.id))
  if(!clips.length||clips.length!==groups.size)throw Error(ui("请选择关键帧"))
  if(!unlocked(s,clips))throw Error(ui("选中的关键帧包含锁定轨道"))
  return clips
}
export function easeSelection(s:Sequence,groups:Groups,ease:Ease):Sequence{
  checkGroups(s,groups)
  const mode=ease==='in'?'incoming':ease==='out'?'outgoing':ease
  return {...s,clips:s.clips.map(c=>groups.has(c.id)?easeKeys(c,groups.get(c.id)!,mode):c)}
}
export function deleteSelection(s:Sequence,groups:Groups){
  let out=s
  for(const c of checkGroups(s,groups))out=editKeys(out,c,groups.get(c.id)!,[])
  return out
}
export function moveSelection(s:Sequence,groups:Groups,seconds:number,copy=false){
  const clips=checkGroups(s,groups)
  let min=-Infinity,max=Infinity
  for(const c of clips){
    for(const p of groups.get(c.id)!){
      min=Math.max(min,-p.key.t);max=Math.min(max,c.duration-p.key.t)
    }
  }
  const delta=clamp(frame(seconds,s.fps),min,max)
  if(!Number.isFinite(delta))throw Error(ui("关键帧时间无效"))
  if(Math.abs(delta)<EPS)return {seq:s,groups}
  let seq=s
  const next:Groups=new Map()
  for(const c of clips){
    // UI selection stores identities (path + local time). Refresh values and
    // handles from this revision before moving a selection edited since capture.
    const points=groups.get(c.id)!.map(p=>{
      const key=c.keys[p.path]?.find(k=>sameKey(p,{path:p.path,key:k}))
      if(!key)throw Error(ui("关键帧已改变，请重新选择"))
      return {path:p.path,key}
    })
    const shifted=points.map(({path,key})=>({path,key:{...key,t:clamp(key.t+delta,0,c.duration)}}))
    const gone=copy?[]:points
    for(const p of shifted){
      const occupied=c.keys[p.path].some(key=>sameKey(p,{path:p.path,key})&&!gone.some(q=>sameKey(q,{path:p.path,key})))
      if(occupied)throw Error(ui("该位置已有关键帧"))
    }
    seq=editKeys(seq,c,gone,shifted)
    next.set(c.id,shifted)
  }
  return {seq,groups:next}
}

