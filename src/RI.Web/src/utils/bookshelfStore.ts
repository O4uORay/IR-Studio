import { useSyncExternalStore } from 'react'
import { flushHostUiSettings, saveHostUiSettings, hostSettingsAvailable } from './safeStorage'
import { loadShelf, restore, type Shelf } from './notebookBookshelfModel'

let state = {journal:null as {day?:string;capture?:number}|null,art:false,active:false, shelf:null as Shelf|null, status:'正在读取…'}
const listeners = new Set<()=>void>()
function set(patch:Partial<typeof state>) {
  state={...state,...patch}
  listeners.forEach(f=>f())
}
const subscribe=(fn:()=>void)=>{ listeners.add(fn); return ()=>{listeners.delete(fn)} }
export const useShelfActive = ()=>useSyncExternalStore(subscribe,()=>state.active)
export const useShelf = ()=>useSyncExternalStore(subscribe,()=>state)
let timer:number, revision=0
let ready=false, raw:unknown
export type Place={id:string;offset:number}
let places:Record<string,Place>={}
export function allPlaces(){return {...places}}
// importPortable has already committed the entire shelf and its resources.
// Never queue another broad write while the user starts editing the new copy.
export function acceptImportedShelf(shelf:Shelf,positions?:Record<string,Place>){
  revision++
  clearTimeout(timer)
  if(positions)places=positions
  raw=undefined
  set({shelf,status:'已保存'})
}
export function readPlace(book:string) { return places[book] }
export function rememberPlace(book:string,place:Place) {
  if(!ready || !state.shelf || (places[book]?.id===place.id && places[book].offset===place.offset))return
  places={...places,[book]:place}
  saveHostUiSettings({bookPositionsV1:places})
}
export function hydrateBooks(value:unknown,positions?:Record<string,Place>) {
  places=positions??{}
  if(!hostSettingsAvailable()){ set({status:"无法连接本地存储，请重新打开应用"}); return }
  raw=value
  ready=true
  if(state.active) openShelf(true)
}
export function writeShelf(shelf:Shelf) {
  if(state.shelf && shelf.books.length<state.shelf.books.length){
    const ids=new Set(shelf.books.map(b=>b.id))
    places=Object.fromEntries(Object.entries(places).filter(([id])=>ids.has(id)))
    saveHostUiSettings({bookPositionsV1:places})
  }
  const ticket=++revision
  set({shelf,status:'正在保存…'})
  saveHostUiSettings({bookshelfV1:shelf})
  clearTimeout(timer)
  timer=window.setTimeout(()=>{
    void flushHostUiSettings().then(()=>{if(ticket===revision)set({status:'已保存'})},
      ()=>{if(ticket===revision)set({status:'保存失败，点击重试'})})
  },220)
}
export function openJournal(day?:string,quick=false) {
  set({journal:{day,capture:quick?Date.now():undefined},active:false,art:false})
}
export function openShelf(active:boolean,art=active && state.active && state.art) {
  set({active,art,journal:null})
  if(active && ready && !state.shelf) {
    ensureShelfLoaded()
  }
}
export function ensureShelfLoaded():Shelf|null {
  if(state.shelf) return state.shelf
  if(!ready) return null
  try {
    const shelf=loadShelf(raw)
    if (raw==null) writeShelf(shelf)
    else set({shelf,status:'已保存'})
    raw=undefined
    return shelf
  } catch {
    set({status:'书架数据无法读取，已停止写入'})
    return null
  }
}
export function restoreManual() {
  if (!ready) return
  try {
    writeShelf(restore(state.shelf ?? (raw != null ? loadShelf(raw) : {version:1,books:[],manualRemoved:false})))
  } catch {set({status:'书架数据无法读取，已停止写入'})}
}
