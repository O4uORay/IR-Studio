import {createDefaultTextStyle} from '../../../utils/creativeLayers.ts'
import {getValue,setValue} from './automation.ts'
import {resetEffect} from './InspectorOps.ts'
import type {Clip,Key,Sequence,Value} from './types.ts'
import {withClip} from './timelineOps.ts'

// Clip transforms are in composition pixels, extra transforms use offsets.
export function propertyDefault(s:Sequence,c:Clip,path:string):Value|undefined{
  if(path.startsWith('effects.')){
    const id=path.split('.')[1]
    if(!c.effects.some(f=>f.id===id))return
    return getValue(resetEffect(c,id),path)
  }
  if(path.startsWith('mask.')&&c.mask){
    // Old masks predate origin metadata. Fall back to a centered clip-sized mask.
    const base={...c.mask,x:0,y:0,width:c.width,height:c.height,radius:0,rotation:0,opacity:100,feather:0,...c.mask.origin}
    return getValue({...c,mask:base},path)
  }
  if(path.startsWith('text.')){
    if(path==='text.content')return
    return getValue({...c,text:createDefaultTextStyle()},path)
  }
  const shape=c.kind==='rect'||c.kind==='ellipse'
  const values:Record<string,Value>={
    x:s.width/2,y:s.height/2,scaleX:100,scaleY:100,anchorX:50,anchorY:50,opacity:100,
    volume:100,pan:0,rotation:0,strokeWidth:0,strokeColor:'#ffffff',radius:0,
    color:shape?'#6eaded':'#233651'
  }
  if(shape){values.width=s.width*.33;values.height=s.height*.34}
  return Object.hasOwn(values,path)?values[path]:undefined
}

export function resetProperty(s:Sequence,c:Clip,paths:string[]){
  if(!paths.length||s.tracks[c.track]?.locked||!s.clips.includes(c))return
  const animated=paths.some(path=>c.keys[path]?.length)
  // An animated pair is one read-only projection. Never feed this sequence
  // to the session, its history or the file/preview-cache writers.
  const keys=animated?{...c.keys}:c.keys
  if(animated)for(const path of paths)delete keys[path]
  let next=animated?{...c,keys}:c
  for(const path of paths){
    const value=propertyDefault(s,c,path)
    if(value===undefined||typeof value!==typeof getValue(c,path))return
    next=setValue(next,path,0,value)
  }
  return {animated,seq:next===c?s:withClip(s,next)}
}

// A non-linear interval is stored on its left key but owns both endpoints.
// Keep this separate from the tangent-specific interpolation selector.
export function curved(key?:Key){
  if(!key||key.ease==='hold'||key.ease==='linear')return false
  const p=key.curve
  return key.ease!=='bezier'||!p||Math.abs(p[0]-p[1])>1e-6||Math.abs(p[2]-p[3])>1e-6
}
export function keyIcon(list:Key[],index:number){
  const before=list[index-1],after=index<list.length-1?list[index]:undefined
  if(after?.ease==='hold')return 'hold'
  if(curved(before)||curved(after))return 'hourglass'
  return !after&&before?.ease==='hold'?'hold':'diamond'
}
