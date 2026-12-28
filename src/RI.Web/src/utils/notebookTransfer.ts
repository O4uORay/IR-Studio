import {tr as ui} from '../utils/uiLanguage.ts'
import { manualId, uid, type ContentsEntry, type Block, type Book, type Photo, type Shelf, type BookPageArtwork } from './notebookBookshelfModel.ts'
import { readPieces, getNotebookImageRefKey, type NotebookAlarm, type NotebookImageRef, type NotebookNote,
  type NotebookCategory, type PersistedNotebookState } from './notebookModel.ts'
import type { Place } from './bookshelfStore.ts'

export type NotePackage = {version:1;categories:NotebookCategory[];notes:NotebookNote[]}
export type BookPackage = {version:1;book:Book;place?:Place}

function requireValue(ok:unknown):asserts ok{
  if(!ok)throw Error(ui('工程内容不完整或格式不兼容，已取消导入'))
}
const text=(v:unknown)=>typeof v==='string'
const id=(v:unknown)=>typeof v==='string'&&v.length>0&&v.length<=250
const index=(v:number)=>Number.isSafeInteger(v)&&v>=0
const finite=(...values:number[])=>values.every(Number.isFinite)
const duplicate=(original:string,taken:Set<string>,limit:number)=>{
  const base=original.trim()||ui('未命名')
  let title=base.slice(0,limit)
  for(let n=1;taken.has(title);n++){
    const tail=n===1?ui(' · 副本'):ui(' · 副本 ')+n
    title=base.slice(0,limit-tail.length)+tail
  }
  taken.add(title)
  return title
}

// Never transfer account settings, device sounds, pending notifications or
// the internal progress note. Only the selected works and their references.
export function shareable(note:NotebookNote){
  return !note.id.startsWith('ir-dev-')&&!note.private&&!note.hidden&&!note.isPrivate
}
function alarm(a?:NotebookAlarm){
  if(!a)return undefined
  requireValue(finite(a.triggerAt)&&a.triggerAt>0&&['none','daily'].includes(a.repeat))
  return {enabled:false,triggerAt:a.triggerAt,repeat:a.repeat}
}
function portableNote(n:NotebookNote):NotebookNote{
  requireValue(id(n.id)&&id(n.categoryId)&&text(n.title)&&text(n.content)&&Array.isArray(n.todos)&&Array.isArray(n.images)
    &&finite(n.createdAt,n.updatedAt,n.order)&&typeof n.autoSortTodos==='boolean')
  const todos=n.todos.map(t=>{
    requireValue(id(t.id)&&text(t.text)&&typeof t.done==='boolean'&&finite(t.createdAt))
    return {id:t.id,text:t.text,done:t.done,createdAt:t.createdAt,alarm:alarm(t.alarm)}
  })
  const pieces=readPieces(n.pieces)
  requireValue(pieces.every(p=>p.kind!=='image'||!p.source.key.startsWith('ref:')||Number(p.source.key.slice(4))<n.images.length))
  requireValue(n.pieces===undefined || (Array.isArray(n.pieces)&&pieces.length===n.pieces.length))
  return {id:n.id,title:n.title,categoryId:n.categoryId,content:n.content,images:n.images,todos,
    ...(pieces.length?{pieces}:{}),
    order:n.order,createdAt:n.createdAt,updatedAt:n.updatedAt,autoSortTodos:n.autoSortTodos,unreadAlert:false,alarm:alarm(n.alarm)}
}
export function packNotes(state:PersistedNotebookState,selected:ReadonlySet<string>):NotePackage{
  const notes=state.notes.filter(n=>selected.has(n.id)&&shareable(n)).map(portableNote)
  if(!notes.length)throw Error(ui('请选择可以分享的笔记'))
  const owners=new Set(notes.map(n=>n.categoryId))
  const categories=state.categories.filter(c=>owners.has(c.id)).map(({id,name,createdAt,updatedAt})=>({id,name,createdAt,updatedAt}))
  requireValue(categories.length===owners.size)
  return {version:1,categories,notes}
}
function importedImage(src:NotebookImageRef):NotebookImageRef{
  // The host rewrites every image, whether it came from a gallery ID or an
  // external file. Reject stale links rather than resolving them on this PC.
  requireValue(src.external===true&&src.assetId===undefined&&text(src.path)&&src.path.length>0&&text(src.name))
  for(const url of [src.url,src.thumbUrl]){
    requireValue(typeof url==='string'&&url.startsWith('https://ir-media.local/')&&new URL(url).searchParams.get('nbref')==='1')
  }
  const {path,name,url,thumbUrl}=src
  return {id:getNotebookImageRefKey({path,external:true}),external:true,path,name,url,thumbUrl}
}
export function unpackNotes(state:PersistedNotebookState,input:NotePackage){
  requireValue(input?.version===1&&Array.isArray(input.notes)&&input.notes.length&&Array.isArray(input.categories))
  const cats=new Map<string,string>(),names=new Set(state.categories.map(c=>c.name.trim()))
  const categories=input.categories.map(c=>{
    requireValue(id(c.id)&&!cats.has(c.id)&&text(c.name)&&c.name.trim()&&finite(c.createdAt,c.updatedAt))
    const key=uid()
    cats.set(c.id,key)
    return {id:key,name:duplicate(c.name,names,64),createdAt:c.createdAt,updatedAt:c.updatedAt}
  })
  const titles=new Set(state.notes.map(n=>n.title.trim()))
  const ids=new Set<string>()
  let order=state.notes.reduce((max,n)=>Math.max(max,n.order),-1)
  requireValue(input.notes.every(shareable))
  const notes=input.notes.map(portableNote).sort((a,b)=>a.order-b.order).map(n=>{
    const categoryId=cats.get(n.categoryId)
    requireValue(categoryId&&!ids.has(n.id))
    ids.add(n.id)
    return {...n,id:uid(),categoryId,title:duplicate(n.title,titles,140),order:++order,
      todos:n.todos.map(t=>({...t,id:uid()})),images:n.images.map(importedImage)}
  })
  return {state:{...state,categories:[...state.categories,...categories],notes:[...state.notes,...notes]},first:notes[0],count:notes.length}
}

