import {resolveSkin,validColor,type Decor} from './skin.ts'
import type {Card} from './data.ts'

export type Look=Pick<Card,'skin'|'radius'|'dense'|'textOpacity'|'scale'|'shadow'|'border'|'animate'|'decor'|'tone'|'opacity'>
export type Preset={name:string;look:Look}
const number=(n:unknown,def:number,min:number,max:number)=>typeof n==='number'&&Number.isFinite(n)?Math.min(max,Math.max(min,Math.round(n))):def
const flag=(v:unknown,fallback:boolean)=>typeof v==='boolean'?v:fallback
export function cleanName(input:unknown){
  if(typeof input!=='string')return ''
  return input.replace(/[\x00-\x1F\\/:*?"<>|]/g,'').trim().slice(0,50)
}
// Whitelist only appearance. No date, title, journal, notes, paths, or source identifiers.
export function look(raw:Partial<Card>,external=false):Look{
  if(!raw||!resolveSkin(raw.skin??'mellow'))throw Error('Invalid skin')
  const d=raw.decor??{}
  const result:Decor={}
  const ranges={stroke:[1,1,4],lift:[22,0,70],zoom:[100,100,250],x:[50,0,100],y:[50,0,100],
    blur:[0,0,16],wash:[42,0,100],veil:[0,-70,70],size:[48,16,144],left:[86,0,100],top:[82,0,100],
    rotation:[0,-180,180],alpha:[86,0,100],fontWeight:[400,100,900]} as const
  for(const key of Object.keys(ranges) as (keyof typeof ranges)[]){
    const [v,min,max]=ranges[key];result[key]=number(d[key],v,min,max)
  }
  for(const key of ['paper','ink','accent','line'] as const)if(validColor(d[key]))result[key]=d[key]
  if(typeof d.fontFamily==='string'&&/^[\p{L}\p{M}\p{N} _-]{1,96}$/u.test(d.fontFamily))result.fontFamily=d.fontFamily
  if(!external)for(const key of ['image','sticker'] as const){
    const id=d[key]
    if(typeof id==='string'&&/^[a-f0-9]{64}$/i.test(id))result[key]=id
  }
  result.front=flag(d.front,false);result.compact=flag(d.compact,false)
  const skin=resolveSkin(raw.skin)??'mellow'
  const mode=raw.island?.tone??raw.tone
  return {skin,tone:mode==='light'||mode==='dark'?mode:'auto',opacity:number(raw.opacity,95,15,100),
    textOpacity:number(raw.textOpacity,100,60,100),scale:number(raw.scale,100,90,115),
    radius:raw.radius==null?undefined:number(raw.radius,22,10,32),dense:flag(raw.dense,skin==='minimal'),
    shadow:flag(raw.shadow,skin!=='minimal'),border:flag(raw.border,true),animate:flag(raw.animate,true),decor:result}
}
export function unpack(input:string){
  if(input.length>8000000)throw Error('File too large')
  const data=JSON.parse(input)
  if(data?.format!=='ir.widget.v1'||!data.look||typeof data.look!=='object'||!cleanName(data.name))throw Error('Invalid skin')
  const preset={name:cleanName(data.name),look:look(data.look,true)}
  const pixels:Partial<Record<'image'|'sticker',string>>={}
  for(const key of ['image','sticker'] as const){
    const picture=data.pixels?.[key]
    if(picture==null)continue
    if(typeof picture!=='string'||!picture.startsWith('data:image/png;base64,iVBORw0KGgo')||picture.length>5500000)throw Error('Invalid picture')
    pixels[key]=picture
  }
  return {preset,pixels}
}
