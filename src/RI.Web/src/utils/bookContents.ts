// Headings are projected from text, never serialized. Only explicit entries
// follow stable block IDs and UTF-16 offsets through edits and .irbook transport.
import type { Block, ContentsEntry } from './notebookBookshelfModel.ts'
import type { Place } from './bookshelfStore.ts'

export type Chapter = ContentsEntry & {
  key:string
  manual?:number
  parent?:string
  hasChildren:boolean
}
type Sheet = {anchor:()=>Place}

export function contentsFor(blocks:Block[], manual:ContentsEntry[] = []) {
  const order=new Map(blocks.map((block,i)=>[block.id,i]))
  const compare=(a:Place,b:Place)=>
    ((order.get(a.id)??-1)-(order.get(b.id)??-1)) || (a.offset-b.offset)
  const entries:Chapter[]=[]
  for(const block of blocks)if(block.kind==='text') {
    for(const hit of block.text.matchAll(/^(#{1,3})[ \t]+([^\r\n]+)/gm)) {
      const label=hit[2].trim()
      if(label)entries.push({
        key:'h:'+block.id+':'+hit.index,id:block.id,offset:hit.index!,label,
        level:hit[1].length as Chapter['level'],hasChildren:false
      })
    }
  }
  for(const [i,entry] of manual.entries()) {
    if(order.has(entry.id))entries.push({...entry,key:'m:'+i,manual:i,hasChildren:false})
  }
  if(manual.length)entries.sort(compare)
  const stack:Chapter[]=[]
  for(const item of entries){
    while(stack.length&&stack.at(-1)!.level>=item.level)stack.pop()
    const parent=stack.at(-1)
    if(parent){parent.hasChildren=true;item.parent=parent.key}
    stack.push(item)
  }
  function chapterAt(place:Place) {
    let lo=0,hi=entries.length
    while(lo<hi){
      const mid=(lo+hi)>>>1
      if(compare(entries[mid],place)<=0)lo=mid+1
      else hi=mid
    }
    return entries[lo-1]
  }
  // Resolving a continuation anchor can measure text. Memoize each page
  // visited during this pass instead of walking every page per chapter.
  function pageNumbers(pages:Sheet[]) {
    const measured=new Map<number,Place>()
    const numbers=new Map<string,number>()
    for(const item of entries){
      let lo=1,hi=pages.length
      while(lo<hi){
        const mid=(lo+hi)>>>1
        let anchor=measured.get(mid)
        if(!anchor){anchor=pages[mid].anchor();measured.set(mid,anchor)}
        if(compare(anchor,item)<=0)lo=mid+1
        else hi=mid
      }
      numbers.set(item.key,lo)
    }
    return numbers
  }
  return {entries,chapterAt,pageNumbers}
}

export function visibleContents(entries:Chapter[],collapsed:ReadonlySet<string>){
  if(!collapsed.size)return entries
  const hidden=new Set<string>()
  return entries.filter(row=>{
    if(!row.parent||!hidden.has(row.parent)&&!collapsed.has(row.parent))return true
    hidden.add(row.key)
    return false
  })
}

// A change to the paragraph before a manual entry must not move the entry
// into inserted text. No offsets outside the modified range are lost.
export function remapContents(items:ContentsEntry[]|undefined, before:Block[], after:Block[]){
  if(!items?.length)return items
  const oldById=new Map(before.map(b=>[b.id,b]))
  const newById=new Map(after.map(b=>[b.id,b]))
  const edits=new Map<string,{start:number;end:number;delta:number}>()
  return items.filter(i=>newById.has(i.id)).map(item=>{
    const a=oldById.get(item.id), b=newById.get(item.id)
    if(a?.kind!=='text'||b?.kind!=='text'||a.text===b.text)return item
    let edit=edits.get(item.id)
    if(!edit){
      let start=0,end=a.text.length
      const delta=b.text.length-end
      while(start<Math.min(a.text.length,b.text.length)&&a.text[start]===b.text[start])start++
      while(end>start&&end+delta>start&&a.text[end-1]===b.text[end+delta-1])end--
      edit={start,end,delta}
      edits.set(item.id,edit)
    }
    const offset=item.offset===0||item.offset<edit.start ? item.offset :
      item.offset>=edit.end ? item.offset+edit.delta : edit.start
    return offset===item.offset?item:{...item,offset}
  })
}
