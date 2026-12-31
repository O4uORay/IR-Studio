import { trackOperation } from './utils/operationFeedback.ts'
import { hostSurfaceHidden } from './utils/surfaceActivity.ts'

export type BridgeResult<T> = { id: string; result?: T; error?: string }

type WebView = {
  postMessageWithAdditionalObjects?: (message: unknown, files: File[]) => void
  postMessage: (message: unknown) => void
  addEventListener: (name: 'message', handler: (event: MessageEvent) => void) => void
  removeEventListener?: (name: 'message', handler: (event: MessageEvent) => void) => void
}

declare global {
  interface Window { chrome?: { webview?: WebView } }
}

const pending = new Map<string, { resolve: (value: unknown) => void; reject: (reason: Error) => void }>()
const windowStateListeners = new Set<(canResize: boolean) => void>()
export type WindowPresentation = { fullscreen: boolean; isMaximized: boolean; canResize: boolean }
const windowPresentationListeners = new Set<(state: WindowPresentation) => void>()
const windowActivityListeners = new Set<(active: boolean) => void>()
export type SystemMediaCommand = 'prev' | 'next' | 'toggle' | 'play' | 'pause' | 'stop'
const taskbarCommandListeners = new Set<(command: SystemMediaCommand) => void>()
const viewerPayloadListeners = new Set<(payload: unknown) => void>()
const viewerEventListeners = new Set<(action: string, args: unknown) => void>()
const prismPayloadListeners = new Set<(payload: unknown) => void>()
const prismCloseListeners = new Set<() => void>()
const prismEventListeners = new Set<(action: string, args: unknown) => void>()
const libraryIndexListeners = new Set<() => void>()
const notebookAlarmListeners = new Set<(payload: { alarmKey?: string; noteId?: string; categoryId?: string; todoId?: string; triggerAt?: number }) => void>()

export function onLibraryIndexChanged(listener: () => void): () => void {
  libraryIndexListeners.add(listener)
  return () => { libraryIndexListeners.delete(listener) }
}

export function onNotebookAlarmTriggered(
  listener: (payload: { alarmKey?: string; noteId?: string; categoryId?: string; todoId?: string; triggerAt?: number }) => void
): () => void {
  notebookAlarmListeners.add(listener)
  return () => { notebookAlarmListeners.delete(listener) }
}

const viewerClosedListeners = new Set<() => void>()

export function onWindowStateChanged(listener: (canResize: boolean) => void): () => void {
  windowStateListeners.add(listener)
  return () => { windowStateListeners.delete(listener) }
}

export function onWindowPresentationChanged(listener: (state: WindowPresentation) => void): () => void {
  windowPresentationListeners.add(listener)
  return () => { windowPresentationListeners.delete(listener) }
}

export function onWindowActivityChanged(listener: (active: boolean) => void): () => void {
  windowActivityListeners.add(listener)
  return () => { windowActivityListeners.delete(listener) }
}

export function onTaskbarMediaCommand(listener: (command: SystemMediaCommand) => void): () => void {
  taskbarCommandListeners.add(listener)
  return () => { taskbarCommandListeners.delete(listener) }
}

export function onViewerPayload(listener: (payload: unknown) => void): () => void {
  viewerPayloadListeners.add(listener)
  return () => { viewerPayloadListeners.delete(listener) }
}

export function onViewerEvent(listener: (action: string, args: unknown) => void): () => void {
  viewerEventListeners.add(listener)
  return () => { viewerEventListeners.delete(listener) }
}

export function onViewerClosed(listener: () => void): () => void {
  viewerClosedListeners.add(listener)
  return () => { viewerClosedListeners.delete(listener) }
}

export function onPrismPayload(listener: (payload: unknown) => void): () => void {
  prismPayloadListeners.add(listener)
  return () => { prismPayloadListeners.delete(listener) }
}

export function onPrismCloseRequested(listener: () => void): () => void {
  prismCloseListeners.add(listener)
  return () => { prismCloseListeners.delete(listener) }
}

