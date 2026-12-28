import {prepareArt} from './creativeResources'
import { tr as ui } from './uiLanguage.ts'
import { invoke } from '../bridge'
import { mapTryPaperStrokesToPage } from './inkSession'
import {
  createSketchPageMeta,
  DEFAULT_SKETCH_HEIGHT,
  DEFAULT_SKETCH_WIDTH,
  isSketchbook,
  newSketchbook,
  saveBook,
  type Book,
  type BookPageStroke,
  type SketchPageMeta
} from './notebookBookshelfModel'
import { ensureShelfLoaded, writeShelf } from './bookshelfStore'
import { flushHostUiSettings, hostSettingsAvailable } from './safeStorage'

export { mapTryPaperStrokesToPage }

import type { Stack } from './artRenderer'
import { SKETCHBOOK_SUPPORTED_EFFECTS, validEffectNode, type AnyEffectNode } from './imageEffects'
export type SketchPagePayload = {
  stack?: Stack
  version: 1 | 2 | 3
  pageId: string
  width: number
  height: number
  updated: number
  strokes: BookPageStroke[]
  /** Optional non-destructive whole-canvas color adjustments (shared algorithm with Image Editor, never flattens layers) */
  adjustments?: AnyEffectNode[]
}

const MAX_CACHED_PAGES = 8
const pageCache = new Map<string, SketchPagePayload>()
const pendingSaves = new Map<string, { status?:(s:'saving'|'saved'|'error')=>void; timer: number; bookId: string; pageId: string; payload: SketchPagePayload }>()

const cacheKey = (bookId: string, pageId: string) => `${bookId}/${pageId}`

function touchCache(key: string, payload: SketchPagePayload) {
  if (pageCache.has(key)) pageCache.delete(key)
  pageCache.set(key, payload)
  while (pageCache.size > MAX_CACHED_PAGES) {
    const oldest = pageCache.keys().next().value
    if (oldest === undefined || oldest === key) break
    if (!pendingSaves.has(oldest)) {
      pageCache.delete(oldest)
    } else {
      break
    }
  }
}

export function clearSketchPageMemoryCache() {
  pageCache.clear()
}

function normalizePayload(raw: unknown, pageId: string, fallbackW = DEFAULT_SKETCH_WIDTH, fallbackH = DEFAULT_SKETCH_HEIGHT): SketchPagePayload {
  if (raw && typeof raw === 'object') {
    const obj = raw as Partial<SketchPagePayload>
    if ((obj.version!==1&&obj.version!==2&&obj.version!==3) || (obj.version!==1&&!obj.stack) || obj.pageId!==pageId || !Array.isArray(obj.strokes))throw Error(ui("未知或损坏的画页，已阻止写入"))
    if (Array.isArray(obj.strokes)) {
      const safeAdj = Array.isArray(obj.adjustments)
        ? obj.adjustments.filter(n => validEffectNode(n) && SKETCHBOOK_SUPPORTED_EFFECTS.has(n.type))
        : undefined
      return {
        version: obj.version,
        pageId: typeof obj.pageId === 'string' && obj.pageId ? obj.pageId : pageId,
        width: typeof obj.width === 'number' && obj.width >= 16 ? obj.width : fallbackW,
        height: typeof obj.height === 'number' && obj.height >= 16 ? obj.height : fallbackH,
        updated: typeof obj.updated === 'number' ? obj.updated : Date.now(),
        stack: obj.stack,
        strokes: obj.strokes as BookPageStroke[],
        ...(safeAdj && safeAdj.length > 0 ? { adjustments: safeAdj } : {})
      }
    }
  }
  return {
    version: 1,
    pageId,
    width: fallbackW,
    height: fallbackH,
    updated: Date.now(),
    strokes: []
  }
}

// Decodes immutable image resources only for pages requested by an editor or thumbnail.
async function readyPage(page:SketchPagePayload){
  if(page.stack){
    const release=await prepareArt(page.stack)
    window.setTimeout(release,1000)
  }
  return page
}

