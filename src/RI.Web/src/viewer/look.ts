export type Backdrop='theme'|'white'|'black'|'grey'|'charcoal'|'grid'|'custom'|'mellow'
export const backgrounds:Backdrop[]=['theme','white','grey','charcoal','black','grid','mellow','custom']
export const lookKey='ir.viewer.look.v1'
export type Look={
  mode:'ir'|'system'|'light'|'dark'; layout:'floating'|'fixed';skin:'mellow'|'plain'|'custom'
  background:Backdrop;canvas:string;bar:string;accent:string;ink:string
  opacity:number;radius:number;blur:number;autoHide:boolean;followFont:boolean;fileInfo:boolean
}
export const defaultLook:Look={mode:'ir',layout:'fixed',skin:'mellow',background:'theme',canvas:'#92969B',bar:'#18213B',
  accent:'#879CFB',ink:'#F9F9FF',opacity:85,radius:21,blur:20,autoHide:true,followFont:true,fileInfo:true}
export function cleanLook(input:unknown):Look{
 const out={...defaultLook}
 if(!input||typeof input!=='object')return out
 const p=input as Look
 if(['ir','system','light','dark'].includes(p.mode))out.mode=p.mode
 if(['mellow','plain','custom'].includes(p.skin))out.skin=p.skin
 if(p.layout==='floating')out.layout='floating'
 if(backgrounds.includes(p.background))out.background=p.background
 for(const k of ['bar','accent','ink','canvas'] as const)if(typeof p[k]==='string'&&/^#[\da-f]{6}$/i.test(p[k]))out[k]=p[k]
 for(const [k,min,max] of [['opacity',55,100],['blur',0,32],['radius',0,28]] as const)
   if(Number.isFinite(p[k]))out[k]=Math.max(min,Math.min(max,Math.round(p[k])))
 for(const k of ['autoHide','followFont','fileInfo'] as const)if(typeof p[k]==='boolean')out[k]=p[k]
 return out
}
export function readLook():Look{
 try{return cleanLook(JSON.parse(localStorage.getItem(lookKey)||'null'))}catch{return defaultLook}
}
export function toneOf(mode:Look['mode'],irDark:boolean,systemDark:boolean){
 return mode==='ir'?irDark:mode==='system'?systemDark:mode==='dark'
}
export function canvasPaint(look:Look,dark:boolean){
 return {white:'#ffffff',black:'#000000',grey:'#808080',charcoal:'#242528',grid:'repeating-conic-gradient(#B6B6BA 0% 25%, #e6e6e9 0% 50%) 0/24px 24px',
  theme:dark?'#111215':look.skin==='mellow'?'var(--iv-mist)':'#f3f4f8',custom:look.canvas,mellow:'var(--iv-mist)'}[look.background]
}
