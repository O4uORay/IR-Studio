import { useSyncExternalStore } from 'react'
import { translations } from './irTranslations.ts'

export type UiLanguage = 'zh' | 'en'
let current: UiLanguage = typeof document !== 'undefined' && document.documentElement.lang === 'en' ? 'en' : 'zh'
const subscribers = new Set<() => void>()
function subscribe(callback: () => void) {
  subscribers.add(callback)
  return () => { subscribers.delete(callback) }
}
export function useInterfaceLanguage() {
  return useSyncExternalStore(subscribe, () => current, () => current)
}


// All IR WebViews share a private origin. Keep existing edits and playback alive.
const channel = typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function'
  ? new window.BroadcastChannel('ir.ui.language') : null
function applyLanguage(next: unknown) {
  if ((next !== 'zh' && next !== 'en') || next === current) return
  current = next
  document.documentElement.lang = next === 'en' ? 'en' : 'zh-CN'
  subscribers.forEach(update => update())
}
if (channel) channel.onmessage = e => applyLanguage(e.data)

export function acceptHostLanguage(language: UiLanguage) {
  applyLanguage(language)
  channel?.postMessage(language)
}
export function tr(key: string, ...values: unknown[]): string {
  const label = current === 'en' && Object.hasOwn(translations, key) ? translations[key] : key
  if (!values.length) return label
  let i = 0
  return label.replace(/\{\}/g, () => String(values[i++]))
}
export function inEnglish() { return current === 'en' }

// Work only from the reserved category ID. Labels authored by the user are opaque.
export function notebookCategoryLabel(category: {id: string; name: string}) {
  return category.id === 'cat-quick-notes' && category.name === '随手记' ? tr('随手记') : category.name
}
