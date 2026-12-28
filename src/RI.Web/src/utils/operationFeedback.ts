// Track only explicit actions. Reads such as thumbnails, playback ticks and autosave never pulse the UI.
const waiting: Record<string, string> = {
  imageEditorSave: '正在保存工程…', imageEditorExport: '正在导出图片…',
  updateAudioMetadata: '正在保存歌曲信息…', resolveAudioLyrics: '正在匹配歌词…',
  saveAudioLyrics: '正在保存歌词…', exportVideoGif: '正在导出 GIF…',
  refreshSnapshot: '正在更新素材库…', sketchbookExportPng: '正在导出图片…',
  trashAsset: '正在移到回收站…', restoreAsset: '正在恢复素材…'
}

type Status = { label:string; failed:boolean } | null
let status: Status = null
let failure: string | undefined
let recovery: ReturnType<typeof setTimeout> | undefined
const active = new Map<string,string>()
const subscribers = new Set<() => void>()
function update() {
  const label = failure ?? [...active.values()].at(-1)
  if (label === status?.label && !!failure === !!status?.failed) return
  status = label ? {label, failed:!!failure} : null
  subscribers.forEach(cb => cb())
}
export const operations = {
  read: () => status,
  subscribe: (cb: () => void) => { subscribers.add(cb); return () => { subscribers.delete(cb) } }
}
export function trackOperation<T>(method: string, id: string, task: Promise<T>): Promise<T> {
  if (method === 'saveUiSettings') {
    return task.then(result => {
      if (failure) { clearTimeout(recovery); failure = undefined; update() }
      return result
    }).catch(error => {
      failure = '偏好设置未保存，请重试'
      clearTimeout(recovery)
      recovery = setTimeout(() => { failure = undefined; update() }, 4000)
      update()
      throw error
    })
  }
  if (!Object.hasOwn(waiting,method)) return task
  const timer = setTimeout(() => {
    active.set(id,waiting[method])
    update()
  }, 320)
  return task.finally(() => {
    clearTimeout(timer)
    if (active.delete(id)) update()
  })
}