/** Lazily loads a single sketchbook page. Never loads all pages of a sketchbook at once. */
export async function loadSketchPage(
  bookId: string,
  pageId: string,
  meta?: Pick<SketchPageMeta, 'width' | 'height' | 'strokeCount'>
): Promise<SketchPagePayload> {
  const key = cacheKey(bookId, pageId)
  const pending = pendingSaves.get(key)
  if (pending) return readyPage(pending.payload)
  const cached = pageCache.get(key)??failed.get(key)
  if (cached) {
    touchCache(key, cached)
    return readyPage(cached)
  }
  const fallbackW = meta?.width ?? DEFAULT_SKETCH_WIDTH
  const fallbackH = meta?.height ?? DEFAULT_SKETCH_HEIGHT
  if (!hostSettingsAvailable()) {
    const empty = normalizePayload(null, pageId, fallbackW, fallbackH)
    touchCache(key, empty)
    return empty
  }
  const raw = await invoke<unknown>('sketchbookLoadPage', { bookId, pageId })
  if(raw==null && meta?.strokeCount)throw Error(ui("找不到已有笔迹的画页文件，已停止写入"))
  const payload = normalizePayload(raw, pageId, fallbackW, fallbackH)
  touchCache(key, payload)
  return readyPage(payload)
}

// One ordered writer per page. Keep failed content reachable and retryable.
const flights=new Map<string,Promise<void>>()
const failed=new Map<string,SketchPagePayload>()
async function drain(key:string){
 const pending=pendingSaves.get(key)
 if(!pending)return flights.get(key)
 clearTimeout(pending.timer)
 pendingSaves.delete(key)
 const {bookId,pageId,payload}=pending
 const work=(flights.get(key)??Promise.resolve()).catch(()=>{}).then(async()=>{
   if(hostSettingsAvailable())await invoke('sketchbookSavePage',{bookId,pageId,payload})
   failed.delete(key)
 })
 flights.set(key,work)
 try{
   await work
   if(!pendingSaves.has(key)&&flights.get(key)===work)pending.status?.('saved')
 }catch(e){
   failed.set(key,payload)
   pending.status?.('error')
   throw e
 }finally{if(flights.get(key)===work)flights.delete(key)}
}
export async function saveSketchPageImmediate(bookId:string,pageId:string,payload:SketchPagePayload){
 scheduleSketchPageSave(bookId,pageId,payload)
 await drain(cacheKey(bookId,pageId))
}
export function scheduleSketchPageSave(bookId:string,pageId:string,payload:SketchPagePayload,
 onStatus?:(status:'saving'|'saved'|'error')=>void,delayMs=360){
 const key=cacheKey(bookId,pageId)
 const prev=pendingSaves.get(key)
 if(prev)clearTimeout(prev.timer)
 touchCache(key,payload)
 onStatus?.('saving')
 const timer=window.setTimeout(()=>void drain(key).catch(()=>{}),delayMs)
 pendingSaves.set(key,{timer,bookId,pageId,payload,status:onStatus})
}
export async function flushPendingSketchPages(bookId?:string){
 const belongs=(key:string)=>!bookId||key.startsWith(bookId+'/')
 for(const [key,value] of failed){
   if(!belongs(key)||pendingSaves.has(key)||flights.has(key))continue
   const [id,page]=key.split('/')
   scheduleSketchPageSave(id,page,value)
 }
 while(true){
   const keys=[...new Set([...pendingSaves.keys(),...flights.keys()])].filter(belongs)
   if(!keys.length)return
   await Promise.all(keys.map(drain))
 }
}

export async function deleteSketchPageData(bookId: string, pageId: string): Promise<void> {
  const key = cacheKey(bookId, pageId)
  const prev = pendingSaves.get(key)
  if (prev) {
    window.clearTimeout(prev.timer)
    pendingSaves.delete(key)
  }
  pageCache.delete(key)
  if (!hostSettingsAvailable()) return
  await invoke('sketchbookDeletePage', { bookId, pageId })
}

