import manifest from '../../package.json' with { type: 'json' }
import { manualParts } from './irOfficialManualContent.ts'
export const manualId = 'ir-official-manual-book'
export type Photo = { assetId:number } | { key:string }
export type Block = {sheet?:string} & ({ id:string; kind:'text'; text:string } |
  { id:string; kind:'image'; source:Photo | {diagram:number}; width:0|1|2; percent?:number; rotation?:number; caption:string })
export type ReadingMode='spread'|'single'|'scroll'
export type Bookmark={id:string;offset:number;label:string}
export type ArtPoint=[number,number,number]
export type BookPageSticker={id:string;pageIndex:number;source:Photo;x:number;y:number;width:number;rotation:number;zIndex:number;frameStyle:'none'|'polaroid'|'tape';caption?:string}
export type BookPageStroke={corners?:boolean;curve?:string;id:string;pageIndex:number;tool:'pen'|'pencil'|'marker';color:string;size:number;opacity:number;points:ArtPoint[]}
export type BookPageArtwork={pageId:string;pageIndex:number;anchor:{id:string;offset:number};stickers:BookPageSticker[];strokes:BookPageStroke[]}
export type BookKind = 'book' | 'sketchbook'
export type SketchPageMeta = { name?:string; ppi?:number; paper?:string; preview?:string; id:string; width:number; height:number; updated:number; strokeCount:number }
export type ContentsEntry = Bookmark & {level:1|2|3}
export type Book = {toc?:ContentsEntry[];showContents?:boolean;artwork?:BookPageArtwork[];mode?:ReadingMode;marks?:Bookmark[];kind?:BookKind;sketchPages?:SketchPageMeta[];coverPageId?:string;id:string; title:string; subtitle:string; tone:number; cover?:Photo; updated:number; blocks:Block[]}
export type Shelf = {version:1; books:Book[]; manualRemoved:boolean}
export const DEFAULT_SKETCH_WIDTH = 1400
export const DEFAULT_SKETCH_HEIGHT = 1000
export const isSketchbook = (book:Book|undefined|null):boolean => book?.kind === 'sketchbook'
export const createSketchPageMeta = (width=DEFAULT_SKETCH_WIDTH,height=DEFAULT_SKETCH_HEIGHT):SketchPageMeta => ({
  id:uid(),width:Math.max(16,Math.round(width)),height:Math.max(16,Math.round(height)),updated:Date.now(),strokeCount:0
})
// WebView2 NavigateToString runs outside a secure context. getRandomValues works there.
export function uid():string {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-')
}
export const paragraph = (text=''):Block => ({kind:'text',id:uid(),text})
export const newBook = (title:string):Book => ({id:uid(),kind:'book',title,subtitle:'',tone:1,updated:Date.now(),blocks:[paragraph()]})
export const newSketchbook = (title:string):Book => ({
  id:uid(),kind:'sketchbook',title,subtitle:'空白画册',tone:3,updated:Date.now(),blocks:[],
  sketchPages:[createSketchPageMeta()]
})
// Store a stable label, then render the current app version in the chosen
// language. Old covers remain untouched on disk, as do custom subtitles.
const guideLabel = '使用指南'
export function guideSubtitle(book:Pick<Book,'id'|'subtitle'>, label:string) {
  if (book.id !== manualId || (book.subtitle !== guideLabel && book.subtitle !== '使用指南  ·  V1.0')) return book.subtitle
  return label + ' · V' + manifest.version
}

export function official():Book {
  return {...newBook('IR Studio 产品说明书'),id:manualId,tone:0,subtitle:guideLabel,
    blocks:manualParts.map(({id,zh,diagram}):Block=>diagram===undefined
      ? {kind:'text',id,text:zh}
      : {kind:'image',id,source:{diagram},caption:zh,width:2})}
}
export function restore(s:Shelf):Shelf {
  const existing = s.books.find(b=>b.id===manualId)
  const others = s.books.filter(b=>b.id!==manualId)
  if (existing) others.unshift({...existing,id:uid(),title:existing.title+' · 恢复前副本'})
  return {version:1,manualRemoved:false,books:[official(),...others]}
}
export function loadShelf(raw:unknown):Shelf {
  if (raw == null) return restore({version:1,books:[],manualRemoved:false})
  const s = raw as Shelf
  if (s.version!==1 || !Array.isArray(s.books) || !s.books.every(b=>typeof b.title==='string' &&
    Array.isArray(b.blocks) && b.blocks.every(x=>x.kind==='text'?typeof x.text==='string':x.kind==='image' && x.source)))
    throw Error('书架数据格式不兼容，已停止写入')
  return s
}
export function saveBook(s:Shelf, book:Book):Shelf {
  const updated={...book,updated:Date.now()}
  return {...s,books:s.books.some(b=>b.id===book.id)?s.books.map(b=>b.id===book.id?updated:b):[...s.books,updated]}
}
export function removeBook(s:Shelf,id:string):Shelf {
  return {...s,books:s.books.filter(b=>b.id!==id),manualRemoved:s.manualRemoved||id===manualId}
}
export function move<T>(items:T[],from:number,to:number) {
  if (from<0 || to<0 || from>=items.length || to>=items.length) return items
  const copy=items.slice()
  copy.splice(to,0,...copy.splice(from,1))
  return copy
}
export function insert(blocks:Block[],id:string,offset:number,photos:Photo[]):Block[] {
  const index=blocks.findIndex(b=>b.id===id)
  const current=blocks[index]
  const images=photos.map((source):Block=>({id:uid(),kind:'image',width:1,caption:'',source}))
  if (current?.kind!=='text') return [...blocks,...images,paragraph()]
  const tail=[...images,paragraph(current.text.slice(offset))]
  return [...blocks.slice(0,index),{...current,text:current.text.slice(0,offset)},
    ...current.sheet?tail.map(b=>({...b,sheet:current.sheet})):tail,...blocks.slice(index+1)]
}
export function updateImage(blocks:Block[],id:string,patch:{caption?:string;width?:0|1|2;percent?:number;rotation?:number}|null):Block[] {
  return patch ? blocks.map(b=>b.id===id && b.kind==='image'?{...b,...patch}:b) : blocks.filter(b=>b.id!==id)
}
