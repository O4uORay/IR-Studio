import { useSyncExternalStore } from 'react'
import { isUiLanguage, resolveUiLanguage, uiLanguages, type UiLanguage } from './i18n/languages.ts'

export type { UiLanguage } from './i18n/languages.ts'
let current = resolveUiLanguage(typeof document !== 'undefined' ? document.documentElement.lang : undefined)
let messages = uiLanguages[current].catalog()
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
export function applyLanguage(next: unknown) {
  if (!isUiLanguage(next) || next === current) return
  current = next
  const language = uiLanguages[next]
  messages = language.catalog()
  if (typeof document !== 'undefined') document.documentElement.lang = language.htmlTag
  subscribers.forEach(update => update())
}
if (channel) channel.onmessage = e => applyLanguage(e.data)

export function acceptHostLanguage(language: UiLanguage) {
  if (!isUiLanguage(language)) return
  applyLanguage(language)
  channel?.postMessage(language)
}
export function tr(key: string, ...values: unknown[]): string {
  const label = messages?.[key] ?? key
  if (!values.length) return label
  let i = 0
  return label.replace(/\{\}/g, () => String(values[i++]))
}
export function currentUiLanguage() { return current }
export function uiDateLocale() {
  return current === 'en' ? 'en-US' : current === 'ja' ? 'ja-JP' : current === 'zh-Hant' ? 'zh-TW' : 'zh-CN'
}
export function inEnglish() { return current === 'en' }

// Work only from the reserved category ID. Labels authored by the user are opaque.
export function notebookCategoryLabel(category: {id: string; name: string}) {
  return category.id === 'cat-quick-notes' && category.name === '随手记' ? tr('随手记') : category.name
}
