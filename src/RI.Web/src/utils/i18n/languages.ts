import { getEnglishCatalog } from './en/index.ts'
import { getTraditionalCatalog } from './zh-Hant/index.ts'
import { getJapaneseCatalog } from './ja/index.ts'

// Keep the original zh/en profile ids. Always display a language's own name
// in the selector so a user can switch back from an unfamiliar language.
export const uiLanguages = {
  zh: { htmlTag: 'zh-CN', name: '简体中文', catalog: () => undefined },
  en: { htmlTag: 'en', name: 'English', catalog: getEnglishCatalog },
  'zh-Hant': { htmlTag: 'zh-Hant', name: '繁體中文', catalog: getTraditionalCatalog },
  ja: { htmlTag: 'ja', name: '日本語', catalog: getJapaneseCatalog },
} as const

export type UiLanguage = keyof typeof uiLanguages
export const uiLanguageOptions = Object.entries(uiLanguages).map(([code,entry])=>({code, name:entry.name}))

export function isUiLanguage(value: unknown): value is UiLanguage {
  return typeof value === 'string' && Object.hasOwn(uiLanguages, value)
}

export function resolveUiLanguage(value: unknown): UiLanguage {
  if (isUiLanguage(value)) return value
  if (typeof value !== 'string') return 'zh'
  if (/^zh-(?:Hant|TW|HK|MO)(?:-|$)/i.test(value)) return 'zh-Hant'
  if (/^en(?:-|$)/i.test(value)) return 'en'
  if (/^ja(?:-|$)/i.test(value)) return 'ja'
  return 'zh'
}