export async function deleteSketchbookData(bookId: string): Promise<void> {
  for (const [key, item] of Array.from(pendingSaves.entries())) {
    if (item.bookId === bookId) {
      window.clearTimeout(item.timer)
      pendingSaves.delete(key)
    }
  }
  for (const key of Array.from(pageCache.keys())) {
    if (key.startsWith(`${bookId}/`)) pageCache.delete(key)
  }
  await flushPendingSketchPages(bookId)
  if (!hostSettingsAvailable()) return
  await invoke('sketchbookDeleteBook', { bookId })
}

export async function exportSketchPagePng(
  title: string,
  pageNumber: number,
  base64: string
): Promise<{ canceled: boolean; path?: string; bytes?: number }> {
  if (!hostSettingsAvailable()) {
    // Browser / headless fallback: trigger anchor download
    const a = document.createElement('a')
    a.href = `data:image/png;base64,${base64}`
    a.download = `${title || '画册'}-第${pageNumber}页.png`
    a.click()
    return { canceled: false, bytes: Math.floor((base64.length * 3) / 4) }
  }
  return invoke<{ canceled: boolean; path?: string; bytes?: number }>('sketchbookExportPng', {
    title,
    pageNumber,
    base64
  })
}

export function listExistingSketchbooks(): Book[] {
  const shelf = ensureShelfLoaded()
  if (!shelf) return []
  return shelf.books.filter(isSketchbook)
}

/**
 * Saves editable strokes from TryPaper into either an existing sketchbook (as a new page)
 * or a newly created sketchbook. Throws on failure so caller never clears TryPaper prematurely.
 */
export async function saveTryPaperToSketchbook(options: {
  strokes: BookPageStroke[]
  sourceWidth: number
  sourceHeight: number
  targetBookId?: string
  newBookTitle?: string
}): Promise<{ book: Book; page: SketchPageMeta }> {
  const { strokes, sourceWidth, sourceHeight, targetBookId, newBookTitle } = options
  if (!strokes.length) throw new Error(ui("试笔纸当前没有可保存的笔迹"))

  const shelf = ensureShelfLoaded()
  if (!shelf) throw new Error(ui("书架尚未就绪，请稍后重试"))

  const mapped = mapTryPaperStrokesToPage(strokes, sourceWidth, sourceHeight, DEFAULT_SKETCH_WIDTH, DEFAULT_SKETCH_HEIGHT)
  const now = Date.now()
  let targetBook: Book
  let pageMeta: SketchPageMeta

  if (targetBookId) {
    const existing = shelf.books.find(b => b.id === targetBookId && isSketchbook(b))
    if (!existing) throw new Error(ui("目标画册不存在"))
    pageMeta = { ...createSketchPageMeta(DEFAULT_SKETCH_WIDTH, DEFAULT_SKETCH_HEIGHT), updated: now, strokeCount: mapped.length }
    const existingPages = existing.sketchPages?.length ? existing.sketchPages : [createSketchPageMeta()]
    targetBook = {
      ...existing,
      updated: now,
      sketchPages: [...existingPages, pageMeta]
    }
  } else {
    const title = (newBookTitle ?? '').trim() || ui("我的速写画册")
    const fresh = newSketchbook(title)
    pageMeta = { ...fresh.sketchPages![0], updated: now, strokeCount: mapped.length }
    targetBook = {
      ...fresh,
      updated: now,
      sketchPages: [pageMeta]
    }
  }

  const payload: SketchPagePayload = {
    version: 1,
    pageId: pageMeta.id,
    width: pageMeta.width,
    height: pageMeta.height,
    updated: now,
    strokes: mapped
  }

  // Persist the page strokes FIRST; if this fails, shelf metadata is untouched and TryPaper stays intact.
  await saveSketchPageImmediate(targetBook.id, pageMeta.id, payload)
  writeShelf(saveBook(shelf, targetBook))
  if (hostSettingsAvailable()) {
    await flushHostUiSettings()
  }
  return { book: targetBook, page: pageMeta }
}