export function onPrismEvent(listener: (action: string, args: unknown) => void): () => void {
  prismEventListeners.add(listener)
  return () => { prismEventListeners.delete(listener) }
}

export function isDesktopHost(): boolean {
  return Boolean(globalThis.window?.chrome?.webview)
}

globalThis.window?.chrome?.webview?.addEventListener('message', (event) => {
  let data = event.data
  if (typeof data === 'string') {
    try { data = JSON.parse(data) } catch { return }
  }
  if (!data || typeof data !== 'object') return
  const message = data as BridgeResult<unknown> & {
    event?: string
    canResize?: boolean
    fullscreen?: boolean
    isMaximized?: boolean
    active?: boolean
    hidden?: boolean
    command?: SystemMediaCommand
    payload?: unknown
    action?: string
    args?: unknown
  }
  if (message.event === 'surfaceVisibility' && typeof message.hidden === 'boolean') {
    hostSurfaceHidden(message.hidden)
    return
  }
  if (message.event === 'folderProgress') {
    window.dispatchEvent(new CustomEvent('ir-folder-progress', { detail: message.payload }))
    return
  }
  if (message.event === 'snapResult') {
    window.dispatchEvent(new CustomEvent('ir-snap-result', { detail: data }))
    return
  }
  if (message.event === 'windowStateChanged' && typeof message.canResize === 'boolean') {
    windowStateListeners.forEach(listener => listener(message.canResize as boolean))
    if (typeof message.fullscreen === 'boolean' && typeof message.isMaximized === 'boolean') {
      const state = { canResize: message.canResize, fullscreen: message.fullscreen, isMaximized: message.isMaximized }
      windowPresentationListeners.forEach(listener => listener(state))
    }
    return
  }
  if (message.event === 'windowActivityChanged' && typeof message.active === 'boolean') {
    windowActivityListeners.forEach(listener => listener(message.active as boolean))
    return
  }
  if (message.event === 'desktopWidget') {
    window.dispatchEvent(new CustomEvent('ir-widgets', { detail: data }))
    return
  }
  if (message.event === 'musicDesktop') {
    window.dispatchEvent(new CustomEvent('ir-music', { detail: data }))
    return
  }
  if (message.event === 'taskbarMediaCommand' && message.command) {
    taskbarCommandListeners.forEach(listener => listener(message.command!))
    return
  }
  if (message.event === 'viewerPayload') {
    viewerPayloadListeners.forEach(listener => listener(message.payload))
    return
  }
  if (message.event === 'viewerEvent' && message.action) {
    viewerEventListeners.forEach(listener => listener(message.action!, message.args))
    return
  }
  if (message.event === 'libraryIndexChanged') {
    libraryIndexListeners.forEach(listener => listener())
    return
  }
  if (message.event === 'notebookAlarmTriggered') {
    const alarmMsg = message as unknown as { alarmKey?: string; noteId?: string; categoryId?: string; todoId?: string; triggerAt?: number }
    notebookAlarmListeners.forEach(listener => listener(alarmMsg))
    return
  }
  if (message.event === 'viewerClosed') {
    viewerClosedListeners.forEach(listener => listener())
    return
  }
  if (message.event === 'prismPayload') {
    prismPayloadListeners.forEach(listener => listener(message.payload))
    return
  }
  if (message.event === 'prismCloseRequested') {
    prismCloseListeners.forEach(listener => listener())
    return
  }
  if (message.event === 'prismEvent' && message.action) {
    prismEventListeners.forEach(listener => listener(message.action!, message.args))
    return
  }
  const request = pending.get(message.id)
  if (!request) return
  pending.delete(message.id)
  if (message.error) request.reject(new Error(message.error))
  else request.resolve(message.result)
})

export function openMediaViewer(payload: Record<string, unknown>): Promise<boolean> {
  return invoke<boolean>('openMediaViewer', payload)
}

export function closeMediaViewer(): Promise<boolean> {
  return invoke<boolean>('closeMediaViewer')
}

export function openPrismWindow(payload: Record<string, unknown> = {}): Promise<boolean> {
  return invoke<boolean>('openPrismWindow', payload)
}

