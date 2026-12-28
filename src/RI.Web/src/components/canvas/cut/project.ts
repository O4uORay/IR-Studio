import { tr as ui } from '../../../utils/uiLanguage.ts'
import {isWeight} from '../../../utils/fontRender.ts'
import { createDefaultTextStyle } from '../../../utils/creativeLayers.ts'
import { DEFAULT_SUBTITLE_STYLE, newSubtitleId } from '../../../utils/srtSubtitles.ts'
import { validMatte } from '../../../utils/personMatte.ts'
import { validMask } from './geometry.ts'
import { validCutEffect } from './InspectorOps.ts'
import type { CutEffect } from './types.ts'
import { createDefaultParams } from '../../../utils/imageEffects.ts'
import { frame, uid, type Clip, type Kind, type Media, type Project, type Sequence } from './types.ts'
import { getValue } from './automation.ts'

export const kindNames:Record<Kind,string>={text:'文字',rect:'矩形',ellipse:'椭圆',solid:'纯色',adjustment:'调整图层',video:'视频',audio:'音频',image:'图片'}
export function sequence(n=1,width=1920,height=1080,fps=30):Sequence{
  return {id:uid(),name:ui("序列 ")+String(n).padStart(2,'0'),width,height,fps,clips:[],
    tracks:Array.from({length:4},(_,i)=>({name:ui("轨道 ")+(i+1),visible:true,locked:false,muted:false,solo:false,volume:100})),
    subtitles:[],subStyle:{...DEFAULT_SUBTITLE_STYLE},subVisible:true,subLocked:false}
}
export function fresh():Project{
  const s=sequence()
  return {version:1,sequences:[s],active:s.id,name:ui("未命名工程"),media:[]}
}
export function initialClipDuration(m:Media|undefined, fps:number) {
  return m&&(m.kind==='video'||m.kind==='audio') ? Math.max(1,Math.floor(m.durationSec*fps+1e-5))/fps : 5
}
export function newClip(s:Sequence,kind:Kind,at:number,m?:Media,track?:number):Clip{
  const start=Math.max(0,frame(at,s.fps))
  const duration=initialClipDuration(kind==='video'||kind==='audio'?m:undefined,s.fps)
  const fit=m?.width&&m.height?Math.min(s.width/m.width,s.height/m.height):1
  const shape=kind==='rect'||kind==='ellipse'
  const width=shape?s.width*.33:m?.width?m.width*fit:s.width
  const height=shape?s.height*.34:m?.height?m.height*fit:s.height
  const bottom=(kind==='adjustment'||kind==='text'||shape)?Math.max(-1,...s.clips.filter(c=>c.kind!=='audio'&&c.start<=start&&c.start+c.duration>start).map(c=>c.track))+1:0
  const lane=track??s.tracks.findIndex((r,i)=>i>=bottom&&!r.locked&&!s.clips.some(c=>c.track===i&&c.start<start+duration-1e-6&&c.start+c.duration>start+1e-6))
  if(!s.tracks[lane]||s.tracks[lane].locked)throw Error(ui("该位置没有可用轨道，请换一个时间或拖到空白处"))
  if(s.clips.some(c=>c.track===lane&&c.start<start+duration-1e-6&&c.start+c.duration>start+1e-6))throw Error(ui("轨道上已有片段，已保留原内容"))
  return {id:uid(),name:m?.name??ui(kindNames[kind]),kind,mediaId:m?.id,start,duration,track:lane,offset:0,speed:1,
    muted:false,volume:100,pan:0,audioIn:0,audioOut:0,fadeIn:0,fadeOut:0,transition:'fade',
    x:s.width/2,y:s.height/2,anchorX:50,anchorY:50,scaleX:100,scaleY:100,rotation:0,opacity:100,
    width,height,blendMode:'source-over',clipBelow:false,color:shape?'#6eaded':'#233651',radius:0,strokeColor:'#ffffff',strokeWidth:0,
    text:createDefaultTextStyle(ui("双击编辑文字")),effects:[],keys:{}}
}
export function addCaption(s:Sequence,at:number){
  if(s.subLocked)throw Error(ui("字幕轨已锁定"))
  const startSec=frame(at,s.fps)
  if(s.subtitles.some(c=>startSec>=c.startSec&&startSec<c.endSec))throw Error(ui("此处已有字幕，请移动播放头"))
  const endSec=Math.min(startSec+2.5,...s.subtitles.filter(c=>c.startSec>startSec).map(c=>c.startSec))
  return {id:newSubtitleId(),startSec,endSec,text:ui("输入字幕内容")}
}
export function serialize(p:Project){
  return JSON.stringify({...p,media:p.media.map(({thumb,peaks,mediaUrl,missing,...m})=>m)})
}
export function parseProject(json:string):Project{
  const p=JSON.parse(json) as Project
  p.media=p.media.map(m=>({...m,mediaUrl:'',peaks:undefined,thumb:undefined,missing:true}))
  validateProject(p)
  return p
}
function compatible(shape:unknown,actual:unknown):boolean{
  if(typeof shape==='number')return Number.isFinite(actual)
  if(Array.isArray(shape))return Array.isArray(actual)&&actual.length===shape.length&&shape.every((entry,i)=>compatible(entry,actual[i]))
  if(!shape||typeof shape!=='object')return typeof shape===typeof actual
  return !!actual&&typeof actual==='object'&&Object.entries(shape).every(([k,value])=>
    (k==='satSat'||k==='lumaSat')&&!Object.hasOwn(actual,k)||compatible(value,(actual as Record<string,unknown>)[k]))
}
function validNode(node:CutEffect){
  if(!validCutEffect(node))return false
  if(node.type==='transform')return true
  // Prism already validates variable-length RGB point arrays. Other effects
  // have fixed schemas. Check each required nested value before playback.
  return node.type==='toneCurve'||compatible(createDefaultParams(node.type),node.params)
}
export function validateProject(p:Project,previous?:Project){
  const check=(ok:unknown)=>{if(!ok)throw Error(ui("无法读取工程，格式或参数不受支持"))}
  const valid=(n:number,lo=0,hi=86400)=>Number.isFinite(n)&&n>=lo&&n<=hi
  check(p?.version===1&&typeof p.name==='string'&&Array.isArray(p.sequences)&&p.sequences.length&&Array.isArray(p.media))
  check(p.sequences.some(s=>s.id===p.active)&&new Set(p.sequences.map(s=>s.id)).size===p.sequences.length)
  const mediaIds=new Set<string>()
  for(const m of p.media){
    check(typeof m.id==='string'&&!mediaIds.has(m.id)&&typeof m.name==='string'&&typeof m.path==='string'&&['image','audio','video'].includes(m.kind))
    mediaIds.add(m.id)
  }
  for(const s of p.sequences){
    const old=previous?.sequences.find(v=>v.id===s.id)
    if(old===s && previous?.media===p.media)continue
    if(old){
      for(const [lane,r] of old.tracks.entries())if(r.locked){
        const list=(seq:Sequence)=>seq.clips.filter(c=>c.track===lane)
        if(JSON.stringify(list(s))!==JSON.stringify(list(old)))throw Error(ui("轨道已锁定"))
      }
      if(old.subLocked && (JSON.stringify(s.subtitles)!==JSON.stringify(old.subtitles)||JSON.stringify(s.subStyle)!==JSON.stringify(old.subStyle)))throw Error(ui("字幕轨已锁定"))
    }
    check(typeof s.id==='string'&&s.id.length>0&&typeof s.name==='string'&&valid(s.width,16,8192)&&valid(s.height,16,8192)&&s.width%2===0&&s.height%2===0&&valid(s.fps,1,120))
    check(s.tracks.length===4&&s.tracks.every(t=>valid(t.volume,0,200)&&typeof t.name==='string'&&[t.solo,t.visible,t.muted,t.locked].every(x=>typeof x==='boolean'))&&s.subStyle&&Array.isArray(s.subtitles))
    if(s.workArea!==undefined)check(s.workArea&&valid(s.workArea.start)&&valid(s.workArea.end)&&s.workArea.end>s.workArea.start)
    if(s.markers!==undefined){
      check(Array.isArray(s.markers)&&new Set(s.markers.map(m=>m.id)).size===s.markers.length)
      for(const m of s.markers)check(typeof m.name==='string'&&m.name.length<=96&&typeof m.id==='string'&&m.id&&valid(m.time))
    }
    check(typeof s.subStyle.fontFamily==='string'&&(s.subStyle.fontWeight===undefined||isWeight(s.subStyle.fontWeight)))
    const ids=new Set<string>()
    for(const c of s.clips){
      check(typeof c.name==='string'&&typeof c.id==='string'&&!!c.id&&!ids.has(c.id)&&Object.hasOwn(kindNames,c.kind)&&Number.isInteger(c.track)&&valid(c.track,0,3))
      ids.add(c.id)
      check(valid(c.duration,.0001)&&valid(c.start)&&valid(c.offset)&&valid(c.speed,.0625,16)&&valid(c.start+c.duration))
      check(!['video','audio','image'].includes(c.kind)||p.media.some(m=>m.id===c.mediaId&&(m.kind===c.kind||c.kind==='audio'&&m.kind==='video')))
      for(const k of ['x','y','rotation','scaleX','scaleY','width','height','anchorX','anchorY','opacity','volume','pan','audioIn','audioOut','fadeIn','fadeOut'] as const) check(Number.isFinite(c[k]))
      check([c.muted,c.clipBelow].every(v=>typeof v==='boolean')&&[c.fadeIn,c.fadeOut,c.audioIn,c.audioOut].every(d=>valid(d,0,c.duration+1e-5)))
      check(valid(c.opacity,0,100)&&valid(c.volume,0,200)&&valid(c.pan,-100,100))
      if(c.mask!==undefined) check(c.kind!=='audio'&&validMask(c.mask))
      if(c.cutout!==undefined) check(c.kind==='image'&&validMatte(c.cutout))
      check(new Set(c.effects.map(n=>n.id)).size===c.effects.length)
      check(c.width>=0&&c.height>=0&&Number.isFinite(c.radius)&&['fade','black','white','push','dissolve'].includes(c.transition))
      check(c.text?.fontWeight===undefined||isWeight(c.text.fontWeight))
      check(c.text&&compatible(createDefaultTextStyle(),c.text)&&typeof c.text.content==='string'&&c.effects.length<=48&&c.effects.every(validNode))
      for(const [path,ks] of Object.entries(c.keys)){
        const base=getValue(c,path)
        check(base!==undefined&&Array.isArray(ks)&&ks.every((k,i)=>valid(k.t,0,c.duration+.0001)&&(!i||k.t>ks[i-1].t)&&typeof k.value===typeof base&&
          (typeof k.value!=='number'||(Number.isFinite(k.value)&&
            (path==='opacity'||path.endsWith('.strength')?valid(k.value,0,100):path==='volume'?valid(k.value,0,200):path==='pan'?valid(k.value,-100,100):true)))&&['linear','hold','both','in','out','bezier'].includes(k.ease)&&
          (k.curve===undefined||(Array.isArray(k.curve)&&k.curve.length===4&&k.curve.every(n=>valid(n,0,1))))))
      }
    }
    for(let i=0;i<4;i++){
      let end=-1
      for(const c of s.clips.filter(c=>c.track===i).sort((a,b)=>a.start-b.start)){
        if(c.start<end-1e-6)throw Error(ui("同轨片段不能重叠"))
        end=c.start+c.duration
      }
    }
    for(const cue of s.subtitles){
      check(typeof cue.id==='string'&&!ids.has(cue.id)&&typeof cue.text==='string'&&valid(cue.startSec)&&valid(cue.endSec, cue.startSec)&&cue.endSec>cue.startSec)
      ids.add(cue.id)
    }
  }
  return p
}
export function fitDimensions(s:Sequence,width:number,height:number):Sequence{
  const rx=width/s.width,ry=height/s.height
  return {...s,width,height,clips:s.clips.map(c=>{
    const factor:Record<string,number>={x:rx,y:ry,width:rx,height:ry}
    if(c.kind==='image'||c.kind==='video')factor.width=factor.height=Math.min(rx,ry)
    const maskRatio={x:factor.width,y:factor.height,width:factor.width,height:factor.height,feather:Math.min(rx,ry),radius:Math.min(rx,ry)}
    const mask=c.mask?{...c.mask}:undefined
    if(mask?.origin)mask.origin={...mask.origin}
    if(mask)for(const k of Object.keys(maskRatio) as (keyof typeof maskRatio)[]){
      mask[k]*=maskRatio[k]
      if(mask.origin)mask.origin[k]*=maskRatio[k]
      factor['mask.'+k]=maskRatio[k]
    }
    const effects=c.effects.map(n=>{
      if(n.type!=='transform')return n
      factor['effects.'+n.id+'.params.x']=rx
      factor['effects.'+n.id+'.params.y']=ry
      return {...n,params:{...n.params,x:n.params.x*rx,y:n.params.y*ry}}
    })
    return {...c,mask,effects,x:c.x*rx,y:c.y*ry,width:c.width*factor.width,height:c.height*factor.height,
      keys:Object.fromEntries(Object.entries(c.keys).map(([p,ks])=>[p,factor[p]?ks.map(k=>({...k,value:Number(k.value)*factor[p]})):ks]))}
  })}
}
