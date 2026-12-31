import { getEnglishCatalog } from './i18n/en/index.ts'

// Compatibility for direct consumers of the original English lookup.
// UI entry points select a catalog through i18n/languages.ts instead.
export const translations: Readonly<Record<string, string>> = getEnglishCatalog()
