import type { AnyEffectNode } from '../../../utils/imageEffects.ts'
import type { TextLayerStyle, CreativeBlendMode } from '../../../utils/creativeLayers.ts'
import type { SubtitleCue, SubtitleTrackStyle } from '../../../utils/srtSubtitles.ts'

export type Kind = 'video'|'audio'|'image'|'rect'|'ellipse'|'solid'|'text'|'adjustment'
export type Ease = 'linear'|'in'|'out'|'both'|'hold'|'bezier'
export type Value = number|string
export type Key = { t:number; value:Value; ease:Ease; curve?:[number,number,number,number] }
export type Keys = Record<string,Key[]> // seconds local to clip. effects.<nodeId>.params.exposure
export type Transition = 'fade'|'black'|'white'|'dissolve'|'push'
export type CutTool = 'pen'|'select'|'hand'|'zoom'|'razor'|'anchor'|'rotate'|'rect'|'roundRect'|'ellipse'|'text'
export type ShapeTool = 'rect'|'roundRect'|'ellipse'
export type MaskOrigin={x:number;y:number;width:number;height:number;radius:number;rotation:number;opacity:number;feather:number}
export type GeoMask = { origin?:MaskOrigin;kind:ShapeTool|'path';path?:import('../../../utils/penPath.ts').PenPath; x:number;y:number;width:number;height:number;rotation:number;radius:number;feather:number;opacity:number;invert:boolean;enabled:boolean }
export type TransformParams = { x:number;y:number;scaleX:number;scaleY:number;rotation:number;anchorX:number;anchorY:number;opacity:number }
export type TransformEffect = { id:string; type:'transform'; name:string; enabled:boolean; strength:number; params:TransformParams }
export type CutEffect = AnyEffectNode|TransformEffect
export type Clip = {
  mask?:GeoMask
  cutout?:import('../../../utils/personMatte.ts').PersonMatte
  id:string; kind:Kind; name:string; mediaId?:string; track:number // 0 bottom,3 top
  start:number; duration:number; offset:number; speed:number // seconds
  link?:string; muted:boolean; volume:number; pan:number // volume % 0..200 pan -100..100
  audioIn:number; audioOut:number; fadeIn:number; fadeOut:number // seconds
  transition:Transition // dissolve / push incoming, uses previous adjacent clip's extended last frame if no handle
  x:number; y:number; anchorX:number; anchorY:number; scaleX:number; scaleY:number // x,y project px, anchor and scale %, default 50/100
  rotation:number; opacity:number; blendMode:CreativeBlendMode; clipBelow:boolean
  width:number; height:number; radius:number; color:string; strokeColor:string; strokeWidth:number
  text:TextLayerStyle; effects:CutEffect[]; keys:Keys
}
export type WaveBins = {channels:1|2;secondsPerBin:number;data:Uint8Array}
export type Media = {
  id:string; path:string; name:string; kind:'video'|'audio'|'image'; durationSec:number
  width:number; height:number; fps:number; hasAudio:boolean; mediaUrl:string; audioChannels?:number; peaks?:number[]|WaveBins; thumb?:string; missing?:boolean
}
export type Track = { name:string; visible:boolean; locked:boolean; muted:boolean; solo:boolean; volume:number }
export type Sequence = {
  workArea?:{start:number;end:number}
  markers?:{id:string;time:number;name:string}[]
  id:string; name:string; width:number; height:number; fps:number
  clips:Clip[]; tracks:Track[]; subtitles:SubtitleCue[]; subStyle:SubtitleTrackStyle; subVisible:boolean; subLocked:boolean
}
export type Project = { version:1; name:string; sequences:Sequence[]; active:string; media:Media[] }
export interface CutProps {
  cacheRanges?: [number,number][]
  spaceHeld?:boolean
  handDrag?:()=>void
  penOverlay?:(view:{factor:number;canvas:HTMLCanvasElement|null;pan:{x:number;y:number};zoom:number})=>import('react').ReactNode
  previewDraft?:(s:Sequence|null)=>void
  tool?:CutTool
  setTool?:(tool:CutTool)=>void
  maskMode?:boolean
  showControls?:boolean
  drawMask?:(mask:GeoMask)=>void
  draw?:(kind:ShapeTool|'text',x:number,y:number,w:number,h:number)=>void
  openCutout?:(id:string)=>void
  openEffects?:(id:string,x?:number,y?:number)=>void
  curveVisible?:boolean
  toggleCurve?:()=>void
  registry:import('../../../utils/imageCpuPipeline.ts').LutRegistry
  registerLut:(id:string,lut:import('../../../utils/cubeLut.ts').ParsedCubeLut)=>void
  seq:Sequence; media:Media[]; time:number; playing:boolean; selected:string[] // clip ids or subtitle id; first = primary
  select:(ids:string[])=>void; seek:(time:number)=>void
  commit:(next:Sequence,mergeKey?:string)=>void // rapid edits with same key coalesced
  notice:(message:string)=>void
  drop:(data:DataTransfer,track:number,time:number,replace?:boolean)=>void
}
export const uid = () => crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-')
export const frame = (time:number,fps:number) => Math.round(time*fps)/fps
export const clamp = (n:number,min:number,max:number) => Math.max(min,Math.min(max,n))
export const durationOf = (s:Sequence) => Math.max(0,...s.clips.map(c=>c.start+c.duration),...s.subtitles.map(c=>c.endSec))