export function closePrismWindow(): Promise<boolean> {
  return invoke<boolean>('closePrismWindow')
}

export function prismReady(): Promise<boolean> {
  return invoke<boolean>('prismReady')
}

export function prismSetDirty(dirty: boolean): Promise<boolean> {
  return invoke<boolean>('prismSetDirty', { dirty })
}

export function prismConfirmClose(proceed: boolean): Promise<boolean> {
  return invoke<boolean>('prismConfirmClose', { proceed })
}

export function prismSetTitle(title: string): Promise<boolean> {
  return invoke<boolean>('prismSetTitle', { title })
}

export function viewerToggleTopmost(): Promise<boolean> {
  return invoke<boolean>('viewerToggleTopmost')
}

export function setViewerWorkArea(fullscreen: boolean): Promise<WindowPresentation> {
  return invoke<WindowPresentation>('viewerWorkArea', { fullscreen })
}

export function setWindowFullscreen(fullscreen: boolean): Promise<WindowPresentation> {
  return invoke<WindowPresentation>('setWindowFullscreen', { fullscreen })
}

export function startWindowDrag(): Promise<boolean> {
  return invoke<boolean>('startWindowDrag')
}

export function beginWindowResize(direction: string): Promise<boolean> {
  return invoke<boolean>('beginWindowResize', { direction })
}

export function viewerEnsureWidth(minWidth: number): Promise<boolean> {
  return invoke<boolean>('viewerEnsureWidth', { minWidth })
}

export function sendViewerAction(action: string, extra: Record<string, unknown> = {}): Promise<boolean> {
  return invoke<boolean>('viewerAction', { action, ...extra })
}

export function deleteAssetFile(assetId: number, permanent = false): Promise<{ deleted: boolean; assetId: number; path: string; permanent: boolean }> {
  return invoke('deleteAssetFile', { assetId, permanent })
}

export function getSystemFonts(): Promise<string[]> {
  return invoke<string[]>('getSystemFonts')
}

export function pickCoverImage(): Promise<{ path: string; name: string; url: string } | null> {
  return invoke('pickCoverImage')
}

export function pickAlarmSound(): Promise<{ path: string; name: string; url: string } | null> {
  return invoke('pickAlarmSound')
}

export function resolveAlarmSound(path: string): Promise<{ valid: boolean; path?: string; name?: string; url?: string }> {
  return invoke('resolveAlarmSound', { path })
}

export interface PickedNotebookRefImage {
  path: string
  name: string
  url: string
  thumbUrl?: string
}

export function pickNotebookRefImages(): Promise<PickedNotebookRefImage[]> {
  return invoke<PickedNotebookRefImage[]>('pickNotebookRefImages')
}

export function resolveNotebookRefImage(path: string): Promise<{ valid: boolean; path?: string; name?: string; url?: string; thumbUrl?: string }> {
  return invoke('resolveNotebookRefImage', { path })
}

export function saveVideoFrame(dataUrl: string, suggestedName: string): Promise<{ path: string } | null> {
  return invoke('saveVideoFrame', { dataUrl, suggestedName })
}

export interface VideoScreenshotResult {
  path: string
  fileName: string
  directory: string
  assetId: number
  thumbUrl?: string
  width?: number
  height?: number
}

export function captureVideoScreenshot(
  assetId: number,
  dataUrl: string,
  timeSec: number,
  outputDir?: string,externalPath?:string
): Promise<VideoScreenshotResult> {
  return invoke<VideoScreenshotResult>('captureVideoScreenshot', {externalPath,
    assetId,
    dataUrl,
    timeSec,
    ...(outputDir ? { outputDir } : {})
  })
}

export interface VideoGifExportResult {
  path: string
  fileName: string
  directory: string
  assetId: number
  sizeBytes: number
  durationSec: number
  width?: number
  height?: number
}

export function exportVideoGif(options: {
  externalPath?:string
  exportId: string
  assetId: number
  startSec: number
  endSec: number
  outputDir?: string
  maxWidth?: number
  fps?: number
}): Promise<VideoGifExportResult> {
  return invoke<VideoGifExportResult>('exportVideoGif', options)
}

