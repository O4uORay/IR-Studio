import type { CreativeLayer } from './creativeLayers.ts'

export type FontStyle = {fontFamily:string; fontWeight?:number; bold?:boolean; italic?:boolean}
export const builtins = [
  {family:'Source Han Sans VF', name:'思源黑体 VF',file:'SourceHanSans-VF.ttf'},
  {family:'Source Han Serif VF', name:'思源宋体 VF',file:'SourceHanSerif-VF.otf'}
] as const
// Old project and preference values stay intact in storage. Resolve the
// discontinued regional family only at the point a name is actually used.
export function resolveBundledFamily(name: string): string {
  return /^(?:Source[ -]?Han[ -]?Sans[ -]?SC[ -]?VF|思源黑[体體] [简簡][体體] VF)$/i.test(name.trim())
    ? builtins[0].family : name
}
export const isWeight=(n:unknown):n is number=>typeof n==='number'&&Number.isInteger(n)&&n>=1&&n<=1000
export function weightOf(style:Pick<FontStyle,'fontWeight'|'bold'>){
  return isWeight(style.fontWeight)?style.fontWeight:style.bold?700:400
}
export const quoteFamily=(name:string)=>'"'+name.replace(/[\u0000-\u001f\u007f]/g,' ').replace(/["\\]/g,'\\$&')+'"'
const generic = /^(sans-serif|serif|monospace|cursive|fantasy|system-ui|ui-serif|ui-sans-serif|ui-monospace|ui-rounded|emoji|math|fangsong)$/i
// CUT-03 and earlier allow CSS stacks in some text presets. Keep fallback order,
// including quoted names that contain punctuation.
export function familyParts(value:string){
  return (value.match(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^,]+/g)??[])
    .map(v=>v.trim().replace(/^(["'])(.*)\1$/,'$2').replace(/\\(["'\\])/g,'$1')).filter(Boolean).map(resolveBundledFamily)
}
export function primaryFamily(value:string){return familyParts(value)[0]||'Microsoft YaHei UI'}
export function fontStack(value:string){
  const parts=familyParts(value)
  if(!parts.length)parts.push('Microsoft YaHei UI')
  const stack=parts.map(s=>generic.test(s)?s:quoteFamily(s))
  if(!parts.some(s=>generic.test(s)))stack.push('sans-serif')
  return stack.join(', ')
}
export function canvasFont(style:FontStyle,px:number){
  return (style.italic?'italic ':'normal ')+weightOf(style)+' '+px+'px '+fontStack(style.fontFamily)
}
// Only bundled faces need asynchronous download from the local WebView host.
// Do not hold up playback for a complete Windows catalog query.
const pending = new Map<string,Promise<void>>()
export function ensureFont(style:FontStyle):Promise<void>|undefined {
  if(typeof document==='undefined'||!document.fonts||!/Source[ -]?Han|思源/i.test(style.fontFamily))return
  const families=familyParts(style.fontFamily)
  const face=builtins.find(b=>families.includes(b.family))
  if(!face)return
  let work=pending.get(face.family)
  if(!work){
    work=document.fonts.load('400 18px '+quoteFamily(face.family),'IR 字').then(()=>{}).catch(error=>{
      pending.delete(face.family)
      throw Error('加载字体失败 · '+face.name+' · '+String(error))
    })
    pending.set(face.family,work)
  }
  return work
}
export async function ensureLayersFonts(layers?:readonly CreativeLayer[]){
  if(!layers?.length)return
  await Promise.all(layers.filter(l=>l.visible&&l.kind==='text'&&l.text).map(l=>ensureFont(l.text!)))
}
