import type { Asset } from '../types'

export type Kind = 'exact' | 'visual'
export type Mode = 'strict' | 'standard' | 'loose'
export type Photo = {
  id:number; path:string; name:string; width:number; height:number; bytes:number
  ai:string; thumb:string; preview:string; score:number
}
export type Summary = {
  revision:number; count:number; groups:number; exact:number; visual:number; ignored:number; cacheFailures?:number
  stats:{total:number; cached:number; originals:number; failed:number}
}
export type Group = {id:string; kind:Kind; keep:Photo; score:number; count:number; bytes:number; maxPixels:number}
export type Review = {count:number; bytes:number; items:Photo[]; ticket:string}
export type Options = {
  seed:number; excluded:Set<number>; close:()=>void; assets:Map<string,Asset>
  suspended:boolean; menuOpen:boolean; dismissMenu:()=>void
  preview:(asset:Asset)=>void; menu:(x:number,y:number,asset:Asset)=>void
  toast:{message:string;undo?:()=>void}|null
  onTrashed:(paths:ReadonlySet<string>)=>Promise<boolean>
}
export const groupLimit=16, memberLimit=32, reviewLimit=40
export const pageCount=(count:number,limit:number)=>Math.max(1,Math.ceil(count/limit))
export function firstKind(summary:Summary,preferred:Kind='exact'):Kind{
  if(summary[preferred]||!summary.groups)return preferred
  return preferred==='exact'?'visual':'exact'
}

export type Pair = readonly [Photo,Photo]
export type Side = 0|1

// Choose a side, then a candidate. Choosing the opposite frame swaps them.
export function assign(pair:Pair,side:Side,photo:Photo):Pair{
  if(pair[side].id===photo.id)return pair
  if(pair[1-side].id===photo.id)return [pair[1],pair[0]]
  return side===0?[photo,pair[1]]:[pair[0],photo]
}
export const pixels=(p:Photo)=>p.width*p.height
export function folder(p:Photo){
  const cut=Math.max(p.path.lastIndexOf('/'),p.path.lastIndexOf('\\'))
  return cut<0?'':p.path.slice(0,cut===2&&p.path[1]===':'?3:cut)
}
export function canShow(p:Photo,assets:Map<string,Asset>,excluded:Set<number>){
  const current=assets.get(p.path)
  return current?.id===p.id&&!current.hidden&&!excluded.has(p.id)?current:undefined
}

type SelectionEntry={kind:Kind;keep?:boolean}
export type Selection=ReadonlyMap<number,SelectionEntry>
export function toggle(picked:Selection,group:Group,id:number):Selection{
  const next=new Map(picked)
  if(!next.delete(id))next.set(id,{kind:group.kind,keep:group.keep.id===id})
  return next
}
// The host supplies *all* copy IDs in scope, including off-screen pages.
// Never union them with a previous manual selection of a keeper in that scope.
export function applyCopies(picked:Selection,kind:Kind,ids:readonly number[],group?:Group):Selection{
  const next=new Map(picked)
  if(group)next.delete(group.keep.id)
  else for(const [id,record] of next)if(record.kind===kind)next.delete(id)
  for(const id of ids)if(id!==group?.keep.id)next.set(id,{kind})
  return next
}
export function omit(picked:Selection,ids:Iterable<number>):Selection{
  const next=new Map(picked)
  for(const id of ids)next.delete(id)
  return next
}
export function selectionPaths(ids:ReadonlySet<number>,assets:Map<string,Asset>,excluded:Set<number>){
  const paths=new Set<string>()
  for(const p of assets.values())if(ids.has(p.id)&&!p.hidden&&!excluded.has(p.id))paths.add(p.path)
  return paths
}