export function packBook(book:Book,includeMarks:boolean,place?:Place):BookPackage{
  if(book.id===manualId||book.kind==='sketchbook'||book.blocks.some(b=>b.kind==='image'&&'diagram'in b.source))
    throw Error(ui('请选择普通书本进行导出'))
  const {id,title,subtitle,tone,cover,updated,blocks,artwork,mode,marks}=book
  const saved=place&&blocks.some(block=>block.id===place.id)?{id:place.id,offset:place.offset}:undefined
  return {version:1,book:{id,kind:'book',title,subtitle,tone,updated,cover,blocks,artwork,mode,
    toc:book.toc,showContents:book.showContents,marks:includeMarks?marks:undefined},place:saved}
}

function importedPhoto(p:Photo|{diagram:number}):Photo{
  requireValue(p&&'key'in p&&typeof p.key==='string'&&/^[a-f0-9]{32}\.(png|jpe?g|webp)$/.test(p.key))
  return {key:p.key}
}
export function unpackBook(shelf:Shelf,input:BookPackage){
  const b=input?.book
  requireValue(input?.version===1&&b?.kind==='book'&&id(b.id)&&text(b.title)&&text(b.subtitle)&&index(b.tone)
    &&finite(b.updated)&&Array.isArray(b.blocks)&&b.blocks.length>0&&(!b.mode||['spread','single','scroll'].includes(b.mode)))
  const ids=new Map<string,string>(),sheets=new Map<string,string>()
  for(const block of b.blocks){
    requireValue(id(block.id)&&!ids.has(block.id))
    ids.set(block.id,uid())
  }
  // Preserve the relationship of split paragraphs and explicit page breaks.
  const blocks=b.blocks.map((a):Block=>{
    const key=ids.get(a.id)!
    let sheet:string|undefined
    if(a.sheet!==undefined){
      requireValue(id(a.sheet))
      sheet=sheets.get(a.sheet)??ids.get(a.sheet)??uid()
      sheets.set(a.sheet,sheet)
    }
    if(a.kind==='text'){
      requireValue(text(a.text))
      return {id:key,sheet,kind:'text',text:a.text}
    }
    requireValue(a.kind==='image'&&text(a.caption)&&[0,1,2].includes(a.width)
      &&finite(a.percent??0,a.rotation??0))
    return {id:key,sheet,kind:'image',width:a.width,caption:a.caption,percent:a.percent,rotation:a.rotation,source:importedPhoto(a.source)}
  })
  const anchor=(p:Place):Place=>{
    requireValue(p&&text(p.id)&&index(p.offset))
    // Older shelves may contain marks on a deleted paragraph or the page start.
    const target=ids.get(p.id)
    return target?{id:target,offset:p.offset}:{id:blocks[0].id,offset:0}
  }
  // The contents are part of the document, independently of personal bookmarks.
  // Legacy v1 files omit both fields. Never silently retarget a broken entry.
  requireValue(b.showContents===undefined||typeof b.showContents==='boolean')
  requireValue(b.toc===undefined||Array.isArray(b.toc))
  const destinations=new Map(blocks.map(block=>[block.id,block]))
  const toc=b.toc?.map((entry):ContentsEntry=>{
    requireValue(entry&&id(entry.id)&&ids.has(entry.id)&&index(entry.offset)&&
      text(entry.label)&&entry.label.trim().length>0&&entry.label.length<=160&&[1,2,3].includes(entry.level))
    const dest=anchor(entry)
    const target=destinations.get(dest.id)!
    requireValue(entry.offset<=(target.kind==='text'?target.text.length:0))
    return {...dest,label:entry.label,level:entry.level}
  })
  const marks=b.marks?.map(mark=>{
    requireValue(text(mark.label))
    return {...anchor(mark),label:mark.label}
  })
  const artwork=b.artwork?.map((a):BookPageArtwork=>{
    requireValue(id(a.pageId)&&index(a.pageIndex)&&Array.isArray(a.stickers)&&Array.isArray(a.strokes))
    return {pageId:uid(),pageIndex:a.pageIndex,anchor:anchor(a.anchor),
      stickers:a.stickers.map(s=>{
        requireValue(id(s.id)&&index(s.pageIndex)&&finite(s.x,s.y,s.width,s.rotation,s.zIndex)
          &&s.width>0&&['none','polaroid','tape'].includes(s.frameStyle)&&(s.caption===undefined||text(s.caption)))
        return {id:uid(),source:importedPhoto(s.source),pageIndex:s.pageIndex,x:s.x,y:s.y,width:s.width,
          rotation:s.rotation,zIndex:s.zIndex,frameStyle:s.frameStyle,caption:s.caption}
      }),
      strokes:a.strokes.map(s=>{
        requireValue(id(s.id)&&index(s.pageIndex)&&['pen','pencil','marker'].includes(s.tool)&&/^#[0-9a-f]{6}$/i.test(s.color)
          &&finite(s.size,s.opacity)&&s.size>0&&s.size<=1024&&s.opacity>=0&&s.opacity<=1&&Array.isArray(s.points)&&s.points.length>0
          &&s.points.every(p=>Array.isArray(p)&&p.length===3&&p.every(n=>finite(n)&&n>=0&&n<=1)))
        return {id:uid(),pageIndex:s.pageIndex,tool:s.tool,color:s.color,size:s.size,opacity:s.opacity,points:s.points,
          curve:s.curve==='soft'||s.curve==='hard'?s.curve:'normal',corners:s.corners}
      })}
  })
  const book:Book={id:uid(),kind:'book',title:duplicate(b.title,new Set(shelf.books.map(b=>b.title.trim())),1024),
    subtitle:b.subtitle,tone:b.tone,updated:b.updated,cover:b.cover?importedPhoto(b.cover):undefined,blocks,mode:b.mode,marks,artwork,toc,showContents:b.showContents}
  return {shelf:{...shelf,books:[...shelf.books,book]},book,place:input.place?anchor(input.place):undefined}
}
