import type {Media,Sequence} from './types.ts'
import {durationOf,frame} from './types.ts'
import {initialClipDuration,newClip} from './project.ts'
import {replaceMedia} from './replaceMedia.ts'
import {tr as ui} from '../../../utils/uiLanguage.ts'

export type Placement='append'|'cursor'|'overlay'|'replace'|'new'
export type CutRequest={paths?:string[];path?:string;seconds?:number;place?:boolean;placement?:Placement;project?:{path:string;json:string};range?:{start:number;end:number}}

// Snap the in point once and retain only whole frames up to the real end.
// Placement, collision checks and the final source offset all use this interval.
function selectedFrames(item:Media,fps:number,range:CutRequest['range']){
 if(!range||item.kind==='image')return
 const offset=frame(range.start,fps)
 const count=Math.floor((Math.min(range.end,item.durationSec)-offset)*fps+1e-6)
 if(!Number.isFinite(offset+count)||range.start<0||range.end>item.durationSec+.05||
    range.end-range.start+1e-6<1/fps||count<1)throw Error(ui('请检查片段范围'))
 return {offset,duration:count/fps}
}

// Build a private sequence. Callers submit this together with the media import
// as one revision-checked transaction, including when it fails part way.
export function placeMedia(s:Sequence,items:Media[],at:number,selected:string[],placement:Placement,range?:CutRequest['range']){
 if(!items.length)throw Error(ui('没有可导入素材'))
 if(placement==='replace'){
  if(items.length!==1||selected.length!==1)throw Error(ui('请先选中一个可替换的片段'))
  const seq=replaceMedia(s,selected[0],items[0],selectedFrames(items[0],s.fps,range))
  return {seq,ids:selected,time:seq.clips.find(c=>c.id===selected[0])!.start}
 }
 let cursor=placement==='append'?durationOf(s):placement==='new'?0:frame(at,s.fps)
 const start=cursor,ids:string[]=[]
 let seq=s
 for(const item of items){
  const slice=selectedFrames(item,s.fps,range)
  const source=slice?{...item,durationSec:slice.duration}:item
  const end=cursor+initialClipDuration(source,s.fps)
  let lane:number|undefined
  if(placement==='overlay'){
   const overlapping=seq.clips.filter(c=>c.start<end-1e-6&&c.start+c.duration>cursor+1e-6)
   const above=1+Math.max(-1,...overlapping.filter(c=>c.kind!=='audio').map(c=>c.track))
   lane=seq.tracks.findIndex((track,i)=>i>=above&&!track.locked&&track.visible&&!overlapping.some(c=>c.track===i))
   if(lane<0)throw Error(ui('上方没有可用轨道，原内容已保留'))
  }
  let clip=newClip(seq,item.kind,cursor,source,lane)
  if(slice)clip={...clip,...slice}
  if(placement==='overlay')clip={...clip,x:seq.width*.77,y:seq.height*.74,scaleX:36,scaleY:36}
  seq={...seq,clips:[...seq.clips,clip]}
  ids.push(clip.id);cursor+=clip.duration
 }
 return {seq,ids,time:start}
}
