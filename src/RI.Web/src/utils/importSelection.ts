export const IMPORT_PAGE_SIZE=36
export type PickerView='list'|'grid'
export function normalizePickerView(input:unknown):PickerView{
  return input==='grid'?'grid':'list'
}
export type PickerSort='name'|'modified'|'type'|'size'
export type PickerOrder={sort:PickerSort;descending:boolean}
export function nextPickerOrder(current:PickerOrder,sort:PickerSort):PickerOrder{
  return {sort,descending:sort===current.sort&&!current.descending}
}

export type AddMode='dialog'|'files'|'direct'|'mixed'
export const isAddMode=(value:unknown):value is AddMode=>
  value==='dialog'||value==='direct'||value==='files'||value==='mixed'

// Counts cover all pages. Hidden rows outside the recursive scope never count.
export function countSelected(eligible:readonly number[],excluded:ReadonlySet<number>){
  if(!excluded.size)return eligible.length
  let count=0
  for(const index of eligible)if(!excluded.has(index))count++
  return count
}

export function updateExclusions(excluded:ReadonlySet<number>,ids:readonly number[],mode:'yes'|'no'|'invert'){
  const next=new Set(excluded)
  for(const id of ids){
    if(mode==='yes'||(mode==='invert'&&excluded.has(id)))next.delete(id)
    else next.add(id)
  }
  return next
}
export function selectionRange<T>(matches:readonly T[],anchor:T|undefined,index:T):T[]{
  const a=anchor===undefined?-1:matches.indexOf(anchor),b=matches.indexOf(index)
  return a<0||b<0?[index]:matches.slice(Math.min(a,b),Math.max(a,b)+1)
}

export type Entry = {
  id:string;name:string;kind:'folder'|'image'|'audio'|'video';ancestorIds?:string[]
  role?:'drive'|'desktop'|'downloads'|'pictures'|'recent'
  path?:string;parent?:string;disabled?:boolean;url?:string;bytes?:number;durationSec?:number
  extension?:string;modifiedMs?:number
}
export type DirectoryPage={
  id:string;name:string;path?:string;ancestors:Entry[];entries:Entry[];hasMore:boolean
  reason?:'root'|'recent'|'denied'|'empty'|'changed';hasMedia:boolean;hasFolders:boolean;skipped:number;errors:number
}
export type MixedChoice={sources:Map<string,Entry>; omitted:Set<string>; recursive:boolean}

export function emptyChoice(recursive=true):MixedChoice{
  return {sources:new Map(),omitted:new Set(),recursive}
}
export function coveredByFolder(choice:MixedChoice,entry:Entry){
  return (entry.ancestorIds??[]).some((id,depth)=>(choice.recursive||depth===0)&&choice.sources.get(id)?.kind==='folder')
}
export function folderState(choice:MixedChoice,entry:Entry) {
  if(choice.sources.has(entry.id))return true
  for(const item of choice.sources.values())if(item.ancestorIds?.includes(entry.id))return 'mixed' as const
  return false
}

export function entryState(choice:MixedChoice,item:Entry){
  if(item.kind==='folder')return folderState(choice,item)
  return !choice.omitted.has(item.id)&&(choice.sources.has(item.id)||coveredByFolder(choice,item))
}

export function changeChoice(choice:MixedChoice,items:Entry[],action:'toggle'|'pin'|'select'|'remove'|'uncheck'):MixedChoice{
  const sources=new Map(choice.sources),omitted=new Set(choice.omitted)
  for(const entry of items){
    const key=entry.id
    if(entry.disabled||entry.role==='drive'||entry.role==='recent')continue
    const isFile=entry.kind!=='folder'
    if(action==='uncheck'){
      sources.delete(key)
      if(isFile&&coveredByFolder(choice,entry))omitted.add(key)
    }else if(action==='remove')sources.delete(key)
    else if(isFile&&action==='toggle'&&coveredByFolder(choice,entry)){
      if(omitted.has(key))omitted.delete(key)
      else omitted.add(key)
    }else if(action==='select'||!sources.has(key)||(action==='toggle'&&omitted.has(key))){
      sources.set(key,entry)
      omitted.delete(key)
    }else sources.delete(key)
  }
  return sources.size?{...choice,sources,omitted}:emptyChoice(choice.recursive)
}

// No name, path, URL or page-relative index crosses the bridge on quick add.
export function mixedSources(choice:MixedChoice,current:boolean){
  return {ids:[...choice.sources.keys()],current,omitted:[...choice.omitted]}
}
export function knownSelectionCount(choice:MixedChoice){
  let total=0
  for(const entry of choice.sources.values()){
    if(entry.kind==='folder')return // The number of distinct descendants is unknown.
    if(!choice.omitted.has(entry.id))total++
  }
  return total
}

// Never transfer numeric indices between plans. Map to stable session IDs
// before a scope change, then derive the new exclusion list from those IDs.
export function planExclusions(keys:readonly string[],omitted:ReadonlySet<string>){
  const result=new Set<number>()
  if(omitted.size)keys.forEach((k,i)=>{if(omitted.has(k))result.add(i)})
  return result
}
export function replaceOmissions(omitted:ReadonlySet<string>,keys:readonly string[],indices:ReadonlySet<number>){
  const next=new Set(omitted)
  keys.forEach((key,i)=>{if(indices.has(i))next.add(key);else next.delete(key)})
  return next
}

// Selection and navigation are local operations. A subfolder is a valid
// candidate until an explicit review or submission resolves its contents.
export function quickDirectoryReason(page:DirectoryPage|undefined,recursive:boolean):DirectoryPage['reason']|'loading'{
  if(!page)return 'loading'
  if(page.reason)return page.reason
  if(page.hasMedia||(recursive&&page.hasFolders))return
  return page.errors?'denied':'empty'
}

// A direct count is exact only when this whole layer is present and every
// child has finished reporting a flat inventory. Never count search hits
// as a directory or start a recursive walk just for a label.
export function currentCount(page:DirectoryPage,recursive:boolean,
  stats:ReadonlyMap<string,{count?:number;hasChildren?:boolean;denied?:boolean}>,wholeLayer:boolean){
  if(!wholeLayer||page.hasMore)return
  let total=0
  for(const row of page.entries){
    if(row.kind!=='folder'){total++;continue}
    if(!recursive)continue
    const child=stats.get(row.id)
    if(child?.count==null||child.hasChildren||child.denied)return
    total+=child.count
  }
  return total
}