export function cancelVideoGifExport(exportId: string): Promise<boolean> {
  return invoke<boolean>('cancelVideoGifExport', { exportId })
}

export function pickGifOutputDirectory(): Promise<string | null> {
  return invoke<string | null>('pickGifOutputDirectory')
}

export function pickScreenshotOutputDirectory(): Promise<string | null> {
  return invoke<string | null>('pickScreenshotOutputDirectory')
}

export function getExportDefaults(): Promise<{ screenshotDir: string; gifDir: string }> {
  return invoke<{ screenshotDir: string; gifDir: string }>('getExportDefaults')
}

export interface AudioTrackMetadataDto {
  hasArtwork?: boolean
  coverPath?: string | null
  coverUrl?: string | null
  folderCover?: string | null
  title?: string | null
  artist?: string | null
  album?: string | null
  durationSec?: number | null
}

export function getAudioMetadataBatch(assetIds: number[]): Promise<Record<string, AudioTrackMetadataDto>> {
  return invoke<Record<string, AudioTrackMetadataDto>>('getAudioMetadataBatch', { assetIds })
}

export interface ResolvedAudioLyrics {
  status: 'local' | 'cached' | 'matched' | 'notFound' | 'offline' | 'cancelled'
  text: string
}

export interface LyricsSearchKeywords {
  title: string
  artist: string
}

export function resolveAudioLyrics(
  assetId: number, requestId: string, refresh: boolean, keywords?: LyricsSearchKeywords, authorizeOnline = false
): Promise<ResolvedAudioLyrics> {
  return invoke<ResolvedAudioLyrics>('resolveAudioLyrics', { assetId, requestId, refresh, ...keywords, authorizeOnline })
}

export function cancelAudioLyrics(requestId: string): Promise<unknown> {
  return invoke('cancelAudioLyrics', { requestId })
}

export function saveAudioLyrics(assetId: number, text: string): Promise<{text: string; source?: string}> {
  return invoke<{text: string; source?: string}>('saveAudioLyrics', { assetId, text })
}

export function updateAudioMetadata(
  assetId: number,
  patch: { title: string; artist: string; album: string; coverPath?: string | null }
): Promise<boolean> {
  return invoke<boolean>('updateAudioMetadata', {
    assetId,
    title: patch.title,
    artist: patch.artist,
    coverPath: patch.coverPath,
    album: patch.album
  })
}

export function setTaskbarPlayback(hasAudio: boolean, playing: boolean, title?: string): Promise<boolean> {
  return invoke<boolean>('setTaskbarPlayback', { hasAudio, playing, title: title ?? '' })
}

export function searchAssets(query: string): Promise<number[]> {
  return invoke<number[]>('searchAssets', { query })
}

export function setAssetColor(assetId: number, color: string): Promise<string> {
  return invoke<string>('setAssetColor', { assetId, color })
}

export async function copyAssetImage(assetId: number): Promise<boolean> {
  return invoke<boolean>('copyAssetImage', { assetId })
}

export function invoke<T>(method: string, args: Record<string, unknown> = {}, files?:File[]): Promise<T> {
  const id = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `ir-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
  return trackOperation(method, id, new Promise<T>((resolve, reject) => {
    if (!window.chrome?.webview) {
      reject(new Error('本机通信服务尚未连接'))
      return
    }
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject })
    const web=window.chrome.webview
    try {
      if(files){
        if(!web.postMessageWithAdditionalObjects) throw Error("当前 WebView2 请使用添加文件")
        web.postMessageWithAdditionalObjects({id,method,args},files)
      } else web.postMessage({ id, method, args })
    } catch(e){ pending.delete(id); reject(e as Error) }
  }))
}

export function onFolderProgress(listener: (task: import('./types').ImportProgress) => void) {
  const receive = (e: Event) => listener((e as CustomEvent).detail)
  window.addEventListener('ir-folder-progress', receive)
  return () => window.removeEventListener('ir-folder-progress', receive)
}
