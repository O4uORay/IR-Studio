import { tr as ui } from '../../../utils/uiLanguage.ts'
import {validPenPath} from '../../../utils/penPath.ts'
import type {Clip,TransformEffect,Sequence,GeoMask} from './types.ts'
import {clamp} from './types.ts'
export function effectMatrix(n:TransformEffect,s:Sequence){
  const t=clamp(n.strength/100,0,1),p=n.params
  const x=p.anchorX*s.width/100,y=p.anchorY*s.height/100
  return new DOMMatrix().translate(x+p.x*t,y+p.y*t).rotate(p.rotation*t)
    .scale(1+(p.scaleX/100-1)*t,1+(p.scaleY/100-1)*t).translate(-x,-y)
}
export function visualMatrix(c:Clip,s:Sequence):DOMMatrix{
  return c.effects.reduce((matrix,n)=>n.enabled&&n.type==='transform'?
    effectMatrix(n,s).multiply(matrix):matrix,new DOMMatrix())
}
export function replaceMask(c:Clip,mask:GeoMask):Clip {
  if(c.kind==='audio')throw Error(ui("音频不支持蒙版"))
  const {x,y,width,height,rotation,radius,feather,opacity}=mask
  return {...c,mask:{...mask,origin:{x,y,width,height,rotation,radius,feather,opacity}},keys:Object.fromEntries(Object.entries(c.keys).filter(([path])=>!path.startsWith('mask.')))}
}
export function validMask(m:GeoMask){
  if(m?.origin){
    const {x,y,width,height,rotation,radius,feather,opacity}=m.origin
    if(![x,y,width,height,rotation,radius,feather,opacity].every(Number.isFinite)||width<0||height<0||radius<0||feather<0||feather>2000||opacity<0||opacity>100)return false
  }
  return m&&(['ellipse','rect','roundRect'].includes(m.kind)||(m.kind==='path'&&validPenPath(m.path)&&m.path.length>0))&&typeof m.enabled==='boolean'&&typeof m.invert==='boolean'&&
    [m.x,m.y,m.width,m.height,m.radius,m.rotation,m.feather,m.opacity].every(Number.isFinite)&&m.width>=0&&m.height>=0&&
    m.radius>=0&&m.opacity>=0&&m.opacity<=100&&m.feather>=0&&m.feather<=2000
}
